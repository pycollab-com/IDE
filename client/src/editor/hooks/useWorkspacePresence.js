import { useEffect, useRef, useState } from "react";
import { setRemoteCursors } from "../codeMirrorSetup";
import { useSocketEvents } from "./useSocketEvents";

const ACTIVITY_MAX_ITEMS = 60;
const ACTIVITY_AGG_WINDOW_MS = 3500;

export function useWorkspacePresence({
  socket,
  socketRef,
  socketProjectId,
  editorViewRef,
  currentFileId,
  currentFileIdRef,
  filesRef,
  user,
  resetKey,
}) {
  const [presence, setPresence] = useState([]);
  const presenceRef = useRef([]);
  const [activityFeed, setActivityFeed] = useState([]);
  const activityBootstrappedRef = useRef(false);

  useEffect(() => {
    setActivityFeed([]);
    activityBootstrappedRef.current = false;
  }, [resetKey]);

  const resolveUserName = (userId) => {
    if (userId === user?.id) return "You";
    const person = (presenceRef.current || []).find((entry) => entry.user_id === userId);
    return person?.name || `User ${userId}`;
  };

  const resolveFileName = (fileId) => {
    const file = (filesRef.current || []).find((entry) => entry.id === fileId);
    return file?.name || `file #${fileId}`;
  };

  const pushActivity = ({ kind, text, fileId = null, userId = null, countable = false }) => {
    const now = Date.now();
    setActivityFeed((prev) => {
      if (countable && prev.length) {
        const head = prev[0];
        const canMerge =
          head.kind === kind &&
          head.fileId === fileId &&
          head.userId === userId &&
          now - head.ts < ACTIVITY_AGG_WINDOW_MS;
        if (canMerge) {
          const merged = { ...head, ts: now, count: (head.count || 1) + 1, text };
          return [merged, ...prev.slice(1)].slice(0, ACTIVITY_MAX_ITEMS);
        }
      }
      const next = {
        id: `${now}-${Math.random().toString(16).slice(2)}`,
        ts: now,
        kind,
        text,
        fileId,
        userId,
        count: 1,
      };
      return [next, ...prev].slice(0, ACTIVITY_MAX_ITEMS);
    });
  };

  const applyRemoteCursors = (cursors) => {
    const view = editorViewRef.current;
    if (!view) return;
    const docLen = view.state.doc.length;
    const normalized = (cursors || [])
      .map((cur) => {
        if (typeof cur?.from !== "number" || typeof cur?.to !== "number") return null;
        const clamp = (pos) => Math.max(0, Math.min(pos, docLen));
        return { ...cur, from: clamp(cur.from), to: clamp(cur.to) };
      })
      .filter(Boolean);
    view.dispatch({ effects: setRemoteCursors.of(normalized) });
  };

  const visibleRemoteCursors = (people, activeFileId) =>
    (people || [])
      .filter((p) => {
        if (p.user_id === user?.id) return false;
        if (!p.cursor) return false;
        if (typeof p.cursor.fileId !== "number") return false;
        return p.cursor.fileId === activeFileId;
      })
      .map((p) => ({
        from: p.cursor.from,
        to: p.cursor.to,
        color: p.color,
        label: p.name,
      }));

  const emitCursorPresence = (fileIdOverride = currentFileIdRef.current) => {
    if (!socketRef.current?.connected || !socketProjectId) return;
    if (typeof fileIdOverride !== "number") return;
    const selection = editorViewRef.current?.state.selection.main;
    const from = selection?.from ?? 0;
    const to = selection?.to ?? from;
    socketRef.current.emit("cursor", {
      projectId: socketProjectId,
      cursor: { from, to, fileId: fileIdOverride },
    });
  };

  // Stored cursors are offsets into the open file. Move them with every edit, or
  // a label drifts off its owner's text whenever someone types above it.
  const mapRemoteCursors = (changes) => {
    const fileId = currentFileIdRef.current;
    presenceRef.current = (presenceRef.current || []).map((p) =>
      p.user_id !== user?.id && p.cursor?.fileId === fileId
        ? { ...p, cursor: { ...p.cursor, from: changes.mapPos(p.cursor.from), to: changes.mapPos(p.cursor.to) } }
        : p
    );
  };

  const applyIncomingCursor = (userId, incomingCursor) => {
    const nextPresence = (presenceRef.current || []).map((p) =>
      p.user_id === userId ? { ...p, cursor: incomingCursor } : p
    );
    presenceRef.current = nextPresence;
    setPresence(nextPresence);
    const remote = visibleRemoteCursors(nextPresence, currentFileIdRef.current);
    applyRemoteCursors(remote);
  };

  const handlePresence = (data) => {
    const normalizedUsers = (data?.users || []).map((entry) => {
      const blockPresence =
        entry?.block_presence && typeof entry.block_presence === "object"
          ? entry.block_presence
          : null;
      if (!entry?.cursor || typeof entry.cursor !== "object") {
        return { ...entry, cursor: null, block_presence: blockPresence };
      }
      const from = Number.isInteger(entry.cursor.from) ? entry.cursor.from : 0;
      const to = Number.isInteger(entry.cursor.to) ? entry.cursor.to : from;
      const fileId = Number.isInteger(entry.cursor.fileId) ? entry.cursor.fileId : null;
      return { ...entry, cursor: { from, to, fileId }, block_presence: blockPresence };
    });
    const previousUsers = presenceRef.current || [];
    if (activityBootstrappedRef.current) {
      const prevMap = new Map(previousUsers.map((entry) => [entry.user_id, entry]));
      const nextMap = new Map(normalizedUsers.map((entry) => [entry.user_id, entry]));

      normalizedUsers.forEach((entry) => {
        if (entry.user_id === user?.id) return;
        if (!prevMap.has(entry.user_id)) {
          pushActivity({
            kind: "presence",
            text: `${entry.name} joined the project`,
            userId: entry.user_id,
          });
        }
      });
      previousUsers.forEach((entry) => {
        if (entry.user_id === user?.id) return;
        if (!nextMap.has(entry.user_id)) {
          pushActivity({
            kind: "presence",
            text: `${entry.name} left the project`,
            userId: entry.user_id,
          });
        }
      });
    } else {
      activityBootstrappedRef.current = true;
    }
    presenceRef.current = normalizedUsers;
    setPresence(normalizedUsers);
  };

  useSocketEvents(socket, {
    presence: handlePresence,
  });

  useEffect(() => {
    if (editorViewRef.current) {
      const remote = visibleRemoteCursors(presenceRef.current, currentFileIdRef.current);
      applyRemoteCursors(remote);
    }
  }, [presence, user, currentFileId]);

  useEffect(() => {
    if (typeof currentFileId !== "number") return;
    const timer = window.setTimeout(() => emitCursorPresence(currentFileId), 0);
    return () => window.clearTimeout(timer);
  }, [currentFileId, socket]);

  return {
    presence,
    activityFeed,
    resolveUserName,
    resolveFileName,
    pushActivity,
    emitCursorPresence,
    mapRemoteCursors,
    applyIncomingCursor,
  };
}
