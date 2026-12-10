import assert from "node:assert/strict";
import test from "node:test";

import { parseSpikeDeviceNotification } from "./spikeHubTelemetry.js";

function notification(...messages) {
  const payload = Uint8Array.from(messages.flat());
  const bytes = new Uint8Array(payload.length + 3);
  bytes[0] = 0x3c;
  new DataView(bytes.buffer).setUint16(1, payload.length, true);
  bytes.set(payload, 3);
  return bytes;
}

function int16(value) {
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setInt16(0, value, true);
  return [...bytes];
}

function uint16(value) {
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, value, true);
  return [...bytes];
}

function int32(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setInt32(0, value, true);
  return [...bytes];
}

test("SPIKE device telemetry maps battery, motion, and all supported port readings", () => {
  const payload = parseSpikeDeviceNotification(notification(
    [0x00, 72],
    [0x01, 0, 1, ...int16(37), ...int16(-4), ...int16(8), ...int16(10), ...int16(-20), ...int16(980), ...int16(1), ...int16(2), ...int16(3)],
    [0x0a, 0, 0x30, ...int16(91), ...int16(2500), 12, ...int32(-269)],
    [0x0b, 1, 45, 1],
    [0x0c, 2, 9, 64, ...uint16(800), ...uint16(90), ...uint16(60)],
    [0x0d, 3, ...int16(315)],
    [0x0e, 4, 0x91, 0x12, 0x23, 0x34, 0x45, 0x56, 0x67, 0x78, 0x89],
  ));

  assert.equal(payload.batteryPercent, 72);
  assert.equal(payload.batteryState, "ok");
  assert.equal(payload.motion.up, "TOP");
  assert.equal(payload.motion.heading, 37);
  assert.deepEqual(payload.motion.tilt, [-4, 8]);
  assert.deepEqual(payload.motion.angularVelocity, [1, 2, 3]);
  assert.deepEqual(payload.ports.map((port) => port.port), ["A", "B", "C", "D", "E", "F"]);
  assert.equal(payload.ports[0].device, "SPIKE M Motor");
  assert.equal(payload.ports[0].angle, -269);
  assert.equal(payload.ports[0].power, 25);
  assert.equal(payload.ports[0].speed, 12);
  assert.equal(payload.ports[1].force, 4.5);
  assert.equal(payload.ports[1].pressed, true);
  assert.equal(payload.ports[2].color, "RED");
  assert.equal(payload.ports[2].reflection, 64);
  assert.deepEqual(payload.ports[2].rawRgb, [800, 90, 60]);
  assert.equal(payload.ports[3].distance, 315);
  assert.equal(payload.ports[4].device, "3x3 Color Light Matrix");
  assert.equal(payload.ports[5].kind, "empty");
});

test("SPIKE telemetry accepts the Hub OS 1.6 battery padding anomaly", () => {
  const payload = parseSpikeDeviceNotification(notification(
    [0x00, 10, 0x00],
    [0x0d, 5, ...int16(-1)],
  ));

  assert.equal(payload.batteryPercent, 10);
  assert.equal(payload.batteryState, "critical");
  assert.deepEqual(payload.warnings, ["Battery critically low"]);
  assert.equal(payload.ports[5].kind, "distance");
  assert.equal(payload.ports[5].distance, null);
});

test("SPIKE telemetry accepts the Hub OS 1.6 color record without reflection", () => {
  const payload = parseSpikeDeviceNotification(notification(
    [0x0c, 2, 9, ...uint16(700), ...uint16(80), ...uint16(50)],
    [0x0d, 3, ...int16(250)],
  ));

  assert.equal(payload.ports[2].color, "RED");
  assert.equal(payload.ports[2].reflection, null);
  assert.deepEqual(payload.ports[2].rawRgb, [700, 80, 50]);
  assert.equal(payload.ports[3].distance, 250);
});

test("SPIKE telemetry rejects truncated frames with a clear error", () => {
  assert.throws(
    () => parseSpikeDeviceNotification(Uint8Array.of(0x3c, 0x05, 0x00, 0x00, 100)),
    /truncated/i,
  );
});
