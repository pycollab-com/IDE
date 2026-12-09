import {
  SPIKE_DEVICE_NOTIFICATION_INTERVAL_MS,
  createEmptySpikePorts,
  parseSpikeDeviceNotification,
} from "./spikeHubTelemetry.js";
import { isSpikeLiveControlSource, isSupportedSpikeHubAction } from "./spikeLiveControl.js";

const SPIKE_SERVICE_UUID = "0000fd02-0000-1000-8000-00805f9b34fb";
const SPIKE_WRITE_CHARACTERISTIC_UUID = "0000fd02-0001-1000-8000-00805f9b34fb";
const SPIKE_NOTIFY_CHARACTERISTIC_UUID = "0000fd02-0002-1000-8000-00805f9b34fb";
const SPIKE_SERIAL_BAUD_RATE = 115200;
const LEGO_USB_VENDOR_ID = 0x0694;
const SPIKE_PROGRAM_SLOT = 0;

const FRAME_DELIMITER = 0x02;
const FRAME_XOR = 0x03;
const MAX_BLOCK_SIZE = 84;
const NO_DELIMITER = 0xff;

const MessageId = {
  InfoRequest: 0x00,
  InfoResponse: 0x01,
  StartFileUploadRequest: 0x0c,
  StartFileUploadResponse: 0x0d,
  TransferChunkRequest: 0x10,
  TransferChunkResponse: 0x11,
  ProgramFlowRequest: 0x1e,
  ProgramFlowResponse: 0x1f,
  ProgramFlowNotification: 0x20,
  ConsoleNotification: 0x21,
  GetHubNameRequest: 0x18,
  GetHubNameResponse: 0x19,
  DeviceNotificationRequest: 0x28,
  DeviceNotificationResponse: 0x29,
  TunnelMessage: 0x32,
  DeviceNotification: 0x3c,
  ClearSlotRequest: 0x46,
  ClearSlotResponse: 0x47,
};

const RESPONSE_TIMEOUT_MS = 6000;
const OPTIONAL_RESPONSE_TIMEOUT_MS = 1800;
const TELEMETRY_WATCHDOG_MS = 1500;
const TELEMETRY_RETRY_MS = 2500;
const TELEMETRY_STALE_MS = 3500;
const TRANSFER_RETRY_COUNT = 3;
const SPIKE_PROGRAM_SLOT_COUNT = 20;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

let crcTable = null;

function makeRunId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

function normalizeText(value, fallback = "") {
  if (typeof value === "string") return value;
  if (value == null) return fallback;
  return String(value);
}

function createCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
}

function crc32Aligned(bytes, seed = 0, align = 4) {
  if (!crcTable) {
    crcTable = createCrcTable();
  }
  const remainder = bytes.length % align;
  const padded = remainder ? new Uint8Array(bytes.length + (align - remainder)) : bytes;
  if (remainder) {
    padded.set(bytes);
  }
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < padded.length; i += 1) {
    crc = (crcTable[(crc ^ padded[i]) & 0xff] ^ (crc >>> 8)) >>> 0;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function encodeCobs(data) {
  const buffer = [];
  let codeIndex = 0;
  let block = 0;

  const beginBlock = () => {
    codeIndex = buffer.length;
    buffer.push(NO_DELIMITER);
    block = 1;
  };

  beginBlock();
  for (let index = 0; index < data.length; index += 1) {
    const byte = data[index];
    if (byte > FRAME_DELIMITER) {
      buffer.push(byte);
      block += 1;
    }
    if (byte <= FRAME_DELIMITER || block > MAX_BLOCK_SIZE) {
      if (byte <= FRAME_DELIMITER) {
        const delimiterBase = byte * MAX_BLOCK_SIZE;
        const blockOffset = block + FRAME_DELIMITER;
        buffer[codeIndex] = delimiterBase + blockOffset;
      }
      beginBlock();
    }
  }
  buffer[codeIndex] = block + FRAME_DELIMITER;
  return Uint8Array.from(buffer);
}

function decodeCobs(data) {
  if (!data.length) return new Uint8Array();
  const buffer = [];
  const unescape = (code) => {
    if (code === NO_DELIMITER) {
      return { value: null, block: MAX_BLOCK_SIZE + 1 };
    }
    let value = Math.floor((code - FRAME_DELIMITER) / MAX_BLOCK_SIZE);
    let block = (code - FRAME_DELIMITER) % MAX_BLOCK_SIZE;
    if (block === 0) {
      block = MAX_BLOCK_SIZE;
      value -= 1;
    }
    return { value, block };
  };

  let { value, block } = unescape(data[0]);
  for (let index = 1; index < data.length; index += 1) {
    block -= 1;
    if (block > 0) {
      buffer.push(data[index]);
      continue;
    }
    if (value !== null) {
      buffer.push(value);
    }
    ({ value, block } = unescape(data[index]));
  }
  return Uint8Array.from(buffer);
}

function packFrame(payload) {
  const encoded = encodeCobs(payload);
  const output = new Uint8Array(encoded.length + 1);
  for (let index = 0; index < encoded.length; index += 1) {
    output[index] = encoded[index] ^ FRAME_XOR;
  }
  output[output.length - 1] = FRAME_DELIMITER;
  return output;
}

function unpackFrame(frame) {
  const startIndex = frame[0] === 0x01 ? 1 : 0;
  const body = new Uint8Array(frame.length - startIndex - 1);
  for (let index = 0; index < body.length; index += 1) {
    body[index] = frame[startIndex + index] ^ FRAME_XOR;
  }
  return decodeCobs(body);
}

function toUint8Array(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array();
}

function encodeUint16LE(value) {
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, value, true);
  return bytes;
}

