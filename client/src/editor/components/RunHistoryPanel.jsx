import { motion, AnimatePresence } from "framer-motion";
import { FiClock, FiZap } from "react-icons/fi";
import { formatRunClockTime, formatRunDuration } from "../runOutput";

export default function RunHistoryPanel({ session }) {
  const { runHistoryOpen, runHistory, successfulRunCount, activeRunReplayId, replayRunOutput, clearRunHistory } = session;

  return (
    <AnimatePresence initial={false}>
      {runHistoryOpen && (
        <motion.div
          className="run-history-panel"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.16 }}
        >
          <div className="run-history-toolbar">
            <div className="run-history-summary">
              <FiZap size={12} />
              <span>
                {runHistory.length
                  ? `${successfulRunCount} of ${runHistory.length} runs succeeded · newest first`
                  : "No runs yet"}
              </span>
            </div>
            <button className="btn-ghost run-history-clear-btn" onClick={clearRunHistory} disabled={!runHistory.length}>
              Clear history
            </button>
          </div>

          {runHistory.length > 0 && (
            <div className="run-history-list">
              {runHistory.map((run) => (
                <button
                  key={run.id}
                  className={`run-history-item ${activeRunReplayId === run.id ? "active" : ""}`}
                  onClick={() => replayRunOutput(run)}
                  title={`Show the output from ${formatRunClockTime(run.finishedAt)} in the console`}
                >
                  <span className={`run-history-status run-history-status-${run.statusTone}`}>{run.statusLabel}</span>
                  <span className="run-history-file">{run.fileName}</span>
                  <span className="run-history-metrics">
                    <FiClock size={11} />
                    {formatRunDuration(run.durationMs)} · {formatRunClockTime(run.finishedAt)}
                    {run.outputChars ? ` · ${run.outputLineCount} lines` : " · no output"}
                  </span>
                  {run.outputWasTrimmed && <span className="run-history-note">Only the last part of the output was kept</span>}
                </button>
              ))}
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
