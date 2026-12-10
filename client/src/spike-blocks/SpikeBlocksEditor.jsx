import { useEffect, useMemo, useRef, useState } from "react";
import * as Blockly from "blockly";
import {
  FiActivity,
  FiBarChart2,
  FiCheckCircle,
  FiCloud,
  FiCompass,
  FiCpu,
  FiDisc,
  FiLayers,
  FiMaximize2,
  FiMonitor,
  FiMusic,
  FiTrendingUp,
  FiX,
  FiZap,
} from "react-icons/fi";
import "./SpikeBlocksEditor.css";
import SpikeMyBlockComposer from "./SpikeMyBlockComposer";
import "./SpikeMyBlockComposer.css";
import {
  BLOCK_SNAPSHOT_EVENT_TYPE,
  acknowledgeHeadBlockOperation,
  classifyBlockOperationSnapshot,
  clearBlockOperationAttempt,
  createBlockOperationEntry,
  ensureBlockOperationAttempt,
  getBlockOperationEvents,
  rebuildBlockOperationSnapshots,
  updateBlockConflictLocalWorkspace,
} from "./spikeBlockCollaboration";
import {
  addBlockProtocolIdentity,
  blockOutboxDocumentKey,
  createBlockClientIdentity,
  createBlockOutboxStore,
  enqueueBoundedBlockUpdate,
  getBlockProtocolCompatibility,
} from "../blockCollaborationDurability";
import {
  DEFAULT_ENABLED_EXTENSION_IDS,
  SPIKE_EXTENSION_PACKS,
  STARTER_WORKSPACE_JSON,
  buildSpikeToolbox,
  createSpikeMyBlockDefinition,
  ensureSpikeBlocksRegistered,
  generateWorkspaceCode,
  getSpikeCategoryName,
  getExtensionCategoryId,
  resolveSpikeCategoryId,
  getSpikeTheme,
  parseWorkspaceJson,
  normalizeWorkspaceJson,
  registerSpikeWorkspaceCallbacks,
  readEnabledExtensionsFromWorkspaceJson,
  serializeWorkspace,
} from "./spikeToolbox";

const HOST_BADGE_COLORS = ["#ff7a3a", "#18a0fb", "#11b981", "#ff4d6d", "#7c3aed"];
const DEFAULT_TOOLBOX_CATEGORY = "motors";
const SPIKE_FLYOUT_DEFAULT_WIDTH = 320;
const SPIKE_FLYOUT_MIN_WIDTH = 248;
const SPIKE_FLYOUT_MAX_WIDTH = 460;
const SPIKE_BLOCK_SCALE = 1;
const PRESENCE_INTERVAL_MS = 100;
const LOCAL_FLUSH_DELAY_MS = 50;

function installFlyoutExitDragThreshold() {
  const prototype = Blockly.Gesture?.prototype;
  if (!prototype || prototype.__pycollabFlyoutExitThreshold) return;

  const updateDragDelta = prototype.updateDragDelta;
  prototype.updateDragDelta = function updateSpikeDragDelta(pointer) {
    const targetWorkspace = this.flyout?.targetWorkspace;
    if (targetWorkspace?.__pycollabSpikeFlyoutWidth && !this.hasExceededDragRadius) {
      const flyoutElement = targetWorkspace
        .getInjectionDiv?.()
        ?.querySelector(".blocklyToolboxFlyout");
      const flyoutBounds = flyoutElement?.getBoundingClientRect?.();
      if (flyoutBounds && pointer.x <= flyoutBounds.right) {
        return false;
      }
    }
    return updateDragDelta.call(this, pointer);
  };
  prototype.__pycollabFlyoutExitThreshold = true;
}

const PACK_ICONS = {
  "weather-manager": FiCloud,
  "more-motors": FiDisc,
  "more-movement": FiCompass,
  "more-sensors": FiActivity,
  music: FiMusic,
  "line-graph": FiTrendingUp,
  "bar-graph": FiBarChart2,
  display: FiMonitor,
};

function sameExtensionSet(left, right) {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  const sortedLeft = [...left].sort();
  const sortedRight = [...right].sort();
  return sortedLeft.every((value, index) => value === sortedRight[index]);
}

function resolveBlockSvgRoot(block) {
  if (!block) return null;
  if (typeof block.getSvgRoot === "function") {
    return block.getSvgRoot();
  }
  return block.svgGroup_ || null;
}

function sanitizeText(value, fallback = "") {
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  return fallback;
}

function resolveToolboxItemCategoryId(item) {
  if (!item) return "";
  const namedId = resolveSpikeCategoryId(item.getName?.());
  if (getSpikeCategoryName(namedId)) {
    return namedId;
  }
  const rawId = resolveSpikeCategoryId(item.getId?.());
  if (getSpikeCategoryName(rawId)) {
    return rawId;
  }
  const className = sanitizeText(item.getDiv?.()?.className);
  const classMatch = className.match(/\bspike-toolbox-category--([a-z0-9-]+)\b/);
  return classMatch && getSpikeCategoryName(classMatch[1]) ? classMatch[1] : "";
}

function resolveSelectedToolboxCategoryId(workspace, fallback = "") {
  const toolbox = workspace?.getToolbox?.();
  const fallbackId = resolveSpikeCategoryId(fallback);
  return resolveToolboxItemCategoryId(toolbox?.getSelectedItem?.()) || (getSpikeCategoryName(fallbackId) ? fallbackId : "");
}

function clampFlyoutWidth(width) {
  const numericWidth = Number(width);
  if (!Number.isFinite(numericWidth)) return SPIKE_FLYOUT_DEFAULT_WIDTH;
  return Math.max(SPIKE_FLYOUT_MIN_WIDTH, Math.min(SPIKE_FLYOUT_MAX_WIDTH, numericWidth));
}

function constrainFlyoutWidth(workspace) {
  const flyout = workspace?.getFlyout?.();
  if (!flyout) return;
  const width = clampFlyoutWidth(workspace.__pycollabSpikeFlyoutWidth || SPIKE_FLYOUT_DEFAULT_WIDTH);
  flyout.width_ = width;
  flyout.position?.();
  const flyoutSvg = workspace.getInjectionDiv?.()?.querySelector(".blocklyToolboxFlyout");
  if (flyoutSvg instanceof SVGElement) {
    flyoutSvg.setAttribute("width", String(width));
    flyoutSvg.style.width = `${width}px`;
    flyoutSvg.style.removeProperty("overflow");
  }
  workspace.recordDragTargets?.();
}

function getFlyoutBounds(workspace) {
  return workspace
    ?.getInjectionDiv?.()
    ?.querySelector(".blocklyToolboxFlyout")
    ?.getBoundingClientRect?.() || null;
}

function keepBlockOnVisibleCanvas(workspace, block) {
  const flyoutBounds = getFlyoutBounds(workspace);
  const blockRoot = resolveBlockSvgRoot(block);
  if (!flyoutBounds || !blockRoot || block?.isInFlyout) return;
  const blockBounds = blockRoot.getBoundingClientRect();
  const safeLeft = flyoutBounds.right + 24;
  if (blockBounds.left >= safeLeft) return;
  block.moveBy((safeLeft - blockBounds.left) / (workspace.scale || 1), 0, ["sidebar"]);
}

function installSidebarDeleteArea(workspace) {
  const toolbox = workspace?.getToolbox?.();
  if (!toolbox || toolbox.__pycollabSidebarDeleteArea) return;
  const getClientRect = toolbox.getClientRect.bind(toolbox);
  toolbox.getClientRect = () => {
    const toolboxBounds = getClientRect();
    const flyoutBounds = getFlyoutBounds(workspace);
    if (!toolboxBounds || !flyoutBounds || flyoutBounds.width <= 0) return toolboxBounds;
    return new Blockly.utils.Rect(
      Math.min(toolboxBounds.top, flyoutBounds.top),
      Math.max(toolboxBounds.bottom, flyoutBounds.bottom),
      Math.min(toolboxBounds.left, flyoutBounds.left),
      Math.max(toolboxBounds.right, flyoutBounds.right),
    );
  };
  toolbox.__pycollabSidebarDeleteArea = true;
  workspace.recordDragTargets?.();
}

function installVisibleWorkspaceCleanup(workspace) {
  if (!workspace || workspace.__pycollabVisibleCleanup) return;
  const cleanUp = workspace.cleanUp.bind(workspace);
  workspace.cleanUp = () => {
    cleanUp();
    workspace.getTopBlocks(false).forEach((block) => {
      if (block.isMovable?.()) keepBlockOnVisibleCanvas(workspace, block);
    });
  };
  workspace.__pycollabVisibleCleanup = true;
}

function tuneFlyout(workspace) {
  const flyout = workspace?.getFlyout?.();
  const flyoutWorkspace = flyout?.getWorkspace?.();
  if (typeof flyoutWorkspace?.setScale === "function" && flyoutWorkspace.scale !== SPIKE_BLOCK_SCALE) {
    flyoutWorkspace.setScale(SPIKE_BLOCK_SCALE);
  }
  if (typeof flyout?.reflow === "function") {
    flyout.reflow();
    constrainFlyoutWidth(workspace);
  }
}

