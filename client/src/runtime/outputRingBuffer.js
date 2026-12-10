// Program output from the runtime worker to the page through shared memory:
// no message per print, and the page reads it once per frame however fast the
// program writes. Records keep stdout and stderr in the order they were written.
//
// Record: [stream (1 byte)][length (2 bytes, little-endian)][bytes...]

const CONTROL_READ = 0;
const CONTROL_WRITE = 1;
const CONTROL_SIZE = 2;
const HEADER_BYTES = 3;
const MAX_RECORD_BYTES = 0xffff;
const DEFAULT_BUFFER_SIZE = 1024 * 1024;
const WRITER_WAIT_MS = 50;

export const STDOUT = 1;
export const STDERR = 2;

export function createOutputRingBuffer(size = DEFAULT_BUFFER_SIZE) {
  const controlBuffer = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT * CONTROL_SIZE);
  const dataBuffer = new SharedArrayBuffer(size);
  return attachOutputRingBuffer({ controlBuffer, dataBuffer });
}

// Both sides wrap the same shared buffers; the worker receives them in its boot message.
export function attachOutputRingBuffer({ controlBuffer, dataBuffer }) {
  return {
    controlBuffer,
    dataBuffer,
    control: new Int32Array(controlBuffer),
    data: new Uint8Array(dataBuffer),
    size: dataBuffer.byteLength,
  };
}

function used(ring) {
  const read = Atomics.load(ring.control, CONTROL_READ);
  const write = Atomics.load(ring.control, CONTROL_WRITE);
  return (write - read + ring.size) % ring.size;
}

function copyIn(ring, position, bytes) {
  const first = Math.min(bytes.length, ring.size - position);
  ring.data.set(bytes.subarray(0, first), position);
  if (first < bytes.length) ring.data.set(bytes.subarray(first), 0);
  return (position + bytes.length) % ring.size;
}

function copyOut(ring, position, length) {
  const out = new Uint8Array(length);
  const first = Math.min(length, ring.size - position);
  out.set(ring.data.subarray(position, position + first));
  if (first < length) out.set(ring.data.subarray(0, length - first), first);
  return out;
}

// Worker side. Blocks while the page hasn't caught up; returns false (dropping
// the rest) once `shouldAbort` says the run is being stopped.
export function writeOutput(ring, stream, bytes, shouldAbort = () => false) {
  const maxRecord = Math.min(MAX_RECORD_BYTES, ring.size - 1 - HEADER_BYTES);
  for (let offset = 0; offset < bytes.length; offset += maxRecord) {
    const payload = bytes.subarray(offset, Math.min(bytes.length, offset + maxRecord));
    const needed = HEADER_BYTES + payload.length;
    while (ring.size - 1 - used(ring) < needed) {
      if (shouldAbort()) return false;
      Atomics.wait(ring.control, CONTROL_READ, Atomics.load(ring.control, CONTROL_READ), WRITER_WAIT_MS);
    }
    let position = Atomics.load(ring.control, CONTROL_WRITE);
    position = copyIn(ring, position, Uint8Array.of(stream, payload.length & 0xff, payload.length >> 8));
    position = copyIn(ring, position, payload);
    Atomics.store(ring.control, CONTROL_WRITE, position);
  }
  return true;
}

// Page side. Returns everything written since the last drain as
// [{ stream, bytes }], consecutive records of one stream merged.
export function drainOutput(ring) {
  const write = Atomics.load(ring.control, CONTROL_WRITE);
  let read = Atomics.load(ring.control, CONTROL_READ);
  const chunks = [];
  while (read !== write) {
    const header = copyOut(ring, read, HEADER_BYTES);
    const length = header[1] | (header[2] << 8);
    const bytes = copyOut(ring, (read + HEADER_BYTES) % ring.size, length);
    read = (read + HEADER_BYTES + length) % ring.size;
    const last = chunks[chunks.length - 1];
    if (last && last.stream === header[0]) {
      last.parts.push(bytes);
    } else {
      chunks.push({ stream: header[0], parts: [bytes] });
    }
  }
  Atomics.store(ring.control, CONTROL_READ, read);
  Atomics.notify(ring.control, CONTROL_READ);
  return chunks.map(({ stream, parts }) => ({ stream, bytes: concat(parts) }));
}

function concat(parts) {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function resetOutputRingBuffer(ring) {
  Atomics.store(ring.control, CONTROL_READ, 0);
  Atomics.store(ring.control, CONTROL_WRITE, 0);
  Atomics.notify(ring.control, CONTROL_READ);
}
