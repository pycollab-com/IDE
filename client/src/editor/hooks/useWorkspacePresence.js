import { useEffect, useRef, useState } from "react";
import { setRemoteCursors } from "../codeMirrorSetup";
import { useSocketEvents } from "./useSocketEvents";

const ACTIVITY_MAX_ITEMS = 60;
const ACTIVITY_AGG_WINDOW_MS = 3500;
// Remote typing produces an activity entry per keystroke; render them in batches.
const ACTIVITY_FLUSH_MS = 250;
// The server drops cursor events past 20/s, so stay under it and always send the latest.
const CURSOR_EMIT_INTERVAL_MS = 60;

const addActivity = (feed, { kind, text, fileId = null, userId = null, countable = false, ts }) => {
  if (countable && feed.length) {
    const head = feed[0];
    const canMerge =
      head.kind === kind && head.fileId === fileId && head.userId === userId && ts - head.ts < ACTIVITY_AGG_WINDOW_MS;
    if (canMerge) {
      const merged = { ...head, ts, count: (head.count || 1) + 1, text };
      return [merged, ...feed.slice(1)].slice(0, ACTIVITY_MAX_ITEMS);
    }
  }
  const next = { id: `${ts}-${Math.random().toString(16).slice(2)}`, ts, kind, text, fileId, userId, count: 1 };
  return [next, ...feed].slice(0, ACTIVITY_MAX_ITEMS);
};

const normalizePresenceEntry = (entry) => {
  const blockPresence =
    entry?.block_presence && typeof entry.block_presence === "object" ? entry.block_presence : null;
  if (!entry?.cursor || typeof entry.cursor !== "object") {
    return { ...entry, cursor: null, block_presence: blockPresence };
  }
  const from = Number.isInteger(entry.cursor.from) ? entry.cursor.from : 0;
  const to = Number.isInteger(entry.cursor.to) ? entry.cursor.to : from;
  const fileId = Number.isInteger(entry.cursor.fileId) ? entry.cursor.fileId : null;
  return { ...entry, cursor: { from, to, fileId }, block_presence: blockPresence };
};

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
  const pendingActivityRef = useRef([]);
  const activityTimerRef = useRef(null);
  const cursorEmitRef = useRef({ timer: null, sentAt: 0, fileId: null });

  useEffect(() => {
    setActivityFeed([]);
    activityBootstrappedRef.current = false;
    pendingActivityRef.current = [];
    return () => {
      window.clearTimeout(activityTimerRef.current);
      activityTimerRef.current = null;
      window.clearTimeout(cursorEmitRef.current.timer);
      cursorEmitRef.current.timer = null;
    };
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

  const pushActivity = (entry) => {
    pendingActivityRef.current.push({ ...entry, ts: Date.now() });
    if (activityTimerRef.current) return;
    activityTimerRef.current = window.setTimeout(() => {
      activityTimerRef.current = null;
      const batch = pendingActivityRef.current;
      pendingActivityRef.current = [];
      setActivityFeed((feed) => batch.reduce(addActivity, feed));
    }, ACTIVITY_FLUSH_MS);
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

  const sendCursorPresence = (fileId) => {
    if (!socketRef.current?.connected || !socketProjectId) return;
    if (typeof fileId !== "number") return;
    const selection = editorViewRef.current?.state.selection.main;
    const from = selection?.from ?? 0;
    const to = selection?.to ?? from;
    socketRef.current.emit("cursor", {
      projectId: socketProjectId,
      cursor: { from, to, fileId },
    });
  };

  const emitCursorPresence = (fileIdOverride = currentFileIdRef.current) => {
    const pending = cursorEmitRef.current;
    pending.fileId = fileIdOverride;
    if (pending.timer) return;
    const wait = Math.max(0, pending.sentAt + CURSOR_EMIT_INTERVAL_MS - Date.now());
    pending.timer = window.setTimeout(() => {
      pending.timer = null;
      pending.sentAt = Date.now();
      sendCursorPresence(pending.fileId);
    }, wait);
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
    const previous = presenceRef.current || [];
    // The UI only shows which file each person is in; positions go straight to CodeMirror.
    const fileChanged = previous.some((p) => p.user_id === userId && p.cursor?.fileId !== incomingCursor.fileId);
    const nextPresence = previous.map((p) => (p.user_id === userId ? { ...p, cursor: incomingCursor } : p));
    presenceRef.current = nextPresence;
    if (fileChanged) setPresence(nextPresence);
    const remote = visibleRemoteCursors(nextPresence, currentFileIdRef.current);
    applyRemoteCursors(remote);
  };

  const handlePresence = (data) => {
    const normalizedUsers = (data?.users || []).map(normalizePresenceEntry);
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

  // Cursor and block-presence moves arrive as just the entries that changed.
  const handlePresenceUpdate = (data) => {
    const changed = new Map((data?.users || []).map((entry) => [entry.sid, normalizePresenceEntry(entry)]));
    const nextUsers = (presenceRef.current || []).map((entry) => changed.get(entry.sid) || entry);
    presenceRef.current = nextUsers;
    setPresence(nextUsers);
  };

  useSocketEvents(socket, {
    presence: handlePresence,
    presence_update: handlePresenceUpdate,
  });

  useEffect(() => {
    if (editorViewRef.current) {
      const remote = visibleRemoteCursors(presenceRef.current, currentFileIdRef.current);
      applyRemoteCursors(remote);
    }
  }, [presence, user, currentFileId]);

  useEffect(() => {
    if (typeof currentFileId === "number") emitCursorPresence(currentFileId);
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
