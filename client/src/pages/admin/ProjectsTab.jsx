import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import { FiCode, FiCopy, FiDownload, FiEye, FiTrash2 } from "react-icons/fi";
import api from "../../api";
import { PROJECT_TYPE_INFO } from "../../projects/projectTypes";
import { toProjectPath } from "../../projects/projectPaths";
import { confirmDialog } from "../../ui/dialogs";
import { showError, showSuccess } from "../../ui/toasts";
import { extractErrorDetail } from "../../utils/apiErrors";
import { formatDate, formatRelative } from "./format";
import { AdminModal, FilterChips, Pager, SearchBox, downloadCsv, fetchAllPages } from "./ui";

const PAGE_SIZE = 50;

function TypeChip({ type }) {
  return <span className={`chip chip-muted admin-type-${type}`}>{PROJECT_TYPE_INFO[type]?.label || type}</span>;
}

function VisibilityChip({ isPublic }) {
  return isPublic ? <span className="chip chip-success">Public</span> : <span className="chip chip-muted">Private</span>;
}

// Metadata only: admins have no access to what is inside a user's project.
function ProjectInspector({ projectId, onClose, actions }) {
  const [project, setProject] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let cancelled = false;
    api.get(`/admin/api/projects/${projectId}`)
      .then((res) => { if (!cancelled) setProject(res.data); })
      .catch((e) => { if (!cancelled) setError(extractErrorDetail(e, "Couldn't load that project.")); });
    return () => { cancelled = true; };
  }, [projectId]);

  return (
    <AdminModal title="Project details" onClose={onClose} wide>
      {!project ? <div className="muted">{error || "Loading…"}</div> : (
        <div className="admin-inspect">
          <div className="admin-inspect-title">
            <span className="admin-inspect-name">{project.name}</span>
            <VisibilityChip isPublic={project.is_public} />
            <TypeChip type={project.project_type} />
          </div>
          <div className="admin-inspect-grid">
            <div className="admin-inspect-field"><span>Project ID</span><b>#{project.id}</b></div>
            <div className="admin-inspect-field"><span>Public ID</span><b className="admin-inspect-mono">{project.public_id}</b></div>
            <div className="admin-inspect-field"><span>Owner</span><b>{project.owner_display_name} (@{project.owner_username})</b></div>
            <div className="admin-inspect-field"><span>Files</span><b>{project.file_count}</b></div>
            <div className="admin-inspect-field"><span>Editor</span><b>{project.editor_mode === "blocks" ? "Blocks" : "Text"}</b></div>
            <div className="admin-inspect-field"><span>Created</span><b>{formatDate(project.created_at)}</b></div>
            <div className="admin-inspect-field"><span>Last updated</span><b>{formatRelative(project.updated_at)}</b></div>
            <div className="admin-inspect-field"><span>Share code</span><b>{project.has_share_code ? "Active" : "None"}</b></div>
          </div>
          {project.description && <div className="admin-inspect-desc">{project.description}</div>}

          <div className="admin-inspect-section">
            <div className="admin-inspect-label">Collaborators ({project.collaborators.length})</div>
            {project.collaborators.length === 0 && <div className="muted admin-inspect-muted">No collaborators.</div>}
            {project.collaborators.map((c) => (
              <div key={c.user_id} className="admin-inspect-row">
                <span>{c.display_name} (@{c.username})</span>
                <span className="muted">joined {formatDate(c.joined_at)}</span>
              </div>
            ))}
          </div>

          <div className="admin-modal-foot admin-inspect-foot">
            <button className="btn-secondary" onClick={() => actions.copyId(project)}><FiCopy /> Copy ID</button>
            <button className="btn btn-danger" onClick={() => actions.remove(project, onClose)}><FiTrash2 /> Delete</button>
            {project.is_public && <button className="btn" onClick={() => actions.open(project)}><FiCode /> Open</button>}
          </div>
        </div>
      )}
    </AdminModal>
  );
}

