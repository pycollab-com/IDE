import { Fragment, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence } from "framer-motion";
import {
  FiCheck, FiChevronDown, FiChevronUp, FiCode, FiCopy, FiDownload, FiEdit2, FiKey, FiMail,
  FiPlusCircle, FiShield, FiSlash, FiTrash2,
} from "react-icons/fi";
import api from "../../api";
import Avatar from "../../components/Avatar";
import TeamBadge from "../../components/TeamBadge";
import { PROJECT_TYPE_INFO } from "../../projects/projectTypes";
import { toProjectPath } from "../../projects/projectPaths";
import { confirmDialog } from "../../ui/dialogs";
import { claimShortcut } from "../../ui/shortcuts";
import { showError, showSuccess } from "../../ui/toasts";
import { extractErrorDetail } from "../../utils/apiErrors";
import { countryLabel, formatDate, formatRelative } from "./format";
import { AdminModal, FilterChips, Pager, SearchBox, downloadCsv, fetchAllPages } from "./ui";

const PAGE_SIZE = 50;

function SignInBadges({ user }) {
  return (
    <div className="admin-badges">
      {user.has_password && <span className="chip chip-muted">Password</span>}
      {user.has_google && <span className="chip chip-muted">Google</span>}
      {user.passkeys > 0 && <span className="chip chip-muted"><FiKey /> {user.passkeys}</span>}
    </div>
  );
}

