const ANSI_ESCAPE_REGEX = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const MAX_PROMPT_LENGTH = 120;

export const describeRunOutcome = (returnCode) => {
  if (returnCode === 0) {
    return { tone: "success", label: "Success" };
  }
  if (returnCode === 130) {
    return { tone: "interrupted", label: "Stopped" };
  }
  if (returnCode === -1) {
    return { tone: "timeout", label: "Timed out" };
  }
  return { tone: "failed", label: "Failed" };
};

export const formatRunDuration = (ms) => {
  const safeMs = Number.isFinite(ms) && ms > 0 ? ms : 0;
  if (safeMs >= 1000) {
    return `${(safeMs / 1000).toFixed(safeMs >= 10000 ? 1 : 2)}s`;
  }
  return `${Math.round(safeMs)}ms`;
};

export const formatRunClockTime = (timestamp) =>
  new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

export const inferPendingPrompt = (text) => {
  // A prompt is the unterminated last line, so only the tail matters; longer
  // than this and it's over MAX_PROMPT_LENGTH anyway.
  const normalized = text.slice(-4 * MAX_PROMPT_LENGTH).replace(/\r/g, "");
  if (normalized.endsWith("\n")) {
    return null;
  }

  const lastNewline = normalized.lastIndexOf("\n");
  const trailingLine = normalized.slice(lastNewline + 1).replace(ANSI_ESCAPE_REGEX, "");
  const prompt = trailingLine.trim();

  if (!prompt) {
    return null;
  }

  if (prompt.length > MAX_PROMPT_LENGTH) {
    return null;
  }

  return prompt;
};

export const normalizeTerminalText = (value, fallback = "") => {
  if (typeof value === "string") return value;
  if (value == null) return fallback;
  const seen = new WeakSet();
  try {
    return JSON.stringify(value, (key, nested) => {
      if (typeof nested === "object" && nested !== null) {
        if (seen.has(nested)) return "[Circular]";
        seen.add(nested);
      }
      return nested;
    });
  } catch {
    return String(value);
  }
};