function encodeUint32LE(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value >>> 0, true);
  return bytes;
}

function serializeMessage(type, payloadParts = []) {
  const size = 1 + payloadParts.reduce((total, part) => total + part.length, 0);
  const bytes = new Uint8Array(size);
  bytes[0] = type;
  let offset = 1;
  payloadParts.forEach((part) => {
    bytes.set(part, offset);
    offset += part.length;
  });
  return bytes;
}

function createInfoRequest() {
  return serializeMessage(MessageId.InfoRequest);
}

function createGetHubNameRequest() {
  return serializeMessage(MessageId.GetHubNameRequest);
}

function createDeviceNotificationRequest(intervalMs = SPIKE_DEVICE_NOTIFICATION_INTERVAL_MS) {
  return serializeMessage(MessageId.DeviceNotificationRequest, [encodeUint16LE(intervalMs)]);
}

function createTunnelMessage(payload) {
  const bytes = toUint8Array(payload);
  return serializeMessage(MessageId.TunnelMessage, [encodeUint16LE(bytes.length), bytes]);
}

function createClearSlotRequest(slot = SPIKE_PROGRAM_SLOT) {
  return serializeMessage(MessageId.ClearSlotRequest, [Uint8Array.of(slot)]);
}

function createStartFileUploadRequest(fileName, slot, crc) {
  const encodedName = encoder.encode(fileName || "program.py");
  if (encodedName.length > 31) {
    throw new Error(`SPIKE file name is too long: ${fileName}`);
  }
  return serializeMessage(MessageId.StartFileUploadRequest, [encodedName, Uint8Array.of(0x00, slot), encodeUint32LE(crc)]);
}

function createTransferChunkRequest(runningCrc, chunk) {
  return serializeMessage(MessageId.TransferChunkRequest, [encodeUint32LE(runningCrc), encodeUint16LE(chunk.length), chunk]);
}

function createProgramFlowRequest(stop, slot = SPIKE_PROGRAM_SLOT) {
  return serializeMessage(MessageId.ProgramFlowRequest, [Uint8Array.of(stop ? 1 : 0, slot)]);
}

function parseStatusResponse(_type, data) {
  return { success: data[1] === 0x00 };
}

function parseInfoResponse(data) {
  if (data.length < 17) {
    throw new Error("SPIKE hub returned an incomplete info response.");
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    rpcMajor: view.getUint8(1),
    rpcMinor: view.getUint8(2),
    rpcBuild: view.getUint16(3, true),
    firmwareMajor: view.getUint8(5),
    firmwareMinor: view.getUint8(6),
    firmwareBuild: view.getUint16(7, true),
    maxPacketSize: view.getUint16(9, true),
    maxMessageSize: view.getUint16(11, true),
    maxChunkSize: view.getUint16(13, true),
    productGroupDevice: view.getUint16(15, true),
  };
}

function parseNullTerminatedText(data, offset = 1) {
  const bytes = data.slice(offset);
  const end = bytes.indexOf(0x00);
  return decoder.decode(end >= 0 ? bytes.slice(0, end) : bytes).trim();
}

function parseTunnelMessage(data) {
  if (data.length < 3) return new Uint8Array();
  const size = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint16(1, true);
  return data.slice(3, Math.min(data.length, size + 3));
}

function formatVersion(major, minor, build) {
  return [major, minor, build].map((value) => Number(value) || 0).join(".");
}

function getProductName(productGroupDevice) {
  return productGroupDevice === 0 ? "SPIKE Prime" : `SPIKE device 0x${productGroupDevice.toString(16).padStart(4, "0")}`;
}

function parseProgramFlowNotification(data) {
  return { stop: Boolean(data[1]) };
}

function parseConsoleNotification(data) {
  const filteredBytes = Array.from(data.slice(1)).filter((byte) => byte !== 0x00);
  return decoder.decode(Uint8Array.from(filteredBytes));
}

function prepareUploadFiles({ files, entryFileName, entryFileContent }) {
  const normalizedFiles = Array.isArray(files) ? files : [];
  const entryName = String(entryFileName || "main.py");
  const entryRecord =
    normalizedFiles.find((file) => String(file?.name || "") === entryName) ||
    normalizedFiles.find((file) => String(file?.name || "").toLowerCase() === "main.py") ||
    normalizedFiles[0] ||
    null;
  const entryContent =
    typeof entryFileContent === "string" ? entryFileContent : normalizeText(entryRecord?.content, "");
  const helperFiles = normalizedFiles
    .filter((file) => String(file?.name || "").toLowerCase().endsWith(".py"))
    .filter((file) => String(file.name || "") !== entryName && String(file.name || "") !== "program.py")
    .map((file) => ({
      name: String(file.name || "").replaceAll("\\", "/"),
      content: normalizeText(file.content, ""),
    }));

  return [
    ...helperFiles,
    {
      name: "program.py",
      content: entryContent,
    },
  ];
}

