const PORT_NAMES = ["A", "B", "C", "D", "E", "F"];

const COLOR_NAMES = [
  "BLACK",
  "MAGENTA",
  "PURPLE",
  "BLUE",
  "AZURE",
  "TURQUOISE",
  "GREEN",
  "YELLOW",
  "ORANGE",
  "RED",
  "WHITE",
];

const MOTOR_NAMES = {
  0x30: "SPIKE M Motor",
  0x31: "SPIKE L Motor",
  0x41: "SPIKE S Motor",
};

const DEVICE_MESSAGE_SIZE = {
  0x00: 2,
  0x01: 21,
  0x02: 26,
  0x0a: 12,
  0x0b: 4,
  // Hub OS 1.8 adds an explicit reflection byte between the detected color
  // and the three uint16 RGB channels.
  0x0c: 10,
  0x0d: 4,
  0x0e: 11,
};

const FACE_NAMES = ["TOP", "FRONT", "RIGHT", "BOTTOM", "BACK", "LEFT"];

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  return new Uint8Array();
}

function createDataView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function parseRecords(payload, allowBatteryPadding) {
  const visit = (offset, records) => {
    if (offset === payload.length) return records;
    const type = payload[offset];
    const size = DEVICE_MESSAGE_SIZE[type];
    if (!size) {
      throw new Error(`Unknown SPIKE device notification type 0x${type.toString(16).padStart(2, "0")}.`);
    }

    // The color record was 9 bytes through Hub OS 1.6 and is 10 bytes in 1.8.
    // Backtracking keeps both firmware families parseable even when more
    // records follow the color sensor.
    const sizes = type === 0x0c ? [10, 9] : [size];
    let lastError = null;
    for (const candidateSize of sizes) {
      const nextOffset = offset + candidateSize;
      if (nextOffset > payload.length) continue;
      const nextRecords = [
        ...records,
        { type, bytes: payload.subarray(offset, nextOffset) },
      ];
      const offsets = [nextOffset];
      if (
        allowBatteryPadding
        && type === 0x00
        && payload[nextOffset] === 0x00
      ) {
        offsets.push(nextOffset + 1);
      }
      for (const candidateOffset of offsets) {
        try {
          return visit(candidateOffset, nextRecords);
        } catch (error) {
          lastError = error;
        }
      }
    }
    throw lastError || new Error("SPIKE device notification ended before its final reading was complete.");
  };

  return visit(0, []);
}

function getBatteryState(percent) {
  if (!Number.isFinite(percent)) return "unknown";
  if (percent <= 15) return "critical";
  if (percent <= 35) return "low";
  return "ok";
}

function getBatteryWarnings(percent) {
  if (!Number.isFinite(percent)) return [];
  if (percent <= 15) return ["Battery critically low"];
  if (percent <= 35) return ["Battery low"];
  return [];
}

function getPortName(index) {
  return PORT_NAMES[index] || null;
}

function getColorName(value) {
  return value === -1 ? "NONE" : COLOR_NAMES[value] || "UNKNOWN";
}

