import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalChange } from "@uiw/react-codemirror";
import { ChangeSet, Text } from "@codemirror/state";
import { minimalReplacement, rebaseLocalChanges } from "../../collab/textDiff";
import { useSocketEvents } from "./useSocketEvents";

const makeOpId = () => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
};

const applyChangeSetToString = (text, changeset) => {
  if (!Array.isArray(changeset)) return null;
  let pos = 0;
  const out = [];
  for (const part of changeset) {
    if (typeof part === "number") {
      if (part < 0 || pos + part > text.length) return null;
      out.push(text.slice(pos, pos + part));
      pos += part;
      continue;
    }
    if (Array.isArray(part)) {
      const del = part[0];
      if (typeof del !== "number" || del < 0 || pos + del > text.length) return null;
      pos += del;
      if (part.length > 1) {
        const lines = part.slice(1);
        if (!lines.every((l) => typeof l === "string")) return null;
        out.push(lines.join("\n"));
      }
      continue;
    }
    return null;
  }
  if (pos !== text.length) return null;
  return out.join("");
};

const parseChangeMagnitude = (changeSet) => {
  if (!Array.isArray(changeSet)) return { inserted: 0, deleted: 0 };
  let inserted = 0;
  let deleted = 0;
  for (const part of changeSet) {
    if (Array.isArray(part)) {
      const deleteCount = typeof part[0] === "number" ? part[0] : 0;
      deleted += Math.max(0, deleteCount);
      if (part.length > 1) {
        inserted += part
          .slice(1)
          .filter((line) => typeof line === "string")
          .join("\n").length;
      }
    }
  }
  return { inserted, deleted };
};

