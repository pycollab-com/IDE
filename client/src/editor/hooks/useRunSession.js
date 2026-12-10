import { useEffect, useRef, useState } from "react";
import { describeRunOutcome, formatRunDuration, inferPendingPrompt, normalizeTerminalText } from "../runOutput";

const RUN_HISTORY_LIMIT = 12;
const RUN_HISTORY_OUTPUT_CHAR_LIMIT = 24000;
// Scrollback, like a terminal's: the terminal re-renders this on every frame
// of output, so a long-running program can't grow it without bound.
const TERMINAL_OUTPUT_CHAR_LIMIT = 100_000;
const TRIMMED_MARKER = "… earlier output trimmed …\n";

const keepTail = (text, limit) => (text.length > limit ? text.slice(-limit) : text);

export function useRunSession({ setTerminalOpen, resetKey }) {
  const runnerRef = useRef(null);
  const [runtimeReady, setRuntimeReady] = useState(false);
  const runtimeEverReadyRef = useRef(false);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const [liveControlActive, setLiveControlActive] = useState(false);
  const liveControlActiveRef = useRef(false);
  const [output, setOutput] = useState("");
  const outputRef = useRef("");
  const [stdinLine, setStdinLine] = useState("");
  const [awaitingInput, setAwaitingInput] = useState(false);
  const [inputPrompt, setInputPrompt] = useState("");
  const [runHistoryOpen, setRunHistoryOpen] = useState(false);
  const [runHistory, setRunHistory] = useState([]);
  const [activeRunReplayId, setActiveRunReplayId] = useState(null);
  const runMetaRef = useRef({ runId: null, startedAt: 0, fileName: "", capture: null });
  const terminalBodyRef = useRef(null);
  const stdinInputRef = useRef(null);

  useEffect(() => {
    runningRef.current = running;
    liveControlActiveRef.current = liveControlActive;
  });

  useEffect(() => {
    setRunHistory([]);
    setRunHistoryOpen(false);
    setActiveRunReplayId(null);
    runMetaRef.current = { runId: null, startedAt: 0, fileName: "", capture: null };
  }, [resetKey]);

  useEffect(() => {
    if (!terminalBodyRef.current) {
      return;
    }
    terminalBodyRef.current.scrollTop = terminalBodyRef.current.scrollHeight;
  }, [output]);

  useEffect(() => {
    if (awaitingInput && running) {
      stdinInputRef.current?.focus();
    }
  }, [awaitingInput, running]);

  const finalizeRunHistoryEntry = ({ runId, returnCode }) => {
    const finishedAt = Date.now();
    const runCode = Number(returnCode);
    const normalizedReturnCode = Number.isFinite(runCode) ? runCode : 1;
    const meta = runMetaRef.current || {};
    const startedAt =
      Number.isFinite(meta.startedAt) && meta.startedAt > 0 && finishedAt >= meta.startedAt
        ? meta.startedAt
        : finishedAt;
    const durationMs = finishedAt - startedAt;
    const rawOutput =
      typeof meta.capture === "string"
        ? meta.capture
        : outputRef.current || "";
    const output =
      rawOutput.length > RUN_HISTORY_OUTPUT_CHAR_LIMIT
        ? rawOutput.slice(-RUN_HISTORY_OUTPUT_CHAR_LIMIT)
        : rawOutput;
    const outputChars = typeof meta.captureChars === "number" ? meta.captureChars : rawOutput.length;
    const outputWasTrimmed = output.length !== outputChars;
    const outputLineCount = output ? output.split(/\r?\n/).length : 0;
    const outcome = describeRunOutcome(normalizedReturnCode);
    const historyEntry = {
      id: runId || `${finishedAt}-${Math.random().toString(36).slice(2, 8)}`,
      runId: runId || null,
      fileName: meta.fileName || "unknown.py",
      returnCode: normalizedReturnCode,
      statusTone: outcome.tone,
      statusLabel: outcome.label,
      durationMs,
      finishedAt,
      output,
      outputChars,
      outputLineCount,
      outputWasTrimmed,
      usedInput: Boolean(meta.usedInput),
      remote: Boolean(meta.remote),
    };
    setRunHistory((prev) => [historyEntry, ...prev].slice(0, RUN_HISTORY_LIMIT));
    setActiveRunReplayId(null);
    runMetaRef.current = { runId: null, startedAt: 0, fileName: "", capture: null };
    if (liveControlActiveRef.current) {
      liveControlActiveRef.current = false;
      setLiveControlActive(false);
    }
    return historyEntry;
  };

  const setRunState = (state) => {
    const nextRunning = state === "running";
    setRunning(nextRunning);
    runningRef.current = nextRunning;
    if (!nextRunning) {
      setAwaitingInput(false);
      setInputPrompt("");
      if (liveControlActiveRef.current) {
        liveControlActiveRef.current = false;
        setLiveControlActive(false);
      }
    }
  };

  const appendCompilerOutput = (chunk) => {
    const text = normalizeTerminalText(chunk, "");
    if (!text) return;
    // Update the refs once per chunk, here rather than in a state updater,
    // which React may run twice or after a run finishes and reads the capture.
    let next = outputRef.current + text;
    if (next.length > TERMINAL_OUTPUT_CHAR_LIMIT) {
      next = TRIMMED_MARKER + next.slice(-(TERMINAL_OUTPUT_CHAR_LIMIT - TRIMMED_MARKER.length));
    }
    outputRef.current = next;
    if (typeof runMetaRef.current?.capture === "string") {
      runMetaRef.current.capture = keepTail(runMetaRef.current.capture + text, RUN_HISTORY_OUTPUT_CHAR_LIMIT);
      runMetaRef.current.captureChars += text.length;
    }
    setOutput(next);
    const prompt = runningRef.current ? inferPendingPrompt(next) : null;
    if (prompt) {
      if (runMetaRef.current) runMetaRef.current.usedInput = true;
      setAwaitingInput(true);
      setInputPrompt(prompt);
    } else if (runningRef.current) {
      setAwaitingInput(false);
      setInputPrompt("");
    }
  };

  const clearTerminal = () => {
    setOutput("");
    outputRef.current = "";
    setAwaitingInput(false);
    setInputPrompt("");
    setStdinLine("");
    setActiveRunReplayId(null);
  };

  const beginRunCapture = (fileName) => {
    clearTerminal();
    runMetaRef.current = {
      runId: null,
      startedAt: Date.now(),
      fileName: fileName || "unknown.py",
      capture: "",
      captureChars: 0,
    };
  };

  const replayRunOutput = (run) => {
    if (!run) return;
    if (runningRef.current || running) return;
    setOutput(run.output || "");
    outputRef.current = run.output || "";
    setAwaitingInput(false);
    setInputPrompt("");
    setStdinLine("");
    setActiveRunReplayId(run.id);
    setTerminalOpen(true);
  };

  const clearRunHistory = () => {
    setRunHistory([]);
    setActiveRunReplayId(null);
  };

  const latestRun = runHistory[0] || null;
  const successfulRunCount = runHistory.filter((item) => item.returnCode === 0).length;
  const latestRunSummary = latestRun
    ? `${latestRun.statusLabel} · ${formatRunDuration(latestRun.durationMs)}`
    : "";

  return {
    runnerRef,
    runtimeReady,
    setRuntimeReady,
    runtimeEverReadyRef,
    running,
    setRunning,
    runningRef,
    liveControlActive,
    setLiveControlActive,
    liveControlActiveRef,
    output,
    stdinLine,
    setStdinLine,
    awaitingInput,
    setAwaitingInput,
    inputPrompt,
    setInputPrompt,
    runHistoryOpen,
    setRunHistoryOpen,
    runHistory,
    activeRunReplayId,
    runMetaRef,
    terminalBodyRef,
    stdinInputRef,
    finalizeRunHistoryEntry,
    setRunState,
    appendCompilerOutput,
    clearTerminal,
    beginRunCapture,
    replayRunOutput,
    clearRunHistory,
    latestRun,
    successfulRunCount,
    latestRunSummary,
  };
}
