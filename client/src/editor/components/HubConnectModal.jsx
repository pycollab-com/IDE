import Modal from "../../components/Modal";
import { FiWifi, FiX, FiZap } from "react-icons/fi";

export default function HubConnectModal({ robotics, isBlocksProject, isSpikeProject }) {
  const {
    pybricksConnectModalOpen,
    setPybricksConnectModalOpen,
    roboticsConnectionBusy,
    connectPybricksHub,
    connectSpikeHub,
  } = robotics;
  const hubName = isSpikeProject ? "SPIKE" : "Pybricks";

  return (
    <Modal
      open={pybricksConnectModalOpen && isBlocksProject}
      onClose={roboticsConnectionBusy ? undefined : () => setPybricksConnectModalOpen(false)}
      label={`Connect a ${hubName} hub`}
      className={`panel modal-card ${isSpikeProject ? "spike-connect-modal" : "pybricks-connect-modal"}`}
    >
      <div className="modal-header">
        <div>
          <div className="panel-title">Connect a {hubName} hub</div>
          <div className="muted modal-subtitle">How is the hub connected to this computer?</div>
        </div>
        <button
          className="btn-ghost modal-close"
          onClick={() => setPybricksConnectModalOpen(false)}
          disabled={roboticsConnectionBusy}
          aria-label="Close"
          title="Close"
        >
          <FiX size={18} />
        </button>
      </div>

      <div className="choice-option-grid pybricks-connect-option-grid">
        <button
          className={`choice-option ${isSpikeProject ? "choice-option-spike" : "choice-option-pybricks"}`}
          onClick={() => (isSpikeProject ? connectSpikeHub("bluetooth") : connectPybricksHub("bluetooth"))}
          disabled={roboticsConnectionBusy}
        >
          <span className="choice-option-icon">
            <FiWifi size={18} />
          </span>
          <span className="choice-option-title">Bluetooth</span>
          <span className="choice-option-copy">
            Turn the hub on, then pick it from the list your browser shows.
          </span>
        </button>

        <button
          className="choice-option"
          onClick={() => (isSpikeProject ? connectSpikeHub("serial") : connectPybricksHub("usb"))}
          disabled={roboticsConnectionBusy}
        >
          <span className="choice-option-icon">
            <FiZap size={18} />
          </span>
          <span className="choice-option-title">USB cable</span>
          <span className="choice-option-copy">
            Plug the hub in, then pick it from the list your browser shows.
          </span>
        </button>
      </div>
    </Modal>
  );
}
