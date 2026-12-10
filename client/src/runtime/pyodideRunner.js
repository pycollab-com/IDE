import { API_BASE } from "../api";
import {
  closeStdinRingBuffer,
  createStdinRingBuffer,
  resetStdinRingBuffer,
  writeStdinRingBuffer,
} from "./stdinRingBuffer";
import { STDERR, createOutputRingBuffer, drainOutput } from "./outputRingBuffer";

const STOP_FALLBACK_MS = 2000;

function makeRunId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

function resolveRuntimeConfigUrl(apiBase = API_BASE) {
  const base =
    apiBase ||
    (typeof window !== "undefined" ? window.location.origin : "") ||
    (typeof self !== "undefined" ? self.location?.href || "" : "");
  return new URL("/runtime/pyodide-config", base).toString();
}

function normalizeText(value, fallback = "") {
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
}

export class PyodideRunner {
  constructor(callbacks = {}, options = {}) {
    this.callbacks = callbacks;
    this.runtimeApiBase = options.runtimeApiBase || API_BASE;
    this.worker = null;
    this.workerReady = false;
    this.running = false;
    this.bootPromise = null;
    this.runtimeConfig = null;
    this.currentRunId = null;
    this.disposed = false;
    this.waitingForStop = [];
    this.stdinRing = null;
    this.interruptBuffer = null;
    this.runWatchdog = null;
    this.forceRestarting = false;
    this.outputRing = null;
    this.outputDecoders = null;
    this.outputFrame = null;
    // Fetched up front so a boot can start downloading Pyodide straight away.
    this.runtimeConfigLoad = this._fetchRuntimeConfig();
    this.runtimeConfigLoad.catch(() => {});
  }

  _emit(name, payload) {
    const fn = this.callbacks[name];
    if (typeof fn === "function") {
      fn(payload);
    }
  }

  _supportsSharedStdin() {
    if (typeof SharedArrayBuffer === "undefined") return false;
    if (typeof window === "undefined") return true;
    return Boolean(window.crossOriginIsolated);
  }

  _clearRunWatchdog() {
    if (this.runWatchdog !== null) {
      globalThis.clearTimeout(this.runWatchdog);
      this.runWatchdog = null;
    }
  }

  _armRunWatchdog() {
    this._clearRunWatchdog();
    const timeoutSeconds = Number(this.runtimeConfig?.max_run_seconds ?? 0);
    if (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0) {
      return;
    }
    this.runWatchdog = globalThis.setTimeout(() => {
      if (!this.running) return;
      this._emit("onStderr", `[compiler] Execution timed out after ${timeoutSeconds} seconds.\n`);
      this.stop().catch((err) => {
        this._emit("onError", normalizeText(err?.message, "Failed to recover runtime after timeout."));
      });
    }, timeoutSeconds * 1000);
  }

  async _fetchRuntimeConfig() {
    const response = await fetch(resolveRuntimeConfigUrl(this.runtimeApiBase), {
      method: "GET",
      credentials: "omit",
    });
    if (!response.ok) {
      throw new Error(`Runtime config request failed (${response.status}).`);
    }
    return response.json();
  }

  // Output written before a message must reach the terminal before it.
  _drainOutput() {
    if (!this.outputRing) return;
    for (const { stream, bytes } of drainOutput(this.outputRing)) {
      const isStderr = stream === STDERR;
      const text = this.outputDecoders[isStderr ? 1 : 0].decode(bytes, { stream: true });
      if (text) this._emit(isStderr ? "onStderr" : "onStdout", text);
    }
  }

  _startOutputPump() {
    const pump = () => {
      this._drainOutput();
      // Hidden tabs get no animation frames; the worker waits while the ring is full.
      this.outputFrame = document.hidden
        ? { timeout: globalThis.setTimeout(pump, 250) }
        : { frame: globalThis.requestAnimationFrame(pump) };
    };
    this._stopOutputPump();
    pump();
  }

  _stopOutputPump() {
    if (!this.outputFrame) return;
    globalThis.cancelAnimationFrame(this.outputFrame.frame);
    globalThis.clearTimeout(this.outputFrame.timeout);
    this.outputFrame = null;
  }

  _handleWorkerMessage = (event) => {
    this._drainOutput();
    const message = event.data || {};
    const type = message.type;

    if (type === "RUNTIME_READY") {
      this.workerReady = true;
      this._emit("onReady");
      return;
    }

    if (type === "STATUS") {
      const running = message.state === "running";
      this.running = running;
      if (running) {
        this._armRunWatchdog();
        this._startOutputPump();
      } else {
        this._clearRunWatchdog();
        this._stopOutputPump();
      }
      this._emit("onStatus", message);
      if (!running) {
        const waiters = this.waitingForStop.splice(0, this.waitingForStop.length);
        for (const resolve of waiters) {
          resolve();
        }
      }
      return;
    }

    if (type === "STDERR") {
      this._emit("onStderr", normalizeText(message.data, ""));
      return;
    }

    if (type === "RUN_RESULT") {
      this._emit("onRunResult", message);
      return;
    }

    if (type === "RUNTIME_ERROR") {
      this._emit("onError", normalizeText(message.message, "Runtime error."));
    }
  };

