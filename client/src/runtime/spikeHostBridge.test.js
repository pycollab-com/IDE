import assert from "node:assert/strict";
import test from "node:test";

import {
  SPIKE_HOST_BRIDGE_REQUEST_PREFIX,
  SPIKE_HOST_BRIDGE_RESPONSE_PREFIX,
  SpikeHostBridge,
  isSpikeHostBridgeSource,
} from "./spikeHostBridge.js";
import { createSpikeHostBridgePythonRuntime } from "./spikeHostBridgeRuntime.js";

const request = (overrides = {}) => `${SPIKE_HOST_BRIDGE_REQUEST_PREFIX}${JSON.stringify({
  v: 1,
  id: "request-1",
  feature: "weather",
  action: "temperature_c",
  args: [],
  ...overrides,
})}`;

test("SPIKE host bridge correlates a versioned request and response", async () => {
  const responses = [];
  const bridge = new SpikeHostBridge({
    handlers: { weather: async (action) => action === "temperature_c" ? 21.5 : null },
  });
  bridge.beginRun(async (payload) => responses.push(payload));

  assert.equal(bridge.consumeConsoleMessage(request()), true);
  await bridge.queue;

  assert.equal(responses.length, 1);
  assert.ok(responses[0].startsWith(SPIKE_HOST_BRIDGE_RESPONSE_PREFIX));
  assert.deepEqual(JSON.parse(responses[0].slice(SPIKE_HOST_BRIDGE_RESPONSE_PREFIX.length)), {
    v: 1,
    id: "request-1",
    ok: true,
    result: 21.5,
  });
});

test("SPIKE host bridge rejects unsupported providers explicitly", async () => {
  const responses = [];
  const bridge = new SpikeHostBridge();
  bridge.beginRun(async (payload) => responses.push(payload));
  bridge.consumeConsoleMessage(request({ feature: "music", action: "play_drum" }));
  await bridge.queue;

  const response = JSON.parse(responses[0].slice(SPIKE_HOST_BRIDGE_RESPONSE_PREFIX.length));
  assert.equal(response.ok, false);
  assert.match(response.error, /configured browser host-bridge provider/i);
});

test("SPIKE host bridge publishes bounded visible graph state", async () => {
  const states = [];
  const bridge = new SpikeHostBridge({ onStateChange: (state) => states.push(state) });
  bridge.beginRun(() => {});
  bridge.consumeConsoleMessage(request({ feature: "linegraph", action: "show" }));
  bridge.consumeConsoleMessage(request({ id: "plot", feature: "linegraph", action: "plot", args: ["teal", 12] }));
  await bridge.queue;

  assert.equal(states.at(-1).linegraph.visible, true);
  assert.deepEqual(states.at(-1).linegraph.series.teal, [12]);
});

test("SPIKE host bridge bounds queued work and ignores stale run responses", async () => {
  const responses = [];
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  const bridge = new SpikeHostBridge({
    maxPending: 1,
    handlers: { weather: async () => blocked },
  });
  bridge.beginRun(async (payload) => responses.push(payload));
  bridge.consumeConsoleMessage(request({ id: "first" }));
  bridge.consumeConsoleMessage(request({ id: "second" }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(responses[0], /queue is full/i);

  bridge.endRun();
  release(30);
  await bridge.queue;
  assert.equal(responses.length, 1);
});

test("SPIKE generated runtime advertises and installs the correlated bridge", () => {
  const source = createSpikeHostBridgePythonRuntime();
  assert.equal(isSpikeHostBridgeSource(source), true);
  assert.match(source, /module_tunnel/);
  assert.match(source, /request_id/);
  assert.match(source, /did not respond/);
  assert.match(source, /_spike_bridge_setup_error = str\(_spike_bridge_error\)/);
});
