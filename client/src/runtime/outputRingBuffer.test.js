import assert from "node:assert/strict";
import test from "node:test";
import {
  STDERR,
  STDOUT,
  attachOutputRingBuffer,
  createOutputRingBuffer,
  drainOutput,
  resetOutputRingBuffer,
  writeOutput,
} from "./outputRingBuffer.js";

const encode = (text) => new TextEncoder().encode(text);
const decode = (chunks) => chunks.map(({ stream, bytes }) => [stream, new TextDecoder().decode(bytes)]);

test("keeps stdout and stderr in write order and merges runs of one stream", () => {
  const ring = createOutputRingBuffer(1024);
  writeOutput(ring, STDOUT, encode("a"));
  writeOutput(ring, STDOUT, encode("b"));
  writeOutput(ring, STDERR, encode("oops"));
  writeOutput(ring, STDOUT, encode("c"));

  assert.deepEqual(decode(drainOutput(ring)), [
    [STDOUT, "ab"],
    [STDERR, "oops"],
    [STDOUT, "c"],
  ]);
  assert.deepEqual(drainOutput(ring), []);
});

test("records wrap around the end of the buffer", () => {
  const ring = createOutputRingBuffer(64);
  for (let round = 0; round < 10; round += 1) {
    const text = `round ${round} `.repeat(3);
    writeOutput(ring, STDOUT, encode(text));
    assert.deepEqual(decode(drainOutput(ring)), [[STDOUT, text]]);
  }
});

test("splits writes larger than one record", () => {
  const ring = createOutputRingBuffer(256 * 1024);
  const text = "x".repeat(150_000);
  writeOutput(ring, STDOUT, encode(text));
  assert.deepEqual(decode(drainOutput(ring)), [[STDOUT, text]]);
});

test("a full buffer drops the write once the run is stopping", () => {
  const ring = createOutputRingBuffer(64);
  assert.equal(writeOutput(ring, STDOUT, encode("x".repeat(50))), true);
  let checks = 0;
  const stopping = () => {
    checks += 1;
    return checks > 1;
  };
  assert.equal(writeOutput(ring, STDOUT, encode("y".repeat(50)), stopping), false);
  assert.deepEqual(decode(drainOutput(ring)), [[STDOUT, "x".repeat(50)]]);
});

test("both sides see the same shared buffers", () => {
  const page = createOutputRingBuffer(1024);
  const worker = attachOutputRingBuffer({ controlBuffer: page.controlBuffer, dataBuffer: page.dataBuffer });
  writeOutput(worker, STDERR, encode("é ✓"));
  assert.deepEqual(decode(drainOutput(page)), [[STDERR, "é ✓"]]);
  writeOutput(worker, STDOUT, encode("stale"));
  resetOutputRingBuffer(page);
  assert.deepEqual(drainOutput(page), []);
});
