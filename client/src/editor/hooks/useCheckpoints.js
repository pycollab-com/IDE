import { useEffect, useMemo, useRef, useState } from "react";
import api from "../../api";
import { useSocketEvents } from "./useSocketEvents";
import { confirmDialog } from "../../ui/dialogs";
import { extractErrorDetail } from "../../utils/apiErrors";

const checkpointArchiveFileName = (projectName, snapshotName) => {
  const safeProjectName = (projectName || "project")
    .trim()
    .replace(/[^a-z0-9._-]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  const safeSnapshotName = (snapshotName || "checkpoint")
    .trim()
    .replace(/[^a-z0-9._-]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  return `${safeProjectName || "project"}-${safeSnapshotName || "checkpoint"}.zip`;
};

const projectBundleFileName = (projectName) => {
  const safeProjectName = (projectName || "project")
    .trim()
    .replace(/[^a-z0-9._-]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  return `${safeProjectName || "project"}.zip`;
};

const downloadBlob = (blob, fileName) => {
  const downloadUrl = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(downloadUrl), 0);
};

export function useCheckpoints({
  socket,
  socketProjectId,
  projectApiId,
  project,
  canEdit,
  setError,
  flushAllEdits,
  workspace,
  resetKey,
}) {
  const [snapshots, setSnapshots] = useState([]);
  const [snapshotDraft, setSnapshotDraft] = useState("");
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [restoringSnapshotId, setRestoringSnapshotId] = useState(null);
  const [exportingSnapshotId, setExportingSnapshotId] = useState(null);
  const [exportingProjectBundle, setExportingProjectBundle] = useState(false);
  const [openSnapshotMenuId, setOpenSnapshotMenuId] = useState(null);
  const [checkpointInspectorSnapshot, setCheckpointInspectorSnapshot] = useState(null);
  const [checkpointInspection, setCheckpointInspection] = useState(null);
  const [loadingCheckpointInspection, setLoadingCheckpointInspection] = useState(false);
  const [checkpointInspectionError, setCheckpointInspectionError] = useState("");
  const latestInspectRequestIdRef = useRef(0);

  useEffect(() => {
    setCheckpointInspectorSnapshot(null);
    setCheckpointInspection(null);
    setCheckpointInspectionError("");
    setLoadingCheckpointInspection(false);
  }, [resetKey]);

  const handleSnapshotCreated = (data) => {
    const snapshot = data?.snapshot;
    if (!snapshot || typeof snapshot.id !== "number") return;
    workspace.pushActivity({
      kind: "checkpoint",
      text: `${snapshot.created_by_name || "A teammate"} created checkpoint: ${snapshot.name}`,
      userId: snapshot.created_by_user_id,
    });
    setSnapshots((prev) => {
      const withoutExisting = prev.filter((item) => item.id !== snapshot.id);
      return [snapshot, ...withoutExisting];
    });
  };

  const handleSnapshotDeleted = (data) => {
    const snapshotId = data?.snapshotId;
    if (typeof snapshotId !== "number") return;
    workspace.pushActivity({
      kind: "checkpoint",
      text: "A checkpoint was deleted",
    });
    setSnapshots((prev) => prev.filter((item) => item.id !== snapshotId));
    setCheckpointInspectorSnapshot((prev) => (prev?.id === snapshotId ? null : prev));
    setCheckpointInspection((prev) => (prev?.snapshot?.id === snapshotId ? null : prev));
  };

  const handleSnapshotRestored = (data) => {
    const snapshot = data?.snapshot;
    if (!snapshot || typeof snapshot.id !== "number") return;
    const restoredByName = data?.restoredByName || "A teammate";
    const updatedFiles = typeof data?.updatedFiles === "number" ? data.updatedFiles : null;
    const restoredFileLabel =
      updatedFiles == null ? "files" : `${updatedFiles} file${updatedFiles === 1 ? "" : "s"}`;
    workspace.pushActivity({
      kind: "checkpoint",
      text:
        data?.restoreScope === "partial"
          ? `${restoredByName} restored ${restoredFileLabel} from checkpoint: ${snapshot.name}`
          : `${restoredByName} restored checkpoint: ${snapshot.name}${updatedFiles == null ? "" : ` (${restoredFileLabel})`}`,
      userId: data?.restoredByUserId,
    });
    setSnapshots((prev) => {
      const withoutExisting = prev.filter((item) => item.id !== snapshot.id);
      return [snapshot, ...withoutExisting];
    });
  };

  useSocketEvents(socket, {
    snapshot_created: handleSnapshotCreated,
    snapshot_deleted: handleSnapshotDeleted,
    snapshot_restored: handleSnapshotRestored,
  });

  useEffect(() => {
    if (openSnapshotMenuId == null) return;

    const handlePointerDown = (event) => {
      if (event.target instanceof Element && event.target.closest(".es-snapshot-actions")) {
        return;
      }
      setOpenSnapshotMenuId(null);
    };

    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setOpenSnapshotMenuId(null);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [openSnapshotMenuId]);

  const createSnapshot = async () => {
    if (!canEdit) return;
    if (!projectApiId) return;
    if (creatingSnapshot) return;
    setCreatingSnapshot(true);
    try {
      await flushAllEdits();
      const name = snapshotDraft.trim();
      const res = await api.post(`/projects/${projectApiId}/snapshots`, { name: name || undefined });
      if (res.data) {
        setSnapshots((prev) => {
          const withoutExisting = prev.filter((entry) => entry.id !== res.data.id);
          return [res.data, ...withoutExisting];
        });
      }
      setSnapshotDraft("");
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't create checkpoint."));
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const closeCheckpointInspector = (force = false) => {
    if (!force && restoringSnapshotId != null) return;
    latestInspectRequestIdRef.current += 1;
    setCheckpointInspectorSnapshot(null);
    setCheckpointInspection(null);
    setCheckpointInspectionError("");
    setLoadingCheckpointInspection(false);
  };

  const inspectSnapshot = async (snapshot) => {
    if (!projectApiId || !snapshot?.id) return;
    const requestId = latestInspectRequestIdRef.current + 1;
    latestInspectRequestIdRef.current = requestId;
    setOpenSnapshotMenuId(null);
    setCheckpointInspectorSnapshot(snapshot);
    setCheckpointInspection(null);
    setCheckpointInspectionError("");
    setLoadingCheckpointInspection(true);
    try {
      await flushAllEdits();
      if (requestId !== latestInspectRequestIdRef.current) return;
      const res = await api.get(`/projects/${projectApiId}/snapshots/${snapshot.id}/inspect`);
      if (requestId !== latestInspectRequestIdRef.current) return;
      setCheckpointInspection(res.data || null);
      if (res.data?.snapshot) {
        setCheckpointInspectorSnapshot(res.data.snapshot);
      }
    } catch (err) {
      if (requestId !== latestInspectRequestIdRef.current) return;
      setCheckpointInspectionError(extractErrorDetail(err, "Couldn't inspect checkpoint."));
    } finally {
      if (requestId !== latestInspectRequestIdRef.current) return;
      setLoadingCheckpointInspection(false);
    }
  };

  const restoreSnapshot = async (snapshot, options = {}) => {
    if (!canEdit || !snapshot?.id || restoringSnapshotId === snapshot.id) return;
    if (!projectApiId) return;
    setRestoringSnapshotId(snapshot.id);
    try {
      await flushAllEdits();
      const fileNames = Array.isArray(options.fileNames) ? options.fileNames.filter(Boolean) : [];
      const isPartialRestore = fileNames.length > 0;
      const payload = isPartialRestore
        ? {
            file_names: fileNames,
            allow_added_file_deletions: Boolean(options.allowAddedFileDeletions),
            create_safety_snapshot: false,
          }
        : {
            create_safety_snapshot: true,
            safety_snapshot_name: `Before restoring checkpoint: ${snapshot.name}`,
          };
      await api.post(`/projects/${projectApiId}/snapshots/${snapshot.id}/restore`, payload);
      closeCheckpointInspector(true);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't restore checkpoint."));
    } finally {
      setRestoringSnapshotId(null);
    }
  };

  const restoreSelectedSnapshotFiles = async (snapshot, fileNames, options = {}) => {
    if (!Array.isArray(fileNames) || fileNames.length === 0) return;
    await restoreSnapshot(snapshot, {
      fileNames,
      allowAddedFileDeletions: Boolean(options.allowAddedFileDeletions),
    });
  };

  const refreshCheckpointInspector = async () => {
    if (!checkpointInspectorSnapshot?.id) return;
    await inspectSnapshot(checkpointInspectorSnapshot);
  };

  const removeSnapshot = async (snapshotId) => {
    if (!canEdit || !snapshotId) return;
    if (!projectApiId) return;
    const confirmed = await confirmDialog({
      title: "Delete this checkpoint?",
      message: "You won't be able to restore files from it any more.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!confirmed) return;
    setOpenSnapshotMenuId(null);
    try {
      await api.delete(`/projects/${projectApiId}/snapshots/${snapshotId}`);
      setSnapshots((prev) => prev.filter((entry) => entry.id !== snapshotId));
      if (checkpointInspectorSnapshot?.id === snapshotId) {
        closeCheckpointInspector();
      }
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't delete checkpoint."));
    }
  };

  const exportSnapshot = async (snapshot) => {
    if (!projectApiId || !snapshot?.id || exportingSnapshotId === snapshot.id) return;
    setOpenSnapshotMenuId(null);
    setExportingSnapshotId(snapshot.id);
    try {
      const res = await api.get(`/projects/${projectApiId}/snapshots/${snapshot.id}/export`, {
        responseType: "blob",
      });
      downloadBlob(res.data, checkpointArchiveFileName(project?.name, snapshot.name));
    } catch (err) {
      let message = "Couldn't download the checkpoint.";
      if (err.response?.data instanceof Blob) {
        try {
          const payload = JSON.parse(await err.response.data.text());
          message = payload?.detail || message;
        } catch {
          // Fall back to the generic message when the error body is not JSON.
        }
      } else {
        message = err.response?.data?.detail || message;
      }
      setError(message);
    } finally {
      setExportingSnapshotId(null);
    }
  };

  const exportProjectBundle = async () => {
    if (!projectApiId || exportingProjectBundle) return;
    setExportingProjectBundle(true);
    try {
      const res = await api.get(`/projects/${projectApiId}/export`, {
        responseType: "blob",
      });
      downloadBlob(res.data, projectBundleFileName(project?.name));
    } catch (err) {
      let message = "Couldn't download the project.";
      if (err.response?.data instanceof Blob) {
        try {
          const payload = JSON.parse(await err.response.data.text());
          message = payload?.detail || message;
        } catch {
          // Fall back to the generic message when the error body is not JSON.
        }
      } else {
        message = err.response?.data?.detail || message;
      }
      setError(message);
    } finally {
      setExportingProjectBundle(false);
    }
  };

  const sortedSnapshots = useMemo(
    () =>
      [...snapshots].sort((a, b) => {
        const aTime = new Date(a.created_at || 0).getTime();
        const bTime = new Date(b.created_at || 0).getTime();
        return bTime - aTime;
      }),
    [snapshots]
  );

  return {
    setSnapshots,
    sortedSnapshots,
    snapshotDraft,
    setSnapshotDraft,
    creatingSnapshot,
    restoringSnapshotId,
    exportingSnapshotId,
    exportingProjectBundle,
    openSnapshotMenuId,
    setOpenSnapshotMenuId,
    checkpointInspectorSnapshot,
    checkpointInspection,
    loadingCheckpointInspection,
    checkpointInspectionError,
    createSnapshot,
    closeCheckpointInspector,
    inspectSnapshot,
    restoreSnapshot,
    restoreSelectedSnapshotFiles,
    refreshCheckpointInspector,
    removeSnapshot,
    exportSnapshot,
    exportProjectBundle,
  };
}
