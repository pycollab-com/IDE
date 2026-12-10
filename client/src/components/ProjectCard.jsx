import { Fragment, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiCode, FiCpu, FiMoreHorizontal, FiZap } from "react-icons/fi";
import { toProfilePath } from "../utils/profileLinks";
import { firstLine } from "../utils/firstLine";
import { formatRelativeTime } from "../utils/relativeTime";
import { toProjectPath } from "../projects/projectPaths";
import { PROJECT_TYPE_INFO, PROJECT_TYPE_PYBRICKS, PROJECT_TYPE_SPIKE } from "../projects/projectTypes";

const TYPE_STYLE = {
  [PROJECT_TYPE_PYBRICKS]: { cls: "is-pybricks", icon: <FiZap size={22} /> },
  [PROJECT_TYPE_SPIKE]: { cls: "is-spike", icon: <FiCpu size={22} /> },
};

// The one way a project is shown in a list: dashboard, Explore and profiles.
// `actions` (optional) fills the ⋯ menu as [{ label, icon, onSelect, danger }].
export default function ProjectCard({ project, href, tag = "", owner = "", showVisibility = false, actions = [] }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const type = TYPE_STYLE[project.project_type] || { cls: "", icon: <FiCode size={22} /> };
  const ownerPath = toProfilePath({ username: project.owner_username });
  const description = firstLine(project.description);
  const metaParts = [
    tag,
    showVisibility && (project.is_public ? "Public" : "Private"),
    owner === "You" && "Yours",
    owner && owner !== "You" && <>By {ownerPath ? <Link to={ownerPath} className="project-card-owner">{owner}</Link> : owner}</>,
    project.updated_at && `Edited ${formatRelativeTime(project.updated_at)}`,
  ].filter(Boolean);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = () => setMenuOpen(false);
    const closeOnEscape = (event) => event.key === "Escape" && close();
    document.addEventListener("click", close);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  return (
    <article className={`project-card ${type.cls}`}>
      <div className="project-card-head">
        <span className="project-card-icon">{type.icon}</span>
        {/* The title link stretches over the whole card (see .project-card-link::after). */}
        <Link to={href || toProjectPath(project)} className="project-card-link">
          <h3 className="project-card-name">{project.name}</h3>
        </Link>
        {actions.length > 0 && (
          <div className="project-card-menu">
            <button
              type="button"
              className="btn-ghost project-card-menu-trigger"
              onClick={(event) => {
                event.stopPropagation();
                setMenuOpen((open) => !open);
              }}
              aria-label={`Actions for ${project.name}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              <FiMoreHorizontal size={16} />
            </button>
            {menuOpen && (
              <div className="menu-panel" role="menu">
                {actions.map((action) => (
                  <button
                    key={action.label}
                    type="button"
                    role="menuitem"
                    className={`menu-item${action.danger ? " danger" : ""}`}
                    onClick={() => {
                      setMenuOpen(false);
                      action.onSelect();
                    }}
                  >
                    {action.icon} {action.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <p className={`project-card-description${description ? "" : " is-empty"}`}>{description || "No description"}</p>

      {/* One run of text, so it wraps like a sentence rather than as separate chips. */}
      <p className="project-card-meta">
        <span className="project-card-type">{PROJECT_TYPE_INFO[project.project_type]?.label || "Python"}</span>
        {metaParts.map((part, index) => (
          <Fragment key={index}> · {part}</Fragment>
        ))}
      </p>
    </article>
  );
}