class BleSpikeTransport {
  constructor({ onData, onDisconnect }) {
    this.onData = onData;
    this.onDisconnect = onDisconnect;
    this.transport = "bluetooth";
    this.label = "Bluetooth";
    this.device = null;
    this.server = null;
    this.writeCharacteristic = null;
    this.notifyCharacteristic = null;
    this.notifyListener = null;
    this.disconnectListener = null;
    this.deviceName = "SPIKE Prime";
  }

  async connect() {
    if (!navigator?.bluetooth?.requestDevice) {
      throw new Error("Web Bluetooth is not available in this browser.");
    }
    this.device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [SPIKE_SERVICE_UUID] }],
      optionalServices: [SPIKE_SERVICE_UUID],
    });
    this.deviceName = this.device?.name || "SPIKE Prime";
    this.disconnectListener = () => {
      this.onDisconnect?.("SPIKE hub disconnected.");
    };
    this.device.addEventListener("gattserverdisconnected", this.disconnectListener);
    this.server = await this.device.gatt.connect();
    const service = await this.server.getPrimaryService(SPIKE_SERVICE_UUID);
    this.writeCharacteristic = await service.getCharacteristic(SPIKE_WRITE_CHARACTERISTIC_UUID);
    this.notifyCharacteristic = await service.getCharacteristic(SPIKE_NOTIFY_CHARACTERISTIC_UUID);
    this.notifyListener = (event) => {
      const bytes = toUint8Array(event?.target?.value);
      if (bytes.length) {
        this.onData?.(bytes);
      }
    };
    this.notifyCharacteristic.addEventListener("characteristicvaluechanged", this.notifyListener);
    await this.notifyCharacteristic.startNotifications();
  }

  async sendPacket(packet) {
    if (!this.writeCharacteristic) {
      throw new Error("Bluetooth SPIKE hub is not ready.");
    }
    if (typeof this.writeCharacteristic.writeValueWithoutResponse === "function") {
      await this.writeCharacteristic.writeValueWithoutResponse(packet);
      return;
    }
    await this.writeCharacteristic.writeValueWithResponse(packet);
  }

  async disconnect() {
    try {
      if (this.notifyCharacteristic && this.notifyListener) {
        this.notifyCharacteristic.removeEventListener("characteristicvaluechanged", this.notifyListener);
      }
      if (this.notifyCharacteristic) {
        await this.notifyCharacteristic.stopNotifications().catch(() => {});
      }
    } finally {
      if (this.device && this.disconnectListener) {
        this.device.removeEventListener("gattserverdisconnected", this.disconnectListener);
      }
      if (this.device?.gatt?.connected) {
        this.device.gatt.disconnect();
      }
      this.notifyListener = null;
      this.notifyCharacteristic = null;
      this.writeCharacteristic = null;
      this.server = null;
      this.disconnectListener = null;
      this.device = null;
    }
  }
}

class SerialSpikeTransport {
  constructor({ onData, onDisconnect }) {
    this.onData = onData;
    this.onDisconnect = onDisconnect;
    this.transport = "serial";
    this.label = "Wired";
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.readLoop = null;
    this.disconnectListener = null;
    this.deviceName = "SPIKE Prime";
    this.closed = false;
  }

  async connect() {
    if (!navigator?.serial?.requestPort) {
      throw new Error("Web Serial is not available in this browser.");
    }
    this.port = await navigator.serial.requestPort({
      filters: [{ usbVendorId: LEGO_USB_VENDOR_ID }],
    });
    this.deviceName = this.port?.getInfo ? `SPIKE Prime ${this.port.getInfo().usbProductId || ""}`.trim() : "SPIKE Prime";
    this.closed = false;
    this.disconnectListener = (event) => {
      if (event?.target === this.port || event?.port === this.port) {
        this.onDisconnect?.("SPIKE hub disconnected.");
      }
    };
    if (typeof navigator.serial.addEventListener === "function") {
      navigator.serial.addEventListener("disconnect", this.disconnectListener);
    }
    await this.port.open({ baudRate: SPIKE_SERIAL_BAUD_RATE, bufferSize: 4096 });
    this.reader = this.port.readable?.getReader?.() || null;
    this.writer = this.port.writable?.getWriter?.() || null;
    this.readLoop = this.startReadLoop();
  }

  async startReadLoop() {
    while (!this.closed && this.reader) {
      try {
        const { value, done } = await this.reader.read();
        if (done) break;
        const bytes = toUint8Array(value);
        if (bytes.length) {
          this.onData?.(bytes);
        }
      } catch (error) {
        if (!this.closed) {
          this.onDisconnect?.(normalizeText(error?.message, "SPIKE hub disconnected."));
        }
        break;
      }
    }
  }

