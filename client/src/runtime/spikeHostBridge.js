export const SPIKE_HOST_BRIDGE_VERSION = 1;
export const SPIKE_HOST_BRIDGE_SOURCE_MARKER = "# pycollab:spike-host-bridge-v1";
export const SPIKE_HOST_BRIDGE_REQUEST_PREFIX = "@@PYCOLLAB_HOST_BRIDGE@@";
export const SPIKE_HOST_BRIDGE_RESPONSE_PREFIX = "PB1:";

const MAX_REQUEST_BYTES = 16 * 1024;
const MAX_PENDING_REQUESTS = 32;
const MAX_GRAPH_SERIES = 16;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const FEATURE_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const ACTION_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;

function byteLength(value) {
  return new TextEncoder().encode(value).length;
}

function bridgeError(message) {
  const error = new Error(message);
  error.name = "SpikeHostBridgeError";
  return error;
}

function createBridgeState() {
  return {
    display: { visible: false, mode: "default", content: null },
    linegraph: { visible: false, series: {} },
    bargraph: { visible: false, values: {} },
  };
}

function graphKey(value) {
  const key = String(value || "teal").trim();
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(key)) {
    throw bridgeError("SPIKE graph series name is invalid.");
  }
  return key;
}

function graphValue(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw bridgeError("SPIKE graph value must be finite.");
  return number;
}

function assertSeriesCapacity(collection, key) {
  if (!(key in collection) && Object.keys(collection).length >= MAX_GRAPH_SERIES) {
    throw bridgeError("SPIKE graph has too many series.");
  }
}

function validateRequest(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw bridgeError("Malformed SPIKE host-bridge request.");
  }
  if (raw.v !== SPIKE_HOST_BRIDGE_VERSION) {
    throw bridgeError(`Unsupported SPIKE host-bridge version: ${String(raw.v)}.`);
  }
  if (!REQUEST_ID_PATTERN.test(raw.id || "")) {
    throw bridgeError("SPIKE host-bridge request has an invalid correlation ID.");
  }
  if (!FEATURE_PATTERN.test(raw.feature || "") || !ACTION_PATTERN.test(raw.action || "")) {
    throw bridgeError("SPIKE host-bridge request has an invalid operation.");
  }
  if (!Array.isArray(raw.args) || raw.args.length > 16) {
    throw bridgeError("SPIKE host-bridge request arguments are invalid.");
  }
  return {
    v: raw.v,
    id: raw.id,
    feature: raw.feature,
    action: raw.action,
    args: raw.args,
  };
}

export function isSpikeHostBridgeSource(source) {
  return String(source || "").includes(SPIKE_HOST_BRIDGE_SOURCE_MARKER);
}

export class SpikeHostBridge {
  constructor({ handlers = {}, onStateChange, maxPending = MAX_PENDING_REQUESTS } = {}) {
    this.handlers = { ...handlers };
    this.onStateChange = onStateChange;
    this.maxPending = Math.max(1, Number(maxPending) || MAX_PENDING_REQUESTS);
    this.sendResponse = null;
    this.generation = 0;
    this.pendingCount = 0;
    this.completed = new Map();
    this.queue = Promise.resolve();
    this.state = createBridgeState();
  }

  beginRun(sendResponse) {
    this.generation += 1;
    this.sendResponse = sendResponse;
    this.pendingCount = 0;
    this.completed.clear();
    this.queue = Promise.resolve();
    this.state = createBridgeState();
    this.emitState();
    return this.generation;
  }

  endRun() {
    this.generation += 1;
    this.sendResponse = null;
    this.pendingCount = 0;
    this.completed.clear();
    this.queue = Promise.resolve();
  }

  emitState() {
    this.onStateChange?.(structuredClone(this.state));
  }

