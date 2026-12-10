import { FiChevronLeft, FiCode, FiFile, FiMaximize2, FiMenu, FiMessageSquare, FiPhoneCall, FiPhoneOff, FiPlay, FiSearch, FiSquare, FiTerminal, FiUsers, FiWifi, FiWifiOff, FiZap } from "react-icons/fi";
import { hubStatusLabel } from "../hubStatus";
import { PROJECT_SEARCH_SHORTCUT_LABEL, RUN_SHORTCUT_LABEL } from "../../ui/shortcuts";
import PybricksLiveControl from "../../components/PybricksLiveControl";
import { Skeleton } from "../../components/Skeleton";
import HubInfoControl from "./HubInfoControl";
import HubConnectModal from "./HubConnectModal";
import VoicePanel from "./VoicePanel";

export default function EditorTopBar({
  navigate,
  user,
  projectName,
  canEdit,
  isViewerMode,
  isBlocksProject,
  isPybricksProject,
  isSpikeProject,
  projectApiId,
  editorSkeletonActive,
  currentFile,
  currentBlockDocument,
  isBlockEditorActive,
  isSpikeBlockEditorActive,
  isSpikeFillScreenActive,
  setSpikeBlocksFullscreen,
  showGeneratedBlockCode,
  setShowGeneratedBlockCode,
  projectSearchOpen,
  setProjectSearchOpen,
  setCommandPaletteOpen,
  isEditorEntryActive,
  openEditorEntry,
  layout,
  tree,
  workspace,
  chat,
  voice,
  session,
  remoteHub,
  robotics,
  codeRunner,
}) {
  const { isMobileViewport, setSidebarOpen, terminalOpen, setTerminalOpen } = layout;
  const { fileSearch, setFileSearch, flattenedEditorEntries } = tree;
  const { sessionChatOpen, setSessionChatOpen, unreadChatCount } = chat;
  const { voiceEnabled, voiceJoining, voicePanelOpen, setVoicePanelOpen, voiceParticipants, joinVoiceCall, leaveVoiceCall } = voice;
  const { running, liveControlActive, runtimeReady } = session;
  const {
    remoteHubNotice,
    remoteHubPendingRequests,
    remoteHubHost,
    isRemoteHubHost,
    remoteHubTakenByOther,
    isRemoteHubGuestMode,
    canConnectLocalRoboticsHub,
    respondToRemoteHubRequest,
  } = remoteHub;
  const {
    roboticsHubState,
    roboticsConnectionBusy,
    visibleHubConnected,
    setPybricksConnectModalOpen,
    startLiveControl,
    sendLiveControlCommand,
    stopLiveControl,
    disconnectPybricksHub,
    disconnectSpikeHub,
  } = robotics;
  const { prepareRuntime, runCode, stopCode, runDisabled, runHint, runQueued } = codeRunner;
  const hubLabel = hubStatusLabel({
    hubState: roboticsHubState,
    remoteHubHost,
    isRemoteHubGuestMode,
    remoteHubTakenByOther,
  });
  const hubName = isSpikeProject ? "SPIKE" : "Pybricks";

  return (
    <header className={`editor-topbar ${isViewerMode ? "viewer-topbar-mode" : ""}`}>
      <div className="editor-topbar-left">
        {isSpikeFillScreenActive ? (
          <div className="spike-fill-titlebar">
            <button
              className="icon-btn spike-fill-exit-btn"
              onClick={() => setSpikeBlocksFullscreen(false)}
              aria-label="Exit full screen"
              title="Exit full screen"
            >
              <FiChevronLeft size={18} />
            </button>
            <div className="spike-fill-title">
              <span>{currentBlockDocument?.name || "Blocks"}</span>
              <small>SPIKE blocks</small>
            </div>
          </div>
        ) : isViewerMode ? (
          <div className="viewer-topbar-shell">
            <button className="icon-btn viewer-back-btn" onClick={() => navigate("/")} aria-label="Dashboard" title="Dashboard">
              <FiChevronLeft size={16} />
            </button>
            <div className="viewer-file-switcher">
              <div className="viewer-file-search">
                <FiSearch className="viewer-file-search-icon" size={13} />
                <input
                  className="viewer-file-search-input"
                  placeholder="Search files…"
                  aria-label="Search files"
                  value={fileSearch}
                  onChange={(event) => setFileSearch(event.target.value)}
                />
              </div>
              <div className="viewer-file-tabs" role="tablist" aria-label="Project files">
                {flattenedEditorEntries.map((entry) => (
                  <button
                    key={`viewer-${entry.key}`}
                    className={`viewer-file-tab ${isEditorEntryActive(entry) ? "active" : ""}`}
                    onClick={() => openEditorEntry(entry)}
                    role="tab"
                    aria-selected={isEditorEntryActive(entry)}
                  >
                    {entry.kind === "blocks" ? <FiZap size={12} /> : <FiFile size={12} />}
                    <span>{entry.fullName || entry.name}</span>
                  </button>
                ))}
                {flattenedEditorEntries.length === 0 && <span className="viewer-file-empty">No matching files.</span>}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="editor-file">
              <div className="editor-file-icon">
                {isBlockEditorActive ? (
                  <FiZap size={18} className="file-icon" />
                ) : currentFile?.name?.endsWith(".py") ? (
                  <FiFile size={18} className="file-icon" />
                ) : (
                  <FiFile size={18} className="muted" />
                )}
              </div>
              <div className="editor-file-meta">
                <div className="editor-file-path muted">
                  {editorSkeletonActive ? <Skeleton className="skeleton-editor-file-path" /> : projectName}
                </div>
                <div className="editor-file-name">
                  {editorSkeletonActive ? (
                    <Skeleton className="skeleton-editor-file-name" />
                  ) : isBlockEditorActive ? (
                    currentBlockDocument?.name || "Block file"
                  ) : (
                    currentFile?.name || "No file open"
                  )}
                </div>
              </div>
            </div>
            <div className="editor-status">
              {!canEdit && <span className="chip chip-muted">View only</span>}
              {isBlocksProject && (
                <span className={`chip ${visibleHubConnected ? "chip-success" : "chip-muted"}`}>{hubLabel}</span>
              )}
            </div>
          </>
        )}
      </div>

      <div className="editor-topbar-actions">
        {!isViewerMode && (
          <>
            {isSpikeBlockEditorActive && !isSpikeFillScreenActive && (
              <button
                className="icon-btn"
                onClick={() => setSpikeBlocksFullscreen(true)}
                aria-label="Full screen"
                title="Full screen"
              >
                <FiMaximize2 size={16} />
              </button>
            )}
            {isMobileViewport && (
              <button
                className="icon-btn"
                onClick={() => setSidebarOpen(true)}
                aria-label="Show files"
                title="Show files"
              >
                <FiMenu size={16} />
              </button>
            )}
            <button
              className={`icon-btn${sessionChatOpen ? " active" : ""}`}
              onClick={() => setSessionChatOpen((prev) => !prev)}
              aria-label="Project chat"
              aria-pressed={sessionChatOpen}
              title={sessionChatOpen ? "Hide project chat" : "Show project chat"}
            >
              <FiMessageSquare size={16} />
              {unreadChatCount > 0 && <span className="icon-btn-dot" aria-label={`${unreadChatCount} unread`} />}
            </button>
            <button
              className={`icon-btn${terminalOpen ? " active" : ""}`}
              onClick={() => setTerminalOpen((prev) => !prev)}
              aria-label="Console"
              aria-pressed={terminalOpen}
              title={terminalOpen ? "Hide console" : "Show console"}
            >
              <FiTerminal size={16} />
            </button>
            <button
              className={`icon-btn${projectSearchOpen ? " active" : ""}`}
              onClick={() => {
                setCommandPaletteOpen(false);
                setProjectSearchOpen(true);
              }}
              aria-label="Search all files"
              title={`Search all files (${PROJECT_SEARCH_SHORTCUT_LABEL})`}
            >
              <FiSearch size={16} />
            </button>
            {isBlockEditorActive && (
              <button
                className={`icon-btn${showGeneratedBlockCode ? " active" : ""}`}
                onClick={() => setShowGeneratedBlockCode((prev) => !prev)}
                aria-label="Generated Python"
                aria-pressed={showGeneratedBlockCode}
                title={showGeneratedBlockCode ? "Hide generated Python" : "Show generated Python"}
              >
                <FiCode size={16} />
              </button>
            )}
            {isBlocksProject && visibleHubConnected && (
              <HubInfoControl
                robotics={robotics}
                remoteHub={remoteHub}
                canEdit={canEdit}
                isPybricksProject={isPybricksProject}
              />
            )}
            {isBlocksProject && canConnectLocalRoboticsHub && canEdit && (
              <PybricksLiveControl
                projectId={projectApiId}
                hubType={roboticsHubState?.hubType}
                hubPorts={roboticsHubState?.ports}
                telemetryAvailable={Boolean(roboticsHubState?.telemetryAvailable)}
                connected={Boolean(roboticsHubState?.connected)}
                running={running}
                active={liveControlActive}
                onStart={startLiveControl}
                onCommand={sendLiveControlCommand}
                onStop={stopLiveControl}
              />
            )}
            {isBlocksProject && canConnectLocalRoboticsHub && (
              <button
                className={roboticsHubState?.connected ? "btn-ghost" : "btn-secondary"}
                onClick={() =>
                  roboticsHubState?.connected
                    ? isPybricksProject
                      ? disconnectPybricksHub()
                      : disconnectSpikeHub()
                    : setPybricksConnectModalOpen(true)
                }
                disabled={roboticsConnectionBusy || !runtimeReady}
                title={roboticsHubState?.connected ? `Disconnect the ${hubName} hub` : `Connect a ${hubName} hub over Bluetooth or USB`}
              >
                {roboticsHubState?.connected ? <FiWifiOff size={14} /> : <FiWifi size={14} />}
                {roboticsConnectionBusy ? "Connecting…" : roboticsHubState?.connected ? "Disconnect hub" : "Connect hub"}
              </button>
            )}
            {canEdit && voiceEnabled && (
              <button
                className={`icon-btn${voicePanelOpen ? " active" : ""}`}
                onClick={() => setVoicePanelOpen((prev) => !prev)}
                aria-label={`People in call: ${voiceParticipants.length}`}
                aria-pressed={voicePanelOpen}
                title={voicePanelOpen ? "Hide call" : "Show call"}
              >
                <FiUsers size={16} />
                <span className="voice-count-pill">{voiceParticipants.length}</span>
              </button>
            )}
            {canEdit && (
              <button
                className={voiceEnabled ? "btn-ghost" : "btn-secondary"}
                onClick={() => (voiceEnabled ? leaveVoiceCall() : joinVoiceCall())}
                disabled={voiceJoining}
                title={voiceEnabled ? "Leave the voice call" : "Join a voice call with everyone in this project"}
              >
                {voiceEnabled ? <FiPhoneOff size={14} /> : <FiPhoneCall size={14} />}
                {voiceJoining ? "Joining…" : voiceEnabled ? "Leave call" : "Join call"}
              </button>
            )}
          </>
        )}
        {(!isBlocksProject || !isViewerMode) && (
          <>
            {running ? (
              <button className="btn btn-danger editor-run-btn" onClick={stopCode} title={`${runHint} (${RUN_SHORTCUT_LABEL})`}>
                <FiSquare size={14} /> Stop
              </button>
            ) : (
              <button
                className="btn editor-run-btn"
                disabled={runDisabled}
                onPointerEnter={prepareRuntime}
                onFocus={prepareRuntime}
                onClick={runCode}
                title={runDisabled ? runHint : `${runHint} (${RUN_SHORTCUT_LABEL})`}
              >
                {runQueued ? <span className="spinner editor-run-spinner" aria-hidden="true" /> : <FiPlay fill="currentColor" />} Run
              </button>
            )}
          </>
        )}
      </div>
      <HubConnectModal robotics={robotics} isBlocksProject={isBlocksProject} isSpikeProject={isSpikeProject} />
      <VoicePanel voice={voice} user={user} isViewerMode={isViewerMode} />
      {isBlocksProject && remoteHubNotice && (
        <div className="remote-hub-banner" role="status">
          <FiZap size={14} />
          <span>{remoteHubNotice}</span>
        </div>
      )}
      {isBlocksProject && isRemoteHubHost && remoteHubPendingRequests.length > 0 && (
        <div className="remote-hub-request-stack">
          {remoteHubPendingRequests.map((request) => (
            <div key={request.userId} className="remote-hub-request-card">
              <div className="remote-hub-request-copy">
                <strong>{request.userName}</strong> wants to use your hub.
              </div>
              <div className="remote-hub-request-actions">
                <button
                  className="btn"
                  onClick={() => respondToRemoteHubRequest(request.userId, true)}
                >
                  Allow
                </button>
                <button
                  className="btn-ghost"
                  onClick={() => respondToRemoteHubRequest(request.userId, false)}
                >
                  Decline
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </header>
  );
}