  async sendPacket(packet) {
    if (!this.writer) {
      throw new Error("Wired SPIKE hub is not ready.");
    }
    await this.writer.write(packet);
  }

  async disconnect() {
    this.closed = true;
    try {
      if (this.reader) {
        await this.reader.cancel().catch(() => {});
        this.reader.releaseLock?.();
      }
      if (this.writer) {
        await this.writer.close().catch(() => {});
        this.writer.releaseLock?.();
      }
      if (this.port) {
        await this.port.close().catch(() => {});
      }
    } finally {
      if (this.disconnectListener && typeof navigator?.serial?.removeEventListener === "function") {
        navigator.serial.removeEventListener("disconnect", this.disconnectListener);
      }
      this.reader = null;
      this.writer = null;
      this.port = null;
      this.disconnectListener = null;
    }
  }
}

export class SpikeHubRunner {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.transport = null;
    this.frameQueues = new WeakMap();
    this.disposed = false;
    this.currentRunId = null;
    this.running = false;
    this.stopping = false;
    this.startingProgram = false;
    this.startRequestPending = false;
    this.stoppedDuringStart = false;
    this.stopRequested = false;
    this.ready = false;
    this.pendingResponse = null;
    this.receiveBuffer = [];
    this.highPriorityReceiveBuffer = null;
    this.tunnelSendQueue = Promise.resolve();
    this.tunnelInputEnabled = false;
    this.telemetryTimer = null;
    this.lastTelemetryAt = 0;
    this.lastTelemetryDecodeError = "";
    this.connectionState = {
      connected: false,
      status: "disconnected",
      transport: null,
      transportLabel: "",
      deviceName: "SPIKE Prime",
      hubType: "Prime Hub",
      productName: "SPIKE Prime",
      productGroupDevice: 0,
      firmwareVersion: "",
      protocolVersion: "",
      runtimeMode: "hardware",
      runtimeFamily: "spike",
      maxPacketSize: 20,
      maxMessageSize: 0,
      maxChunkSize: 128,
      maxWriteSize: 20,
      numOfSlots: SPIKE_PROGRAM_SLOT_COUNT,
      selectedSlot: SPIKE_PROGRAM_SLOT,
      hubRunning: false,
      batteryState: "unknown",
      batteryVoltage: null,
      batteryPercent: null,
      ports: createEmptySpikePorts(),
      motion: null,
      buttons: [],
      display: null,
      telemetryAvailable: false,
      telemetryError: "",
      telemetryUpdatedAt: null,
      warnings: [],
      supportsLiveControl: true,
      hubActionsAvailable: false,
    };
  }

  emitConnectionState(patch) {
    this.connectionState = {
      ...this.connectionState,
      ...patch,
    };
    this.callbacks.onConnectionChange?.(this.connectionState);
  }

  async init() {
    if (this.ready || this.disposed) return;
    this.ready = true;
    this.callbacks.onReady?.({ stdinMode: "tunnel", requiresProgramReceiver: true });
  }

  async connectBluetooth() {
    await this.connectWithTransport(new BleSpikeTransport({
      onData: (bytes) => this.handleTransportBytes(bytes),
      onDisconnect: (message) => this.handleDisconnect(message),
    }));
  }

  async connectSerial() {
    await this.connectWithTransport(new SerialSpikeTransport({
      onData: (bytes) => this.handleTransportBytes(bytes),
      onDisconnect: (message) => this.handleDisconnect(message),
    }));
  }

  async connectWithTransport(transport) {
    if (this.disposed) {
      throw new Error("SPIKE runner has already been disposed.");
    }
    if (!this.ready) {
      await this.init();
    }
    await this.disconnect().catch(() => {});
    this.receiveBuffer = [];
    this.highPriorityReceiveBuffer = null;
    this.pendingResponse = null;
    this.tunnelInputEnabled = false;
    this.startingProgram = false;
    this.startRequestPending = false;
    this.stoppedDuringStart = false;
    this.stopRequested = false;
    this.emitConnectionState({
      connected: false,
      status: "connecting",
      transport: transport.transport,
      transportLabel: transport.label,
      deviceName: "SPIKE Prime",
      hubType: "Prime Hub",
      runtimeMode: "hardware",
      telemetryAvailable: false,
      telemetryError: "",
      hubActionsAvailable: false,
    });
    this.transport = transport;
    try {
      await this.transport.connect();
      const info = await this.sendRequest(createInfoRequest(), MessageId.InfoResponse);
      let hubName = "";
      try {
        hubName = await this.sendRequest(
          createGetHubNameRequest(),
          MessageId.GetHubNameResponse,
          OPTIONAL_RESPONSE_TIMEOUT_MS,
        );
      } catch {
        // Hub naming is optional for the UI. The transport name remains useful.
      }
      const firmwareVersion = formatVersion(info.firmwareMajor, info.firmwareMinor, info.firmwareBuild);
      const protocolVersion = formatVersion(info.rpcMajor, info.rpcMinor, info.rpcBuild);
      const productName = getProductName(info.productGroupDevice);
      this.emitConnectionState({
        connected: true,
        status: "connected",
        transport: transport.transport,
        transportLabel: transport.label,
        deviceName: hubName || transport.deviceName || productName,
        hubType: "Prime Hub",
        productName,
        productGroupDevice: info.productGroupDevice,
        firmwareVersion,
        protocolVersion,
        runtimeMode: "hardware",
        runtimeFamily: "spike",
        maxPacketSize: info.maxPacketSize || 20,
        maxMessageSize: info.maxMessageSize || 0,
        maxChunkSize: info.maxChunkSize || 128,
        maxWriteSize: info.maxPacketSize || 20,
        numOfSlots: SPIKE_PROGRAM_SLOT_COUNT,
        selectedSlot: SPIKE_PROGRAM_SLOT,
        hubRunning: false,
        batteryState: "unknown",
        batteryVoltage: null,
        batteryPercent: null,
        ports: createEmptySpikePorts(),
        motion: null,
        buttons: [],
        display: null,
        telemetryAvailable: false,
        telemetryError: "",
        telemetryUpdatedAt: null,
        warnings: [],
        supportsLiveControl: true,
        hubActionsAvailable: false,
      });
      this.callbacks.onStderr?.(
        `[spike] Connected to ${hubName || productName} via ${transport.label} (firmware ${firmwareVersion}, RPC ${protocolVersion}).\n`,
      );

      await this.refreshTelemetry();
    } catch (error) {
      await this.disconnect().catch(() => {});
      throw error;
    }
  }

  async disconnect() {
    this.clearTelemetryTimer();
    this.pendingResponse?.reject?.(new Error("SPIKE hub disconnected."));
    this.pendingResponse = null;
    if (this.transport) {
      await this.transport.disconnect().catch(() => {});
    }
    this.transport = null;
    this.running = false;
    this.stopping = false;
    this.startingProgram = false;
    this.startRequestPending = false;
    this.stoppedDuringStart = false;
    this.stopRequested = false;
    this.currentRunId = null;
    this.tunnelInputEnabled = false;
    this.tunnelSendQueue = Promise.resolve();
    this.highPriorityReceiveBuffer = null;
    this.receiveBuffer = [];
    this.lastTelemetryAt = 0;
    this.lastTelemetryDecodeError = "";
    this.emitConnectionState({
      connected: false,
      status: "disconnected",
      transport: null,
      transportLabel: "",
      deviceName: "SPIKE Prime",
      hubType: "Prime Hub",
      productName: "SPIKE Prime",
      productGroupDevice: 0,
      firmwareVersion: "",
      protocolVersion: "",
      runtimeMode: "hardware",
      runtimeFamily: "spike",
      maxPacketSize: 20,
      maxMessageSize: 0,
      maxChunkSize: 128,
      maxWriteSize: 20,
      numOfSlots: SPIKE_PROGRAM_SLOT_COUNT,
      selectedSlot: SPIKE_PROGRAM_SLOT,
      hubRunning: false,
      batteryState: "unknown",
      batteryVoltage: null,
      batteryPercent: null,
      ports: createEmptySpikePorts(),
      motion: null,
      buttons: [],
      display: null,
      telemetryAvailable: false,
      telemetryError: "",
      telemetryUpdatedAt: null,
      warnings: [],
      supportsLiveControl: true,
      hubActionsAvailable: false,
    });
    this.callbacks.onStatus?.({ state: "idle" });
  }

  handleDisconnect(message) {
    if (this.disposed) return;
    this.callbacks.onError?.(normalizeText(message, "SPIKE hub disconnected."));
    void this.disconnect();
  }

  clearTelemetryTimer() {
    if (this.telemetryTimer != null) {
      globalThis.clearTimeout(this.telemetryTimer);
      this.telemetryTimer = null;
    }
  }

  scheduleTelemetryRefresh(delayMs = TELEMETRY_WATCHDOG_MS) {
    this.clearTelemetryTimer();
    if (this.disposed || !this.transport || !this.connectionState.connected) return;
    this.telemetryTimer = globalThis.setTimeout(() => {
      this.telemetryTimer = null;
      void this.refreshTelemetry();
    }, delayMs);
  }

  async refreshTelemetry() {
    if (this.disposed || !this.transport || !this.connectionState.connected) return;
    if (this.startingProgram || this.stopping || this.pendingResponse) {
      this.scheduleTelemetryRefresh();
      return;
    }
    const telemetryAge = this.lastTelemetryAt ? Date.now() - this.lastTelemetryAt : Infinity;
    if (this.lastTelemetryAt && telemetryAge < TELEMETRY_WATCHDOG_MS) {
      this.scheduleTelemetryRefresh();
      return;
    }
    if (this.lastTelemetryAt && telemetryAge >= TELEMETRY_STALE_MS) {
      this.emitConnectionState({
        telemetryAvailable: false,
        telemetryError: "Live readings are stale; resubscribing to the hub.",
        telemetryUpdatedAt: this.lastTelemetryAt,
      });
    }
    try {
      const response = await this.sendRequest(
        createDeviceNotificationRequest(),
        MessageId.DeviceNotificationResponse,
        OPTIONAL_RESPONSE_TIMEOUT_MS,
      );
      if (!response.success) {
        this.emitConnectionState({
          telemetryAvailable: false,
          telemetryError: "The hub rejected live device readings. Update the SPIKE hub firmware and reconnect.",
        });
        this.scheduleTelemetryRefresh(TELEMETRY_RETRY_MS);
        return;
      }
      if (!this.lastTelemetryAt || telemetryAge < TELEMETRY_STALE_MS) {
        this.emitConnectionState({ telemetryError: "" });
      }
      this.scheduleTelemetryRefresh();
    } catch (error) {
      this.emitConnectionState({
        telemetryAvailable: false,
        telemetryError: `Live readings are retrying: ${normalizeText(error?.message, "hub did not respond")}`,
      });
      this.scheduleTelemetryRefresh(TELEMETRY_RETRY_MS);
    }
  }

  handleTransportBytes(bytes) {
    for (let index = 0; index < bytes.length; index += 1) {
      const value = bytes[index];

      if (value === 0x01) {
        // A high-priority frame pauses an in-progress low-priority frame.
        // Only a second 0x01 is a sync error that clears both queues.
        if (this.highPriorityReceiveBuffer) {
          this.receiveBuffer = [];
        }
        this.highPriorityReceiveBuffer = [value];
        continue;
      }

      if (value !== FRAME_DELIMITER) {
        if (this.highPriorityReceiveBuffer) {
          this.highPriorityReceiveBuffer.push(value);
        } else {
          this.receiveBuffer.push(value);
        }
        continue;
      }

      const source = this.highPriorityReceiveBuffer || this.receiveBuffer;
      if (!source.length) continue;
      source.push(FRAME_DELIMITER);
      const frame = Uint8Array.from(source);
      if (this.highPriorityReceiveBuffer) {
        this.highPriorityReceiveBuffer = null;
      } else {
        this.receiveBuffer = [];
      }
      try {
        this.handleFrame(frame);
      } catch (error) {
        this.callbacks.onError?.(normalizeText(error?.message, "SPIKE hub message decode failed."));
      }
    }
  }

  handleFrame(frame) {
    const payload = unpackFrame(frame);
    if (!payload.length) return;
    const type = payload[0];
    if (type === MessageId.ConsoleNotification) {
      this.callbacks.onStdout?.(parseConsoleNotification(payload));
      return;
    }
    if (type === MessageId.TunnelMessage) {
      this.callbacks.onTunnelData?.(parseTunnelMessage(payload));
      return;
    }
    if (type === MessageId.DeviceNotification) {
      try {
        const telemetry = parseSpikeDeviceNotification(payload);
        this.lastTelemetryAt = Date.now();
        this.lastTelemetryDecodeError = "";
        this.emitConnectionState({
          ...telemetry,
          telemetryAvailable: true,
          telemetryError: "",
          telemetryUpdatedAt: this.lastTelemetryAt,
        });
      } catch (error) {
        const detail = normalizeText(error?.message, "unsupported device notification");
        if (detail !== this.lastTelemetryDecodeError) {
          this.lastTelemetryDecodeError = detail;
          this.callbacks.onStderr?.(`[spike] Live telemetry decode failed: ${detail}\n`);
        }
        this.emitConnectionState({
          telemetryAvailable: false,
          telemetryError: `Live readings could not be decoded: ${detail}`,
        });
      }
      return;
    }
    if (type === MessageId.ProgramFlowNotification) {
      this.handleProgramFlowNotification(parseProgramFlowNotification(payload));
      return;
    }
    if (this.pendingResponse && type === this.pendingResponse.expectedType) {
      const parsed = this.parseResponse(type, payload);
      const pending = this.pendingResponse;
      this.pendingResponse = null;
      clearTimeout(pending.timeoutId);
      pending.resolve(parsed);
    }
  }

  handleProgramFlowNotification(notification) {
    const nextRunning = !notification?.stop;
    if (!nextRunning && this.startingProgram && !this.startRequestPending) {
      this.emitConnectionState({ hubRunning: false, hubActionsAvailable: false });
      return;
    }
    if (!nextRunning && this.startRequestPending) {
      this.stoppedDuringStart = true;
    }
    this.running = nextRunning;
    if (!nextRunning) {
      this.tunnelInputEnabled = false;
    }
    this.emitConnectionState({
      hubRunning: nextRunning,
      hubActionsAvailable: nextRunning && this.tunnelInputEnabled,
    });
    this.callbacks.onStatus?.({ state: nextRunning ? "running" : "idle" });
    if (!nextRunning && this.currentRunId) {
      const finishedRunId = this.currentRunId;
      this.currentRunId = null;
      this.callbacks.onRunResult?.({ runId: finishedRunId, returnCode: 0 });
    }
    if (!nextRunning) {
      this.lastTelemetryAt = 0;
      this.scheduleTelemetryRefresh(50);
    }
  }

  parseResponse(type, payload) {
    if (type === MessageId.InfoResponse) {
      return parseInfoResponse(payload);
    }
    if (type === MessageId.GetHubNameResponse) {
      return parseNullTerminatedText(payload);
    }
    if (
      type === MessageId.ClearSlotResponse ||
      type === MessageId.StartFileUploadResponse ||
      type === MessageId.TransferChunkResponse ||
      type === MessageId.ProgramFlowResponse ||
      type === MessageId.DeviceNotificationResponse
    ) {
      return parseStatusResponse(type, payload);
    }
    return { type, payload };
  }

  async sendFrame(message) {
    const transport = this.transport;
    if (!transport) {
      throw new Error("SPIKE hub is not connected.");
    }
    const frame = packFrame(message);
    const packetSize = Math.max(1, Number(this.connectionState.maxPacketSize || frame.length));
    const writeFrame = async () => {
      for (let offset = 0; offset < frame.length; offset += packetSize) {
        // A frame queued for a connection that has since closed or been replaced
        // must not reach the new one.
        if (this.transport !== transport) throw new Error("SPIKE hub is not connected.");
        await transport.sendPacket(frame.slice(offset, offset + packetSize));
      }
    };
    // Frames span several packets and the radio allows one GATT write at a time:
    // queue whole frames per connection so concurrent senders (telemetry,
    // uploads, live control) never interleave packets. Keep the chain alive
    // after a failure.
    const queued = (this.frameQueues.get(transport) || Promise.resolve()).then(writeFrame, writeFrame);
    this.frameQueues.set(transport, queued);
    return queued;
  }

  async sendRequest(message, expectedType, timeoutMs = RESPONSE_TIMEOUT_MS, retries = 1) {
    if (this.pendingResponse) {
      throw new Error("SPIKE hub is busy.");
    }
    return new Promise((resolve, reject) => {
      const timeoutId = globalThis.setTimeout(() => {
        if (this.pendingResponse?.timeoutId === timeoutId) {
          this.pendingResponse = null;
        }
        if (retries > 0 && this.transport) {
          this.sendRequest(message, expectedType, timeoutMs, retries - 1).then(resolve, reject);
          return;
        }
        reject(new Error("Timed out waiting for SPIKE hub response."));
      }, timeoutMs);
      this.pendingResponse = { expectedType, resolve, reject, timeoutId };
      this.sendFrame(message).catch((error) => {
        clearTimeout(timeoutId);
        if (this.pendingResponse?.timeoutId === timeoutId) {
          this.pendingResponse = null;
        }
        reject(error);
      });
    });
  }

  async uploadFile(file) {
    const name = String(file?.name || "").replaceAll("\\", "/");
    const contentBytes = encoder.encode(normalizeText(file?.content, ""));
    const fileCrc = crc32Aligned(contentBytes);
    const start = await this.sendRequest(
      createStartFileUploadRequest(name, SPIKE_PROGRAM_SLOT, fileCrc),
      MessageId.StartFileUploadResponse,
    );
    if (!start.success) {
      throw new Error(`SPIKE hub rejected ${name}.`);
    }
    let runningCrc = 0;
    const chunkSize = Math.max(1, Number(this.connectionState.maxChunkSize || 128));
    for (let offset = 0; offset < contentBytes.length; offset += chunkSize) {
      if (this.stopRequested) {
        throw new Error("SPIKE run cancelled.");
      }
      const chunk = contentBytes.slice(offset, offset + chunkSize);
      const nextCrc = crc32Aligned(chunk, runningCrc);
      let accepted = false;
      for (let attempt = 0; attempt < TRANSFER_RETRY_COUNT && !accepted; attempt += 1) {
        const response = await this.sendRequest(
          createTransferChunkRequest(nextCrc, chunk),
          MessageId.TransferChunkResponse,
        );
        accepted = response.success;
      }
      if (!accepted) {
        throw new Error(`SPIKE hub rejected a chunk while uploading ${name}.`);
      }
      runningCrc = nextCrc;
    }
  }

  async run({ files, entryFileName, entryFileContent }) {
    if (!this.transport || !this.connectionState.connected) {
      throw new Error("Connect a SPIKE hub before running code.");
    }
    if (this.running || this.startingProgram || this.stopping || this.pendingResponse) {
      throw new Error("The SPIKE hub is busy with another operation.");
    }
    const liveControlProgram = isSpikeLiveControlSource(entryFileContent);
    this.currentRunId = makeRunId();
    this.callbacks.onStatus?.({ state: "running" });
    this.running = false;
    this.stopping = false;
    this.startingProgram = true;
    this.startRequestPending = false;
    this.stoppedDuringStart = false;
    this.stopRequested = false;
    this.tunnelInputEnabled = false;
    this.emitConnectionState({
      hubActionsAvailable: false,
      telemetryError: "",
    });
    try {
      const uploadFiles = prepareUploadFiles({ files, entryFileName, entryFileContent });
      const clearSlot = await this.sendRequest(createClearSlotRequest(SPIKE_PROGRAM_SLOT), MessageId.ClearSlotResponse);
      if (!clearSlot.success) {
        this.callbacks.onStdout?.("[spike] Program slot was already in use. Continuing with upload.\n");
      }
      for (const file of uploadFiles) {
        if (this.stopRequested) {
          throw new Error("SPIKE run cancelled.");
        }
        await this.uploadFile(file);
      }
      if (this.stopRequested) {
        throw new Error("SPIKE run cancelled.");
      }
      this.startRequestPending = true;
      const start = await this.sendRequest(
        createProgramFlowRequest(false, SPIKE_PROGRAM_SLOT),
        MessageId.ProgramFlowResponse,
      );
      this.startRequestPending = false;
      if (!start.success) {
        throw new Error("SPIKE hub rejected the start request.");
      }
      if (this.stopRequested) {
        this.startingProgram = false;
        this.running = true;
        await this.stop();
        return;
      }
      this.startingProgram = false;
      this.running = !this.stoppedDuringStart;
      this.tunnelInputEnabled = liveControlProgram;
      this.emitConnectionState({
        hubRunning: this.running,
        hubActionsAvailable: this.running && liveControlProgram,
      });
      if (!this.running) {
        this.tunnelInputEnabled = false;
        this.callbacks.onStatus?.({ state: "idle" });
        this.lastTelemetryAt = 0;
        this.scheduleTelemetryRefresh(50);
      }
    } catch (error) {
      this.running = false;
      this.stopping = false;
      this.startingProgram = false;
      this.startRequestPending = false;
      this.stoppedDuringStart = false;
      this.stopRequested = false;
      this.tunnelInputEnabled = false;
      this.currentRunId = null;
      this.emitConnectionState({ hubRunning: false, hubActionsAvailable: false });
      this.callbacks.onStatus?.({ state: "idle" });
      this.lastTelemetryAt = 0;
      this.scheduleTelemetryRefresh(50);
      throw error;
    }
  }

  async stop() {
    if (!this.transport || !this.connectionState.connected) {
      return;
    }
    if (this.startingProgram && !this.running) {
      this.stopRequested = true;
      this.callbacks.onStatus?.({ state: "idle" });
      return;
    }
    if (!this.running || this.stopping) {
      return;
    }
    const runId = this.currentRunId;
    this.stopping = true;
    this.running = false;
    this.startingProgram = false;
    this.tunnelInputEnabled = false;
    this.currentRunId = null;
    this.emitConnectionState({ hubActionsAvailable: false });
    try {
      const stopResponse = await this.sendRequest(
        createProgramFlowRequest(true, SPIKE_PROGRAM_SLOT),
        MessageId.ProgramFlowResponse,
      );
      this.callbacks.onStatus?.({ state: "idle" });
      this.emitConnectionState({ hubRunning: false, hubActionsAvailable: false });
      if (!stopResponse.success) {
        throw new Error("SPIKE hub rejected the stop request.");
      }
      if (runId) {
        this.callbacks.onRunResult?.({ runId, returnCode: 130 });
      }
      this.lastTelemetryAt = 0;
      this.scheduleTelemetryRefresh(50);
    } finally {
      this.stopping = false;
      this.stopRequested = false;
    }
  }

  sendStdin(data) {
    if (!this.running || !this.transport || !this.tunnelInputEnabled) {
      return false;
    }
    this.sendStdinAsync(data).catch((error) => {
      this.callbacks.onError?.(normalizeText(error?.message, "Failed to send input to the SPIKE hub."));
    });
    return true;
  }

  async sendStdinAsync(data) {
    if (!this.running || !this.transport || !this.tunnelInputEnabled) {
      throw new Error("No compatible SPIKE hub program is accepting live input.");
    }
    const payload = encoder.encode(String(data ?? ""));
    if (!payload.length) return;
    await this.queueTunnelPayload(payload);
  }

  sendHubAction(command) {
    const supported = isSupportedSpikeHubAction(command);
    if (!this.connectionState.hubActionsAvailable || !supported) {
      if (!supported) {
        this.callbacks.onError?.("That hub action is not supported by the SPIKE live-control program.");
      }
      return false;
    }
    this.sendHubActionAsync(command).catch((error) => {
      this.callbacks.onError?.(normalizeText(error?.message, "SPIKE hub action failed."));
    });
    return true;
  }

  async sendHubActionAsync(command) {
    if (!this.running || !this.transport || !this.tunnelInputEnabled) {
      throw new Error("SPIKE hub actions require the PyCollab live-control program to be running.");
    }
    if (!isSupportedSpikeHubAction(command)) {
      throw new Error("That hub action is not supported by the SPIKE live-control program.");
    }
    await this.queueTunnelPayload(encoder.encode(`!${String(command ?? "").trim()}`));
  }

  async queueTunnelPayload(payload) {
    const maxMessageSize = Number(this.connectionState.maxMessageSize || 0);
    if (maxMessageSize > 0 && payload.length + 3 > maxMessageSize) {
      throw new Error(`SPIKE tunnel payload exceeds the hub limit of ${maxMessageSize} bytes.`);
    }
    const operation = this.tunnelSendQueue.then(() => this.sendFrame(createTunnelMessage(payload)));
    this.tunnelSendQueue = operation.catch(() => {});
    await operation;
  }

  async dispose() {
    this.disposed = true;
    await this.disconnect().catch(() => {});
  }
}

export default SpikeHubRunner;