function scrollFlyoutToCategory(workspace, categoryId) {
  const resolvedCategoryId = resolveSpikeCategoryId(categoryId);
  const categoryName = sanitizeText(getSpikeCategoryName(resolvedCategoryId));
  if (!workspace || !categoryName) return;
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      const flyoutWorkspace = workspace.getFlyout?.()?.getWorkspace?.();
      const labels = workspace.getInjectionDiv?.()?.querySelectorAll?.(".blocklyFlyoutLabelText");
      const label = [...(labels || [])].find((element) => element.textContent?.trim() === categoryName);
      if (!flyoutWorkspace || !label) return;
      const flyoutElement = workspace.getInjectionDiv?.()?.querySelector?.(".blocklyToolboxFlyout");
      const flyoutTop = flyoutElement?.getBoundingClientRect?.().top || 0;
      const deltaY = label.getBoundingClientRect().top - flyoutTop - 14;
      const metrics = flyoutWorkspace.getMetrics?.();
      if (!metrics) return;
      if (resolvedCategoryId === DEFAULT_TOOLBOX_CATEGORY) {
        flyoutWorkspace.scrollbar?.setY?.(metrics.contentTop);
        return;
      }
      if (Math.abs(deltaY) < 2) return;
      flyoutWorkspace.scrollbar?.setY?.(
        Math.max(metrics.contentTop, metrics.viewTop + deltaY / (flyoutWorkspace.scale || 1)),
      );
    });
  });
}

function selectToolboxCategory(workspace, categoryId) {
  if (!workspace || !categoryId) return;
  const toolbox = workspace.getToolbox?.();
  if (!toolbox) return;
  const resolvedCategoryId = resolveSpikeCategoryId(categoryId);
  const categoryName = sanitizeText(getSpikeCategoryName(resolvedCategoryId));

  const matchesCategory = (entry) => {
    if (!entry) return false;
    if (entry.getId?.() === resolvedCategoryId) return true;
    if (categoryName && sanitizeText(entry.getName?.()) === categoryName) return true;
    const divClass = sanitizeText(entry.getDiv?.()?.className);
    return divClass.split(/\s+/).includes(`spike-toolbox-category--${resolvedCategoryId}`);
  };

  const trySelect = () => {
    const items = toolbox.getToolboxItems?.() || [];
    const item = toolbox.getToolboxItemById?.(resolvedCategoryId) || items.find(matchesCategory) || null;
    if (item && typeof toolbox.setSelectedItem === "function") {
      const isSelected = toolbox.getSelectedItem?.() === item;
      const isFlyoutVisible = workspace.getFlyout?.()?.isVisible?.();
      if (isSelected && !isFlyoutVisible) {
        toolbox.setSelectedItem(null);
        toolbox.setSelectedItem(item);
      } else if (!isSelected) {
        toolbox.setSelectedItem(item);
      }
      item.getDiv?.()?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      scrollFlyoutToCategory(workspace, resolvedCategoryId);
      return true;
    }
    if (typeof toolbox.selectItemByPosition !== "function" || !items.length) return false;
    const index = items.findIndex(matchesCategory);
    if (index < 0) return false;
    toolbox.selectItemByPosition(index);
    items[index]?.getDiv?.()?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    scrollFlyoutToCategory(workspace, resolvedCategoryId);
    return true;
  };

  if (trySelect()) return;
  window.requestAnimationFrame(() => {
    if (trySelect()) return;
    window.requestAnimationFrame(() => {
      trySelect();
    });
  });
}

function syncWorkspaceExtensionMeta(workspace, enabledExtensions) {
  if (!workspace) return;
  const baseMeta =
    workspace.pycollabSpike && typeof workspace.pycollabSpike === "object" ? workspace.pycollabSpike : {};
  workspace.pycollabSpike = {
    ...baseMeta,
    extensions: Array.isArray(enabledExtensions) ? [...enabledExtensions] : [],
  };
}

function resetBlocklyInteractionState(workspace) {
  try {
    workspace?.cancelCurrentGesture?.();
  } catch {
    // Keep interaction reset best-effort.
  }
  try {
    workspace?.clearGesture?.();
  } catch {
    // Keep interaction reset best-effort.
  }
  try {
    Blockly.hideChaff?.(true);
  } catch {
    // Keep interaction reset best-effort.
  }
  try {
    Blockly.getSelected?.()?.unselect?.();
  } catch {
    // Keep interaction reset best-effort.
  }
  try {
    Blockly.common?.setSelected?.(null);
  } catch {
    // Keep interaction reset best-effort.
  }
}

function serializeBlocklyEvent(event) {
  if (!event || typeof event !== "object" || event.isUiEvent) {
    return {};
  }
  try {
    const eventJson = typeof event.toJson === "function" ? event.toJson() : null;
    if (!eventJson || typeof eventJson !== "object" || typeof eventJson.type !== "string") {
      return {};
    }
    return JSON.parse(JSON.stringify(eventJson));
  } catch {
    return {};
  }
}

function isReplayableRemoteEvent(eventJson) {
  return (
    eventJson &&
    typeof eventJson === "object" &&
    [
      Blockly.Events.BLOCK_CHANGE,
      Blockly.Events.BLOCK_CREATE,
      Blockly.Events.BLOCK_DELETE,
      Blockly.Events.BLOCK_MOVE,
      Blockly.Events.VAR_CREATE,
      Blockly.Events.VAR_DELETE,
      Blockly.Events.VAR_RENAME,
    ].includes(eventJson.type)
  );
}

