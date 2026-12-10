import { FiFile, FiMenu, FiMessageSquare, FiPlay, FiSquare, FiTerminal } from "react-icons/fi";

export default function EditorMobileBar({
  isViewerMode,
  layout,
  chat,
  running,
  codeRunner,
  onOpenFiles,
  onOpenCommandPalette,
}) {
  const { sidebarOpen, terminalOpen, setTerminalOpen } = layout;
  const { sessionChatOpen, setSessionChatOpen, unreadChatCount } = chat;
  const { prepareRuntime, runCode, stopCode, runDisabled, runHint, runQueued } = codeRunner;

  return (
    <div className="editor-mobile-bar" role="toolbar" aria-label="Editor actions">
      {!isViewerMode && (
        <button
          type="button"
          className={`editor-mobile-tool ${sidebarOpen ? "active" : ""}`}
          onClick={onOpenFiles}
          aria-pressed={sidebarOpen}
        >
          <FiMenu size={17} />
          <span>Project</span>
        </button>
      )}
      <button type="button" className="editor-mobile-tool" onClick={onOpenCommandPalette}>
        <FiFile size={17} />
        <span>Go to file</span>
      </button>
      {running ? (
        <button type="button" className="editor-mobile-tool editor-mobile-run" onClick={stopCode} title={runHint}>
          <FiSquare size={16} />
          <span>Stop</span>
        </button>
      ) : (
        <button
          type="button"
          className="editor-mobile-tool editor-mobile-run"
          disabled={runDisabled}
          onPointerDown={prepareRuntime}
          onClick={runCode}
          title={runHint}
        >
          {runQueued ? <span className="spinner editor-run-spinner" aria-hidden="true" /> : <FiPlay size={18} fill="currentColor" />}
          <span>Run</span>
        </button>
      )}
      <button
        type="button"
        className={`editor-mobile-tool ${terminalOpen ? "active" : ""}`}
        onClick={() => setTerminalOpen((prev) => !prev)}
        aria-pressed={terminalOpen}
      >
        <FiTerminal size={17} />
        <span>Console</span>
      </button>
      {!isViewerMode && (
        <button
          type="button"
          className={`editor-mobile-tool ${sessionChatOpen ? "active" : ""}`}
          onClick={() => setSessionChatOpen((prev) => !prev)}
          aria-pressed={sessionChatOpen}
        >
          <FiMessageSquare size={17} />
          {unreadChatCount > 0 && <span className="icon-btn-dot" aria-label={`${unreadChatCount} unread`} />}
          <span>Chat</span>
        </button>
      )}
    </div>
  );
}
