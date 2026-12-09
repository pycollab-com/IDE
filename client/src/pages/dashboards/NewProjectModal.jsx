import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { FiCode, FiCpu, FiX, FiZap } from "react-icons/fi";
import Modal from "../../components/Modal";
import { PROJECT_TYPE_INFO, PROJECT_TYPE_NORMAL, PROJECT_TYPE_PYBRICKS, PROJECT_TYPE_SPIKE } from "../../projects/projectTypes";

const TYPE_OPTIONS = [
  { type: PROJECT_TYPE_NORMAL, icon: <FiCode size={28} />, cls: "" },
  { type: PROJECT_TYPE_PYBRICKS, icon: <FiZap size={28} />, cls: "pb" },
  { type: PROJECT_TYPE_SPIKE, icon: <FiCpu size={28} />, cls: "spike" },
];

const WIDE_QUERY = "(min-width: 721px)";

function useWideScreen() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(WIDE_QUERY);
    const update = () => setWide(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

// Wide screens: three panels side by side. The selected one stays enlarged; hovering
// previews another. Only the enlarged panel shows its description, at a fixed width,
// so text never re-wraps while panels resize.
function TypePanels({ value, onChange }) {
  const [hovered, setHovered] = useState(null);
  const expanded = hovered ?? value;

  const handleKeyDown = (event) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = Math.max(0, TYPE_OPTIONS.findIndex((option) => option.type === value));
    const next = TYPE_OPTIONS[(index + step + TYPE_OPTIONS.length) % TYPE_OPTIONS.length];
    onChange(next.type);
    event.currentTarget.querySelector(`[data-type="${next.type}"]`)?.focus();
  };

  return (
    <div className="type-panels" role="radiogroup" aria-label="Project type" onKeyDown={handleKeyDown}>
      {TYPE_OPTIONS.map((option) => {
        const selected = option.type === value;
        const isExpanded = option.type === expanded;
        return (
          <motion.button
            key={option.type}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (!value && option === TYPE_OPTIONS[0]) ? 0 : -1}
            data-type={option.type}
            className={`type-panel ${option.cls} ${selected ? "selected" : ""}`}
            onClick={() => onChange(option.type)}
            onHoverStart={() => setHovered(option.type)}
            onHoverEnd={() => setHovered(null)}
            animate={{ flexGrow: isExpanded ? 1.6 : 0.7 }}
            transition={{ type: "spring", stiffness: 300, damping: 30 }}
          >
            <span className="type-panel-icon">{option.icon}</span>
            <span className="type-panel-label">{PROJECT_TYPE_INFO[option.type].label}</span>
            <motion.span
              className="type-panel-desc"
              animate={{ opacity: isExpanded ? 1 : 0 }}
              transition={{ duration: 0.15 }}
              aria-hidden={!isExpanded}
            >
              {PROJECT_TYPE_INFO[option.type].description}
            </motion.span>
          </motion.button>
        );
      })}
    </div>
  );
}

// Narrow screens: a plain list of radio rows.
function TypeList({ value, onChange }) {
  return (
    <fieldset className="field new-project-types">
      <legend className="field-label">Type</legend>
      {TYPE_OPTIONS.map((option) => (
        <label key={option.type} className={`new-project-type ${option.cls} ${value === option.type ? "selected" : ""}`}>
          <input
            type="radio"
            name="project-type"
            value={option.type}
            checked={value === option.type}
            onChange={() => onChange(option.type)}
          />
          <span className="new-project-type-icon">{option.icon}</span>
          <span className="new-project-type-text">
            <strong>{PROJECT_TYPE_INFO[option.type].label}</strong>
            <span>{PROJECT_TYPE_INFO[option.type].description}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export default function NewProjectModal({ open, creating, onClose, onCreate }) {
  const [name, setName] = useState("");
  // No type is chosen until the user picks one.
  const [projectType, setProjectType] = useState(null);
  const wide = useWideScreen();

  useEffect(() => {
    if (!open) return;
    setName("");
    setProjectType(null);
  }, [open]);

  const submit = (event) => {
    event.preventDefault();
    onCreate({ name, projectType });
  };

  return (
    <Modal open={open} onClose={creating ? undefined : onClose} label="New project" className="panel modal-card new-project-modal">
      <form onSubmit={submit}>
        <div className="modal-header">
          <div className="panel-title">New project</div>
          <button type="button" className="btn-ghost modal-close" onClick={onClose} disabled={creating} aria-label="Close">
            <FiX size={18} />
          </button>
        </div>

        <label className="field">
          <span className="field-label">Name</span>
          <input
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="My project"
            maxLength={120}
            autoFocus
            required
          />
        </label>

        {wide ? (
          <div className="field">
            <span className="field-label" aria-hidden="true">Type</span>
            <TypePanels value={projectType} onChange={setProjectType} />
          </div>
        ) : (
          <TypeList value={projectType} onChange={setProjectType} />
        )}

        <div className="dialog-actions">
          <button type="button" className="btn-ghost" onClick={onClose} disabled={creating}>
            Cancel
          </button>
          <button type="submit" className="btn" disabled={creating || !name.trim() || !projectType}>
            {creating ? "Creating…" : projectType ? `Create ${PROJECT_TYPE_INFO[projectType].label} project` : "Choose a type"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
