import assert from "node:assert/strict";
import test from "node:test";

import { SpikeHubRunner } from "./spikeHubRunner.js";
import { createSpikeLiveControlSource } from "./spikeLiveControl.js";

function connectedRunner() {
  const runner = new SpikeHubRunner();
  runner.transport = {};
  runner.connectionState = {
    ...runner.connectionState,
    connected: true,
    maxMessageSize: 5000,
  };
  return runner;
}

test("SPIKE tunnel input is never sent without the known live-control receiver", async () => {
  const runner = connectedRunner();
  runner.running = true;

  assert.equal(runner.sendStdin("w"), false);
  await assert.rejects(() => runner.sendStdinAsync("w"), /compatible SPIKE hub program/i);
});

test("SPIKE live-control runs enable framed tunnel commands and supported hub actions", async () => {
  const runner = connectedRunner();
  runner.sendRequest = async () => ({ success: true });
  runner.uploadFile = async () => {};

  await runner.run({
    files: [],
    entryFileName: "__pycollab_drive__.py",
    entryFileContent: createSpikeLiveControlSource(),
  });

  const messages = [];
  runner.sendFrame = async (message) => messages.push([...message]);
  await runner.sendStdinAsync("w");
  await runner.sendHubActionAsync("motor A run 500");

  assert.equal(runner.connectionState.hubActionsAvailable, true);
  assert.deepEqual(messages[0], [0x32, 0x01, 0x00, 0x77]);
  assert.equal(messages[1][0], 0x32);
  assert.equal(new TextDecoder().decode(Uint8Array.from(messages[1].slice(3))), "!motor A run 500");
  await assert.rejects(() => runner.sendHubActionAsync("shutdown"), /not supported/i);
});

test("ordinary SPIKE programs keep tunnel input disabled", async () => {
  const runner = connectedRunner();
  runner.sendRequest = async () => ({ success: true });
  runner.uploadFile = async () => {};

  await runner.run({ files: [], entryFileName: "main.py", entryFileContent: "print('hello')" });

  assert.equal(runner.connectionState.hubActionsAvailable, false);
  assert.equal(runner.sendStdin("w"), false);
});

test("a fast program that stops before the start response stays idle", async () => {
  const results = [];
  const runner = connectedRunner();
  runner.callbacks.onRunResult = (result) => results.push(result);
  runner.uploadFile = async () => {};
  runner.sendRequest = async (message) => {
    if (message[0] === 0x1e && message[1] === 0x00) {
      runner.handleProgramFlowNotification({ stop: true });
    }
    return { success: true };
  };

  await runner.run({ files: [], entryFileName: "main.py", entryFileContent: "print('done')" });

  assert.equal(runner.running, false);
  assert.equal(runner.connectionState.hubRunning, false);
  assert.equal(runner.currentRunId, null);
  assert.equal(runner.stopRequested, false);
  assert.equal(results.length, 1);
  runner.clearTelemetryTimer();
});

test("a stop requested while the start response is pending runs the normal stop cleanup", async () => {
  const flowRequests = [];
  const results = [];
  let resolveStart;
  const runner = connectedRunner();
  runner.callbacks.onRunResult = (result) => results.push(result);
  runner.uploadFile = async () => {};
  runner.sendRequest = async (message) => {
    if (message[0] !== 0x1e) return { success: true };
    flowRequests.push(message[1]);
    if (message[1] === 0x00) {
      return new Promise((resolve) => {
        resolveStart = resolve;
      });
    }
    return { success: true };
  };

  const runPromise = runner.run({
    files: [],
    entryFileName: "main.py",
    entryFileContent: "print('running')",
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof resolveStart, "function");

  await runner.stop();
  assert.equal(runner.stopRequested, true);
  resolveStart({ success: true });
  await runPromise;

  assert.deepEqual(flowRequests, [0x00, 0x01]);
  assert.equal(runner.running, false);
  assert.equal(runner.stopRequested, false);
  assert.equal(runner.connectionState.hubRunning, false);
  assert.equal(results.length, 1);
  assert.equal(results[0].returnCode, 130);
  runner.clearTelemetryTimer();
});

test("SPIKE live telemetry subscribes and keeps a watchdog active", async () => {
  const runner = connectedRunner();
  const requests = [];
  runner.sendRequest = async (message, expectedType) => {
    requests.push({ message: [...message], expectedType });
    return { success: true };
  };

  await runner.refreshTelemetry();

  assert.deepEqual(requests, [{ message: [0x28, 0xfa, 0x00], expectedType: 0x29 }]);
  assert.notEqual(runner.telemetryTimer, null);
  runner.clearTelemetryTimer();
});

test("SPIKE telemetry remains subscribed while a program is running", async () => {
  const runner = connectedRunner();
  const requests = [];
  runner.running = true;
  runner.sendRequest = async (message) => {
    requests.push([...message]);
    return { success: true };
  };

  await runner.refreshTelemetry();

  assert.deepEqual(requests, [[0x28, 0xfa, 0x00]]);
  runner.clearTelemetryTimer();
});

test("SPIKE telemetry marks an old snapshot stale until a fresh notification arrives", async () => {
  const runner = connectedRunner();
  runner.lastTelemetryAt = Date.now() - 5000;
  runner.connectionState.telemetryAvailable = true;
  runner.sendRequest = async () => ({ success: true });

  await runner.refreshTelemetry();

  assert.equal(runner.connectionState.telemetryAvailable, false);
  assert.match(runner.connectionState.telemetryError, /stale/i);

  runner.handleFrame(Uint8Array.of(0xaf, 0x3f, 0x00, 0x00, 0x07, 0x4b, 0x02));

  assert.equal(runner.connectionState.telemetryAvailable, true);
  assert.equal(runner.connectionState.telemetryError, "");
  runner.clearTelemetryTimer();
});

test("SPIKE live telemetry retries with an actionable status", async () => {
  const runner = connectedRunner();
  runner.sendRequest = async () => {
    throw new Error("no response");
  };

  await runner.refreshTelemetry();

  assert.match(runner.connectionState.telemetryError, /retrying: no response/i);
  assert.notEqual(runner.telemetryTimer, null);
  runner.clearTelemetryTimer();
});

test("SPIKE frames queued for a replaced connection never reach the new one", async () => {
  const runner = connectedRunner();
  runner.connectionState = { ...runner.connectionState, maxPacketSize: 2 };
  let releaseOldWrite = null;
  const oldPackets = [];
  const oldTransport = {
    sendPacket: (packet) => {
      oldPackets.push(packet);
      return new Promise((resolve) => {
        releaseOldWrite = resolve;
      });
    },
  };
  const newPackets = [];
  const newTransport = { sendPacket: async (packet) => newPackets.push(packet) };

  runner.transport = oldTransport;
  const stuck = assert.rejects(runner.sendFrame([1, 2, 3, 4]), /not connected/);
  const queuedBehind = assert.rejects(runner.sendFrame([5, 6]), /not connected/);
  while (!releaseOldWrite) await new Promise((resolve) => setImmediate(resolve));

  // The hub reconnects while the old connection's first packet is in flight;
  // the new connection's write must not wait behind it.
  runner.transport = newTransport;
  await runner.sendFrame([7, 8]);
  const sentOnNew = newPackets.length;
  assert.ok(sentOnNew > 0);

  releaseOldWrite();
  await stuck;
  await queuedBehind;
  assert.equal(oldPackets.length, 1);
  assert.equal(newPackets.length, sentOnNew);
});