function decodeRecord(record) {
  const view = createDataView(record.bytes);
  switch (record.type) {
    case 0x00:
      return { kind: "battery", percent: view.getUint8(1) };
    case 0x01:
      return {
        kind: "motion",
        up: FACE_NAMES[view.getUint8(1)] || "UNKNOWN",
        yawFace: FACE_NAMES[view.getUint8(2)] || "UNKNOWN",
        heading: view.getInt16(3, true),
        tilt: [view.getInt16(5, true), view.getInt16(7, true)],
        acceleration: [view.getInt16(9, true), view.getInt16(11, true), view.getInt16(13, true)],
        angularVelocity: [view.getInt16(15, true), view.getInt16(17, true), view.getInt16(19, true)],
      };
    case 0x02:
      return { kind: "display", pixels: Array.from(record.bytes.slice(1)) };
    case 0x0a: {
      const port = getPortName(view.getUint8(1));
      const deviceId = view.getUint8(2);
      if (!port) return null;
      const rawPower = view.getInt16(5, true);
      const speedPercent = view.getInt8(7);
      const angle = view.getInt32(8, true);
      return {
        kind: "port",
        reading: {
          port,
          kind: "motor",
          deviceId,
          device: MOTOR_NAMES[deviceId] || `Motor ${deviceId}`,
          absolutePosition: view.getInt16(3, true),
          rawPower,
          power: rawPower / 100,
          speedPercent,
          speed: speedPercent,
          angle,
          relativePosition: angle,
        },
      };
    }
    case 0x0b: {
      const port = getPortName(view.getUint8(1));
      if (!port) return null;
      const forceValue = view.getUint8(2);
      return {
        kind: "port",
        reading: {
          port,
          kind: "force",
          deviceId: 63,
          device: "Force Sensor",
          force: forceValue / 10,
          forcePercent: forceValue,
          pressed: view.getUint8(3) === 1,
        },
      };
    }
    case 0x0c: {
      const port = getPortName(view.getUint8(1));
      if (!port) return null;
      const hasReflection = record.bytes.length >= 10;
      const rgbOffset = hasReflection ? 4 : 3;
      return {
        kind: "port",
        reading: {
          port,
          kind: "color",
          deviceId: 61,
          device: "Color Sensor",
          color: getColorName(view.getInt8(2)),
          reflection: hasReflection ? view.getUint8(3) : null,
          rawRgb: [
            view.getUint16(rgbOffset, true),
            view.getUint16(rgbOffset + 2, true),
            view.getUint16(rgbOffset + 4, true),
          ],
        },
      };
    }
    case 0x0d: {
      const port = getPortName(view.getUint8(1));
      if (!port) return null;
      const distance = view.getInt16(2, true);
      return {
        kind: "port",
        reading: {
          port,
          kind: "distance",
          deviceId: 62,
          device: "Ultrasonic Sensor",
          distance: distance >= 0 ? distance : null,
        },
      };
    }
    case 0x0e: {
      const port = getPortName(view.getUint8(1));
      if (!port) return null;
      return {
        kind: "port",
        reading: {
          port,
          kind: "device",
          deviceId: 64,
          device: "3x3 Color Light Matrix",
          pixels: Array.from(record.bytes.slice(2)),
        },
      };
    }
    default:
      return null;
  }
}

export function createEmptySpikePorts() {
  return PORT_NAMES.map((port) => ({ port, kind: "empty", device: "" }));
}

export function parseSpikeDeviceNotification(value) {
  const bytes = toBytes(value);
  if (bytes.length < 3 || bytes[0] !== 0x3c) {
    throw new Error("Invalid SPIKE device notification.");
  }

  const payloadSize = createDataView(bytes).getUint16(1, true);
  if (bytes.length < payloadSize + 3) {
    throw new Error("SPIKE device notification payload was truncated.");
  }

  const payload = bytes.subarray(3, payloadSize + 3);
  let records;
  try {
    records = parseRecords(payload, false);
  } catch (error) {
    records = parseRecords(payload, true);
  }

  let batteryPercent = null;
  let motion = null;
  let display = null;
  const portsByName = new Map();

  records.forEach((record) => {
    const decoded = decodeRecord(record);
    if (!decoded) return;
    if (decoded.kind === "battery") batteryPercent = decoded.percent;
    if (decoded.kind === "motion") motion = decoded;
    if (decoded.kind === "display") display = decoded.pixels;
    if (decoded.kind === "port") portsByName.set(decoded.reading.port, decoded.reading);
  });

  return {
    batteryPercent,
    batteryState: getBatteryState(batteryPercent),
    ports: createEmptySpikePorts().map((port) => portsByName.get(port.port) || port),
    motion,
    buttons: [],
    display,
    warnings: getBatteryWarnings(batteryPercent),
  };
}

export const SPIKE_DEVICE_NOTIFICATION_INTERVAL_MS = 250;
