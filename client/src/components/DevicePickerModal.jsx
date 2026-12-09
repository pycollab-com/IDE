import { useEffect, useState } from "react";
import { FiRefreshCw, FiX } from "react-icons/fi";
import Modal from "./Modal";
import { cancelDevicePicker, onDevicePicker, openBluetoothSettings, resolveDevicePicker } from "../utils/desktopBridge";

const KIND_LABELS = {
  usb: "wired",
  serial: "wired",
  bluetooth: "Bluetooth",
};

// Electron has no built-in chooser for Web Bluetooth, WebUSB or Web Serial, so the
// desktop shell sends the device list here and waits for the choice.
export default function DevicePickerModal() {
  const [picker, setPicker] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => onDevicePicker((payload) => {
    setPicker(payload || null);
    setError("");
  }), []);

  const isBluetooth = picker?.kind === "bluetooth";
  const hasDevices = Boolean(picker?.devices?.length);

  const choose = async (deviceId) => {
    try {
      await resolveDevicePicker(picker.id, deviceId);
    } catch (err) {
      setError(err.message || "Could not select device.");
    }
  };

  const cancel = async () => {
    try {
      await cancelDevicePicker(picker.id);
    } finally {
      setPicker(null);
    }
  };

  const openSettings = async () => {
    const result = await openBluetoothSettings();
    if (!result?.ok) setError(result?.error || "Could not open Bluetooth settings.");
  };

  return (
    <Modal open={Boolean(picker)} onClose={cancel} label="Select a hub" className="panel modal-card pybricks-device-picker-modal">
      <div className="modal-header">
        <div>
          <div className="panel-title">Select {KIND_LABELS[picker?.kind] || ""} hub</div>
          <p className="modal-subtitle muted">
            {hasDevices
              ? "Choose the hub to connect."
              : isBluetooth
                ? "Keep the hub awake and discoverable while the IDE scans nearby devices."
                : "Plug in the hub with a USB cable and keep this picker open."}
          </p>
        </div>
        <button type="button" className="btn-ghost modal-close" onClick={cancel} aria-label="Close">
          <FiX size={18} />
        </button>
      </div>

      {hasDevices ? (
        <div className="pybricks-device-list">
          {picker.devices.map((device) => (
            <button key={device.id} className="project-type-option pybricks-device-option" onClick={() => choose(device.id)}>
              <span className="project-type-option-title">{device.name}</span>
              <span className="project-type-option-copy pybricks-device-detail">{device.detail}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="pybricks-device-empty">
          <FiRefreshCw size={18} />
          <span>
            {isBluetooth
              ? "Searching for available hubs. If macOS blocks Bluetooth access, open Bluetooth settings and allow PyCollab IDE."
              : "Searching for available hubs…"}
          </span>
        </div>
      )}

      {error && <div className="alert alert-error">{error}</div>}

      <div className="pybricks-device-actions">
        {isBluetooth && !hasDevices ? (
          <button className="btn btn-ghost" onClick={openSettings}>
            Open Bluetooth Settings
          </button>
        ) : null}
        <button className="btn btn-ghost" onClick={cancel}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
