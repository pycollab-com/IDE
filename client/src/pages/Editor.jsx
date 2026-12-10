import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import CodeMirror from "@uiw/react-codemirror";
import { dracula } from "@uiw/codemirror-theme-dracula";
import { io } from "socket.io-client";
import api, { API_BASE } from "../api";
import { getToken } from "../auth";
import { freezeSerializable } from "../session";
import { motion, AnimatePresence } from "framer-motion";
import { FiFile, FiSidebar, FiHome, FiEye, FiAlertCircle, FiZap, FiRefreshCw, FiWifiOff } from "react-icons/fi";
import CommandPalette from "../components/CommandPalette";
import ProjectSearch from "../components/ProjectSearch";
import CheckpointInspectorModal from "../components/CheckpointInspectorModal";
import { Skeleton } from "../components/Skeleton";
import { skeletonDebugEnabled } from "../utils/skeletonDebug";
import { usePythonIntelligence } from "../python-intelligence/usePythonIntelligence";
import {
  isPybricksProject as projectUsesPybricks,
  isSpikeProject as projectUsesSpike,
  projectSupportsBlocks as projectUsesBlocks,
} from "../projects/projectTypes";
import { EDITOR_BASIC_SETUP, createEditorExtensions } from "../editor/codeMirrorSetup";
import { fuzzyFileScore } from "../editor/editorTree";
import { useEditorLayout } from "../editor/hooks/useEditorLayout";
import { useWorkspacePresence } from "../editor/hooks/useWorkspacePresence";
import { useFileCollab } from "../editor/hooks/useFileCollab";
import { useVoiceCall } from "../editor/hooks/useVoiceCall";
import { useRunSession } from "../editor/hooks/useRunSession";
import { useRemoteHub } from "../editor/hooks/useRemoteHub";
import { useRoboticsHub } from "../editor/hooks/useRoboticsHub";
import { useCodeRunner } from "../editor/hooks/useCodeRunner";
import { useTasks } from "../editor/hooks/useTasks";
import { useCheckpoints } from "../editor/hooks/useCheckpoints";
import { useShareLink } from "../editor/hooks/useShareLink";
import { useSessionChat } from "../editor/hooks/useSessionChat";
import { useSocketEvents } from "../editor/hooks/useSocketEvents";
import { useFileTree } from "../editor/hooks/useFileTree";
import EditorSidebar from "../editor/components/EditorSidebar";
import EditorTopBar from "../editor/components/EditorTopBar";
import TerminalPanel from "../editor/components/TerminalPanel";
import EditorStatusBar from "../editor/components/EditorStatusBar";
import EditorMobileBar from "../editor/components/EditorMobileBar";
import SessionChatPanel from "../editor/components/SessionChatPanel";
import { claimShortcut, isGoToFileShortcut, isProjectSearchShortcut, isRunShortcut, isSidebarShortcut, GO_TO_FILE_SHORTCUT_LABEL, SIDEBAR_SHORTCUT_LABEL } from "../ui/shortcuts";
import { showError } from "../ui/toasts";
import usePageTitle from "../ui/usePageTitle";
import NotFound from "./NotFound";
import { extractErrorDetail } from "../utils/apiErrors";

const EMPTY_PROJECT_PERMISSIONS = Object.freeze({
  is_owner: false,
  is_collaborator: false,
  can_view: false,
  can_edit: false,
  can_manage: false,
  can_share: false,
  can_toggle_visibility: false,
});

// The Python runtime needs cross-origin isolation, which only a real page load
// of /projects/:id provides. Arriving here by SPA navigation from a page served
// without COOP/COEP (e.g. /login) needs one reload, done before the editor mounts
// so it doesn't open a socket or load the project only to throw them away.
const needsIsolationReload = () => {
  if (typeof window === "undefined" || window.crossOriginIsolated) return false;
  return !new URL(window.location.href).searchParams.has("_coi");
};

export default function EditorPage(props) {
  const reload = needsIsolationReload();
  useEffect(() => {
    if (!reload) return;
    const url = new URL(window.location.href);
    url.searchParams.set("_coi", "1");
    window.location.replace(url.toString());
  }, [reload]);
  return reload ? null : <Editor {...props} />;
}

// Blockly is large; only block projects download it.
const PybricksBlocksEditor = lazy(() => import("../pybricks-blocks/ui/PybricksBlocksEditor"));
const SpikeBlocksEditor = lazy(() => import("../spike-blocks/SpikeBlocksEditor"));

