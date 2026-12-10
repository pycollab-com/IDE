import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Modal from "../components/Modal";

// In-app replacements for window.confirm / window.prompt. Call sites await them:
//   if (!(await confirmDialog({ title: "Delete file?", confirmLabel: "Delete", danger: true }))) return;
//   const name = await promptDialog({ title: "New folder", label: "Folder name" });
// <DialogHost /> (mounted once in App) renders whichever dialog is open.

let current = null;
const listeners = new Set();

const setCurrent = (next) => {
  current = next;
  listeners.forEach((listener) => listener());
};

const open = (dialog) =>
  new Promise((resolve) => {
    // A dialog replaced by another resolves as cancelled, by its own kind.
    current?.resolve(current.kind === "prompt" ? null : false);
    setCurrent({ ...dialog, resolve });
  });

export const confirmDialog = ({ title, message = "", confirmLabel = "Confirm", danger = false, requireText = "" }) =>
  open({ kind: "confirm", title, message, confirmLabel, danger, requireText });

export const promptDialog = ({
  title,
  message = "",
  label,
  defaultValue = "",
  placeholder = "",
  confirmLabel = "Save",
  multiline = false,
  allowEmpty = false,
  maxLength,
  hint = "",
  validate,
}) =>
  open({ kind: "prompt", title, message, label, defaultValue, placeholder, confirmLabel, multiline, allowEmpty, maxLength, hint, validate });

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function DialogHost() {
  const dialog = useSyncExternalStore(subscribe, () => current);
  const [value, setValue] = useState("");
  const inputRef = useRef(null);

  useEffect(() => {
    if (!dialog) return;
    setValue(dialog.kind === "prompt" ? dialog.defaultValue : "");
    requestAnimationFrame(() => inputRef.current?.select?.());
  }, [dialog]);

  const close = (result) => {
    if (!dialog) return;
    dialog.resolve(result);
    setCurrent(null);
  };

  const cancel = () => close(dialog?.kind === "prompt" ? null : false);

  const submit = (event) => {
    event.preventDefault();
    if (dialog.kind === "prompt") {
      const trimmed = value.trim();
      if ((trimmed || dialog.allowEmpty) && !validationError) close(trimmed);
      return;
    }
    if (dialog.requireText && value.trim() !== dialog.requireText) return;
    close(true);
  };

  const needsInput = dialog?.kind === "prompt" || Boolean(dialog?.requireText);
  // validate(value) returns a message to show, or "" when the value is fine.
  const validationError = dialog?.kind === "prompt" && value.trim() ? dialog.validate?.(value.trim()) || "" : "";
  const submitDisabled =
    dialog?.kind === "prompt"
      ? (!value.trim() && !dialog.allowEmpty) || Boolean(validationError)
      : Boolean(dialog?.requireText) && value.trim() !== dialog?.requireText;
  const InputTag = dialog?.multiline ? "textarea" : "input";

  return (
    <Modal open={Boolean(dialog)} onClose={cancel} label={dialog?.title} className="panel modal-card dialog-card" overlayClassName="dialog-overlay">
      {dialog && (
        <form onSubmit={submit} className="dialog-form">
          <h2 className="dialog-title">{dialog.title}</h2>
          {dialog.message && <p className="dialog-message">{dialog.message}</p>}
          {needsInput && (
            <label className="field">
              <span className="field-label">
                {dialog.kind === "prompt" ? dialog.label : <>Type <strong>{dialog.requireText}</strong> to confirm</>}
              </span>
              <InputTag
                ref={inputRef}
                className={`input${dialog.multiline ? " dialog-textarea" : ""}`}
                value={value}
                placeholder={dialog.placeholder}
                maxLength={dialog.maxLength}
                onChange={(event) => setValue(event.target.value)}
                onKeyDown={(event) => {
                  if (dialog.multiline && event.key === "Enter" && (event.metaKey || event.ctrlKey)) submit(event);
                }}
                autoFocus
              />
              {(validationError || dialog.hint) && (
                <span className={validationError ? "field-error" : "dialog-hint"}>{validationError || dialog.hint}</span>
              )}
              {dialog.maxLength && (
                <span className="dialog-counter">
                  {value.length} / {dialog.maxLength}
                </span>
              )}
            </label>
          )}
          <div className="dialog-actions">
            <button type="button" className="btn-ghost" onClick={cancel}>
              Cancel
            </button>
            <button type="submit" className={dialog.danger ? "btn btn-danger" : "btn"} disabled={submitDisabled} autoFocus={!needsInput}>
              {dialog.confirmLabel}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
