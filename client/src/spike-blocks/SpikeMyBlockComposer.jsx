import { useEffect, useMemo, useRef, useState } from "react";
import { FiTrash2, FiX } from "react-icons/fi";

const makePart = (kind, index) => ({
  id: `${kind}-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 7)}`,
  kind,
  ...(kind === "label"
    ? { text: index === 0 ? "block name" : "label text" }
    : { name: kind === "boolean" ? "boolean" : "number or text" }),
});

export default function SpikeMyBlockComposer({ onCancel, onSave }) {
  const [parts, setParts] = useState(() => [makePart("label", 0)]);
  const [draggedId, setDraggedId] = useState(null);
  const [focusedId, setFocusedId] = useState(null);
  const inputRefs = useRef(new Map());
  const canSave = useMemo(
    () =>
      parts.some((part) => part.kind === "label" && part.text.trim()) &&
      parts.every((part) => part.kind === "label" || part.name.trim()),
    [parts],
  );

  useEffect(() => {
    const id = focusedId || parts[0]?.id;
    const input = inputRefs.current.get(id);
    if (!input) return;
    input.focus();
    input.select();
  }, [focusedId, parts.length]);

  const addPart = (kind) => {
    const part = makePart(kind, parts.length);
    setParts((current) => [...current, part]);
    setFocusedId(part.id);
  };
  const updatePart = (id, value) =>
    setParts((current) =>
      current.map((part) =>
        part.id === id
          ? part.kind === "label"
            ? { ...part, text: value }
            : { ...part, name: value }
          : part,
      ),
    );
  const removePart = (id) => {
    setParts((current) => current.filter((part) => part.id !== id));
    if (focusedId === id) setFocusedId(null);
  };
  const moveBefore = (targetId) => {
    if (!draggedId || draggedId === targetId) return;
    setParts((current) => {
      const dragged = current.find((part) => part.id === draggedId);
      if (!dragged) return current;
      const remaining = current.filter((part) => part.id !== draggedId);
      const targetIndex = remaining.findIndex((part) => part.id === targetId);
      remaining.splice(targetIndex < 0 ? remaining.length : targetIndex, 0, dragged);
      return remaining;
    });
  };

  return (
    <div className="spike-my-block-overlay" role="dialog" aria-modal="true" aria-labelledby="spike-my-block-title">
      <section className="spike-my-block-composer">
        <header className="spike-my-block-header">
          <h2 id="spike-my-block-title">Make a block</h2>
          <button type="button" className="spike-my-block-close" onClick={onCancel} aria-label="Close">
            <FiX size={34} />
          </button>
        </header>

        <div className="spike-my-block-workbench">
          <div
            className={`spike-my-block-trash ${draggedId ? "is-active" : ""}`}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              removePart(draggedId);
              setDraggedId(null);
            }}
          >
            <FiTrash2 size={28} />
          </div>

          <div className="spike-my-block-preview" aria-label="Custom block preview">
            <span className="spike-my-block-cap" />
            {parts.map((part) => (
              <div
                key={part.id}
                className={`spike-my-block-part is-${part.kind}`}
                draggable
                onDragStart={() => setDraggedId(part.id)}
                onDragEnd={() => setDraggedId(null)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  moveBefore(part.id);
                  setDraggedId(null);
                }}
              >
                <input
                  ref={(element) => {
                    if (element) inputRefs.current.set(part.id, element);
                    else inputRefs.current.delete(part.id);
                  }}
                  className="spike-my-block-part-input"
                  value={part.kind === "label" ? part.text : part.name}
                  onChange={(event) => updatePart(part.id, event.target.value)}
                  aria-label={part.kind === "label" ? "Block label" : `${part.kind} input name`}
                  spellCheck="false"
                />
              </div>
            ))}
          </div>

          <div className="spike-my-block-scrollbar" aria-hidden="true"><span /></div>
        </div>

        <div className="spike-my-block-tools">
          <button type="button" onClick={() => addPart("value")}>
            <span className="spike-my-block-tool-icon is-value"><i /></span>
            <strong>Add an input</strong>
            <span>number or text</span>
          </button>
          <button type="button" onClick={() => addPart("boolean")}>
            <span className="spike-my-block-tool-icon is-boolean"><i /></span>
            <strong>Add an input</strong>
            <span>boolean</span>
          </button>
          <button type="button" onClick={() => addPart("label")}>
            <span className="spike-my-block-tool-icon is-label">text</span>
            <strong>Add a label</strong>
            <span aria-hidden="true">&nbsp;</span>
          </button>
        </div>

        <footer className="spike-my-block-actions">
          <button type="button" onClick={onCancel}>Cancel</button>
          <button type="button" disabled={!canSave} onClick={() => onSave({ parts })}>Save</button>
        </footer>
      </section>
    </div>
  );
}