function UserDetails({ user, isSelf, onCreateProject, onEdit, onDelete }) {
  const navigate = useNavigate();
  const [projects, setProjects] = useState(null);
  useEffect(() => {
    let cancelled = false;
    api.get("/admin/api/projects", { params: { owner_id: user.id, page_size: 100 } })
      .then((res) => { if (!cancelled) setProjects(res.data.items); })
      .catch(() => { if (!cancelled) setProjects([]); });
    return () => { cancelled = true; };
  }, [user.id]);

  const copyId = () => navigator.clipboard.writeText(String(user.id)).then(
    () => showSuccess(`Copied user ID #${user.id}`),
    () => showError("Couldn't copy the ID."),
  );
  const fields = [
    ["Email", user.email ? `${user.email}${user.email_verified ? " (verified)" : ""}` : "—"],
    ["Signed up with", user.signup_method || "—"],
    ["Platform", user.signup_platform === "desktop_app" ? "Desktop app" : user.signup_platform === "web" ? "Web" : "—"],
    ["Country", user.country ? countryLabel(user.country) : "—"],
    ["Found us via", user.channel || "—"],
    ["Referring site", user.referrer_domain || "—"],
    ["Heard about us from", user.heard_from ? `${user.heard_from}${user.heard_from_other ? `: ${user.heard_from_other}` : ""}` : "—"],
    ["Describes themself as", user.role || "—"],
  ];

  return (
    <div className="admin-expand">
      <div className="admin-expand-actions">
        <button className="btn-secondary" onClick={() => onCreateProject(user)}><FiPlusCircle /> Create project</button>
        <button className="btn-secondary" onClick={() => onEdit(user)}><FiEdit2 /> Edit</button>
        <button className="btn-secondary" onClick={copyId}><FiCopy /> Copy ID</button>
        {!isSelf && <button className="btn btn-danger" onClick={() => onDelete(user)}><FiTrash2 /> Delete account</button>}
      </div>
      <div className="admin-inspect-grid">
        {fields.map(([label, value]) => (
          <div key={label} className="admin-inspect-field"><span>{label}</span><b>{value}</b></div>
        ))}
      </div>
      {!user.signup_method && (
        <p className="muted admin-expand-note">This account was created before PyCollab recorded how people sign up.</p>
      )}
      <h4 className="admin-expand-title">Projects by {user.display_name}</h4>
      <div className="admin-project-grid">
        {projects === null && <div className="muted">Loading…</div>}
        {projects?.length === 0 && <div className="muted">No projects.</div>}
        {projects?.map((p) => (
          <div key={p.id} className="admin-project-card">
            <div className="admin-project-card-name">{p.name}</div>
            <div className="admin-project-card-meta">
              {PROJECT_TYPE_INFO[p.project_type]?.label} · {p.is_public ? "Public" : "Private"} · {p.file_count} files
            </div>
            {p.is_public && (
              <div className="admin-project-card-actions">
                <button className="admin-pill" onClick={() => navigate(toProjectPath(p))}><FiCode /> Open</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function EditUserModal({ user, currentUserId, onClose, onSaved }) {
  const [form, setForm] = useState(user);
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.patch(`/admin/api/users/${user.id}`, {
        username: form.username,
        display_name: form.display_name,
        is_admin: Boolean(form.is_admin),
        is_banned: Boolean(form.is_banned),
      });
      showSuccess(`Updated @${form.username}`);
      onSaved();
    } catch (err) {
      showError(extractErrorDetail(err, "Couldn't update that user."));
    }
  };
  const isSelf = user.id === currentUserId;
  return (
    <AdminModal title="Edit user" onClose={onClose}>
      <form onSubmit={save} className="admin-form">
        <label className="admin-field">
          <span>Display name</span>
          <input className="input" value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
        </label>
        <label className="admin-field">
          <span>Username</span>
          <input className="input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
        </label>
        <label className={`admin-checkbox ${isSelf ? "disabled" : ""}`}>
          <input type="checkbox" checked={Boolean(form.is_admin)} disabled={isSelf}
            onChange={(e) => setForm({ ...form, is_admin: e.target.checked, is_banned: e.target.checked ? false : form.is_banned })} />
          <span className="admin-inline-icon"><FiShield /> Administrator</span>
        </label>
        {!form.is_admin && (
          <label className="admin-checkbox">
            <input type="checkbox" checked={Boolean(form.is_banned)} onChange={(e) => setForm({ ...form, is_banned: e.target.checked })} />
            <span>Account is banned</span>
          </label>
        )}
        <div className="admin-modal-foot">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn"><FiCheck /> Save</button>
        </div>
      </form>
    </AdminModal>
  );
}

function BanModal({ user, onClose, onBanned }) {
  const [reason, setReason] = useState("");
  const ban = async (e) => {
    e.preventDefault();
    try {
      await api.post(`/admin/api/users/${user.id}/ban`, { reason: reason.trim() || null });
      showSuccess(`Banned @${user.username}`);
      onBanned();
    } catch (err) {
      showError(extractErrorDetail(err, "Couldn't ban that user."));
    }
  };
  return (
    <AdminModal title={`Ban @${user.username}?`} onClose={onClose}>
      <form onSubmit={ban} className="admin-form">
        <p className="muted">This locks the account, hides the profile and makes their projects inaccessible, without deleting anything.</p>
        <label className="admin-field">
          <span>Reason (recorded in the audit log)</span>
          <input className="input" maxLength={200} autoFocus value={reason} placeholder="e.g. spam"
            onChange={(e) => setReason(e.target.value)} />
        </label>
        <div className="admin-modal-foot">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-danger"><FiSlash /> Ban</button>
        </div>
      </form>
    </AdminModal>
  );
}

function CreateProjectModal({ user, onClose, onCreated }) {
  const [name, setName] = useState("");
  const [type, setType] = useState("normal");
  const [isPublic, setIsPublic] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    try {
      const res = await api.post("/admin/api/force/project", { name: name.trim(), project_type: type, is_public: isPublic }, { params: { user_id: user.id } });
      showSuccess(`Created "${res.data.name}" for @${user.username}`);
      onCreated();
    } catch (err) {
      showError(extractErrorDetail(err, "Couldn't create that project."));
    }
  };
  return (
    <AdminModal title={`Create project for @${user.username}`} onClose={onClose}>
      <form onSubmit={submit} className="admin-form">
        <label className="admin-field">
          <span>Project name</span>
          <input className="input" autoFocus value={name} placeholder="My new project" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="admin-field">
          <span>Type</span>
          <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
            {Object.entries(PROJECT_TYPE_INFO).map(([value, info]) => <option key={value} value={value}>{info.label}</option>)}
          </select>
        </label>
        <label className="admin-checkbox">
          <input type="checkbox" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
          <span>Make public</span>
        </label>
        <div className="admin-modal-foot">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn" disabled={!name.trim()}><FiPlusCircle /> Create</button>
        </div>
      </form>
    </AdminModal>
  );
}

export default function UsersTab({ currentUser, refreshKey }) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("created-desc");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [modal, setModal] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((n) => n + 1);
  const searchRef = useRef(null);
  const params = { q: debouncedQuery, filter, sort };

  useEffect(() => {
    const timer = setTimeout(() => { setDebouncedQuery(query); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const focusSearch = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        claimShortcut(event);
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.get("/admin/api/users", { params: { q: debouncedQuery, filter, sort, page, page_size: PAGE_SIZE } })
      .then((res) => { if (!cancelled) setData(res.data); })
      .catch((e) => { if (!cancelled) showError(extractErrorDetail(e, "Couldn't load users.")); });
    return () => { cancelled = true; };
  }, [debouncedQuery, filter, sort, page, refreshKey, reloadKey]);

  const closeAndReload = () => { setModal(null); reload(); };

  const run = async (request, success, failure) => {
    try {
      await request();
      showSuccess(success);
      reload();
    } catch (e) {
      showError(extractErrorDetail(e, failure));
    }
  };

  const unban = async (u) => {
    const confirmed = await confirmDialog({
      title: `Unban @${u.username}?`,
      message: "They'll be able to log in and use PyCollab again.",
      confirmLabel: "Unban",
    });
    if (confirmed) run(() => api.post(`/admin/api/users/${u.id}/unban`), `Unbanned @${u.username}`, "Couldn't unban that user.");
  };
  const toggleAdmin = async (u) => {
    const confirmed = await confirmDialog({
      title: `${u.is_admin ? "Revoke admin from" : "Grant admin to"} @${u.username}?`,
      message: u.is_admin ? "" : "They'll get full access to this dashboard.",
      confirmLabel: u.is_admin ? "Remove admin" : "Make admin",
      danger: u.is_admin,
    });
    if (!confirmed) return;
    run(() => api.patch(`/admin/api/users/${u.id}`, { is_admin: !u.is_admin }),
      u.is_admin ? `Revoked admin from @${u.username}` : `@${u.username} is now an admin`, "Couldn't update admin status.");
  };
  const remove = async (u) => {
    const confirmed = await confirmDialog({
      title: `Delete @${u.username}?`,
      message: `This permanently removes ${u.display_name}'s account and all their projects.`,
      confirmLabel: "Delete user",
      danger: true,
      requireText: u.username,
    });
    if (confirmed) run(() => api.delete(`/admin/api/users/${u.id}`), `Deleted @${u.username}`, "Couldn't delete user.");
  };

  const exportCsv = async () => {
    try {
      const rows = await fetchAllPages(api, "/admin/api/users", params);
      downloadCsv(rows, [
        { label: "id", value: (u) => u.id },
        { label: "username", value: (u) => u.username },
        { label: "display_name", value: (u) => u.display_name },
        { label: "email", value: (u) => u.email },
        { label: "role", value: (u) => (u.is_admin ? "admin" : "member") },
        { label: "banned", value: (u) => (u.is_banned ? "yes" : "no") },
        { label: "projects", value: (u) => u.project_count },
        { label: "created_at", value: (u) => u.created_at },
        { label: "last_seen_at", value: (u) => u.last_seen_at },
        { label: "country", value: (u) => u.country },
        { label: "channel", value: (u) => u.channel },
        { label: "heard_from", value: (u) => u.heard_from },
      ], `pycollab-users-${new Date().toISOString().slice(0, 10)}.csv`);
      showSuccess(`Exported ${rows.length} users`);
    } catch (e) {
      showError(extractErrorDetail(e, "Export failed."));
    }
  };

  const counts = data?.counts || {};
  return (
    <div className="panel admin-panel">
      <div className="admin-controls">
        <SearchBox inputRef={searchRef} value={query} onChange={setQuery} placeholder="Search name, username, email or ID  (⌘/Ctrl + K)" />
        <select className="input admin-sort" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} aria-label="Sort users">
          <option value="created-desc">Newest signups</option>
          <option value="created-asc">Oldest signups</option>
          <option value="last-seen-desc">Recently seen</option>
          <option value="projects-desc">Most projects</option>
          <option value="name-asc">Name (A → Z)</option>
          <option value="name-desc">Name (Z → A)</option>
        </select>
        <button className="btn-secondary admin-export" onClick={exportCsv} disabled={!data?.total}><FiDownload /> Export</button>
      </div>
      <FilterChips value={filter} onChange={(f) => { setFilter(f); setPage(1); }} options={[
        { id: "all", label: "All", count: counts.all },
        { id: "members", label: "Members", count: counts.members },
        { id: "admins", label: "Admins", count: counts.admins },
        { id: "banned", label: "Banned", count: counts.banned },
      ]} />

      <div className="admin-table-wrap">
        <table className="data-table admin-table">
          <thead>
            <tr>
              <th></th>
              <th>User</th>
              <th>Joined</th>
              <th>Last seen</th>
              <th>Where from</th>
              <th>Sign-in</th>
              <th>Projects</th>
              <th className="admin-actions-col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((u) => (
              <Fragment key={u.id}>
                <tr className={`admin-row admin-row-clickable ${expandedId === u.id ? "expanded" : ""}`} onClick={() => setExpandedId(expandedId === u.id ? null : u.id)}>
                  <td className="admin-chevron">
                    <button className="admin-icon-btn" aria-expanded={expandedId === u.id}
                      aria-label={`${expandedId === u.id ? "Hide" : "Show"} details for @${u.username}`}
                      onClick={(e) => { e.stopPropagation(); setExpandedId(expandedId === u.id ? null : u.id); }}>
                      {expandedId === u.id ? <FiChevronUp /> : <FiChevronDown />}
                    </button>
                  </td>
                  <td>
                    <div className="admin-user-cell">
                      <Avatar user={u} className="admin-avatar" />
                      <div>
                        <div className="admin-user-name">
                          {u.display_name}
                          {u.is_admin && <TeamBadge size={14} />}
                          {u.is_banned && <span className="chip chip-danger">Banned</span>}
                        </div>
                        <div className="muted admin-user-handle">
                          @{u.username} · #{u.id}
                          {u.email && <> · <FiMail /> {u.email_verified ? "verified" : "unverified"}</>}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="admin-date">{formatDate(u.created_at)}</td>
                  <td className="admin-date">
                    {u.online ? <span className="admin-online"><span className="admin-online-dot" /> Online</span> : formatRelative(u.last_seen_at)}
                  </td>
                  <td>
                    {u.signup_method ? (
                      <div className="admin-source">
                        <span>{u.country ? countryLabel(u.country) : "Unknown country"}</span>
                        <span className="muted">{u.channel}{u.heard_from ? ` · "${u.heard_from}"` : ""}</span>
                      </div>
                    ) : <span className="muted" title="Signed up before analytics began">Not recorded</span>}
                  </td>
                  <td><SignInBadges user={u} /></td>
                  <td className="muted">{u.project_count}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="admin-actions">
                      <button className={`admin-icon-btn ${u.is_banned ? "primary" : "danger"}`} disabled={u.is_admin || u.id === currentUser?.id}
                        onClick={() => (u.is_banned ? unban(u) : setModal({ kind: "ban", user: u }))}
                        aria-label={u.is_banned ? "Unban user" : "Ban user"} title={u.is_banned ? "Unban user" : "Ban user"}>
                        {u.is_banned ? <FiCheck /> : <FiSlash />}
                      </button>
                      <button className={`admin-icon-btn ${u.is_admin ? "primary" : ""}`} onClick={() => toggleAdmin(u)} disabled={u.id === currentUser?.id}
                        aria-label={u.is_admin ? "Revoke admin" : "Grant admin"} title={u.is_admin ? "Revoke admin" : "Grant admin"}>
                        <FiShield />
                      </button>
                    </div>
                  </td>
                </tr>
                {expandedId === u.id && (
                  <tr className="admin-expand-row">
                    <td colSpan={8}>
                      <UserDetails
                        user={u}
                        isSelf={u.id === currentUser?.id}
                        onCreateProject={(target) => setModal({ kind: "project", user: target })}
                        onEdit={(target) => setModal({ kind: "edit", user: target })}
                        onDelete={remove}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {data?.items.length === 0 && (
              <tr><td colSpan={8} className="admin-empty-cell">No users match your filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPage={setPage} />}

      <AnimatePresence>
        {modal?.kind === "edit" && (
          <EditUserModal user={modal.user} currentUserId={currentUser?.id} onClose={() => setModal(null)} onSaved={closeAndReload} />
        )}
        {modal?.kind === "ban" && <BanModal user={modal.user} onClose={() => setModal(null)} onBanned={closeAndReload} />}
        {modal?.kind === "project" && <CreateProjectModal user={modal.user} onClose={() => setModal(null)} onCreated={closeAndReload} />}
      </AnimatePresence>
    </div>
  );
}
