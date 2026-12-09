import { useEffect, useState } from "react";
import { FiX } from "react-icons/fi";
import Modal from "../../components/Modal";

// What the box holds: a complete code (bare, or from a pasted …/share/abc123 link), a
// code still being typed, or something that can't be a share code at all.
const parseInput = (text) => {
  const value = text.trim().toLowerCase();
  if (value.includes("/share/")) {
    const code = value.match(/\/share\/([a-z0-9]{6})(?:[/?#]|$)/)?.[1];
    return code ? { code } : { invalid: true };
  }
  if (/^[a-z0-9]{6}$/.test(value)) return { code: value };
  if (/^[a-z0-9]{0,5}$/.test(value)) return {};
  return { invalid: true };
};

export default function JoinProjectModal({ open, onClose, onJoin }) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    if (!open) return;
    setText("");
    setError("");
  }, [open]);

  const { code, invalid } = parseInput(text);

  const join = async (value) => {
    if (!value || joining) return;
    setJoining(true);
    setError(await onJoin(value));
    setJoining(false);
  };

  return (
    <Modal open={open} onClose={joining ? undefined : onClose} label="Join a project" className="panel modal-card join-modal">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          join(code);
        }}
      >
        <div className="modal-header">
          <div>
            <div className="panel-title">Join a project</div>
            <p className="modal-subtitle muted">Enter the 6-character share code, or paste the share link.</p>
          </div>
          <button type="button" className="btn-ghost modal-close" onClick={onClose} aria-label="Close">
            <FiX size={18} />
          </button>
        </div>

        <input
          className="input join-code-input"
          value={text}
          onChange={(event) => {
            const next = parseInput(event.target.value);
            setError("");
            setText(event.target.value);
            // A complete code (typed or pasted) joins straight away.
            if (next.code) join(next.code);
          }}
          placeholder="abc123"
          aria-label="Share code or link"
          aria-invalid={Boolean(error || invalid)}
          aria-describedby="join-code-error"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck="false"
          autoFocus
        />
        <p id="join-code-error" className="field-error join-code-error" role={error ? "alert" : undefined}>
          {error || (invalid ? "That isn't a share code or share link. Codes are 6 letters or numbers." : "")}
        </p>

        <div className="dialog-actions">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={joining}>
            Cancel
          </button>
          <button type="submit" className="btn" disabled={joining || !code}>
            {joining ? "Joining…" : "Join"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