  _spawnWorker() {
    if (this.worker) {
      this.worker.removeEventListener("message", this._handleWorkerMessage);
      this.worker.terminate();
      this.worker = null;
    }

    this.workerReady = false;
    const worker = new Worker(new URL("../workers/pyodide.worker.js", import.meta.url));
    worker.addEventListener("message", this._handleWorkerMessage);
    this.worker = worker;
  }

  async _bootWorker() {
    this._spawnWorker();

    const readyPromise = new Promise((resolve, reject) => {
      const timeoutId = globalThis.setTimeout(() => {
        reject(new Error("Timed out while booting browser runtime."));
      }, 30000);

      const handleMessage = (event) => {
        const message = event.data || {};
        if (message.type === "RUNTIME_READY") {
          globalThis.clearTimeout(timeoutId);
          this.worker?.removeEventListener("message", handleMessage);
          resolve();
          return;
        }
        if (message.type === "RUNTIME_ERROR") {
          globalThis.clearTimeout(timeoutId);
          this.worker?.removeEventListener("message", handleMessage);
          reject(new Error(normalizeText(message.message, "Runtime failed to initialize.")));
        }
      };

      this.worker?.addEventListener("message", handleMessage);
    });

    this.interruptBuffer = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    // Fresh per worker, so a terminated worker's last writes can't leak into the next.
    this.outputRing = createOutputRingBuffer();
    this.outputDecoders = [new TextDecoder(), new TextDecoder()];
    this.worker.postMessage({
      type: "BOOT",
      config: this.runtimeConfig,
      buffers: {
        interrupt: this.interruptBuffer.buffer,
        stdinControl: this.stdinRing.controlBuffer,
        stdinData: this.stdinRing.dataBuffer,
        outputControl: this.outputRing.controlBuffer,
        outputData: this.outputRing.dataBuffer,
      },
    });
    await readyPromise;
  }

  async init() {
    if (this.disposed) {
      throw new Error("Runner is disposed.");
    }
    if (this.bootPromise) {
      return this.bootPromise;
    }

    this.bootPromise = (async () => {
      this.runtimeConfig = await this.runtimeConfigLoad.catch(() => this._fetchRuntimeConfig());
      if (!this._supportsSharedStdin()) {
        throw new Error("Browser runtime requires cross-origin isolation (COOP/COEP).");
      }
      this.stdinRing = createStdinRingBuffer();
      await this._bootWorker();
    })();

    try {
      await this.bootPromise;
    } catch (err) {
      this._emit("onError", normalizeText(err?.message, "Runtime bootstrap failed."));
      throw err;
    } finally {
      this.bootPromise = null;
    }
  }

  async run({ files, entryFileId }) {
    if (this.disposed) {
      throw new Error("Runner is disposed.");
    }
    if (!this.workerReady || !this.worker) {
      throw new Error("Runtime is not ready.");
    }
    if (this.running) {
      throw new Error("A run is already in progress.");
    }

    resetStdinRingBuffer(this.stdinRing);
    this.currentRunId = makeRunId();
    this.worker.postMessage({
      type: "RUN",
      runId: this.currentRunId,
      entryFileId: entryFileId == null ? null : Number(entryFileId),
      files: Array.isArray(files) ? files : [],
    });
  }

  sendStdin(data) {
    if (!this.running || !this.worker) {
      return false;
    }
    return writeStdinRingBuffer(this.stdinRing, data);
  }

  _waitForStopped() {
    if (!this.running) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waitingForStop.push(resolve);
    });
  }

  async _restartAfterForceStop({ emitTerminationMessage = true } = {}) {
    if (this.forceRestarting) return;
    this.forceRestarting = true;
    this._clearRunWatchdog();
    this._drainOutput();
    this._stopOutputPump();
    try {
      if (emitTerminationMessage) {
        this._emit("onStderr", "[compiler] execution terminated\n");
      }
      this.running = false;
      this.currentRunId = null;
      // Allocate a fresh ring for restarted workers so any stale writes from
      // the terminated worker cannot flip CLOSED on the new runtime.
      this.stdinRing = createStdinRingBuffer(this.stdinRing.size);
      await this._bootWorker();
      this._emit("onStatus", { state: "stopped" });
    } finally {
      this.forceRestarting = false;
    }
  }

  async stop() {
    if (!this.worker || !this.running) {
      return;
    }

    // Raise KeyboardInterrupt in the running program (2 = SIGINT) and unblock
    // any pending input(); the worker can't read messages while Python runs.
    Atomics.store(this.interruptBuffer, 0, 2);
    closeStdinRingBuffer(this.stdinRing);

    const stopped = this._waitForStopped();
    const timeout = new Promise((resolve) => {
      globalThis.setTimeout(resolve, STOP_FALLBACK_MS);
    });
    await Promise.race([stopped, timeout]);

    if (this.running) {
      await this._restartAfterForceStop({ emitTerminationMessage: true });
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._clearRunWatchdog();
    this._stopOutputPump();
    if (this.stdinRing) {
      closeStdinRingBuffer(this.stdinRing);
    }
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.workerReady = false;
    this.running = false;
    this.currentRunId = null;
    const waiters = this.waitingForStop.splice(0, this.waitingForStop.length);
    for (const resolve of waiters) {
      resolve();
    }
  }
}

export default PyodideRunner;