export default function SpikeBlocksEditor({
  blockDocument,
  socket,
  socketProjectId,
  canEdit,
  presence,
  currentUserId,
  currentSocketId,
  onWorkspaceJsonChange,
  onGeneratedCodeChange,
  codeProviderRef,
  showGeneratedCode = false,
  fullscreen = false,
  onRequestFullscreen,
}) {
  const viewportRef = useRef(null);
  const canvasRef = useRef(null);
  const workspaceRef = useRef(null);
  const currentWorkspaceJsonRef = useRef(normalizeWorkspaceJson(blockDocument?.workspace_json || STARTER_WORKSPACE_JSON));
  const applyingRemoteRef = useRef(false);
  const presenceTimerRef = useRef(null);
  const presenceLastEmitRef = useRef(0);
  const presenceClearTimerRef = useRef(null);
  const overlayFrameRef = useRef(null);
  const queuedRemoteSnapshotRef = useRef([]);
  const collaborationIdentityRef = useRef(null);
  const outboxStoreRef = useRef(null);
  const outboxDocumentKeyRef = useRef(null);
  if (!collaborationIdentityRef.current) {
    collaborationIdentityRef.current = createBlockClientIdentity();
  }
  if (!outboxStoreRef.current) {
    outboxStoreRef.current = createBlockOutboxStore();
  }
  const deferredLocalEventRef = useRef([]);
  const deferredLocalTimerRef = useRef(null);
  const collaborationConflictSnapshotRef = useRef(null);
  const collabRef = useRef({
    epoch: blockDocument?.epoch || null,
    rev: 0,
    workspaceHash: blockDocument?.workspace_hash || null,
    outbox: [],
    inFlightOpId: null,
    syncing: !getBlockProtocolCompatibility(blockDocument?.protocol_version).compatible,
    catchUpAfterRetry: false,
  });
  const pointerPresenceRef = useRef(null);
  const draggingPresenceRef = useRef(null);
  const fieldPresenceRef = useRef(null);
  const activeCategoryIdRef = useRef(DEFAULT_TOOLBOX_CATEGORY);
  const enabledExtensionsRef = useRef(readEnabledExtensionsFromWorkspaceJson(blockDocument?.workspace_json));
  const flyoutWidthRef = useRef(SPIKE_FLYOUT_DEFAULT_WIDTH);
  const resizingFlyoutRef = useRef(false);
  const remoteBlockPresenceRef = useRef([]);
  const latestContextRef = useRef(null);
  const flyoutResizeSessionRef = useRef(null);
  const modalRef = useRef(null);
  const closeButtonRef = useRef(null);
  const lastFocusedElementRef = useRef(null);
  const variableModalRef = useRef(null);
  const variableLastFocusedElementRef = useRef(null);
  const [generatedCode, setGeneratedCode] = useState("");
  const [enabledExtensions, setEnabledExtensions] = useState(enabledExtensionsRef.current);
  const [extensionsModalOpen, setExtensionsModalOpen] = useState(false);
  const [myBlockComposerOpen, setMyBlockComposerOpen] = useState(false);
  const [variableDialog, setVariableDialog] = useState(null);
  const [variableName, setVariableName] = useState("");
  const [flyoutWidth, setFlyoutWidth] = useState(SPIKE_FLYOUT_DEFAULT_WIDTH);
  const [isResizingFlyout, setIsResizingFlyout] = useState(false);
  const [isFlyoutOpen, setIsFlyoutOpen] = useState(true);
  const [collaborationConflict, setCollaborationConflict] = useState(false);
  const [remoteDecorations, setRemoteDecorations] = useState({
    pointers: [],
    selections: [],
    editing: [],
  });

  const remoteBlockPresence = useMemo(
    () =>
      (presence || [])
        .map((person, index) => ({
          ...person,
          block_presence: person?.block_presence || null,
          accent: person?.color || HOST_BADGE_COLORS[index % HOST_BADGE_COLORS.length],
        }))
        .filter(
          (person) =>
            (person.sid ? person.sid !== currentSocketId : person.user_id !== currentUserId) &&
            person.block_presence &&
            person.block_presence.documentId === blockDocument?.id,
        ),
    [blockDocument?.id, currentSocketId, currentUserId, presence],
  );

  remoteBlockPresenceRef.current = remoteBlockPresence;
  latestContextRef.current = {
    documentId: blockDocument?.id || null,
    socket,
    socketProjectId,
    canEdit,
    onWorkspaceJsonChange,
    onGeneratedCodeChange,
  };

  const updateToolbox = (workspace, nextExtensions, preferredCategoryId = activeCategoryIdRef.current) => {
    if (!workspace || typeof workspace.updateToolbox !== "function") return;
    const toolbox = workspace.getToolbox?.();
    if (!toolbox) return;
    syncWorkspaceExtensionMeta(workspace, nextExtensions);
    try {
      workspace.updateToolbox(buildSpikeToolbox(nextExtensions));
    } catch {
      return;
    }
    tuneFlyout(workspace);
    const nextCategoryId = preferredCategoryId || DEFAULT_TOOLBOX_CATEGORY;
    selectToolboxCategory(workspace, nextCategoryId);
  };

  const applyFlyoutWidth = (width) => {
    const nextWidth = clampFlyoutWidth(width);
    flyoutWidthRef.current = nextWidth;
    setFlyoutWidth(nextWidth);
    const workspace = workspaceRef.current;
    if (!workspace) return;
    workspace.__pycollabSpikeFlyoutWidth = nextWidth;
    constrainFlyoutWidth(workspace);
    workspace.resizeContents?.();
    Blockly.svgResize(workspace);
  };

  const handleFlyoutResizePointerDown = (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    flyoutResizeSessionRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: flyoutWidthRef.current,
    };
    resizingFlyoutRef.current = true;
    setIsResizingFlyout(true);
  };

  const handleFlyoutResizePointerMove = (event) => {
    const session = flyoutResizeSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    event.preventDefault();
    applyFlyoutWidth(session.startWidth + event.clientX - session.startX);
  };

  const handleFlyoutResizePointerEnd = (event) => {
    const session = flyoutResizeSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    flyoutResizeSessionRef.current = null;
    resizingFlyoutRef.current = false;
    setIsResizingFlyout(false);
  };

  const handleFlyoutResizeKeyDown = (event) => {
    const keyDeltas = {
      ArrowLeft: event.shiftKey ? -32 : -16,
      ArrowRight: event.shiftKey ? 32 : 16,
    };
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      applyFlyoutWidth(event.key === "Home" ? SPIKE_FLYOUT_MIN_WIDTH : SPIKE_FLYOUT_MAX_WIDTH);
      return;
    }
    if (!keyDeltas[event.key]) return;
    event.preventDefault();
    applyFlyoutWidth(flyoutWidthRef.current + keyDeltas[event.key]);
  };

  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return undefined;
    const flyout = workspace.getFlyout?.();
    if (!isFlyoutOpen) {
      flyout?.hide?.();
    }
    const resize = () => {
      if (isFlyoutOpen) tuneFlyout(workspace);
      workspace.resizeContents?.();
      Blockly.svgResize(workspace);
      scheduleOverlayRefresh();
    };
    const frame = window.requestAnimationFrame(() => {
      resize();
      window.requestAnimationFrame(resize);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [fullscreen, isFlyoutOpen]);

  const scheduleOverlayRefresh = () => {
    if (overlayFrameRef.current || !viewportRef.current) return;
    overlayFrameRef.current = window.requestAnimationFrame(() => {
      overlayFrameRef.current = null;
      const viewport = viewportRef.current;
      const workspace = workspaceRef.current;
      if (!viewport || !workspace) {
        setRemoteDecorations({ pointers: [], selections: [], editing: [] });
        return;
      }

      const layerRect = viewport.getBoundingClientRect();
      const nextPointers = [];
      const nextSelections = [];
      const nextEditing = [];

      remoteBlockPresenceRef.current.forEach((person) => {
        const blockPresence = person?.block_presence;
        if (!blockPresence) return;

        const pointer = blockPresence.pointer;
        if (pointer && pointer.inside !== false) {
          const normalizedX = Number.isFinite(pointer.u)
            ? Number(pointer.u)
            : Number(pointer.x || 0) / Number(pointer.width || 1);
          const normalizedY = Number.isFinite(pointer.v)
            ? Number(pointer.v)
            : Number(pointer.y || 0) / Number(pointer.height || 1);
          nextPointers.push({
            key: `pointer-${person.sid || person.user_id}`,
            color: person.accent,
            label: sanitizeText(person.name, `User ${person.user_id}`),
            x: Math.max(0, Math.min(1, normalizedX)) * layerRect.width,
            y: Math.max(0, Math.min(1, normalizedY)) * layerRect.height,
          });
        }

        const selectedIds = Array.from(
          new Set(
            [
              ...(Array.isArray(blockPresence.selectedBlockIds) ? blockPresence.selectedBlockIds : []),
              blockPresence.activeBlockId,
              blockPresence.selectedBlockId,
            ].filter((value) => typeof value === "string" && value),
          ),
        );

        selectedIds.forEach((blockId) => {
          const block = workspace.getBlockById?.(blockId);
          const svgRoot = resolveBlockSvgRoot(block);
          if (!(svgRoot instanceof SVGElement)) return;
          const rect = svgRoot.getBoundingClientRect();
          if (!rect.width || !rect.height) return;

          nextSelections.push({
            key: `${person.sid || person.user_id}-${blockId}`,
            color: person.accent,
            label: sanitizeText(person.name, `User ${person.user_id}`),
            left: rect.left - layerRect.left - 6,
            top: rect.top - layerRect.top - 6,
            width: rect.width + 12,
            height: rect.height + 12,
            dragging: blockPresence?.dragging?.blockId === blockId,
          });
        });

        if (blockPresence?.editingField) {
          const fieldLabel = sanitizeText(blockPresence.editingField?.name, "field");
          const valueLabel = sanitizeText(blockPresence.editingField?.value, "");
          nextEditing.push({
            key: `editing-${person.sid || person.user_id}`,
            color: person.accent,
            label: valueLabel
              ? `${sanitizeText(person.name, `User ${person.user_id}`)} editing ${fieldLabel}: ${valueLabel}`
              : `${sanitizeText(person.name, `User ${person.user_id}`)} editing ${fieldLabel}`,
          });
        }
      });

      setRemoteDecorations({
        pointers: nextPointers,
        selections: nextSelections,
        editing: nextEditing,
      });
    });
  };

  const sendNextOutbox = () => {
    const context = latestContextRef.current;
    const st = collabRef.current;
    const next = st.outbox[0];
    if (
      !next ||
      st.inFlightOpId ||
      st.syncing ||
      !context?.socket?.connected ||
      !context.socketProjectId ||
      !context.documentId
    ) {
      return;
    }

    st.inFlightOpId = next.opId;
    context.socket.emit(
      "blocks_op",
      addBlockProtocolIdentity(
        ensureBlockOperationAttempt(next, {
          projectId: context.socketProjectId,
          documentId: context.documentId,
          revision: st.rev,
          epoch: st.epoch,
          workspaceHash: st.workspaceHash,
        }),
        collaborationIdentityRef.current,
      ),
    );
  };

  const persistOutbox = () => {
    const key = outboxDocumentKeyRef.current;
    if (!key) return Promise.resolve(false);
    const st = collabRef.current;
    return outboxStoreRef.current.replace(key, st.epoch, st.outbox);
  };

  const commitWorkspaceModel = (workspaceJson, nextCode) => {
    const context = latestContextRef.current;
    if (!context?.documentId) return;
    currentWorkspaceJsonRef.current = workspaceJson;
    setGeneratedCode(nextCode);
    context.onWorkspaceJsonChange?.(context.documentId, workspaceJson);
    context.onGeneratedCodeChange?.(nextCode);
  };

  const flushWorkspaceModel = (source = "local", events = [], { send = true } = {}) => {
    const workspace = workspaceRef.current;
    const context = latestContextRef.current;
    if (!workspace || !context?.documentId) return;

    const workspaceJson = normalizeWorkspaceJson(serializeWorkspace(workspace, enabledExtensionsRef.current));
    const nextCode = generateWorkspaceCode(workspace);
    const previousWorkspaceJson = currentWorkspaceJsonRef.current;

    if (workspaceJson === previousWorkspaceJson) {
      setGeneratedCode(nextCode);
      context.onGeneratedCodeChange?.(nextCode);
      return;
    }

    commitWorkspaceModel(workspaceJson, nextCode);

    if (source === "local" && collaborationConflictSnapshotRef.current) {
      collaborationConflictSnapshotRef.current = updateBlockConflictLocalWorkspace(
        collaborationConflictSnapshotRef.current,
        workspaceJson,
      );
    }

    if (source !== "local" || !context.canEdit || !context.socketProjectId) {
      return;
    }

    const st = collabRef.current;
    st.outbox.push(
      createBlockOperationEntry({
        opId: collaborationIdentityRef.current.nextOperationId(),
        events,
        workspaceJson,
        serializeEvent: (event) => {
          if (event && typeof event === "object" && typeof event.type === "string" && !event.toJson) {
            return JSON.parse(JSON.stringify(event));
          }
          return serializeBlocklyEvent(event);
        },
      }),
    );
    const persisted = persistOutbox();
    if (send) void persisted.finally(sendNextOutbox);
  };

  const flushDeferredLocalChange = ({ send = true } = {}) => {
    const events = deferredLocalEventRef.current;
    deferredLocalEventRef.current = [];
    if (deferredLocalTimerRef.current) {
      window.clearTimeout(deferredLocalTimerRef.current);
      deferredLocalTimerRef.current = null;
    }
    if (events.length) {
      flushWorkspaceModel("local", events, { send });
    }
  };

  const scheduleDeferredLocalFlush = (event) => {
    const eventJson = serializeBlocklyEvent(event);
    if (eventJson.type) {
      deferredLocalEventRef.current.push(eventJson);
    }
    if (deferredLocalTimerRef.current) {
      return;
    }
    deferredLocalTimerRef.current = window.setTimeout(() => {
      deferredLocalTimerRef.current = null;
      if (!draggingPresenceRef.current) {
        flushDeferredLocalChange();
      }
    }, LOCAL_FLUSH_DELAY_MS);
  };

  const applyRemoteBlocklyEvents = (eventJsonList, workspaceJson, { verifySnapshot = true } = {}) => {
    const workspace = workspaceRef.current;
    if (
      !workspace ||
      !eventJsonList.length ||
      eventJsonList.some((eventJson) => !isReplayableRemoteEvent(eventJson))
    ) {
      return false;
    }

    const normalizedWorkspaceJson = normalizeWorkspaceJson(workspaceJson);
    const nextExtensions = readEnabledExtensionsFromWorkspaceJson(normalizedWorkspaceJson);
    if (!sameExtensionSet(enabledExtensionsRef.current, nextExtensions)) {
      return false;
    }

    applyingRemoteRef.current = true;
    try {
      Blockly.Events.disable();
      for (const eventJson of eventJsonList) {
        Blockly.Events.fromJson(eventJson, workspace).run(true);
      }
    } catch {
      return false;
    } finally {
      Blockly.Events.enable();
      applyingRemoteRef.current = false;
    }

    syncWorkspaceExtensionMeta(workspace, nextExtensions);
    const currentJson = normalizeWorkspaceJson(serializeWorkspace(workspace, enabledExtensionsRef.current));
    if (verifySnapshot && currentJson !== normalizedWorkspaceJson) {
      return false;
    }

    commitWorkspaceModel(verifySnapshot ? normalizedWorkspaceJson : currentJson, generateWorkspaceCode(workspace));
    scheduleOverlayRefresh();
    return true;
  };

  const applyWorkspaceJson = (workspaceJson, source = "remote", { flush = true } = {}) => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const normalizedWorkspaceJson = normalizeWorkspaceJson(workspaceJson);
    const nextExtensions = readEnabledExtensionsFromWorkspaceJson(normalizedWorkspaceJson);
    const nextWorkspace = parseWorkspaceJson(normalizedWorkspaceJson);
    const extensionsChanged = !sameExtensionSet(enabledExtensionsRef.current, nextExtensions);

    applyingRemoteRef.current = true;
    try {
      resetBlocklyInteractionState(workspace);
      Blockly.Events.disable();
      try {
        workspace.setResizesEnabled?.(false);
        workspace.clear();
        Blockly.serialization.workspaces.load(nextWorkspace, workspace);
        if (source !== "local") workspace.clearUndo?.();
      } finally {
        workspace.setResizesEnabled?.(true);
        Blockly.Events.enable();
      }
      syncWorkspaceExtensionMeta(workspace, nextExtensions);
      if (extensionsChanged) {
        enabledExtensionsRef.current = nextExtensions;
        setEnabledExtensions(nextExtensions);
        updateToolbox(workspace, nextExtensions, activeCategoryIdRef.current);
      }
      const finishedLoadingEvent = Blockly.Events.get?.(Blockly.Events.FINISHED_LOADING);
      if (finishedLoadingEvent) {
        Blockly.Events.fire(new finishedLoadingEvent(workspace));
      }
      Blockly.svgResize(workspace);
      workspace.resizeContents?.();
      workspace.recordDragTargets?.();
      resetBlocklyInteractionState(workspace);
    } finally {
      applyingRemoteRef.current = false;
    }
    if (flush) {
      flushWorkspaceModel(source);
    }
    scheduleOverlayRefresh();
  };

  const replayOutboxEvent = (workspace, eventJson) => {
    if (eventJson?.type === BLOCK_SNAPSHOT_EVENT_TYPE) return true;
    if (!isReplayableRemoteEvent(eventJson)) return false;
    const ids = Array.isArray(eventJson.ids) ? eventJson.ids.filter(Boolean) : [];
    if (eventJson.type === Blockly.Events.BLOCK_CREATE && ids.length && ids.every((id) => workspace.getBlockById?.(id))) {
      return true;
    }
    if (eventJson.type === Blockly.Events.BLOCK_DELETE && ids.length && ids.every((id) => !workspace.getBlockById?.(id))) {
      return true;
    }
    try {
      Blockly.Events.fromJson(eventJson, workspace).run(true);
      return true;
    } catch {
      return false;
    }
  };

  const rebaseOutboxOntoSnapshot = (workspaceJson) => {
    const workspace = workspaceRef.current;
    if (!workspace) return false;
    const st = collabRef.current;
    const localEntries = st.outbox.map((entry) => ({
      ...entry,
      events: getBlockOperationEvents(entry).map((event) => ({ ...event })),
    }));
    const replayWorkspace = new Blockly.Workspace();
    let rebuiltEntries = null;

    Blockly.Events.disable();
    try {
      const normalizedSnapshot = normalizeWorkspaceJson(workspaceJson);
      Blockly.serialization.workspaces.load(parseWorkspaceJson(normalizedSnapshot), replayWorkspace);
      syncWorkspaceExtensionMeta(
        replayWorkspace,
        readEnabledExtensionsFromWorkspaceJson(normalizedSnapshot),
      );
      rebuiltEntries = rebuildBlockOperationSnapshots(localEntries, replayWorkspace, {
        replayEvent: replayOutboxEvent,
        applyEntryMetadata: (targetWorkspace, entry) => {
          syncWorkspaceExtensionMeta(
            targetWorkspace,
            readEnabledExtensionsFromWorkspaceJson(entry.workspaceJson),
          );
        },
        serializeWorkspace: (targetWorkspace) =>
          normalizeWorkspaceJson(
            serializeWorkspace(
              targetWorkspace,
              targetWorkspace.pycollabSpike?.extensions || DEFAULT_ENABLED_EXTENSION_IDS,
            ),
          ),
      });
    } catch {
      rebuiltEntries = null;
    } finally {
      Blockly.Events.enable();
      replayWorkspace.dispose();
    }

    if (!rebuiltEntries) return false;

    st.outbox = rebuiltEntries;
    void persistOutbox();
    const mergedJson = rebuiltEntries.length
      ? rebuiltEntries[rebuiltEntries.length - 1].workspaceJson
      : normalizeWorkspaceJson(workspaceJson);
    applyWorkspaceJson(mergedJson, "remote", { flush: false });
    commitWorkspaceModel(mergedJson, generateWorkspaceCode(workspace));
    scheduleOverlayRefresh();
    return true;
  };

  const enterCollaborationConflict = (canonicalWorkspaceJson, metadata = {}) => {
    const st = collabRef.current;
    collaborationConflictSnapshotRef.current = {
      canonicalWorkspaceJson: normalizeWorkspaceJson(canonicalWorkspaceJson),
      localWorkspaceJson: currentWorkspaceJsonRef.current,
      metadata,
    };
    st.inFlightOpId = null;
    st.syncing = true;
    setCollaborationConflict(true);
  };

  const downloadConflictLocalCopy = () => {
    const conflict = collaborationConflictSnapshotRef.current;
    if (!conflict) return;
    const blob = new Blob([conflict.localWorkspaceJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `pycollab-spike-local-${latestContextRef.current?.documentId || "workspace"}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const useSharedWorkspaceAfterConflict = () => {
    const conflict = collaborationConflictSnapshotRef.current;
    const context = latestContextRef.current;
    if (!conflict) return;
    const st = collabRef.current;
    const metadata = conflict.metadata || {};
    applyWorkspaceJson(conflict.canonicalWorkspaceJson, "remote");
    st.outbox = [];
    void persistOutbox();
    st.inFlightOpId = null;
    st.rev = typeof metadata.rev === "number" ? metadata.rev : st.rev;
    if (typeof metadata.epoch === "string" && metadata.epoch) st.epoch = metadata.epoch;
    if (typeof metadata.workspaceHash === "string" && metadata.workspaceHash) {
      st.workspaceHash = metadata.workspaceHash;
    }
    st.syncing = false;
    collaborationConflictSnapshotRef.current = null;
    setCollaborationConflict(false);
    if (context?.socket?.connected && context.socketProjectId && context.documentId) {
      context.socket.emit("blocks_sync_request", {
        projectId: context.socketProjectId,
        documentId: context.documentId,
        fromRev: st.rev,
        ...(st.epoch ? { epoch: st.epoch } : {}),
        ...(st.workspaceHash ? { workspaceHash: st.workspaceHash } : {}),
      });
    }
  };

  const applyQueuedRemoteSnapshot = () => {
    if (draggingPresenceRef.current || !queuedRemoteSnapshotRef.current.length) return;
    const queued = queuedRemoteSnapshotRef.current.splice(0);
    queued.forEach((entry) => entry.apply());
  };

  const emitPresence = () => {
    const workspace = workspaceRef.current;
    const context = latestContextRef.current;
    if (!workspace || !context?.socket?.connected || !context.socketProjectId || !context.documentId) return;
    const metrics = typeof workspace.getMetrics === "function" ? workspace.getMetrics() : null;
    const selected = typeof Blockly.getSelected === "function" ? Blockly.getSelected() : null;
    context.socket.emit("blocks_presence", {
      projectId: context.socketProjectId,
      presence: {
        documentId: context.documentId,
        activeBlockId: selected?.workspace?.id === workspace.id ? selected.id || null : null,
        selectedBlockId: selected?.workspace?.id === workspace.id ? selected.id || null : null,
        selectedBlockIds: selected?.workspace?.id === workspace.id && selected?.id ? [selected.id] : [],
        editingField: fieldPresenceRef.current ? { ...fieldPresenceRef.current } : null,
        dragging: draggingPresenceRef.current ? { ...draggingPresenceRef.current } : null,
        pointer: pointerPresenceRef.current ? { ...pointerPresenceRef.current } : null,
        viewport: metrics
          ? {
              viewLeft: Number(metrics.viewLeft || 0),
              viewTop: Number(metrics.viewTop || 0),
              viewWidth: Number(metrics.viewWidth || 0),
              viewHeight: Number(metrics.viewHeight || 0),
              contentLeft: Number(metrics.contentLeft || 0),
              contentTop: Number(metrics.contentTop || 0),
              scale: Number(workspace.scale || 1),
            }
          : null,
      },
    });
    presenceLastEmitRef.current = Date.now();
  };

  const schedulePresenceEmit = (interval = PRESENCE_INTERVAL_MS) => {
    const context = latestContextRef.current;
    if (!context?.socket || !context.socketProjectId || !context.documentId) return;
    const elapsed = Date.now() - presenceLastEmitRef.current;
    if (!presenceTimerRef.current && elapsed >= interval) {
      emitPresence();
      return;
    }
    if (presenceTimerRef.current) return;
    presenceTimerRef.current = window.setTimeout(() => {
      presenceTimerRef.current = null;
      emitPresence();
    }, Math.max(0, interval - elapsed));
  };

  const stageFieldPresenceClear = () => {
    if (presenceClearTimerRef.current) {
      window.clearTimeout(presenceClearTimerRef.current);
    }
    presenceClearTimerRef.current = window.setTimeout(() => {
      fieldPresenceRef.current = null;
      presenceClearTimerRef.current = null;
      schedulePresenceEmit();
      scheduleOverlayRefresh();
    }, 900);
  };

  useEffect(() => {
    currentWorkspaceJsonRef.current = normalizeWorkspaceJson(blockDocument?.workspace_json || STARTER_WORKSPACE_JSON);
    collabRef.current = {
      epoch: blockDocument?.epoch || null,
      rev: typeof blockDocument?.rev === "number" ? blockDocument.rev : 0,
      workspaceHash: blockDocument?.workspace_hash || null,
      outbox: [],
      inFlightOpId: null,
      syncing: !getBlockProtocolCompatibility(blockDocument?.protocol_version).compatible,
    };
    queuedRemoteSnapshotRef.current = [];
    deferredLocalEventRef.current = [];
    collaborationConflictSnapshotRef.current = null;
    setCollaborationConflict(false);
    pointerPresenceRef.current = null;
    draggingPresenceRef.current = null;
    fieldPresenceRef.current = null;
    presenceLastEmitRef.current = 0;
  }, [blockDocument?.id]);

  useEffect(() => {
    if (!blockDocument?.id) {
      outboxDocumentKeyRef.current = null;
      return undefined;
    }
    const documentKey = blockOutboxDocumentKey(socketProjectId, blockDocument.id);
    outboxDocumentKeyRef.current = documentKey;
    let active = true;
    void outboxStoreRef.current.load(documentKey).then(({ epoch, entries }) => {
      if (!active || outboxDocumentKeyRef.current !== documentKey || !entries.length) return;
      if ((epoch || null) !== (collabRef.current.epoch || null)) {
        void persistOutbox().finally(sendNextOutbox);
        return;
      }
      const recovered = entries.filter(
        (entry) =>
          entry &&
          typeof entry.opId === "string" &&
          typeof entry.workspaceJson === "string" &&
          Array.isArray(entry.events),
      );
      recovered.forEach(clearBlockOperationAttempt);
      if (!recovered.length) return;
      const recoveredIds = new Set(recovered.map((entry) => entry.opId));
      collabRef.current.outbox = [
        ...recovered,
        ...collabRef.current.outbox.filter((entry) => !recoveredIds.has(entry.opId)),
      ];
      void persistOutbox().finally(sendNextOutbox);
    });
    return () => {
      active = false;
    };
  }, [blockDocument?.id, socketProjectId]);

  useEffect(() => {
    ensureSpikeBlocksRegistered();
    installFlyoutExitDragThreshold();
    if (!canvasRef.current) return undefined;

    const startingWorkspaceJson = currentWorkspaceJsonRef.current || STARTER_WORKSPACE_JSON;
    const startingExtensions = readEnabledExtensionsFromWorkspaceJson(startingWorkspaceJson);
    enabledExtensionsRef.current = startingExtensions;
    setEnabledExtensions(startingExtensions);

    const workspace = Blockly.inject(canvasRef.current, {
      toolbox: buildSpikeToolbox(startingExtensions),
      theme: getSpikeTheme(),
      renderer: "zelos",
      media: "/blockly-media/",
      readOnly: !canEdit,
      sounds: false,
      move: {
        drag: true,
        wheel: true,
        scrollbars: true,
      },
      zoom: {
        controls: true,
        wheel: true,
        startScale: SPIKE_BLOCK_SCALE,
        maxScale: 1.8,
        minScale: 0.45,
        scaleSpeed: 1.12,
      },
      grid: {
        spacing: 28,
        length: 2,
        colour: "#dadfe8",
        snap: false,
      },
      trashcan: true,
    });

    workspaceRef.current = workspace;
    if (codeProviderRef) {
      codeProviderRef.current = () => generateWorkspaceCode(workspace);
    }
    workspace.__pycollabSpikeFlyoutWidth = flyoutWidthRef.current;
    installSidebarDeleteArea(workspace);
    installVisibleWorkspaceCleanup(workspace);
    if (import.meta.env.DEV) {
      window.__pycollabSpikeInjectionCount = Number(window.__pycollabSpikeInjectionCount || 0) + 1;
      window.__pycollabSpike = {
        Blockly,
        workspace,
        injectionCount: window.__pycollabSpikeInjectionCount,
        getWorkspace: () => workspaceRef.current,
        getWorkspaceIdentity: () => ({
          workspaceId: workspaceRef.current?.id || null,
          documentId: latestContextRef.current?.documentId || null,
        }),
        getCollab: () => collabRef.current,
        getQueuedRemoteSnapshot: () => queuedRemoteSnapshotRef.current,
        getDraggingPresence: () => draggingPresenceRef.current,
      };
    }
    registerSpikeWorkspaceCallbacks(workspace, {
      onCreateMyBlock: () => setMyBlockComposerOpen(true),
      onCreateVariable: () => {
        setVariableName("");
        setVariableDialog("variable");
      },
      onCreateList: () => {
        setVariableName("");
        setVariableDialog("list");
      },
    });
    applyWorkspaceJson(startingWorkspaceJson, "remote");
    tuneFlyout(workspace);
    selectToolboxCategory(workspace, DEFAULT_TOOLBOX_CATEGORY);

    const handleChange = (event) => {
      if (applyingRemoteRef.current) return;

      if (event.type === Blockly.Events.TOOLBOX_ITEM_SELECT) {
        const selectedToolboxItem = sanitizeText(event.newItem);
        if (selectedToolboxItem) {
          const nextCategoryId = resolveSelectedToolboxCategoryId(workspace, selectedToolboxItem);
          if (nextCategoryId) {
            activeCategoryIdRef.current = nextCategoryId;
            setIsFlyoutOpen(true);
            scrollFlyoutToCategory(workspace, nextCategoryId);
          }
        } else {
          setIsFlyoutOpen(false);
        }
        scheduleOverlayRefresh();
        return;
      }

      if (event.type === Blockly.Events.BLOCK_DRAG) {
        draggingPresenceRef.current =
          event.isStart && sanitizeText(event.blockId)
            ? { blockId: sanitizeText(event.blockId) }
            : null;
        if (!draggingPresenceRef.current) {
          keepBlockOnVisibleCanvas(workspace, workspace.getBlockById(event.blockId));
          window.setTimeout(() => {
            flushDeferredLocalChange({ send: false });
            applyQueuedRemoteSnapshot();
            sendNextOutbox();
          }, 0);
        }
        schedulePresenceEmit();
        scheduleOverlayRefresh();
      }

      if (
        event.type === Blockly.Events.BLOCK_FIELD_INTERMEDIATE_CHANGE ||
        (event.type === Blockly.Events.BLOCK_CHANGE && event.element === "field")
      ) {
        const selectedId =
          sanitizeText(event.blockId) ||
          (typeof Blockly.getSelected === "function" ? sanitizeText(Blockly.getSelected()?.id) : "");
        fieldPresenceRef.current = {
          blockId: selectedId || null,
          name: sanitizeText(event.name, "field"),
          value: sanitizeText(event.newValue, ""),
        };
        stageFieldPresenceClear();
        schedulePresenceEmit();
        scheduleOverlayRefresh();
      }

      if (event.isUiEvent) {
        schedulePresenceEmit();
        scheduleOverlayRefresh();
        return;
      }

      scheduleDeferredLocalFlush(event);
      schedulePresenceEmit();
      scheduleOverlayRefresh();
    };

    workspace.addChangeListener(handleChange);

    const handleResize = () => {
      Blockly.svgResize(workspace);
      scheduleOverlayRefresh();
    };

    const updatePointerPresence = (event) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect?.width || !rect?.height) return;
      const x = Math.max(0, Math.min(event.clientX - rect.left, rect.width));
      const y = Math.max(0, Math.min(event.clientY - rect.top, rect.height));
      pointerPresenceRef.current = {
        u: x / rect.width,
        v: y / rect.height,
        x,
        y,
        width: rect.width,
        height: rect.height,
        inside: true,
        capturedAt: Date.now(),
      };
      schedulePresenceEmit();
    };

    const handlePointerLeave = () => {
      pointerPresenceRef.current = null;
      schedulePresenceEmit();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") handlePointerLeave();
    };

    window.addEventListener("resize", handleResize);
    const viewport = viewportRef.current;
    const overlayFrameIdRef = overlayFrameRef;
    const presenceTimerIdRef = presenceTimerRef;
    const presenceClearTimerIdRef = presenceClearTimerRef;
    const deferredLocalTimerIdRef = deferredLocalTimerRef;
    const deferredLocalEventStateRef = deferredLocalEventRef;
    const workspaceInstanceRef = workspaceRef;
    viewport?.addEventListener("pointermove", updatePointerPresence);
    viewport?.addEventListener("pointerenter", updatePointerPresence);
    viewport?.addEventListener("pointerleave", handlePointerLeave);
    viewport?.addEventListener("lostpointercapture", handlePointerLeave);
    window.addEventListener("blur", handlePointerLeave);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    const viewportResizeObserver = new window.ResizeObserver(() => scheduleOverlayRefresh());
    if (viewport) viewportResizeObserver.observe(viewport);
    handleResize();

    return () => {
      if (codeProviderRef) codeProviderRef.current = null;
      window.removeEventListener("resize", handleResize);
      viewport?.removeEventListener("pointermove", updatePointerPresence);
      viewport?.removeEventListener("pointerenter", updatePointerPresence);
      viewport?.removeEventListener("pointerleave", handlePointerLeave);
      viewport?.removeEventListener("lostpointercapture", handlePointerLeave);
      window.removeEventListener("blur", handlePointerLeave);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      viewportResizeObserver.disconnect();
      if (presenceTimerIdRef.current) {
        window.clearTimeout(presenceTimerIdRef.current);
        presenceTimerIdRef.current = null;
      }
      if (presenceClearTimerIdRef.current) {
        window.clearTimeout(presenceClearTimerIdRef.current);
        presenceClearTimerIdRef.current = null;
      }
      if (overlayFrameIdRef.current) {
        window.cancelAnimationFrame(overlayFrameIdRef.current);
        overlayFrameIdRef.current = null;
      }
      if (deferredLocalTimerIdRef.current) {
        window.clearTimeout(deferredLocalTimerIdRef.current);
        deferredLocalTimerIdRef.current = null;
      }
      deferredLocalEventStateRef.current = [];
      workspace.removeChangeListener(handleChange);
      workspace.dispose();
      if (import.meta.env.DEV && window.__pycollabSpike?.workspace === workspace) {
        delete window.__pycollabSpike;
      }
      workspaceInstanceRef.current = null;
    };
  }, [blockDocument?.id, canEdit]);

  useEffect(() => {
    if (!extensionsModalOpen) {
      lastFocusedElementRef.current?.focus?.();
      lastFocusedElementRef.current = null;
      return undefined;
    }

    lastFocusedElementRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const modalNode = modalRef.current;
    const getFocusableElements = () =>
      Array.from(
        modalNode?.querySelectorAll(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) || [],
      ).filter((element) => element instanceof HTMLElement && !element.hasAttribute("disabled"));

    const focusables = getFocusableElements();
    (closeButtonRef.current || focusables[0] || modalNode)?.focus?.();

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setExtensionsModalOpen(false);
        return;
      }
      if (event.key !== "Tab") {
        return;
      }
      const items = getFocusableElements();
      if (!items.length) {
        event.preventDefault();
        modalNode?.focus?.();
        return;
      }
      const currentIndex = items.indexOf(document.activeElement);
      const nextIndex = event.shiftKey
        ? currentIndex <= 0
          ? items.length - 1
          : currentIndex - 1
        : currentIndex === -1 || currentIndex === items.length - 1
          ? 0
          : currentIndex + 1;
      event.preventDefault();
      items[nextIndex]?.focus?.();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [extensionsModalOpen]);

  useEffect(() => {
    if (!variableDialog) {
      variableLastFocusedElementRef.current?.focus?.();
      variableLastFocusedElementRef.current = null;
      return undefined;
    }

    variableLastFocusedElementRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const modalNode = variableModalRef.current;
    const getFocusableElements = () =>
      Array.from(
        modalNode?.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) || [],
      ).filter((element) => element instanceof HTMLElement && !element.hasAttribute("disabled"));

    modalNode?.querySelector("input")?.focus?.();
    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setVariableDialog(null);
        return;
      }
      if (event.key !== "Tab") return;
      const items = getFocusableElements();
      if (!items.length) {
        event.preventDefault();
        modalNode?.focus?.();
        return;
      }
      const currentIndex = items.indexOf(document.activeElement);
      const nextIndex = event.shiftKey
        ? currentIndex <= 0
          ? items.length - 1
          : currentIndex - 1
        : currentIndex === -1 || currentIndex === items.length - 1
          ? 0
          : currentIndex + 1;
      event.preventDefault();
      items[nextIndex]?.focus?.();
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [variableDialog]);

  useEffect(() => {
    if (!workspaceRef.current || !blockDocument?.id) return;
    const nextWorkspaceJson = normalizeWorkspaceJson(blockDocument.workspace_json || STARTER_WORKSPACE_JSON);
    if (currentWorkspaceJsonRef.current === nextWorkspaceJson) {
      scheduleOverlayRefresh();
      return;
    }
    // Socket operations are authoritative while local edits are queued. Applying a
    // parent snapshot here can otherwise put an older full document over the outbox.
    flushDeferredLocalChange({ send: false });
    if (collabRef.current.outbox.length) {
      sendNextOutbox();
      return;
    }
    if (draggingPresenceRef.current) {
      enqueueBoundedBlockUpdate(
        queuedRemoteSnapshotRef.current,
        () => applyWorkspaceJson(nextWorkspaceJson, "remote"),
        {
          applyFreshSnapshot: () => {
            collabRef.current.syncing = true;
            socket?.emit("blocks_sync_request", {
              projectId: socketProjectId,
              documentId: blockDocument.id,
              fromRev: collabRef.current.rev,
              ...(collabRef.current.epoch ? { epoch: collabRef.current.epoch } : {}),
              ...(collabRef.current.workspaceHash
                ? { workspaceHash: collabRef.current.workspaceHash }
                : {}),
            });
          },
        },
      );
      return;
    }
    applyWorkspaceJson(nextWorkspaceJson, "remote");
  }, [blockDocument?.id, blockDocument?.workspace_json]);

  useEffect(() => {
    scheduleOverlayRefresh();
  }, [remoteBlockPresence]);

  useEffect(() => {
    if (!blockDocument?.id) return undefined;
    const documentId = blockDocument.id;

    const requestSync = (fromRev = collabRef.current.rev) => {
      collabRef.current.syncing = true;
      if (!socket?.connected || !socketProjectId) return false;
      socket.emit("blocks_sync_request", {
        projectId: socketProjectId,
        documentId,
        fromRev,
        ...(collabRef.current.epoch ? { epoch: collabRef.current.epoch } : {}),
        ...(collabRef.current.workspaceHash
          ? { workspaceHash: collabRef.current.workspaceHash }
          : {}),
      });
      return true;
    };

    const queueUntilDragEnds = (apply) => {
      if (!draggingPresenceRef.current) return false;
      enqueueBoundedBlockUpdate(queuedRemoteSnapshotRef.current, apply, {
        applyFreshSnapshot: () => requestSync(collabRef.current.rev),
      });
      return true;
    };

    const acknowledgeOutboxHead = (opId) => {
      const st = collabRef.current;
      const result = acknowledgeHeadBlockOperation(st.outbox, opId);
      if (result.acknowledged && st.inFlightOpId === opId) {
        st.inFlightOpId = null;
      }
      if (result.acknowledged) void persistOutbox();
      return result.acknowledged;
    };

    const continueAfterOwnOperation = () => {
      const st = collabRef.current;
      if (st.catchUpAfterRetry) {
        st.catchUpAfterRetry = false;
        requestSync(st.rev);
        return;
      }
      st.syncing = false;
      sendNextOutbox();
    };

    const serverEpoch = (data) =>
      typeof data?.epoch === "string" && data.epoch ? data.epoch : null;

    const serverWorkspaceHash = (data) =>
      typeof data?.workspaceHash === "string" && data.workspaceHash
        ? data.workspaceHash
        : null;

    const hasServerEpochMismatch = (data) => {
      const epoch = serverEpoch(data);
      return Boolean(epoch && collabRef.current.epoch && epoch !== collabRef.current.epoch);
    };

    const applyServerMetadata = (data, { allowEpochChange = false } = {}) => {
      const st = collabRef.current;
      const epoch = serverEpoch(data);
      if (epoch && (!st.epoch || allowEpochChange || epoch === st.epoch)) {
        st.epoch = epoch;
      }
      const workspaceHash = serverWorkspaceHash(data);
      if (workspaceHash) st.workspaceHash = workspaceHash;
    };

    const handleIncomingOp = (data) => {
      if (data?.documentId && data.documentId !== documentId) return false;
      if (typeof data?.rev !== "number") return false;
      const st = collabRef.current;
      const activeConflict = collaborationConflictSnapshotRef.current;
      if (activeConflict) {
        if (typeof data.workspaceJson === "string") {
          activeConflict.canonicalWorkspaceJson = normalizeWorkspaceJson(data.workspaceJson);
          activeConflict.metadata = data;
        }
        return true;
      }
      if (hasServerEpochMismatch(data)) {
        requestSync(st.rev);
        return true;
      }
      if (!st.epoch) applyServerMetadata({ epoch: data.epoch });
      if (data.rev <= st.rev) {
        if (
          data.rev === st.rev &&
          st.workspaceHash &&
          serverWorkspaceHash(data) &&
          serverWorkspaceHash(data) !== st.workspaceHash
        ) {
          requestSync(st.rev);
          return true;
        }
        return false;
      }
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
      if (queueUntilDragEnds(() => handleIncomingOp(data))) {
        return false;
      }
      flushDeferredLocalChange({ send: false });

      if (acknowledgeOutboxHead(data.opId)) {
        st.rev = data.rev;
        applyServerMetadata(data);
        continueAfterOwnOperation();
        return false;
      }

      if (typeof data.workspaceJson === "string") {
        const hasLocalEdits = st.outbox.length > 0;
        if (hasLocalEdits) {
          if (!rebaseOutboxOntoSnapshot(data.workspaceJson)) {
            enterCollaborationConflict(data.workspaceJson, data);
            return true;
          }
        } else {
          const applied = applyRemoteBlocklyEvents(
            getBlockOperationEvents(data),
            data.workspaceJson,
          );
          if (!applied) applyWorkspaceJson(data.workspaceJson, "remote");
        }
      }
      st.rev = data.rev;
      applyServerMetadata(data);
      return false;
    };

    const handleAck = (data) => {
      if (data?.documentId !== documentId || typeof data?.opId !== "string") return;
      const st = collabRef.current;
      if (hasServerEpochMismatch(data)) {
        st.inFlightOpId = null;
        clearBlockOperationAttempt(
          st.outbox.find((entry) => entry.opId === data.opId),
        );
        requestSync(st.rev);
        return;
      }
      if (!acknowledgeOutboxHead(data.opId)) return;
      if (typeof data.rev === "number" && data.rev > st.rev + 1) {
        requestSync(st.rev);
        return;
      }
      if (typeof data.rev === "number" && data.rev >= st.rev) {
        st.rev = data.rev;
        applyServerMetadata(data);
      }
      continueAfterOwnOperation();
    };

    const handleReject = (data) => {
      if (data?.documentId !== documentId || typeof data?.opId !== "string") return;
      const st = collabRef.current;
      if (st.inFlightOpId !== data.opId && !st.outbox.some((entry) => entry.opId === data.opId)) return;
      if (queueUntilDragEnds(() => handleReject(data))) return;
      st.inFlightOpId = null;
      st.catchUpAfterRetry = false;
      const rejectedEntry = st.outbox.find((entry) => entry.opId === data.opId);
      clearBlockOperationAttempt(rejectedEntry);
      if (hasServerEpochMismatch(data)) {
        requestSync(st.rev);
        return;
      }

      const ops = Array.isArray(data?.ops) ? data.ops : [];
      if (!ops.length) {
        requestSync(st.rev);
        return;
      }

      for (const op of ops) {
        if (handleIncomingOp(op)) return;
      }
      if (typeof data.rev === "number" && data.rev !== st.rev) {
        requestSync(st.rev);
        return;
      }
      const expectedHash = serverWorkspaceHash(data);
      if (expectedHash && st.workspaceHash && expectedHash !== st.workspaceHash) {
        requestSync(st.rev);
        return;
      }
      applyServerMetadata(data);
      st.syncing = false;
      sendNextOutbox();
    };

    const handleSnapshot = (data) => {
      if (data?.documentId !== documentId || typeof data?.workspaceJson !== "string") return;
      if (queueUntilDragEnds(() => handleSnapshot(data))) return;
      const st = collabRef.current;
      const activeConflict = collaborationConflictSnapshotRef.current;
      if (activeConflict) {
        activeConflict.canonicalWorkspaceJson = normalizeWorkspaceJson(data.workspaceJson);
        activeConflict.metadata = data;
        return;
      }
      const epochChanged = hasServerEpochMismatch(data);
      if (!epochChanged && typeof data.rev === "number" && data.rev < st.rev) return;
      if (epochChanged && st.outbox.length) {
        enterCollaborationConflict(data.workspaceJson, data);
        return;
      }
      const pendingHead = st.outbox[0];
      const snapshotResolution = classifyBlockOperationSnapshot(
        pendingHead,
        data.opId,
      );
      if (snapshotResolution === "retry") {
        st.inFlightOpId = null;
        st.syncing = false;
        st.catchUpAfterRetry = true;
        sendNextOutbox();
        return;
      }
      if (snapshotResolution === "reject") {
        clearBlockOperationAttempt(pendingHead);
        st.catchUpAfterRetry = false;
      }
      flushDeferredLocalChange({ send: false });
      if (st.outbox.length && !rebaseOutboxOntoSnapshot(data.workspaceJson)) {
        enterCollaborationConflict(data.workspaceJson, data);
        return;
      }
      if (!st.outbox.length) {
        applyWorkspaceJson(data.workspaceJson, "remote");
      }
      st.rev = typeof data.rev === "number" ? data.rev : st.rev;
      applyServerMetadata(data, { allowEpochChange: true });
      st.inFlightOpId = null;
      st.syncing = false;
      sendNextOutbox();
    };

    const handleIncomingOps = (data) => {
      if (data?.documentId !== documentId || !Array.isArray(data?.ops)) return;
      if (queueUntilDragEnds(() => handleIncomingOps(data))) return;
      const st = collabRef.current;
      if (hasServerEpochMismatch(data)) {
        requestSync(st.rev);
        return;
      }
      if (!st.epoch) applyServerMetadata({ epoch: data.epoch });
      for (const op of data.ops) {
        if (handleIncomingOp(op)) return;
      }
      if (typeof data.rev === "number" && data.rev !== st.rev) {
        requestSync(st.rev);
        return;
      }
      const expectedHash = serverWorkspaceHash(data);
      if (expectedHash && st.workspaceHash && expectedHash !== st.workspaceHash) {
        requestSync(st.rev);
        return;
      }
      applyServerMetadata(data);
      st.syncing = false;
      sendNextOutbox();
    };

    const handleConnect = () => {
      const st = collabRef.current;
      st.inFlightOpId = null;
      const pendingHead = st.outbox[0];
      if (pendingHead?.attemptPayload) {
        st.catchUpAfterRetry = true;
        st.syncing = false;
        sendNextOutbox();
      } else {
        st.catchUpAfterRetry = false;
        requestSync(st.rev);
      }
      presenceLastEmitRef.current = 0;
      schedulePresenceEmit(0);
    };

    const handleDisconnect = () => {
      collabRef.current.inFlightOpId = null;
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
    if (socket?.connected) {
      handleConnect();
    }

    return () => {
      socket?.off("blocks_op_ack", handleAck);
      socket?.off("blocks_op_reject", handleReject);
      socket?.off("blocks_snapshot", handleSnapshot);
      socket?.off("blocks_op", handleIncomingOp);
      socket?.off("blocks_ops", handleIncomingOps);
      socket?.off("connect", handleConnect);
      socket?.off("disconnect", handleDisconnect);
    };
  }, [blockDocument?.id, canEdit, socket, socketProjectId]);

  useEffect(() => {
    const documentId = blockDocument?.id;
    return () => {
      if (!documentId || !socket?.connected || !socketProjectId) return;
      socket.emit("blocks_presence", {
        projectId: socketProjectId,
        presence: null,
      });
    };
  }, [blockDocument?.id, socket, socketProjectId]);

  const toggleExtensionPack = (packId) => {
    const workspace = workspaceRef.current;
    const isEnabled = enabledExtensions.includes(packId);
    const nextExtensions = isEnabled ? enabledExtensions.filter((value) => value !== packId) : [...enabledExtensions, packId];
    const nextCategoryId = getExtensionCategoryId(packId);
    const preferredCategoryId =
      isEnabled && activeCategoryIdRef.current === nextCategoryId
        ? DEFAULT_TOOLBOX_CATEGORY
        : !isEnabled && nextCategoryId
          ? nextCategoryId
          : activeCategoryIdRef.current;
    enabledExtensionsRef.current = nextExtensions;
    setEnabledExtensions(nextExtensions);
    if (workspace) {
      activeCategoryIdRef.current = preferredCategoryId;
      updateToolbox(workspace, nextExtensions, preferredCategoryId);
      flushWorkspaceModel("local", [{}]);
      schedulePresenceEmit();
      scheduleOverlayRefresh();
    }
  };

  const saveMyBlock = (draft) => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    const definition = createSpikeMyBlockDefinition(workspace, draft);
    if (!definition) return;
    setMyBlockComposerOpen(false);
    activeCategoryIdRef.current = "my-blocks";
    updateToolbox(workspace, enabledExtensionsRef.current, "my-blocks");
    schedulePresenceEmit();
    scheduleOverlayRefresh();
  };

  const saveVariable = (event) => {
    event.preventDefault();
    const workspace = workspaceRef.current;
    const name = variableName.replace(/\s+/g, " ").trim();
    if (!workspace || !name) return;
    const existing = workspace
      .getVariableMap()
      .getAllVariables()
      .find((variable) => variable.name.toLowerCase() === name.toLowerCase());
    if (existing) return;
    workspace.createVariable(name, variableDialog === "list" ? "list" : "");
    setVariableDialog(null);
    activeCategoryIdRef.current = "variables";
    updateToolbox(workspace, enabledExtensionsRef.current, "variables");
    schedulePresenceEmit();
    scheduleOverlayRefresh();
  };

  return (
    <div
      className={`spike-blocks-shell ${showGeneratedCode ? "with-preview" : ""} ${
        isResizingFlyout ? "is-resizing-flyout" : ""
      } ${isFlyoutOpen ? "" : "is-spike-flyout-collapsed"}`}
      style={{ "--spike-flyout-width": `${fullscreen ? flyoutWidth : Math.min(flyoutWidth, 280)}px` }}
    >
      <div className="spike-blocks-stage">
        <div ref={viewportRef} className="spike-blocks-viewport">
          <div ref={canvasRef} className="spike-blocks-canvas" />
          {collaborationConflict && (
            <div className="spike-collaboration-conflict" role="alert">
              <div>
                <strong>Some local edits could not be reapplied safely.</strong>
                <span>Download your local copy before returning to the shared workspace.</span>
              </div>
              <div className="spike-collaboration-conflict-actions">
                <button type="button" onClick={downloadConflictLocalCopy}>
                  Download local copy
                </button>
                <button type="button" onClick={useSharedWorkspaceAfterConflict}>
                  Use shared workspace
                </button>
              </div>
            </div>
          )}
          {!fullscreen && onRequestFullscreen && (
            <button
              type="button"
              className="spike-canvas-fullscreen-btn"
              onClick={onRequestFullscreen}
              title="Open SPIKE editor full screen"
              aria-label="Open SPIKE editor full screen"
            >
              <FiMaximize2 size={18} />
            </button>
          )}
          <div className="spike-blocks-overlay" aria-hidden="true">
            {remoteDecorations.selections.map((selection) => (
              <div
                key={selection.key}
                className={`spike-remote-selection ${selection.dragging ? "is-dragging" : ""}`}
                style={{
                  left: `${selection.left}px`,
                  top: `${selection.top}px`,
                  width: `${selection.width}px`,
                  height: `${selection.height}px`,
                  "--selection-color": selection.color,
                }}
              >
                <span className="spike-remote-selection-tag">{selection.label}</span>
              </div>
            ))}
            {remoteDecorations.pointers.map((pointer) => (
              <div
                key={pointer.key}
                className="spike-remote-pointer"
                style={{
                  left: `${pointer.x}px`,
                  top: `${pointer.y}px`,
                  "--pointer-color": pointer.color,
                }}
              >
                <span className="spike-remote-pointer-dot" />
                <span className="spike-remote-pointer-label">{pointer.label}</span>
              </div>
            ))}
            {remoteDecorations.editing.length > 0 && (
              <div className="spike-remote-editing-stack">
                {remoteDecorations.editing.map((editing) => (
                  <div key={editing.key} className="spike-remote-editing-pill">
                    <span className="spike-remote-editing-swatch" style={{ "--editing-color": editing.color }} />
                    <span>{editing.label}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div
            className="spike-flyout-resize-handle"
            role="separator"
            aria-label="Resize block sidebar"
            aria-orientation="vertical"
            aria-valuemin={SPIKE_FLYOUT_MIN_WIDTH}
            aria-valuemax={SPIKE_FLYOUT_MAX_WIDTH}
            aria-valuenow={Math.round(flyoutWidth)}
            tabIndex={0}
            onPointerDown={handleFlyoutResizePointerDown}
            onPointerMove={handleFlyoutResizePointerMove}
            onPointerUp={handleFlyoutResizePointerEnd}
            onPointerCancel={handleFlyoutResizePointerEnd}
            onLostPointerCapture={handleFlyoutResizePointerEnd}
            onKeyDown={handleFlyoutResizeKeyDown}
          />

          <div className="spike-toolbox-fixed-rail" aria-hidden="true">
            <button
              type="button"
              className="spike-toolbox-extension-tile"
              onClick={() => setExtensionsModalOpen(true)}
              title="Show block extensions"
              aria-label="Show block extensions"
            >
              <span className="spike-toolbox-extension-icon">
                <FiLayers size={18} />
                <span className="spike-toolbox-extension-plus">+</span>
              </span>
            </button>
            <div className="spike-prime-chip">
              <FiZap size={14} />
              <span>SPIKE&#8482; Prime</span>
            </div>
          </div>

          {remoteBlockPresence.length > 0 && (
            <div className="spike-live-chip spike-live-chip-floating">
              <FiCpu size={14} />
              <span>{remoteBlockPresence.length} live</span>
            </div>
          )}
        </div>

        {extensionsModalOpen && (
          <div className="spike-extensions-backdrop" onClick={() => setExtensionsModalOpen(false)}>
            <div
              ref={modalRef}
              className="spike-extensions-modal"
              role="dialog"
              aria-modal="true"
              tabIndex={-1}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="spike-extensions-header">
                <div>
                  <h2>Extensions</h2>
                  <p>Enable the native SPIKE packs you want available in this collaborative workspace.</p>
                </div>
                <button
                  ref={closeButtonRef}
                  type="button"
                  className="spike-extensions-close"
                  onClick={() => setExtensionsModalOpen(false)}
                  title="Close extensions"
                >
                  <FiX size={22} />
                </button>
              </div>

              <div className="spike-extensions-grid">
                {SPIKE_EXTENSION_PACKS.map((pack) => {
                  const enabled = enabledExtensions.includes(pack.id);
                  const Icon = PACK_ICONS[pack.id] || FiLayers;
                  return (
                    <button
                      key={pack.id}
                      type="button"
                      className={`spike-extension-card ${enabled ? "is-enabled" : ""}`}
                      style={{ "--extension-accent": pack.accent }}
                      onClick={() => toggleExtensionPack(pack.id)}
                    >
                      <div className="spike-extension-art">
                        <strong className="spike-extension-art-title">{pack.name}</strong>
                        <span className="spike-extension-art-badge">
                          <Icon size={28} />
                        </span>
                        <span className="spike-extension-art-toggle">
                          {enabled ? <FiCheckCircle size={24} /> : <span className="spike-extension-art-ring" />}
                        </span>
                      </div>
                      <div className="spike-extension-body">
                        <p>{pack.description}</p>
                        <span className="spike-extension-hook">{enabled ? "Enabled" : "Tap to enable"}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {myBlockComposerOpen && (
        <SpikeMyBlockComposer
          onCancel={() => setMyBlockComposerOpen(false)}
          onSave={saveMyBlock}
        />
      )}

      {variableDialog && (
        <div className="spike-variable-overlay" role="dialog" aria-modal="true" aria-labelledby="spike-variable-title">
          <form ref={variableModalRef} className="spike-variable-dialog" onSubmit={saveVariable}>
            <h2 id="spike-variable-title">{variableDialog === "list" ? "Make a List" : "Make a Variable"}</h2>
            <label htmlFor="spike-variable-name">{variableDialog === "list" ? "List name" : "Variable name"}</label>
            <input
              id="spike-variable-name"
              value={variableName}
              onChange={(event) => setVariableName(event.target.value)}
              autoFocus
              autoComplete="off"
              spellCheck="false"
            />
            <div className="spike-variable-actions">
              <button type="button" onClick={() => setVariableDialog(null)}>Cancel</button>
              <button type="submit" disabled={!variableName.trim()}>OK</button>
            </div>
          </form>
        </div>
      )}

      {showGeneratedCode && (
        <aside className="spike-generated-preview">
          <div className="spike-generated-preview-header">Generated main.py</div>
          <pre>{generatedCode}</pre>
        </aside>
      )}
    </div>
  );
}