  async defaultDispatch(request) {
    const { feature, action, args } = request;
    if (feature === "display") {
      if (action === "text" || action === "image") {
        this.state.display = { ...this.state.display, visible: true, content: { type: action, value: args[0] } };
      } else if (action === "hide") {
        this.state.display = { ...this.state.display, visible: false };
      } else if (action === "mode") {
        this.state.display = { ...this.state.display, mode: String(args[0] || "default") };
      } else if (action === "next_image") {
        this.state.display = { ...this.state.display, visible: true, content: { type: "next_image" } };
      } else {
        throw bridgeError(`Unsupported Display operation: ${action}.`);
      }
      this.emitState();
      return null;
    }

    if (feature === "linegraph") {
      if (action === "plot") {
        const key = graphKey(args[0]);
        const series = { ...this.state.linegraph.series };
        assertSeriesCapacity(series, key);
        series[key] = [...(series[key] || []), graphValue(args[1])].slice(-1000);
        this.state.linegraph = { ...this.state.linegraph, series };
      } else if (action === "show" || action === "hide") {
        this.state.linegraph = { ...this.state.linegraph, visible: action === "show" };
      } else if (action === "clear_all") {
        this.state.linegraph = { ...this.state.linegraph, series: {} };
      } else if (action === "clear") {
        const key = graphKey(args[0]);
        assertSeriesCapacity(this.state.linegraph.series, key);
        const series = { ...this.state.linegraph.series, [key]: [] };
        this.state.linegraph = { ...this.state.linegraph, series };
      } else {
        throw bridgeError(`Unsupported Line graph operation: ${action}.`);
      }
      this.emitState();
      return null;
    }

    if (feature === "bargraph") {
      if (action === "set_value") {
        const key = graphKey(args[0]);
        assertSeriesCapacity(this.state.bargraph.values, key);
        this.state.bargraph = {
          ...this.state.bargraph,
          values: { ...this.state.bargraph.values, [key]: graphValue(args[1]) },
        };
      } else if (action === "change") {
        const key = graphKey(args[0]);
        assertSeriesCapacity(this.state.bargraph.values, key);
        this.state.bargraph = {
          ...this.state.bargraph,
          values: { ...this.state.bargraph.values, [key]: Number(this.state.bargraph.values[key] || 0) + graphValue(args[1]) },
        };
      } else if (action === "show" || action === "hide") {
        this.state.bargraph = { ...this.state.bargraph, visible: action === "show" };
      } else if (action === "clear_all") {
        this.state.bargraph = { ...this.state.bargraph, values: {} };
      } else {
        throw bridgeError(`Unsupported Bar graph operation: ${action}.`);
      }
      this.emitState();
      return null;
    }

    throw bridgeError(
      `${feature[0].toUpperCase()}${feature.slice(1)} requires a configured browser host-bridge provider.`,
    );
  }

  async dispatch(request) {
    const handler = this.handlers[request.feature];
    return handler ? handler(request.action, request.args, request) : this.defaultDispatch(request);
  }

  async send(request, response, generation) {
    if (generation !== this.generation || !this.sendResponse) return;
    const payload = `${SPIKE_HOST_BRIDGE_RESPONSE_PREFIX}${JSON.stringify({
      v: SPIKE_HOST_BRIDGE_VERSION,
      id: request.id,
      ...response,
    })}`;
    this.completed.set(request.id, payload);
    while (this.completed.size > 128) this.completed.delete(this.completed.keys().next().value);
    await this.sendResponse(payload);
  }

  consumeConsoleMessage(text) {
    const value = String(text || "");
    const markerIndex = value.indexOf(SPIKE_HOST_BRIDGE_REQUEST_PREFIX);
    if (markerIndex < 0) return false;
    const encoded = value.slice(markerIndex + SPIKE_HOST_BRIDGE_REQUEST_PREFIX.length).trim();
    let request;
    try {
      if (!encoded || byteLength(encoded) > MAX_REQUEST_BYTES) {
        throw bridgeError("SPIKE host-bridge request is empty or too large.");
      }
      request = validateRequest(JSON.parse(encoded));
    } catch (error) {
      // There is no trustworthy correlation ID for malformed envelopes, so expose
      // the failure locally instead of accidentally replying to another request.
      throw bridgeError(error?.message || "Malformed SPIKE host-bridge request.");
    }

    const cached = this.completed.get(request.id);
    if (cached && this.sendResponse) {
      void this.sendResponse(cached);
      return true;
    }
    if (!this.sendResponse) {
      throw bridgeError("The SPIKE browser host bridge is not active for this run.");
    }
    if (this.pendingCount >= this.maxPending) {
      void this.send(request, { ok: false, error: "SPIKE host-bridge queue is full." }, this.generation);
      return true;
    }

    const generation = this.generation;
    this.pendingCount += 1;
    const operation = this.queue.then(async () => {
      if (generation !== this.generation) return;
      try {
        const result = await this.dispatch(request);
        await this.send(request, { ok: true, result: result ?? null }, generation);
      } catch (error) {
        await this.send(request, { ok: false, error: error?.message || "SPIKE host-bridge request failed." }, generation);
      } finally {
        this.pendingCount = Math.max(0, this.pendingCount - 1);
      }
    });
    this.queue = operation.catch(() => {});
    return true;
  }
}

export default SpikeHostBridge;
