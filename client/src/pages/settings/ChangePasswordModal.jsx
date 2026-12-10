import { useEffect, useState } from "react";
import { FiX } from "react-icons/fi";
import Modal from "../../components/Modal";
import PasswordInput from "../../components/PasswordInput";

const MIN_LENGTH = 8;

export default function ChangePasswordModal({ open, hasPassword, saving, onClose, onSubmit }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");

  useEffect(() => {
    if (!open) return;
    setCurrent("");
    setNext("");
    setConfirm("");
  }, [open]);

  const tooShort = next.length > 0 && next.length < MIN_LENGTH;
  const mismatch = confirm.length > 0 && confirm !== next;
  const ready = (!hasPassword || current) && next.length >= MIN_LENGTH && confirm === next;

  return (
    <Modal open={open} onClose={saving ? undefined : onClose} label={hasPassword ? "Change password" : "Set a password"} className="panel modal-card dialog-card">
      <form
        className="dialog-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) onSubmit({ current, next });
        }}
      >
        <div className="modal-header">
          <h2 className="dialog-title">{hasPassword ? "Change password" : "Set a password"}</h2>
          <button type="button" className="btn-ghost modal-close" onClick={onClose} aria-label="Close" disabled={saving}>
            <FiX size={18} />
          </button>
        </div>
        <p className="dialog-message">
          {hasPassword
            ? "You'll stay logged in here. Every other device will be logged out."
            : "Add a password so you can log in with your username as well as Google."}
        </p>

        {hasPassword && (
          <div className="field">
            <label className="field-label" htmlFor="pw-current">Current password</label>
            <PasswordInput id="pw-current" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </div>
        )}
        <div className="field">
          <label className="field-label" htmlFor="pw-new">New password</label>
          <PasswordInput
            id="pw-new"
            autoComplete="new-password"
            minLength={MIN_LENGTH}
            placeholder={`At least ${MIN_LENGTH} characters`}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          {tooShort && <span className="field-error">Use at least {MIN_LENGTH} characters.</span>}
        </div>
        <div className="field">
          <label className="field-label" htmlFor="pw-confirm">Confirm new password</label>
          <PasswordInput id="pw-confirm" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          {mismatch && <span className="field-error">The passwords don't match.</span>}
        </div>

        <div className="dialog-actions">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn" disabled={!ready || saving}>
            {saving ? "Saving…" : hasPassword ? "Change password" : "Set password"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