function Editor({ user, onLogout }) {
  const { id } = useParams();
  const navigate = useNavigate();

  const [project, setProject] = useState(null);
  const [projectLoading, setProjectLoading] = useState(true);
  const [files, setFiles] = useState([]);
  const [folders, setFolders] = useState([]);
  const [blockDocuments, setBlockDocuments] = useState([]);
  const [currentFileId, setCurrentFileId] = useState(null);
  const currentFileIdRef = useRef(null);
  const [currentBlockDocumentId, setCurrentBlockDocumentId] = useState(null);
  const currentBlockDocumentIdRef = useRef(null);
  const [activeEditorKind, setActiveEditorKind] = useState("file");
  const activeEditorKindRef = useRef("file");
  const [spikeBlocksFullscreen, setSpikeBlocksFullscreen] = useState(false);
  const [showGeneratedBlockCode, setShowGeneratedBlockCode] = useState(false);
  const [generatedBlockCode, setGeneratedBlockCode] = useState("");
  const generatedBlockCodeRef = useRef("");
  const spikeGeneratedCodeProviderRef = useRef(null);
  // Every editor hook reports failures through this; empty strings are ignored.
  const setError = showError;
  const [loadFailure, setLoadFailure] = useState(null);
  const [canEdit, setCanEdit] = useState(false);
  const [activeSidebarScreen, setActiveSidebarScreen] = useState("");
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandPaletteQuery, setCommandPaletteQuery] = useState("");
  const [projectSearchOpen, setProjectSearchOpen] = useState(false);
  // Socket.IO owns the transport heartbeat; track its connection lifecycle here.
  const [wsConnected, setWsConnected] = useState(false);
  const pendingSearchSelectionRef = useRef(null);
  const editorViewRef = useRef(null);
  const socketRef = useRef(null);
  const filesRef = useRef([]);
  const blockDocumentsRef = useRef([]);
  const projectApiIdRef = useRef(null);

  const layout = useEditorLayout();

  const isPybricksProject = projectUsesPybricks(project);
  const isSpikeProject = projectUsesSpike(project);
  const isBlocksProject = projectUsesBlocks(project);
  const visibleBlockDocuments = isBlocksProject ? blockDocuments : [];
  const currentFile = files.find((f) => f.id === currentFileId);
  const currentBlockDocument = visibleBlockDocuments.find((doc) => doc.id === currentBlockDocumentId) || null;
  const hasBlockDocuments = visibleBlockDocuments.length > 0;
  const isBlockEditorActive = isBlocksProject && hasBlockDocuments && activeEditorKind === "blocks" && !!currentBlockDocument;
  const projectApiId = project?.id ?? null;
  const socketProjectId = projectApiId != null ? String(projectApiId) : null;
  const isViewerMode = !canEdit;
  const projectPermissions = project?.permissions || EMPTY_PROJECT_PERMISSIONS;
  const isSpikeBlockEditorActive = isSpikeProject && isBlockEditorActive;
  const isSpikeFillScreenActive = isSpikeBlockEditorActive && spikeBlocksFullscreen;
  const editorDisconnected = !wsConnected;
  const editorCanEdit = canEdit && !editorDisconnected;

  // Mirror state into refs read by long-lived socket and runtime callbacks.
  useEffect(() => {
    currentFileIdRef.current = currentFileId;
    currentBlockDocumentIdRef.current = currentBlockDocumentId;
    activeEditorKindRef.current = activeEditorKind;
    filesRef.current = files;
    blockDocumentsRef.current = blockDocuments;
    projectApiIdRef.current = projectApiId;
  });

  useEffect(() => {
    if (isBlockEditorActive) {
      editorViewRef.current = null;
    }
  }, [isBlockEditorActive]);

  const socket = useMemo(() => {
    if (!socketProjectId) return null;
    const query = { projectId: socketProjectId };

    const s = io(API_BASE, {
      path: "/socket.io",
      autoConnect: false,
      query,
      auth: { token: getToken() },
      transports: ["websocket"],
      forceNew: true,
      multiplex: false,
    });
    socketRef.current = s;
    return s;
  }, [socketProjectId]);

  const socketContext = { socket, socketRef, socketProjectId };

  const workspace = useWorkspacePresence({
    ...socketContext,
    editorViewRef,
    currentFileId,
    currentFileIdRef,
    filesRef,
    user,
    resetKey: id,
  });
  const collab = useFileCollab({
    ...socketContext,
    editorViewRef,
    currentFileIdRef,
    currentFile,
    canEdit,
    files,
    setFiles,
    user,
    workspace,
  });
  const voice = useVoiceCall({ ...socketContext, projectApiIdRef, resetKey: id });
  const session = useRunSession({ setTerminalOpen: layout.setTerminalOpen, resetKey: id });
  const remoteHub = useRemoteHub({
    ...socketContext,
    projectApiIdRef,
    user,
    isBlocksProject,
    isSpikeProject,
    session,
    setError,
    setTerminalOpen: layout.setTerminalOpen,
    resetKey: id,
  });
  const robotics = useRoboticsHub({
    project,
    isPybricksProject,
    isSpikeProject,
    session,
    remoteHub,
    setError,
    setTerminalOpen: layout.setTerminalOpen,
    resetKey: id,
  });
  const codeRunner = useCodeRunner({
    ...socketContext,
    project,
    isPybricksProject,
    isSpikeProject,
    isBlocksProject,
    user,
    canEdit,
    session,
    remoteHub,
    robotics,
    setError,
    setTerminalOpen: layout.setTerminalOpen,
    files,
    currentFile,
    isBlockEditorActive,
    currentBlockDocument,
    generatedBlockCode,
    generatedBlockCodeRef,
    spikeGeneratedCodeProviderRef,
    editorViewRef,
    flushEdits: collab.flushEdits,
  });
  const taskBoard = useTasks({ ...socketContext, projectApiId, canEdit, user, setError, workspace, resetKey: id });
  const checkpoints = useCheckpoints({
    ...socketContext,
    projectApiId,
    project,
    canEdit,
    setError,
    flushAllEdits: collab.flushAllEdits,
    workspace,
    resetKey: id,
  });
  const share = useShareLink({ projectApiId, user, setProject, setError, navigate });
  const chat = useSessionChat({ ...socketContext, user });

  const applyProjectTreeState = (data) => {
    const incomingFiles = Array.isArray(data?.files) ? data.files : [];
    const incomingFolders = Array.isArray(data?.folders) ? data.folders : [];
    const incomingBlockDocuments = Array.isArray(data?.blockDocuments) ? data.blockDocuments : [];

    setFolders(incomingFolders);
    setFiles((previousFiles) => {
      const previousById = new Map(previousFiles.map((file) => [file.id, file]));
      return incomingFiles.map((file) => {
        const previous = previousById.get(file.id);
        const state = collab.getCollabState(file.id);
        const hasLocalWork = Boolean(state?.pending || state?.buffer || state?.inFlight);
        const incomingRev = Number.isInteger(file.rev) ? file.rev : null;
        const canAcceptContent =
          !previous ||
          (!hasLocalWork && incomingRev !== null && incomingRev >= (Number.isInteger(state?.rev) ? state.rev : 0));
        if (canAcceptContent && state && incomingRev !== null) {
          state.rev = incomingRev;
        }
        return canAcceptContent || !previous
          ? file
          : { ...file, content: previous.content, rev: previous.rev };
      });
    });
    setBlockDocuments((previousDocuments) => {
      const previousById = new Map(previousDocuments.map((document) => [document.id, document]));
      return incomingBlockDocuments.map((document) => {
        const previous = previousById.get(document.id);
        if (!previous) return document;
        const isActiveDocument = document.id === currentBlockDocumentIdRef.current;
        const incomingRev = Number.isInteger(document.rev) ? document.rev : -1;
        const previousRev = Number.isInteger(previous.rev) ? previous.rev : -1;
        if (!isActiveDocument && incomingRev >= previousRev) return document;
        return {
          ...document,
          workspace_json: previous.workspace_json,
          rev: Math.max(incomingRev, previousRev),
        };
      });
    });

    const activeFileStillExists =
      typeof currentFileIdRef.current === "number" &&
      incomingFiles.some((file) => file.id === currentFileIdRef.current);
    const activeBlockStillExists =
      typeof currentBlockDocumentIdRef.current === "number" &&
      incomingBlockDocuments.some((document) => document.id === currentBlockDocumentIdRef.current);

    if (!activeFileStillExists && activeEditorKindRef.current === "file") {
      if (incomingFiles[0]?.id) {
        setCurrentFileId(incomingFiles[0].id);
        setActiveEditorKind("file");
      } else if (isBlocksProject && incomingBlockDocuments[0]?.id) {
        setCurrentFileId(null);
        setCurrentBlockDocumentId(incomingBlockDocuments[0].id);
        setActiveEditorKind("blocks");
      } else {
        setCurrentFileId(null);
      }
    }

    if (!activeBlockStillExists) {
      setCurrentBlockDocumentId(incomingBlockDocuments[0]?.id || null);
      if (activeEditorKindRef.current === "blocks" && !incomingBlockDocuments[0]?.id) {
        setActiveEditorKind("file");
        setCurrentFileId(incomingFiles[0]?.id || null);
      }
    }
  };

  const tree = useFileTree({
    projectApiId,
    canEdit,
    isBlocksProject,
    isMobileViewport: layout.isMobileViewport,
    setSidebarOpen: layout.setSidebarOpen,
    setTerminalOpen: layout.setTerminalOpen,
    running: session.running,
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
    getCollabState: collab.getCollabState,
    applyProjectTreeState,
    resetKey: id,
  });

  useEffect(() => {
    if (!isSpikeBlockEditorActive) setSpikeBlocksFullscreen(false);
  }, [isSpikeBlockEditorActive, currentBlockDocument?.id]);

  useEffect(() => {
    if (!project || !isViewerMode) return;
    if (voice.voiceEnabledRef.current) {
      voice.leaveVoiceCall();
    }
    layout.setSidebarOpen(false);
    layout.setTerminalOpen(true);
  }, [isViewerMode, project]);

  // The route id the latest load was started for. Navigating between projects starts a
  // new load; anything an older load returns afterwards is ignored.
  const loadingRouteIdRef = useRef(null);

  const loadProject = async () => {
    const routeId = id;
    loadingRouteIdRef.current = routeId;
    const isCurrent = () => loadingRouteIdRef.current === routeId;
    setProjectLoading(true);
    try {
      const res = await api.get(`/projects/${routeId}`);
      if (!isCurrent()) return;
      const projectPayload = freezeSerializable(res.data);
      const resolvedProjectId = res.data.id;
      const projectIsBlocks = projectUsesBlocks(projectPayload);
      setProject(projectPayload);
      setFiles(res.data.files || []);
      setFolders(res.data.folders || []);
      const incomingBlockDocuments = projectIsBlocks ? res.data.block_documents || [] : [];
      setBlockDocuments(incomingBlockDocuments);
      if (!currentFileId && res.data.files?.length) {
        setCurrentFileId(res.data.files[0].id);
      }
      if (!currentBlockDocumentId && incomingBlockDocuments.length) {
        setCurrentBlockDocumentId(incomingBlockDocuments[0].id);
      } else if (!projectIsBlocks || incomingBlockDocuments.length === 0) {
        setCurrentBlockDocumentId(null);
      }
      const initialEditorKind =
        res.data.editor_mode === "blocks" && incomingBlockDocuments.length
          ? "blocks"
          : res.data.files?.length
            ? "file"
            : incomingBlockDocuments.length
              ? "blocks"
              : "file";
      setActiveEditorKind(initialEditorKind);
      layout.setTerminalOpen(initialEditorKind !== "blocks");

      const permissions = projectPayload.permissions || EMPTY_PROJECT_PERMISSIONS;
      setCanEdit(Boolean(permissions.can_edit));
      // Tasks arrive with project_state on every socket connect.
      try {
        const snapshotsRes = await api.get(`/projects/${resolvedProjectId}/snapshots`);
        if (isCurrent()) checkpoints.setSnapshots(snapshotsRes.data || []);
      } catch {
        if (isCurrent()) checkpoints.setSnapshots([]);
      }
    } catch (err) {
      if (!isCurrent()) return;
      const status = err.response?.status;
      setLoadFailure(
        status === 404
          ? { notFound: true }
          : status === 403
            ? { title: "You don't have access to this project", text: "Ask the owner for its share code, or for it to be made public." }
            : { title: "Couldn't open this project", text: extractErrorDetail(err, "Check your connection and try again.") },
      );
    } finally {
      if (isCurrent()) setProjectLoading(false);
    }
  };

  useEffect(() => {
    setProject(null);
    setLoadFailure(null);
    setBlockDocuments([]);
    setFolders([]);
    setCurrentBlockDocumentId(null);
    setActiveEditorKind("file");
    setShowGeneratedBlockCode(false);
    setGeneratedBlockCode("");
    generatedBlockCodeRef.current = "";
    loadProject();
    return () => {
      socketRef.current?.disconnect();
    };
  }, [id]);

  const handleProjectState = (data) => {
    const incomingTasks = Array.isArray(data?.tasks) ? data.tasks : [];
    const incomingVoice = Array.isArray(data?.voiceParticipants) ? data.voiceParticipants : [];
    remoteHub.setRemoteHubSession(data?.remoteHubSession || null);
    remoteHub.setRemoteHubPendingRequests(
      Array.isArray(data?.remoteHubPendingRequests) ? data.remoteHubPendingRequests : []
    );
    applyProjectTreeState(data);
    taskBoard.setTasks(incomingTasks);
    voice.replaceVoiceParticipants(incomingVoice);
  };

  const handleProjectTreeUpdated = (data) => {
    applyProjectTreeState(data);
  };

  const handleConnect = () => {
    setWsConnected(true);
    collab.resyncPendingFiles();
    workspace.emitCursorPresence();
    robotics.publishConnectedHubState();
    voice.handleReconnect();
  };
  const handleConnectError = () => {
    // The disconnect overlay and status bar already say we're reconnecting.
    setWsConnected(false);
    voice.handleConnectError();
  };
  const handleDisconnect = () => {
    setWsConnected(false);
  };

  useSocketEvents(socket, {
    project_state: handleProjectState,
    project_tree_updated: handleProjectTreeUpdated,
    connect: handleConnect,
    connect_error: handleConnectError,
    disconnect: handleDisconnect,
  });

  useEffect(() => {
    if (!socket) return undefined;
    setWsConnected(false);
    socket.connect();
    return () => socket.disconnect();
  }, [socket]);

  const handleRefreshEditor = () => {
    window.location.reload();
  };

  const selectFile = (fileId) => {
    if (!fileId) return;
    if (activeEditorKind === "file" && fileId === currentFileIdRef.current) return;
    tree.setCreateFileMenuOpen(false);
    setActiveEditorKind("file");
    const view = editorViewRef.current;
    const prevFileId = currentFileIdRef.current;
    if (view && prevFileId) {
      const snapshot = view.state.doc.toString();
      setFiles((prev) => prev.map((f) => (f.id === prevFileId ? { ...f, content: snapshot } : f)));
    }
    setCurrentFileId(fileId);
  };

  const selectBlockDocument = (documentId, options = {}) => {
    if (!documentId || !isBlocksProject) return;
    const { closeTerminal = true } = options;
    tree.setCreateFileMenuOpen(false);
    setActiveEditorKind("blocks");
    setCurrentBlockDocumentId(documentId);
    if (closeTerminal && !session.running) {
      layout.setTerminalOpen(false);
    }
  };

  const handleBlockWorkspaceChange = (documentId, workspaceJson) => {
    setBlockDocuments((prev) =>
      prev.map((document) => (document.id === documentId ? { ...document, workspace_json: workspaceJson } : document)),
    );
  };

  const handleGeneratedBlockCodeChange = (code) => {
    setGeneratedBlockCode(code || "");
    generatedBlockCodeRef.current = code || "";
  };

  const handleShortcutsRef = useRef(null);
  // Cmd/Ctrl+F stays with CodeMirror (find in this file); project-wide search
  // is Shift+Cmd/Ctrl+F, as in most editors.
  handleShortcutsRef.current = (event) => {
    const action = isProjectSearchShortcut(event)
      ? () => {
          setCommandPaletteOpen(false);
          setProjectSearchOpen(true);
        }
      : isGoToFileShortcut(event)
        ? () => {
            setCommandPaletteQuery("");
            setCommandPaletteOpen(true);
          }
        : isSidebarShortcut(event)
          ? () => layout.setSidebarOpen((prev) => !prev)
          : isRunShortcut(event)
            ? () => {
                if (session.running) codeRunner.stopCode();
                else if (!codeRunner.runDisabled) codeRunner.runCode();
              }
            : null;
    if (!action) return;
    claimShortcut(event);
    action();
  };

  useEffect(() => {
    // Capture phase: runs before CodeMirror, Blockly and the browser's defaults.
    const handleShortcuts = (event) => handleShortcutsRef.current(event);
    window.addEventListener("keydown", handleShortcuts, true);
    return () => window.removeEventListener("keydown", handleShortcuts, true);
  }, []);

  useEffect(() => {
    const selection = pendingSearchSelectionRef.current;
    if (!selection || selection.fileId !== currentFileId || !editorViewRef.current) return;
    pendingSearchSelectionRef.current = null;
    requestAnimationFrame(() => {
      const view = editorViewRef.current;
      if (!view) return;
      const from = Math.min(selection.from, view.state.doc.length);
      const to = Math.min(selection.to, view.state.doc.length);
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true });
      view.focus();
    });
  }, [currentFileId]);

  const openProjectSearchResult = (result) => {
    if (!result) return;
    pendingSearchSelectionRef.current = result;
    setActiveEditorKind("file");
    setCurrentFileId(result.fileId);
    if (result.fileId === currentFileIdRef.current && editorViewRef.current) {
      const view = editorViewRef.current;
      pendingSearchSelectionRef.current = null;
      const docLen = view.state.doc.length;
      const safeFrom = Math.max(0, Math.min(result.from, docLen));
      const safeTo = Math.max(0, Math.min(result.to, docLen));
      view.dispatch({
        selection: { anchor: safeFrom, head: safeTo },
        scrollIntoView: true,
      });
      view.focus();
    }
  };

  const { extensions: pythonIntelligenceExtensions } = usePythonIntelligence({
    files,
    currentFile,
    isPybricksProject,
    runtimeApiBase: API_BASE,
  });
  // Stable, because CodeMirror reconfigures whenever its update listener changes.
  const prepareRuntimeRef = useRef(codeRunner.prepareRuntime);
  prepareRuntimeRef.current = codeRunner.prepareRuntime;
  const handleEditorUpdate = useCallback(
    (update) => {
      collab.handleEditorUpdate(update);
      if (update.focusChanged && update.view.hasFocus) prepareRuntimeRef.current();
    },
    [collab.handleEditorUpdate]
  );
  const extensions = useMemo(
    () => createEditorExtensions({ isMobileViewport: layout.isMobileViewport, pythonIntelligenceExtensions }),
    [layout.isMobileViewport, pythonIntelligenceExtensions]
  );

  const isTextFileActive = (fileId) => activeEditorKind === "file" && currentFileId === fileId;
  const isBlockFileActive = (documentId) => isBlockEditorActive && currentBlockDocumentId === documentId;
  const isEditorEntryActive = (entry) =>
    entry.kind === "blocks" ? isBlockFileActive(entry.id) : entry.kind === "file" ? isTextFileActive(entry.id) : false;
  const openEditorEntry = (entry) => {
    if (!entry) return;
    if (entry.kind === "blocks") {
      selectBlockDocument(entry.id);
    } else if (entry.kind === "file") {
      selectFile(entry.id);
    } else {
      return;
    }
    if (layout.isMobileViewport) {
      setActiveSidebarScreen("");
      tree.setCreateFileMenuOpen(false);
      layout.setSidebarOpen(false);
    }
  };
  const commandPaletteItems = useMemo(() => {
    const query = commandPaletteQuery.trim();
    return tree.flattenedEditorEntries
      .map((entry) => ({ entry, score: fuzzyFileScore(entry.fullName || entry.name, query) }))
      .filter(({ score }) => score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 30)
      .map(({ entry }) => {
        const full = entry.fullName || entry.name;
        const slash = full.lastIndexOf("/");
        const name = slash >= 0 ? full.slice(slash + 1) : full;
        const dir = slash >= 0 ? full.slice(0, slash) : "";
        return {
          key: entry.key,
          title: name,
          subtitle: dir || undefined,
          badge: isEditorEntryActive(entry) ? "Current" : entry.kind === "blocks" ? "Block file" : undefined,
          icon: entry.kind === "blocks" ? <FiZap size={14} /> : <FiFile size={14} />,
          onSelect: () => openEditorEntry(entry),
        };
      });
  }, [
    commandPaletteQuery,
    tree.flattenedEditorEntries,
    activeEditorKind,
    currentFileId,
    currentBlockDocumentId,
    isBlockEditorActive,
  ]);

  const showSkeletons = skeletonDebugEnabled();
  const editorSkeletonActive = showSkeletons || projectLoading;
  const editorCodeSkeleton = (
    <div className="editor-code-skeleton editor-code-skeleton-inline" aria-hidden="true">
      {Array.from({ length: 18 }).map((_, index) => (
        <Skeleton key={index} className="skeleton-code-line" style={{ "--line-index": index }} />
      ))}
    </div>
  );
  const { checkpointInspectorSnapshot, checkpointInspection } = checkpoints;
  usePageTitle(loadFailure ? loadFailure.title || "Page not found" : project?.name);

  if (loadFailure?.notFound) return <NotFound />;

  if (loadFailure) {
    return (
      <div className="status-page">
        <section className="panel status-card">
          <div className="status-card-icon status-card-icon-danger">
            <FiAlertCircle size={24} />
          </div>
          <h1 className="status-card-title">{loadFailure.title}</h1>
          <p className="status-card-text">{loadFailure.text}</p>
          <div className="status-card-actions">
            <button type="button" className="btn" onClick={() => navigate("/")}>
              Go to dashboard
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div
      ref={layout.editorShellRef}
      className={`editor-shell ${isSpikeFillScreenActive ? "spike-fill-screen" : ""}`}
      style={{
        "--editor-sidebar-width": `${layout.sidebarWidth}px`,
        "--terminal-height": layout.terminalPanelHeight,
      }}
    >
      <AnimatePresence>
        {!isSpikeFillScreenActive && !isViewerMode && !layout.isMobileViewport && !layout.sidebarOpen && (
          <motion.aside
            initial={{ x: -40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -40, opacity: 0 }}
            className="editor-rail"
          >
            <button className="icon-btn" onClick={() => layout.setSidebarOpen(true)} aria-label="Show sidebar" title={`Show sidebar (${SIDEBAR_SHORTCUT_LABEL})`}>
              <FiSidebar size={18} />
            </button>
            <button className="icon-btn" onClick={() => navigate("/")} aria-label="Dashboard" title="Dashboard">
              <FiHome size={18} />
            </button>
          </motion.aside>
        )}
      </AnimatePresence>

      <EditorSidebar
        open={!isSpikeFillScreenActive && !isViewerMode && layout.sidebarOpen}
        isMobileViewport={layout.isMobileViewport}
        setSidebarOpen={layout.setSidebarOpen}
        activeSidebarScreen={activeSidebarScreen}
        setActiveSidebarScreen={setActiveSidebarScreen}
        navigate={navigate}
        project={project}
        setProject={setProject}
        projectApiId={projectApiId}
        projectPermissions={projectPermissions}
        editorSkeletonActive={editorSkeletonActive}
        wsConnected={wsConnected}
        canEdit={canEdit}
        user={user}
        isBlocksProject={isBlocksProject}
        files={files}
        folders={folders}
        blockDocuments={blockDocuments}
        visibleBlockDocuments={visibleBlockDocuments}
        isEditorEntryActive={isEditorEntryActive}
        openEditorEntry={openEditorEntry}
        selectFile={selectFile}
        workspace={workspace}
        remoteHub={remoteHub}
        tree={tree}
        taskBoard={taskBoard}
        checkpoints={checkpoints}
        share={share}
      />

      {!isSpikeFillScreenActive && !isViewerMode && !layout.isMobileViewport && layout.sidebarOpen && (
        <div
          className="panel-resizer vertical editor-divider"
          onPointerDown={layout.startSidebarResize}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          tabIndex={0}
        />
      )}

      <main className="editor-workspace">
        <EditorTopBar
          navigate={navigate}
          user={user}
          projectName={project?.name}
          canEdit={canEdit}
          isViewerMode={isViewerMode}
          isBlocksProject={isBlocksProject}
          isPybricksProject={isPybricksProject}
          isSpikeProject={isSpikeProject}
          projectApiId={projectApiId}
          editorSkeletonActive={editorSkeletonActive}
          currentFile={currentFile}
          currentBlockDocument={currentBlockDocument}
          isBlockEditorActive={isBlockEditorActive}
          isSpikeBlockEditorActive={isSpikeBlockEditorActive}
          isSpikeFillScreenActive={isSpikeFillScreenActive}
          setSpikeBlocksFullscreen={setSpikeBlocksFullscreen}
          showGeneratedBlockCode={showGeneratedBlockCode}
          setShowGeneratedBlockCode={setShowGeneratedBlockCode}
          projectSearchOpen={projectSearchOpen}
          setProjectSearchOpen={setProjectSearchOpen}
          setCommandPaletteOpen={setCommandPaletteOpen}
          isEditorEntryActive={isEditorEntryActive}
          openEditorEntry={openEditorEntry}
          layout={layout}
          tree={tree}
          workspace={workspace}
          chat={chat}
          voice={voice}
          session={session}
          remoteHub={remoteHub}
          robotics={robotics}
          codeRunner={codeRunner}
        />

        <div className={`editor-workspace-body ${layout.terminalOpen ? "" : "terminal-collapsed"}`}>
          <div className="panel editor-pane">
            <div className={`editor-pane-scroll ${isBlockEditorActive ? "" : "text-editor-scroll"}`}>
              {!isSpikeFillScreenActive && isViewerMode && (
                <div className="viewer-mode-banner" role="status">
                  <FiEye size={14} />
                  <span>
                    {isBlocksProject
                      ? "You're viewing this project. Ask the owner for its share code to edit or connect a hub."
                      : "You're viewing this project. You can run the code; ask the owner for its share code to edit."}
                  </span>
                </div>
              )}
              {editorSkeletonActive ? (
                editorCodeSkeleton
              ) : isBlockEditorActive ? (
                <Suspense fallback={editorCodeSkeleton}>
                {isPybricksProject ? (
                  <PybricksBlocksEditor
                    blockDocument={currentBlockDocument}
                    socket={socket}
                    socketProjectId={socketProjectId}
                    canEdit={editorCanEdit}
                    presence={workspace.presence}
                    currentUserId={user?.id}
                    onWorkspaceJsonChange={handleBlockWorkspaceChange}
                    onGeneratedCodeChange={handleGeneratedBlockCodeChange}
                    onToggleGeneratedCodeRequest={() => setShowGeneratedBlockCode((prev) => !prev)}
                    showGeneratedCode={showGeneratedBlockCode}
                  />
                ) : (
                  <SpikeBlocksEditor
                    blockDocument={currentBlockDocument}
                    socket={socket}
                    socketProjectId={socketProjectId}
                    canEdit={editorCanEdit}
                    presence={workspace.presence}
                    currentUserId={user?.id}
                    currentSocketId={socket?.id || null}
                    onWorkspaceJsonChange={handleBlockWorkspaceChange}
                    onGeneratedCodeChange={handleGeneratedBlockCodeChange}
                    codeProviderRef={spikeGeneratedCodeProviderRef}
                    onToggleGeneratedCodeRequest={() => setShowGeneratedBlockCode((prev) => !prev)}
                    showGeneratedCode={showGeneratedBlockCode}
                    fullscreen={isSpikeFillScreenActive}
                    onRequestFullscreen={() => setSpikeBlocksFullscreen(true)}
                  />
                )}
                </Suspense>
              ) : (
                // Remount per file to keep undo history and other editor state isolated between files.
                <CodeMirror
                  key={currentFile?.id ?? "no-file"}
                  height="100%"
                  value={currentFile?.content || ""}
                  extensions={extensions}
                  theme={dracula}
                  readOnly={!editorCanEdit}
                  onCreateEditor={(view) => (editorViewRef.current = view)}
                  onUpdate={handleEditorUpdate}
                  basicSetup={EDITOR_BASIC_SETUP}
                />
              )}
            </div>
            {editorDisconnected && (
              <div className="editor-disconnect-blocker" role="alertdialog" aria-modal="true" aria-labelledby="editor-disconnect-title">
                <div className="editor-disconnect-panel">
                  <FiWifiOff className="editor-disconnect-icon" aria-hidden="true" />
                  <div className="editor-disconnect-copy">
                    <h2 id="editor-disconnect-title">Connection lost</h2>
                    <p>Reconnecting… Editing resumes automatically and nothing you typed is lost. If this doesn't clear, reload the editor.</p>
                  </div>
                  <button className="btn editor-disconnect-refresh" onClick={handleRefreshEditor} type="button">
                    <FiRefreshCw size={16} /> Reload editor
                  </button>
                </div>
              </div>
            )}
            <ProjectSearch
              open={projectSearchOpen}
              files={files}
              currentFileId={activeEditorKind === "file" ? currentFileId : null}
              onClose={() => setProjectSearchOpen(false)}
              onSelect={openProjectSearchResult}
            />
          </div>

          <div
            className="panel-resizer horizontal editor-divider"
            onPointerDown={layout.startTerminalResize}
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize terminal"
            tabIndex={0}
          />

          <TerminalPanel
            terminalOpen={layout.terminalOpen}
            setTerminalOpen={layout.setTerminalOpen}
            isPybricksProject={isPybricksProject}
            isSpikeProject={isSpikeProject}
            session={session}
            remoteHub={remoteHub}
            robotics={robotics}
            submitInputLine={codeRunner.submitInputLine}
          />
        </div>

        <EditorStatusBar
          editorDisconnected={editorDisconnected}
          hasUnsavedEdits={collab.hasUnsavedEdits}
          canEdit={editorCanEdit}
        />

        {layout.isMobileViewport && (
          <EditorMobileBar
            isViewerMode={isViewerMode}
            layout={layout}
            chat={chat}
            running={session.running}
            codeRunner={codeRunner}
            onOpenFiles={() => {
              setActiveSidebarScreen("");
              tree.setCreateFileMenuOpen(false);
              layout.setSidebarOpen(true);
            }}
            onOpenCommandPalette={() => {
              setCommandPaletteQuery("");
              setCommandPaletteOpen(true);
            }}
          />
        )}
      </main>

      <SessionChatPanel chat={chat} isMobileViewport={layout.isMobileViewport} />

      <CheckpointInspectorModal
        open={Boolean(checkpointInspectorSnapshot)}
        snapshot={checkpointInspection?.snapshot || checkpointInspectorSnapshot}
        inspection={checkpointInspection}
        loading={checkpoints.loadingCheckpointInspection}
        loadError={checkpoints.checkpointInspectionError}
        canEdit={canEdit}
        restoreBusy={checkpoints.restoringSnapshotId === checkpointInspectorSnapshot?.id}
        onClose={checkpoints.closeCheckpointInspector}
        onRefresh={checkpoints.refreshCheckpointInspector}
        onRestoreFull={() => checkpoints.restoreSnapshot(checkpointInspection?.snapshot || checkpointInspectorSnapshot)}
        onRestoreSelected={(fileNames, options) =>
          checkpoints.restoreSelectedSnapshotFiles(checkpointInspection?.snapshot || checkpointInspectorSnapshot, fileNames, options)
        }
      />

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        title="Go to file"
        placeholder="Search files…"
        query={commandPaletteQuery}
        onQueryChange={setCommandPaletteQuery}
        items={commandPaletteItems}
        emptyText="No files match your search."
        footerHint={`Go to file · ${GO_TO_FILE_SHORTCUT_LABEL}`}
      />

    </div>
  );
}
