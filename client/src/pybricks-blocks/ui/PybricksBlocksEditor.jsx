import { useEffect, useMemo, useRef, useState } from "react";
import {
  acknowledgePybricksBlockOperation,
  classifyPybricksBlockOperationSnapshot,
  createPybricksBlockOperation,
  enqueuePybricksBlockOperation,
  ensurePybricksBlockOperationAttempt,
} from "../pybricksBlockCollaboration";
import "./PybricksBlocksEditor.css";

const HOST_SOURCE = "pycollab-pybricks-host";
const PARENT_SOURCE = "pycollab-pybricks-parent";
const HOST_URL = "/pybricks-blocks-host.html";

const makeOpId = () => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
};

export default function PybricksBlocksEditor({
  blockDocument,
  socket,
  socketProjectId,
  canEdit,
  presence,
  currentUserId,
  currentSocketId,
  onWorkspaceJsonChange,
  onGeneratedCodeChange,
  onToggleGeneratedCodeRequest,
  showGeneratedCode = false,
}) {
  const iframeRef = useRef(null);
  const hostReadyRef = useRef(false);
  const currentWorkspaceJsonRef = useRef(blockDocument?.workspace_json || "");
  const currentDocumentIdRef = useRef(blockDocument?.id || null);
  const collabRef = useRef({
    epoch: blockDocument?.epoch || null,
    rev: typeof blockDocument?.rev === "number" ? blockDocument.rev : 0,
    workspaceHash: blockDocument?.workspace_hash || null,
    pending: null,
    buffer: null,
    inFlight: false,
    syncing: false,
    catchUpAfterRetry: false,
  });
  const conflictRef = useRef(null);
  const [generatedCode, setGeneratedCode] = useState("");
  const [collaborationConflict, setCollaborationConflict] = useState(false);

  const remoteBlockPresence = useMemo(
    () =>
      (presence || [])
        .map((person) => ({ ...person, block_presence: person?.block_presence || null }))
        .filter(
          (person) =>
            (person.sid ? person.sid !== currentSocketId : person.user_id !== currentUserId) &&
            person.block_presence &&
            person.block_presence.documentId === blockDocument?.id,
        ),
    [blockDocument?.id, currentSocketId, currentUserId, presence],
  );

  const postToHost = (type, payload = {}) => {
    iframeRef.current?.contentWindow?.postMessage(
      { source: PARENT_SOURCE, type, payload },
      window.location.origin,
    );
  };

  useEffect(() => {
    currentDocumentIdRef.current = blockDocument?.id || null;
    currentWorkspaceJsonRef.current = blockDocument?.workspace_json || "";
    collabRef.current.epoch = blockDocument?.epoch || null;
    collabRef.current.rev = typeof blockDocument?.rev === "number" ? blockDocument.rev : 0;
    collabRef.current.workspaceHash = blockDocument?.workspace_hash || null;
    collabRef.current.pending = null;
    collabRef.current.buffer = null;
    collabRef.current.inFlight = false;
    collabRef.current.syncing = false;
    conflictRef.current = null;
    setCollaborationConflict(false);
  }, [blockDocument?.id]);

  useEffect(() => {
    const handleMessage = (event) => {
      if (event.origin !== window.location.origin) return;
      const message = event.data;
      if (!message || message.source !== HOST_SOURCE) return;

      if (message.type === "ready") {
        hostReadyRef.current = true;
        if (blockDocument?.id) {
          postToHost("pybricks:init", {
            documentId: blockDocument.id,
            workspaceJson: blockDocument.workspace_json,
            readOnly: !canEdit,
          });
        }
        return;
      }

      const payload = message.payload || {};
      if (payload.documentId !== currentDocumentIdRef.current) return;

      if (message.type === "workspace-update") {
        const workspaceJson = typeof payload.workspaceJson === "string" ? payload.workspaceJson : "";
        const nextCode = payload.generatedCode || "";
        setGeneratedCode(nextCode);
        onGeneratedCodeChange?.(nextCode);
        // Init and remote updates echo a workspace we handed the host and already
        // recorded, and the first one after a load leaves out upstream's `info`
        // field. Taking them as the current JSON made the next unchanged save look
        // like an edit, so everyone opening the file at once conflicted.
        if (payload.source !== "local" || workspaceJson === currentWorkspaceJsonRef.current) return;
        currentWorkspaceJsonRef.current = workspaceJson;
        onWorkspaceJsonChange?.(payload.documentId, workspaceJson);

        if (!canEdit || !socketProjectId) {
          return;
        }

        const st = collabRef.current;
        if (conflictRef.current) {
          conflictRef.current.localWorkspaceJson = workspaceJson;
          return;
        }
        const nextPending = createPybricksBlockOperation({ opId: makeOpId(), workspaceJson });
        const queuePosition = enqueuePybricksBlockOperation(st, nextPending);
        if (
          queuePosition === "pending"
          && socket?.connected
          && !st.syncing
        ) {
          socket.emit(
            "blocks_op",
            ensurePybricksBlockOperationAttempt(st.pending, {
              projectId: socketProjectId,
              documentId: payload.documentId,
              revision: st.rev,
              epoch: st.epoch,
              workspaceHash: st.workspaceHash,
            }),
          );
          st.inFlight = true;
        }
        return;
      }

      if (message.type === "local-presence") {
        if (!socket?.connected || !socketProjectId) return;
        socket.emit("blocks_presence", {
          projectId: socketProjectId,
          presence: payload.presence
            ? {
                ...payload.presence,
                documentId: payload.documentId,
              }
            : null,
        });
        return;
      }

      if (message.type === "toggle-code") {
        onToggleGeneratedCodeRequest?.();
        return;
      }

      if (message.type === "help" && payload.docsPath) {
        const docsTarget = payload.docsPath.startsWith("http")
          ? payload.docsPath
          : `https://beta.pybricks.com/static/docs/v2.20.0/${payload.docsPath}`;
        window.open(docsTarget, "_blank", "noopener,noreferrer");
      }
    };

    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [
    blockDocument?.id,
    blockDocument?.workspace_json,
    canEdit,
    onGeneratedCodeChange,
    onToggleGeneratedCodeRequest,
    onWorkspaceJsonChange,
    socket,
    socketProjectId,
  ]);

  useEffect(() => {
    if (!hostReadyRef.current || !blockDocument?.id) return;
    postToHost("pybricks:init", {
      documentId: blockDocument.id,
      workspaceJson: blockDocument.workspace_json,
      readOnly: !canEdit,
    });
  }, [blockDocument?.id, canEdit]);

  useEffect(() => {
    if (!hostReadyRef.current || !blockDocument?.id) return;
    const nextWorkspaceJson = blockDocument.workspace_json || "";
    if (currentWorkspaceJsonRef.current === nextWorkspaceJson) return;
    if (collabRef.current.pending || collabRef.current.buffer) {
      conflictRef.current = {
        canonicalWorkspaceJson: nextWorkspaceJson,
        localWorkspaceJson: currentWorkspaceJsonRef.current,
        metadata: blockDocument,
      };
      collabRef.current.inFlight = false;
      collabRef.current.syncing = true;
      setCollaborationConflict(true);
      return;
    }
    currentWorkspaceJsonRef.current = nextWorkspaceJson;
    postToHost("pybricks:apply-snapshot", {
      documentId: blockDocument.id,
      workspaceJson: nextWorkspaceJson,
      source: "remote",
    });
  }, [blockDocument?.id, blockDocument?.workspace_json]);

  useEffect(() => {
    if (!hostReadyRef.current || !blockDocument?.id) return;
    postToHost("pybricks:remote-presence", {
      documentId: blockDocument.id,
      presence: remoteBlockPresence,
    });
  }, [blockDocument?.id, remoteBlockPresence]);

  useEffect(() => {
    if (!blockDocument?.id) return undefined;

    const sendPending = () => {
      const st = collabRef.current;
      if (
        !st.pending ||
        st.inFlight ||
        st.syncing ||
        !socket?.connected ||
        !socketProjectId
      ) {
        return;
      }
      socket.emit(
        "blocks_op",
        ensurePybricksBlockOperationAttempt(st.pending, {
          projectId: socketProjectId,
          documentId: blockDocument.id,
          revision: st.rev,
          epoch: st.epoch,
          workspaceHash: st.workspaceHash,
        }),
      );
      st.inFlight = true;
    };

    const requestSync = (fromRev = collabRef.current.rev) => {
      const st = collabRef.current;
      st.syncing = true;
      if (!socket?.connected || !socketProjectId) return;
      socket.emit("blocks_sync_request", {
        projectId: socketProjectId,
        documentId: blockDocument.id,
        fromRev,
        ...(st.epoch ? { epoch: st.epoch } : {}),
        ...(st.workspaceHash ? { workspaceHash: st.workspaceHash } : {}),
      });
    };

    const applyServerMetadata = (data, { allowEpochChange = false } = {}) => {
      const st = collabRef.current;
      const epoch = typeof data?.epoch === "string" && data.epoch ? data.epoch : null;
      if (epoch && (!st.epoch || allowEpochChange || epoch === st.epoch)) {
        st.epoch = epoch;
      }
      if (typeof data?.workspaceHash === "string" && data.workspaceHash) {
        st.workspaceHash = data.workspaceHash;
      }
    };

    const hasServerEpochMismatch = (data) => {
      const epoch = typeof data?.epoch === "string" && data.epoch ? data.epoch : null;
      return Boolean(epoch && collabRef.current.epoch && epoch !== collabRef.current.epoch);
    };

    const applySnapshot = (workspaceJson, rev, metadata = {}) => {
      currentWorkspaceJsonRef.current = workspaceJson;
      onWorkspaceJsonChange?.(blockDocument.id, workspaceJson);
      postToHost("pybricks:apply-snapshot", {
        documentId: blockDocument.id,
        workspaceJson,
        source: "remote",
      });
      collabRef.current.rev = typeof rev === "number" ? rev : collabRef.current.rev;
      applyServerMetadata(metadata, { allowEpochChange: true });
      collabRef.current.inFlight = false;
    };

    const completePending = (data) => {
      const st = collabRef.current;
      if (!st.pending || data?.opId !== st.pending.opId) return false;
      st.rev = typeof data.rev === "number" ? data.rev : st.rev;
      applyServerMetadata(data);
      const catchUpAfterRetry = st.catchUpAfterRetry;
      acknowledgePybricksBlockOperation(st, data.opId);
      if (catchUpAfterRetry) {
        st.catchUpAfterRetry = false;
        requestSync(st.rev);
      } else {
        sendPending();
      }
      return true;
    };

    const handleAck = (data) => {
      if (data?.documentId !== blockDocument.id || !collabRef.current.pending) return;
      if (hasServerEpochMismatch(data)) {
        collabRef.current.inFlight = false;
        collabRef.current.syncing = true;
        collabRef.current.catchUpAfterRetry = false;
        if (collabRef.current.pending) {
          collabRef.current.pending.attemptPayload = null;
        }
        requestSync(collabRef.current.rev);
        return;
      }
      completePending(data);
    };

    const handleReject = (data) => {
      const st = collabRef.current;
      if (data?.documentId !== blockDocument.id || data?.opId !== st.pending?.opId) return;
      st.inFlight = false;
      st.syncing = true;
      st.catchUpAfterRetry = false;
      if (st.pending) st.pending.attemptPayload = null;
      requestSync(st.rev);
    };

    const handleSnapshot = (data) => {
      if (data?.documentId !== blockDocument.id || typeof data?.workspaceJson !== "string") return;
      const st = collabRef.current;
      const epochChanged = hasServerEpochMismatch(data);
      if (!epochChanged && typeof data.rev === "number" && data.rev < st.rev) return;
      const snapshotResolution = classifyPybricksBlockOperationSnapshot(
        st.pending,
        data.opId,
      );
      if (snapshotResolution === "retry") {
        st.inFlight = false;
        st.syncing = false;
        st.catchUpAfterRetry = true;
        sendPending();
        return;
      }
      if (snapshotResolution === "reject") {
        st.pending.attemptPayload = null;
        st.catchUpAfterRetry = false;
      }
      if (st.pending || st.buffer) {
        conflictRef.current = {
          canonicalWorkspaceJson: data.workspaceJson,
          localWorkspaceJson: currentWorkspaceJsonRef.current,
          metadata: data,
        };
        st.inFlight = false;
        st.syncing = true;
        setCollaborationConflict(true);
        return;
      }
      applySnapshot(data.workspaceJson, data.rev, data);
      st.syncing = false;
      sendPending();
    };

    const handleIncomingOp = (data) => {
      if (data?.documentId !== blockDocument.id || typeof data?.rev !== "number") return false;
      const st = collabRef.current;
      if (hasServerEpochMismatch(data)) {
        requestSync(st.rev);
        return true;
      }
      if (data.rev <= st.rev) return false;
      if (data.rev !== st.rev + 1) {
        requestSync(st.rev);
        return true;
      }
      if (
        st.workspaceHash &&
        typeof data?.baseHash === "string" &&
        data.baseHash &&
        data.baseHash !== st.workspaceHash
      ) {
        requestSync(st.rev);
        return true;
      }
      if (data.opId === st.pending?.opId) {
        completePending(data);
        return false;
      }
      if (typeof data.workspaceJson === "string") {
        if (st.pending || st.buffer) {
          conflictRef.current = {
            canonicalWorkspaceJson: data.workspaceJson,
            localWorkspaceJson: currentWorkspaceJsonRef.current,
            metadata: data,
          };
          st.inFlight = false;
          st.syncing = true;
          setCollaborationConflict(true);
          return true;
        }
        applySnapshot(data.workspaceJson, data.rev, data);
      } else {
        st.rev = data.rev;
        applyServerMetadata(data);
      }
      return false;
    };

    const handleIncomingOps = (data) => {
      if (data?.documentId !== blockDocument.id || !Array.isArray(data?.ops)) return;
      if (hasServerEpochMismatch(data)) {
        collabRef.current.syncing = true;
        requestSync(collabRef.current.rev);
        return;
      }
      for (const op of data.ops) {
        if (handleIncomingOp(op)) return;
      }
      if (typeof data.rev === "number" && data.rev !== collabRef.current.rev) {
        requestSync(collabRef.current.rev);
        return;
      }
      applyServerMetadata(data);
      collabRef.current.syncing = false;
      sendPending();
    };

    const handleConnect = () => {
      const st = collabRef.current;
      st.inFlight = false;
      if (st.pending?.attemptPayload) {
        st.catchUpAfterRetry = true;
        st.syncing = false;
        sendPending();
      } else {
        st.catchUpAfterRetry = false;
        requestSync(st.rev);
      }
    };

    const handleDisconnect = () => {
      collabRef.current.inFlight = false;
      collabRef.current.syncing = true;
      collabRef.current.catchUpAfterRetry = false;
    };

    socket?.on("blocks_op_ack", handleAck);
    socket?.on("blocks_op_reject", handleReject);
    socket?.on("blocks_snapshot", handleSnapshot);
    socket?.on("blocks_op", handleIncomingOp);
    socket?.on("blocks_ops", handleIncomingOps);
    socket?.on("connect", handleConnect);
    socket?.on("disconnect", handleDisconnect);
    if (socket?.connected) handleConnect();

    return () => {
      socket?.off("blocks_op_ack", handleAck);
      socket?.off("blocks_op_reject", handleReject);
      socket?.off("blocks_snapshot", handleSnapshot);
      socket?.off("blocks_op", handleIncomingOp);
      socket?.off("blocks_ops", handleIncomingOps);
      socket?.off("connect", handleConnect);
      socket?.off("disconnect", handleDisconnect);
    };
  }, [blockDocument?.id, canEdit, onWorkspaceJsonChange, socket, socketProjectId]);

  const downloadConflictLocalCopy = () => {
    const conflict = conflictRef.current;
    if (!conflict) return;
    const blob = new Blob([conflict.localWorkspaceJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pycollab-pybricks-local-${blockDocument?.id || "workspace"}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const useSharedWorkspaceAfterConflict = () => {
    const conflict = conflictRef.current;
    if (!conflict || !blockDocument?.id) return;
    const st = collabRef.current;
    currentWorkspaceJsonRef.current = conflict.canonicalWorkspaceJson;
    onWorkspaceJsonChange?.(blockDocument.id, conflict.canonicalWorkspaceJson);
    postToHost("pybricks:apply-snapshot", {
      documentId: blockDocument.id,
      workspaceJson: conflict.canonicalWorkspaceJson,
      source: "remote",
    });
    st.rev = typeof conflict.metadata?.rev === "number" ? conflict.metadata.rev : st.rev;
    if (typeof conflict.metadata?.epoch === "string" && conflict.metadata.epoch) {
      st.epoch = conflict.metadata.epoch;
    }
    if (
      typeof conflict.metadata?.workspaceHash === "string" &&
      conflict.metadata.workspaceHash
    ) {
      st.workspaceHash = conflict.metadata.workspaceHash;
    }
    st.pending = null;
    st.buffer = null;
    st.inFlight = false;
    st.syncing = true;
    st.catchUpAfterRetry = false;
    conflictRef.current = null;
    setCollaborationConflict(false);
    if (socket?.connected && socketProjectId) {
      socket.emit("blocks_sync_request", {
        projectId: socketProjectId,
        documentId: blockDocument.id,
        fromRev: st.rev,
        ...(st.epoch ? { epoch: st.epoch } : {}),
        ...(st.workspaceHash ? { workspaceHash: st.workspaceHash } : {}),
      });
    } else {
      st.syncing = false;
    }
  };

  useEffect(() => {
    const handleResize = () => {
      if (!hostReadyRef.current || !blockDocument?.id) return;
      postToHost("pybricks:resize", { documentId: blockDocument.id });
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [blockDocument?.id]);

  return (
    <div className={`pybricks-blocks-shell ${showGeneratedCode ? "with-preview" : ""}`}>
      <div className="pybricks-blocks-stage">
        {collaborationConflict && (
          <div className="pybricks-collaboration-conflict" role="alert">
            <div>
              <strong>The shared workspace changed while local edits were pending.</strong>
              <span>Download your local copy before returning to the shared workspace.</span>
            </div>
            <div className="pybricks-collaboration-conflict-actions">
              <button type="button" onClick={downloadConflictLocalCopy}>
                Download local copy
              </button>
              <button type="button" onClick={useSharedWorkspaceAfterConflict}>
                Use shared workspace
              </button>
            </div>
          </div>
        )}
        <iframe
          ref={iframeRef}
          className="pybricks-blocks-canvas"
          src={HOST_URL}
          title="Pybricks blocks editor"
        />
      </div>
      {showGeneratedCode && (
        <aside className="pybricks-generated-preview">
          <div className="pybricks-generated-preview-header">Generated main.py</div>
          <pre>{generatedCode}</pre>
        </aside>
      )}
    </div>
  );
}