export function useFileCollab({
  socket,
  socketRef,
  socketProjectId,
  editorViewRef,
  currentFileIdRef,
  currentFile,
  canEdit,
  files,
  setFiles,
  user,
  workspace,
}) {
  const collabRef = useRef({});
  // fileId -> resolvers waiting for the file to have no unacknowledged edits.
  const idleWaitersRef = useRef(new Map());
  // True while any file has edits the server hasn't confirmed yet (the "Saving…" indicator).
  const [hasUnsavedEdits, setHasUnsavedEdits] = useState(false);
  const refreshSaveState = () =>
    setHasUnsavedEdits(Object.values(collabRef.current).some((st) => st.pending || st.buffer));
  const updatingSaveState = (handler) => (data) => {
    handler(data);
    refreshSaveState();
  };

  // Forget sync state for files that no longer exist (deleted by anyone), so their
  // never-to-be-confirmed edits don't leave the editor stuck on "Saving…" or a
  // flush waiting on them.
  useEffect(() => {
    const existing = new Set(files.map((file) => String(file.id)));
    Object.keys(collabRef.current).forEach((fileId) => {
      if (existing.has(fileId)) return;
      delete collabRef.current[fileId];
      idleWaitersRef.current.get(Number(fileId))?.forEach((resolve) => resolve());
      idleWaitersRef.current.delete(Number(fileId));
    });
    refreshSaveState();
  }, [files]);
  const editorUpdateHandlerRef = useRef(null);
  const handleEditorUpdate = useCallback((update) => {
    editorUpdateHandlerRef.current?.(update);
  }, []);

  const getCollabState = (fileId) => {
    if (!fileId) return null;
    if (!collabRef.current[fileId]) {
      // baseDoc: the last server-confirmed text that `pending` applies to.
      collabRef.current[fileId] = { rev: 0, pending: null, buffer: null, baseDoc: null, inFlight: false, opId: null };
    }
    return collabRef.current[fileId];
  };

  const isIdle = (st) => !st.pending && !st.buffer && !st.inFlight;

  const notifyIfIdle = (fileId) => {
    const st = collabRef.current[fileId];
    const waiters = idleWaitersRef.current.get(Number(fileId));
    if (!st || !waiters || !isIdle(st)) return;
    idleWaitersRef.current.delete(Number(fileId));
    waiters.forEach((resolve) => resolve());
  };

  const applyRemoteChangeSet = (changeSet) => {
    const view = editorViewRef.current;
    if (!view) return;
    view.dispatch({
      changes: changeSet,
      annotations: [ExternalChange.of(true)],
    });
  };

  const sendPendingOp = (fileId) => {
    const st = getCollabState(fileId);
    if (!st || !st.pending || st.inFlight) return;
    if (!socketRef.current?.connected || !socketProjectId) return;

    st.inFlight = true;
    if (!st.opId) st.opId = makeOpId();

    // The selection already includes the edits waiting in `buffer`; send it as of `pending`.
    const selection = fileId === currentFileIdRef.current ? editorViewRef.current?.state.selection.main : null;
    const asOfPending = (pos) => (st.buffer ? st.buffer.invertedDesc.mapPos(pos) : pos);
    socketRef.current.emit("file_op", {
      projectId: socketProjectId,
      fileId,
      baseRev: st.rev,
      opId: st.opId,
      changeset: st.pending.toJSON(),
      cursor: selection ? { from: asOfPending(selection.from), to: asOfPending(selection.to), fileId } : null,
    });
  };

  const applyIncomingOp = (data) => {
    const fileId = data?.fileId;
    const newRev = data?.rev;
    const changesetJson = data?.changeset;
    if (!fileId || typeof newRev !== "number" || !Array.isArray(changesetJson)) return;

    const st = getCollabState(fileId);
    if (!st) return;
    if (newRev !== st.rev + 1) {
      // We missed ops or reconnected—request a catch-up batch from our last known revision.
      socketRef.current?.emit("sync_file", { projectId: socketProjectId, fileId, fromRev: st.rev });
      return;
    }
    if (st.pending && st.opId && data?.opId === st.opId) {
      // Our own in-flight op, replayed during a catch-up (its ack was lost to a
      // disconnect). It is already in the document: treat it as acknowledged.
      st.rev = newRev;
      st.baseDoc = st.baseDoc && st.pending.apply(st.baseDoc);
      st.pending = st.buffer;
      st.buffer = null;
      st.inFlight = false;
      st.opId = st.pending ? makeOpId() : null;
      notifyIfIdle(fileId);
      return;
    }

    let remote;
    try {
      remote = ChangeSet.fromJSON(changesetJson);
    } catch {
      socketRef.current?.emit("sync_file", { projectId: socketProjectId, fileId });
      return;
    }

    let toApply = remote;
    if (st.pending) {
      st.baseDoc = st.baseDoc && remote.apply(st.baseDoc);
      const pending = st.pending;
      const remoteAfterPending = remote.map(pending);
      st.pending = pending.map(remote, true);
      toApply = remoteAfterPending;

      if (st.buffer) {
        const buffer = st.buffer;
        const remoteAfterBuffer = remoteAfterPending.map(buffer);
        st.buffer = buffer.map(remoteAfterPending, true);
        toApply = remoteAfterBuffer;
      }
    }

    st.rev = newRev;
    if (typeof data?.userId === "number" && data.userId !== user?.id) {
      const actorName = workspace.resolveUserName(data.userId);
      const fileName = workspace.resolveFileName(fileId);
      const magnitude = parseChangeMagnitude(changesetJson);
      const deltaLabel =
        magnitude.inserted || magnitude.deleted
          ? ` (+${magnitude.inserted}/-${magnitude.deleted} chars)`
          : "";
      workspace.pushActivity({
        kind: "edit",
        text: `${actorName} edited ${fileName}${deltaLabel}`,
        fileId,
        userId: data.userId,
        countable: true,
      });
    }

    if (editorViewRef.current && fileId === currentFileIdRef.current) {
      applyRemoteChangeSet(toApply);

      if (data?.cursor && typeof data?.userId === "number") {
        // The cursor is in the server's text; ours also holds edits it hasn't seen yet.
        const toLocal = (pos) => {
          const afterPending = st.pending ? st.pending.mapPos(pos) : pos;
          return st.buffer ? st.buffer.mapPos(afterPending) : afterPending;
        };
        workspace.applyIncomingCursor(data.userId, {
          from: toLocal(data.cursor.from),
          to: toLocal(data.cursor.to),
          fileId: typeof data.cursor.fileId === "number" ? data.cursor.fileId : fileId,
        });
      }
      return;
    }

    // File not currently open: keep its stored content in sync for when it is opened.
    setFiles((prev) =>
      prev.map((f) => {
        if (f.id !== fileId) return f;
        const next = applyChangeSetToString(f.content || "", toApply.toJSON());
        return next == null ? f : { ...f, content: next };
      })
    );
  };

  // Resolves once every edit to the file is acknowledged (e.g. before a run).
  const flushEdits = (fileId, timeoutMs = 2000) => {
    const st = getCollabState(fileId);
    if (!st) return Promise.resolve({ ok: true });

    if (st.pending && !st.inFlight) sendPendingOp(fileId);
    if (isIdle(st)) return Promise.resolve({ ok: true });

    return new Promise((resolve) => {
      const key = Number(fileId);
      const waiters = idleWaitersRef.current.get(key) || new Set();
      const done = () => {
        window.clearTimeout(timer);
        resolve({ ok: true });
      };
      const timer = window.setTimeout(() => {
        waiters.delete(done);
        resolve({ ok: false, reason: "timeout" });
      }, timeoutMs);
      waiters.add(done);
      idleWaitersRef.current.set(key, waiters);
    });
  };

  const flushAllEdits = async () => {
    const failures = [];

    for (const file of files) {
      try {
        const result = await flushEdits(file.id);
        if (result?.ok === false) {
          failures.push({
            fileName: file.name || "Untitled file",
            reason: result.reason || "unknown error",
          });
        }
      } catch (error) {
        failures.push({
          fileName: file.name || "Untitled file",
          reason: error instanceof Error && error.message ? error.message : "unknown error",
        });
      }
    }

    if (failures.length > 0) {
      const details = failures.map(({ fileName, reason }) => `${fileName} (${reason})`).join(", ");
      throw new Error(`Failed to flush pending edits before continuing: ${details}`);
    }
  };

  const resyncPendingFiles = () => {
    // Ops in flight when the connection dropped may or may not have landed.
    // Catch up from our last known revision; a replay of our own op acks it.
    Object.entries(collabRef.current).forEach(([fileId, st]) => {
      if (!st.pending && !st.buffer) return;
      st.inFlight = false;
      socket.emit("sync_file", { projectId: socketProjectId, fileId: Number(fileId), fromRev: st.rev });
    });
  };

  const handleAck = (data) => {
    const fileId = data?.fileId;
    const opId = data?.opId;
    const rev = data?.rev;
    if (!fileId || typeof rev !== "number" || !opId) return;
    const st = getCollabState(fileId);
    if (!st || st.opId !== opId) return;

    st.rev = rev;
    st.baseDoc = st.baseDoc && st.pending?.apply(st.baseDoc);
    st.pending = null;
    st.opId = null;
    st.inFlight = false;

    if (st.buffer) {
      st.pending = st.buffer;
      st.buffer = null;
      st.opId = makeOpId();
      sendPendingOp(fileId);
    }
    notifyIfIdle(fileId);
  };

  const handleReject = (data) => {
    const fileId = data?.fileId;
    const opId = data?.opId;
    if (!fileId || !opId) return;
    const st = getCollabState(fileId);
    if (!st || st.opId !== opId) return;
    st.inFlight = false;

    const ops = data?.ops;
    if (Array.isArray(ops) && ops.length) {
      ops.forEach((op) => applyIncomingOp({ ...op, fileId }));
    } else {
      socketRef.current?.emit("sync_file", { projectId: socketProjectId, fileId, fromRev: st.rev });
    }
    sendPendingOp(fileId);
  };

  const handleFileOps = (data) => {
    const fileId = data?.fileId;
    const ops = data?.ops;
    if (!fileId || !Array.isArray(ops)) return;
    ops.forEach((op) => applyIncomingOp({ ...op, fileId }));
    sendPendingOp(fileId);
  };

  const handleFileSync = (data) => {
    const fileId = data?.fileId;
    const content = typeof data?.content === "string" ? data.content : "";
    const rev = typeof data?.rev === "number" ? data.rev : 0;
    if (!fileId) return;

    const view = editorViewRef.current;
    const isOpen = Boolean(view) && fileId === currentFileIdRef.current;
    const st = getCollabState(fileId);
    const local = st?.pending ? (st.buffer ? st.pending.compose(st.buffer) : st.pending) : null;
    const base = st?.baseDoc;
    const serverDoc = Text.of(content.split("\n"));
    if (st) {
      st.rev = rev;
      st.pending = null;
      st.buffer = null;
      st.baseDoc = null;
      st.inFlight = false;
      st.opId = null;
    }

    if (local && base && local.length === base.length) {
      // Unsent local edits: transform them over what changed on the server
      // since our last confirmed text, so neither side's edits are lost.
      const { remoteOverLocal, localOverRemote } = rebaseLocalChanges(base, local, content);
      let mergedText;
      if (isOpen) {
        view.dispatch({ changes: remoteOverLocal, annotations: [ExternalChange.of(true)] });
        mergedText = view.state.doc.toString();
      } else {
        mergedText = remoteOverLocal.apply(local.apply(base)).toString();
      }
      if (!localOverRemote.empty) {
        st.pending = localOverRemote;
        st.baseDoc = serverDoc;
        st.opId = makeOpId();
        sendPendingOp(fileId);
      }
      setFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, content: mergedText } : f)));
      notifyIfIdle(fileId);
      return;
    }

    if (isOpen) {
      view.dispatch({
        changes: minimalReplacement(view.state.doc.toString(), content),
        annotations: [ExternalChange.of(true)],
      });
    }
    setFiles((prev) => prev.map((f) => (f.id === fileId ? { ...f, content } : f)));
    notifyIfIdle(fileId);
  };

  useSocketEvents(socket, {
    file_op: updatingSaveState(applyIncomingOp),
    op_ack: updatingSaveState(handleAck),
    op_reject: updatingSaveState(handleReject),
    file_ops: updatingSaveState(handleFileOps),
    file_sync: updatingSaveState(handleFileSync),
  });

  editorUpdateHandlerRef.current = (vu) => {
    if (vu.docChanged) {
      workspace.mapRemoteCursors(vu.changes);
      const isExternal = vu.transactions.some((tr) => tr.annotation(ExternalChange) === true);
      if (!isExternal && currentFile && canEdit) {
        const st = getCollabState(currentFile.id);
        if (st) {
          if (st.pending) {
            st.buffer = st.buffer ? st.buffer.compose(vu.changes) : vu.changes;
          } else {
            st.pending = vu.changes;
            st.baseDoc = vu.startState.doc;
            st.opId = makeOpId();
            st.inFlight = false;
            sendPendingOp(currentFile.id);
          }
          refreshSaveState();
        }
      }

      return;
    }

    if (vu.selectionSet && currentFile && canEdit) {
      workspace.emitCursorPresence(currentFile.id);
    }
  };

  return {
    hasUnsavedEdits,
    getCollabState,
    flushEdits,
    flushAllEdits,
    resyncPendingFiles,
    handleEditorUpdate,
  };
}
