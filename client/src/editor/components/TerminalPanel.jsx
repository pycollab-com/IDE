import { motion, AnimatePresence } from "framer-motion";
import { FiActivity, FiChevronDown, FiClock, FiSlash, FiTerminal } from "react-icons/fi";
import { hubStatusLabel } from "../hubStatus";
import SpikeHostBridgePanel from "../../components/SpikeHostBridgePanel";
import RunHistoryPanel from "./RunHistoryPanel";

export default function TerminalPanel({
  terminalOpen,
  setTerminalOpen,
  isPybricksProject,
  isSpikeProject,
  session,
  remoteHub,
  robotics,
  submitInputLine,
}) {
  const {
    runtimeReady,
    running,
    output,
    stdinLine,
    setStdinLine,
    awaitingInput,
    inputPrompt,
    runHistoryOpen,
    setRunHistoryOpen,
    terminalBodyRef,
    stdinInputRef,
    clearTerminal,
    latestRun,
    latestRunSummary,
  } = session;
  const { remoteHubHost, remoteHubTakenByOther, isRemoteHubGuestMode } = remoteHub;
  const { roboticsHubState, roboticsRuntimeOnline, spikeHostBridgeState } = robotics;
  const usesHub = isPybricksProject || isSpikeProject;
  const connectionLabel = usesHub
    ? hubStatusLabel({ hubState: roboticsHubState, remoteHubHost, isRemoteHubGuestMode, remoteHubTakenByOther })
    : runtimeReady
      ? "Python ready"
      : "Python starts on Run";
  const stdinPlaceholder = isRemoteHubGuestMode
    ? "Only the hub's host can type input"
    : awaitingInput && inputPrompt
      ? inputPrompt
      : "Type input and press Enter";

  return (
    <div className={`panel terminal-pane ${terminalOpen ? "" : "collapsed"}`}>
      <div className="panel-header terminal-header">
        <div className="terminal-title">
          <FiTerminal size={16} />
          <strong>Console</strong>
          <span className={`terminal-connection ${roboticsRuntimeOnline || runtimeReady ? "online" : "offline"}`}>
            {connectionLabel}
          </span>
          {latestRun && (
            <span className={`terminal-last-run terminal-last-run-${latestRun.statusTone}`} title={latestRunSummary}>
              <FiClock size={11} />
              {latestRunSummary}
            </span>
          )}
        </div>
        <div className="terminal-actions">
          <button
            className={`icon-btn ${runHistoryOpen ? "active" : ""}`}
            onClick={() => setRunHistoryOpen((prev) => !prev)}
            aria-label="Run history"
            aria-pressed={runHistoryOpen}
            title={runHistoryOpen ? "Hide run history" : "Show run history"}
          >
            <FiActivity />
          </button>
          <button className="icon-btn" onClick={clearTerminal} aria-label="Clear console" title="Clear console">
            <FiSlash />
          </button>
          <button className="icon-btn" onClick={() => setTerminalOpen(false)} aria-label="Hide console" title="Hide console">
            <FiChevronDown />
          </button>
        </div>
      </div>

      <RunHistoryPanel session={session} />

      {isSpikeProject && <SpikeHostBridgePanel state={spikeHostBridgeState} />}

      <div className="terminal-body" ref={terminalBodyRef}>
        <AnimatePresence mode="wait">
          {output ? (
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              key="output-content"
              className="terminal-output"
            >
              {output}
            </motion.div>
          ) : (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              key="empty-state"
              className="terminal-empty"
            >
              <FiTerminal size={40} />
              <p>{usesHub ? "Program output from the hub appears here." : runtimeReady ? "Press Run to see output here." : "Loading Python…"}</p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {running && (
        <div className="terminal-input-row">
          <input
            ref={stdinInputRef}
            className={`input terminal-input ${awaitingInput ? "terminal-input-awaiting" : ""}`}
            type="text"
            aria-label="Program input"
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            spellCheck="false"
            value={stdinLine}
            placeholder={stdinPlaceholder}
            onChange={(event) => setStdinLine(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                submitInputLine();
              }
            }}
            disabled={isRemoteHubGuestMode}
          />
        </div>
      )}
    </div>
  );
}
