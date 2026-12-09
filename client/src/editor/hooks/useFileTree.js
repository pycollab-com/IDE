import { useEffect, useMemo, useRef, useState } from "react";
import api from "../../api";
import { extractErrorDetail } from "../../utils/apiErrors";
import { confirmDialog, promptDialog } from "../../ui/dialogs";
import {
  TREE_ROOT,
  buildEditorTree,
  normalizeTreePath,
  treeBaseName,
  treeParentPath,
  upsertById,
} from "../editorTree";

export function useFileTree({
  projectApiId,
  canEdit,
  isBlocksProject,
  isMobileViewport,
  setSidebarOpen,
  setTerminalOpen,
  running,
  files,
  folders,
  visibleBlockDocuments,
  setFiles,
  setFolders,
  setBlockDocuments,
  filesRef,
  blockDocumentsRef,
  currentFileId,
  currentBlockDocumentId,
  setCurrentFileId,
  setCurrentBlockDocumentId,
  setActiveEditorKind,
  setError,
  getCollabState,
  applyProjectTreeState,
  resetKey,
}) {
  const [fileSearch, setFileSearch] = useState("");
  const [createFileMenuOpen, setCreateFileMenuOpen] = useState(false);
  const [filesCollapsed, setFilesCollapsed] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState({});
  const [draggingTreeEntry, setDraggingTreeEntry] = useState(null);
  const [treeDropTarget, setTreeDropTarget] = useState(null);
  const draggingTreeEntryRef = useRef(null);
  const createFileMenuRef = useRef(null);

  useEffect(() => {
    setCreateFileMenuOpen(false);
    setExpandedFolders({});
    setDraggingTreeEntry(null);
    setTreeDropTarget(null);
  }, [resetKey]);

  useEffect(() => {
    if (!createFileMenuOpen) return undefined;
    const handlePointerDown = (event) => {
      if (createFileMenuRef.current?.contains(event.target)) return;
      setCreateFileMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [createFileMenuOpen]);

  const editorTree = useMemo(
    () => buildEditorTree({ files, folders, blockDocuments: visibleBlockDocuments, query: fileSearch }),
    [fileSearch, files, folders, visibleBlockDocuments]
  );
  const filteredEditorEntries = editorTree.root?.children || [];
  const treeEntriesByParent = editorTree.entriesByParent;
  const flattenedEditorEntries = useMemo(() => {
    const entries = [];
    const walk = (items) => {
      items.forEach((entry) => {
        if (entry.kind === "folder") {
          walk(entry.children || []);
          return;
        }
        entries.push(entry);
      });
    };
    walk(filteredEditorEntries);
    return entries;
  }, [filteredEditorEntries]);

  const openCreateFileMenu = () => {
    if (!canEdit) return;
    setSidebarOpen(true);
    setCreateFileMenuOpen((prev) => !prev);
  };

  const createFile = async (kind, parentPath = TREE_ROOT) => {
    if (!canEdit) return;
    if (!projectApiId) return;
    if (kind !== "text" && kind !== "blocks" && kind !== "folder") return;
    if (kind === "blocks" && !isBlocksProject) return;
    setCreateFileMenuOpen(false);
    const name = await promptDialog(
      kind === "blocks"
        ? { title: "New block file", label: "Name", confirmLabel: "Create" }
        : kind === "folder"
          ? { title: "New folder", label: "Name", confirmLabel: "Create" }
          : { title: "New Python file", label: "File name", placeholder: "utils.py", confirmLabel: "Create" },
    );
    if (!name) return;

    try {
      if (kind === "folder") {
        const res = await api.post(`/projects/${projectApiId}/folders`, { name, parent_path: parentPath || "" });
        setFolders((prev) => upsertById(prev, res.data));
        setExpandedFolders((prev) => ({ ...prev, [parentPath || TREE_ROOT]: true, [res.data.path]: true }));
        if (isMobileViewport) {
          setSidebarOpen(false);
        }
        return;
      }

      if (kind === "blocks") {
        const res = await api.post(`/projects/${projectApiId}/block-documents`, { name });
        setBlockDocuments((prev) => upsertById(prev, res.data));
        setActiveEditorKind("blocks");
        setCurrentBlockDocumentId(res.data.id);
        if (!running) {
          setTerminalOpen(false);
        }
        if (isMobileViewport) {
          setSidebarOpen(false);
        }
        return;
      }

      const res = await api.post(`/projects/${projectApiId}/files`, {
        name,
        folder_path: parentPath || "",
        content: "",
      });
      setFiles((prev) => upsertById(prev, res.data));
      const st = getCollabState(res.data.id);
      if (st) {
        st.rev = 0;
        st.pending = null;
        st.buffer = null;
        st.inFlight = false;
        st.opId = null;
      }
      setCurrentFileId(res.data.id);
      setActiveEditorKind("file");
      if (isMobileViewport) {
        setSidebarOpen(false);
      }
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't create that."));
    }
  };

  const deleteFile = async (fileId) => {
    if (!canEdit) return;
    if (!projectApiId) return;
    const fileName = filesRef.current.find((f) => f.id === fileId)?.name || "this file";
    const confirmed = await confirmDialog({
      title: `Delete ${treeBaseName(fileName)}?`,
      message: "This deletes it for everyone in the project. Checkpoints keep their copies.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.delete(`/projects/${projectApiId}/files/${fileId}`);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't delete that file."));
      return;
    }
    setFiles((prev) => {
      const filtered = prev.filter((f) => f.id !== fileId);
      if (currentFileId === fileId) {
        if (filtered[0]?.id) {
          setCurrentFileId(filtered[0].id);
          setActiveEditorKind("file");
        } else if (isBlocksProject && blockDocumentsRef.current.length) {
          setCurrentFileId(null);
          setCurrentBlockDocumentId(blockDocumentsRef.current[0].id);
          setActiveEditorKind("blocks");
        } else {
          setCurrentFileId(null);
        }
      }
      return filtered;
    });
  };

  const renameFile = async (file) => {
    if (!canEdit) return;
    if (!projectApiId) return;
    const currentName = treeBaseName(file.name);
    const name = await promptDialog({ title: "Rename file", label: "File name", defaultValue: currentName, confirmLabel: "Rename" });
    if (!name || name === currentName) return;
    try {
      const res = await api.patch(`/projects/${projectApiId}/files/${file.id}`, {
        name,
        folder_path: treeParentPath(file.name),
      });
      setFiles((prev) => upsertById(prev, res.data));
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't rename that file."));
    }
  };

  const renameFolder = async (folder) => {
    if (!canEdit) return;
    if (!projectApiId || !folder?.id) return;
    const currentName = treeBaseName(folder.path);
    const name = await promptDialog({ title: "Rename folder", label: "Folder name", defaultValue: currentName, confirmLabel: "Rename" });
    if (!name || name === currentName) return;
    try {
      const res = await api.patch(`/projects/${projectApiId}/folders/${folder.id}`, {
        name,
        parent_path: treeParentPath(folder.path),
      });
      setFolders((prev) => upsertById(prev, res.data));
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't rename that folder."));
    }
  };

  const deleteFolder = async (folder) => {
    if (!canEdit) return;
    if (!projectApiId || !folder?.id) return;
    const confirmed = await confirmDialog({
      title: `Delete ${treeBaseName(folder.path)}?`,
      message: "This deletes the folder and everything inside it, for everyone in the project.",
      confirmLabel: "Delete folder",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.delete(`/projects/${projectApiId}/folders/${folder.id}`);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't delete that folder."));
      return;
    }
    const prefix = `${folder.path}/`;
    setFolders((prev) => prev.filter((entry) => entry.id !== folder.id && !entry.path.startsWith(prefix)));
    setFiles((prev) => {
      const filtered = prev.filter((file) => !normalizeTreePath(file.name).startsWith(prefix));
      if (currentFileId && !filtered.some((file) => file.id === currentFileId)) {
        setCurrentFileId(filtered[0]?.id || null);
        if (filtered[0]?.id) setActiveEditorKind("file");
      }
      return filtered;
    });
  };

  const renameBlockDocument = async (document) => {
    if (!canEdit) return;
    if (!projectApiId) return;
    const name = await promptDialog({ title: "Rename block file", label: "Name", defaultValue: document.name, confirmLabel: "Rename" });
    if (!name || name === document.name) return;
    try {
      const res = await api.patch(`/projects/${projectApiId}/block-documents/${document.id}`, { name });
      setBlockDocuments((prev) => upsertById(prev, res.data));
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't rename that block file."));
    }
  };

  const deleteBlockDocument = async (documentId) => {
    if (!canEdit) return;
    if (!projectApiId) return;
    const documentName = blockDocumentsRef.current.find((entry) => entry.id === documentId)?.name || "this block file";
    const confirmed = await confirmDialog({
      title: `Delete ${documentName}?`,
      message: "This deletes it for everyone in the project.",
      confirmLabel: "Delete",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.delete(`/projects/${projectApiId}/block-documents/${documentId}`);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't delete that block file."));
      return;
    }
    setBlockDocuments((prev) => {
      const filtered = prev.filter((entry) => entry.id !== documentId);
      if (currentBlockDocumentId === documentId) {
        const nextBlockDocumentId = filtered[0]?.id || null;
        if (nextBlockDocumentId) {
          setCurrentBlockDocumentId(nextBlockDocumentId);
          setActiveEditorKind("blocks");
        } else if (filesRef.current.length) {
          setActiveEditorKind("file");
          setCurrentFileId(filesRef.current[0].id);
        } else {
          setCurrentBlockDocumentId(null);
          setActiveEditorKind("file");
        }
      }
      return filtered;
    });
  };

  const toggleFolderExpanded = (path) => {
    const normalized = normalizeTreePath(path);
    setExpandedFolders((prev) => ({ ...prev, [normalized]: !(prev[normalized] ?? true) }));
  };

  const isFolderExpanded = (path) => expandedFolders[normalizeTreePath(path)] ?? true;

  const handleTreeDragStart = (event, entry) => {
    if (!canEdit) return;
    if (entry.kind !== "file" && entry.kind !== "folder") return;
    if (entry.kind === "folder" && !entry.id) return;
    const payload = {
      kind: entry.kind,
      id: entry.id,
      path: entry.path || entry.fullName || entry.name,
      parentPath: entry.parentPath || TREE_ROOT,
    };
    draggingTreeEntryRef.current = payload;
    setDraggingTreeEntry(payload);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/json", JSON.stringify(payload));
  };

  const resolveTreeDropTarget = (event, entry) => {
    const activeDrag = draggingTreeEntryRef.current || draggingTreeEntry;
    if (!activeDrag) return null;
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = bounds.height > 0 ? (event.clientY - bounds.top) / bounds.height : 0.5;

    if (entry.kind === "folder") {
      if (ratio < 0.25) {
        return { mode: "before", parentPath: entry.parentPath || TREE_ROOT, targetKind: "folder", targetId: entry.id };
      }
      if (ratio > 0.75) {
        return { mode: "after", parentPath: entry.parentPath || TREE_ROOT, targetKind: "folder", targetId: entry.id };
      }
      return { mode: "inside", parentPath: entry.path, targetKind: "folder", targetId: entry.id };
    }

    if (entry.kind === "file") {
      return {
        mode: ratio < 0.5 ? "before" : "after",
        parentPath: entry.parentPath || TREE_ROOT,
        targetKind: "file",
        targetId: entry.id,
      };
    }

    return null;
  };

  const isInvalidFolderDrop = (targetParentPath) => {
    const activeDrag = draggingTreeEntryRef.current || draggingTreeEntry;
    if (!activeDrag || activeDrag.kind !== "folder") return false;
    const draggedPath = normalizeTreePath(activeDrag.path);
    const targetPath = normalizeTreePath(targetParentPath);
    return targetPath === draggedPath || targetPath.startsWith(`${draggedPath}/`);
  };

  const handleTreeDragOver = (event, entry) => {
    const activeDrag = draggingTreeEntryRef.current || draggingTreeEntry;
    if (!activeDrag) return;
    const target = resolveTreeDropTarget(event, entry);
    if (!target || isInvalidFolderDrop(target.parentPath)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setTreeDropTarget(target);
  };

  const handleTreeRootDragOver = (event) => {
    const activeDrag = draggingTreeEntryRef.current || draggingTreeEntry;
    if (!activeDrag || isInvalidFolderDrop(TREE_ROOT)) return;
    const item = event.target.closest?.(".es-file-tree-row");
    if (item) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setTreeDropTarget({ mode: "inside", parentPath: TREE_ROOT, targetKind: "root", targetId: null });
  };

  const sameTreeItem = (entry, item) => entry?.kind === item?.kind && entry?.id === item?.id;

  const handleTreeDrop = async (event) => {
    event.preventDefault();
    const activeDrag = draggingTreeEntryRef.current || draggingTreeEntry;
    if (!canEdit || !projectApiId || !activeDrag || !treeDropTarget) {
      draggingTreeEntryRef.current = null;
      setDraggingTreeEntry(null);
      setTreeDropTarget(null);
      return;
    }

    const targetParentPath = normalizeTreePath(treeDropTarget.parentPath);
    if (isInvalidFolderDrop(targetParentPath)) {
      draggingTreeEntryRef.current = null;
      setDraggingTreeEntry(null);
      setTreeDropTarget(null);
      return;
    }
    if (
      treeDropTarget.mode !== "inside" &&
      treeDropTarget.targetKind === activeDrag.kind &&
      treeDropTarget.targetId === activeDrag.id
    ) {
      draggingTreeEntryRef.current = null;
      setDraggingTreeEntry(null);
      setTreeDropTarget(null);
      return;
    }

    const currentSiblings = (treeEntriesByParent.get(targetParentPath || TREE_ROOT) || [])
      .filter((entry) => (entry.kind === "file" || (entry.kind === "folder" && entry.id)))
      .map((entry) => ({ kind: entry.kind, id: entry.id }));
    const draggedItem = { kind: activeDrag.kind, id: activeDrag.id };
    const nextSiblings = currentSiblings.filter((entry) => !sameTreeItem(entry, draggedItem));

    if (treeDropTarget.mode === "inside") {
      nextSiblings.push(draggedItem);
    } else {
      const targetIndex = nextSiblings.findIndex(
        (entry) => entry.kind === treeDropTarget.targetKind && entry.id === treeDropTarget.targetId
      );
      const insertIndex =
        targetIndex === -1 ? nextSiblings.length : treeDropTarget.mode === "before" ? targetIndex : targetIndex + 1;
      nextSiblings.splice(insertIndex, 0, draggedItem);
    }

    try {
      const res = await api.patch(`/projects/${projectApiId}/tree/move`, {
        kind: activeDrag.kind,
        id: activeDrag.id,
        target_parent_path: targetParentPath,
        ordered_siblings: nextSiblings,
      });
      applyProjectTreeState(res.data);
      if (activeDrag.kind === "folder") {
        setExpandedFolders((prev) => ({ ...prev, [targetParentPath || TREE_ROOT]: true }));
      }
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't move that."));
    } finally {
      draggingTreeEntryRef.current = null;
      setDraggingTreeEntry(null);
      setTreeDropTarget(null);
    }
  };

  const handleTreeDragEnd = () => {
    draggingTreeEntryRef.current = null;
    setDraggingTreeEntry(null);
    setTreeDropTarget(null);
  };

  return {
    fileSearch,
    setFileSearch,
    createFileMenuOpen,
    setCreateFileMenuOpen,
    createFileMenuRef,
    filesCollapsed,
    setFilesCollapsed,
    draggingTreeEntry,
    treeDropTarget,
    setTreeDropTarget,
    filteredEditorEntries,
    flattenedEditorEntries,
    openCreateFileMenu,
    createFile,
    deleteFile,
    renameFile,
    renameFolder,
    deleteFolder,
    renameBlockDocument,
    deleteBlockDocument,
    toggleFolderExpanded,
    isFolderExpanded,
    handleTreeDragStart,
    handleTreeDragOver,
    handleTreeRootDragOver,
    handleTreeDrop,
    handleTreeDragEnd,
  };
}