export default function ProjectsTab({ refreshKey }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("created-desc");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [inspectId, setInspectId] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((n) => n + 1);
  const searchRef = useRef(null);
  const params = { q: debouncedQuery, filter, sort };

  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedQuery(query); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    api.get("/admin/api/projects", { params: { q: debouncedQuery, filter, sort, page, page_size: PAGE_SIZE } })
      .then((res) => { if (!cancelled) setData(res.data); })
      .catch((e) => { if (!cancelled) showError(extractErrorDetail(e, "Couldn't load projects.")); });
    return () => { cancelled = true; };
  }, [debouncedQuery, filter, sort, page, refreshKey, reloadKey]);

  const actions = {
    open: (p) => navigate(toProjectPath(p)),
    copyId: (p) => navigator.clipboard.writeText(p.public_id).then(
      () => showSuccess("Copied public ID"),
      () => showError("Couldn't copy the ID."),
    ),
    remove: async (p, after) => {
      const confirmed = await confirmDialog({
        title: `Delete "${p.name}"?`,
        message: "This deletes the project for everyone. It can't be undone.",
        confirmLabel: "Delete project",
        danger: true,
      });
      if (!confirmed) return;
      try {
        await api.delete(`/admin/api/projects/${p.id}`);
        showSuccess(`Deleted project "${p.name}"`);
        after?.();
        reload();
      } catch (e) {
        showError(extractErrorDetail(e, "Couldn't delete project."));
      }
    },
  };

  const exportCsv = async () => {
    try {
      const rows = await fetchAllPages(api, "/admin/api/projects", params);
      downloadCsv(rows, [
        { label: "id", value: (p) => p.id },
        { label: "public_id", value: (p) => p.public_id },
        { label: "name", value: (p) => p.name },
        { label: "owner", value: (p) => p.owner_username },
        { label: "owner_id", value: (p) => p.owner_id },
        { label: "type", value: (p) => p.project_type },
        { label: "files", value: (p) => p.file_count },
        { label: "collaborators", value: (p) => p.collaborator_count },
        { label: "public", value: (p) => (p.is_public ? "yes" : "no") },
        { label: "created_at", value: (p) => p.created_at },
        { label: "updated_at", value: (p) => p.updated_at },
      ], `pycollab-projects-${new Date().toISOString().slice(0, 10)}.csv`);
      showSuccess(`Exported ${rows.length} projects`);
    } catch (e) {
      showError(extractErrorDetail(e, "Export failed."));
    }
  };

  const counts = data?.counts || {};
  return (
    <div className="panel admin-panel">
      <div className="admin-controls">
        <SearchBox inputRef={searchRef} value={query} onChange={setQuery} placeholder="Search name, owner, ID or public ID" />
        <select className="input admin-sort" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} aria-label="Sort projects">
          <option value="created-desc">Newest first</option>
          <option value="created-asc">Oldest first</option>
          <option value="updated-desc">Recently updated</option>
          <option value="files-desc">Most files</option>
          <option value="name-asc">Name (A → Z)</option>
          <option value="name-desc">Name (Z → A)</option>
        </select>
        <button className="btn-secondary admin-export" onClick={exportCsv} disabled={!data?.total}><FiDownload /> Export</button>
      </div>
      <FilterChips value={filter} onChange={(f) => { setFilter(f); setPage(1); }} options={[
        { id: "all", label: "All", count: counts.all },
        { id: "public", label: "Public", count: counts.public },
        { id: "private", label: "Private", count: counts.private },
        ...Object.entries(PROJECT_TYPE_INFO).map(([id, info]) => ({ id, label: info.label, count: counts[id] })),
      ]} />

      <div className="admin-table-wrap">
        <table className="data-table admin-table">
          <thead>
            <tr>
              <th>Project</th>
              <th>Owner</th>
              <th>Type</th>
              <th>Files</th>
              <th>Collaborators</th>
              <th>Created</th>
              <th>Updated</th>
              <th>Visibility</th>
              <th className="admin-actions-col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((p) => (
              <tr key={p.id} className="admin-row admin-row-clickable" onClick={() => setInspectId(p.id)}>
                <td>
                  <div className="admin-user-name">{p.name}</div>
                  <div className="muted admin-user-handle">#{p.id} · {p.public_id}</div>
                </td>
                <td><span className="admin-owner">@{p.owner_username}</span></td>
                <td><TypeChip type={p.project_type} /></td>
                <td className="muted">{p.file_count}</td>
                <td className="muted">{p.collaborator_count}</td>
                <td className="admin-date">{formatDate(p.created_at)}</td>
                <td className="admin-date">{formatRelative(p.updated_at)}</td>
                <td><VisibilityChip isPublic={p.is_public} /></td>
                <td onClick={(e) => e.stopPropagation()}>
                  <div className="admin-actions">
                    <button className="admin-icon-btn" onClick={() => setInspectId(p.id)} aria-label="Inspect project" title="Inspect project"><FiEye /></button>
                    <button className="admin-icon-btn" onClick={() => actions.copyId(p)} aria-label="Copy public ID" title="Copy public ID"><FiCopy /></button>
                    {p.is_public && (
                      <button className="admin-icon-btn primary" onClick={() => actions.open(p)} aria-label="Open project" title="Open project"><FiCode /></button>
                    )}
                    <button className="admin-icon-btn danger" onClick={() => actions.remove(p)} aria-label="Delete project" title="Delete project"><FiTrash2 /></button>
                  </div>
                </td>
              </tr>
            ))}
            {data?.items.length === 0 && (
              <tr><td colSpan={9} className="admin-empty-cell">No projects match your filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />}

      <AnimatePresence>
        {inspectId != null && <ProjectInspector projectId={inspectId} onClose={() => setInspectId(null)} actions={actions} />}
      </AnimatePresence>
    </div>
  );
}
