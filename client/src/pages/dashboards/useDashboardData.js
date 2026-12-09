import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import api, { localApi } from "../../api";
import { getPersistentState, patchPersistentState } from "../../persistentState";
import { getProjectRouteId, toProjectPath } from "../../projects/projectPaths";
import { isOfflineCopyProject } from "../../projects/projectTypes";
import { extractErrorDetail } from "../../utils/apiErrors";
import { confirmDialog, promptDialog } from "../../ui/dialogs";
import { showError, showSuccess } from "../../ui/toasts";

const SORTERS = {
  updated: (a, b) => new Date(b.updated_at || 0) - new Date(a.updated_at || 0),
  name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
};

const OFFLINE_NOTICE =
  "You're offline. Hosted projects stay visible from the last sync in read-only mode. Local offline copies remain editable.";

const LEGACY_NOTICE =
  "Some projects saved by an earlier version of the app may appear here after you next connect.";

function readCachedProjects() {
  const cachedProjects = getPersistentState().hostedProjectsCache;
  return Array.isArray(cachedProjects) ? cachedProjects : [];
}

function writeCachedProjects(projects) {
  patchPersistentState({
    hostedProjectsCache: Array.isArray(projects) ? projects.filter((project) => !isOfflineCopyProject(project)) : [],
  });
}

// Hosted projects deleted in this session; a snapshot download still in flight must not revive them.
const deletedHostedIds = new Set();

async function forgetHostedSnapshot(cacheId) {
  deletedHostedIds.add(cacheId);
  try {
    await localApi.delete(`/ide/hosted-cache/${encodeURIComponent(cacheId)}`);
  } catch {
    // The next dashboard sync drops it from this account's list anyway.
  }
}

async function cacheHostedProjectSnapshot(project, userId, generation, isCurrentSync) {
  const cacheId = getProjectRouteId(project);
  if (!cacheId || deletedHostedIds.has(cacheId) || !isCurrentSync()) return;
  try {
    const res = await api.get(`/projects/${cacheId}`);
    // A newer dashboard load owns `listed` access now; this older download must not re-add it.
    if (deletedHostedIds.has(cacheId) || !isCurrentSync()) return;
    await localApi.post(`/ide/hosted-cache/${encodeURIComponent(cacheId)}`, {
      project: res.data,
      user_id: userId,
      source: "listed",
      // The local service ignores the write if a newer sync for this account has happened since.
      generation,
    });
    if (deletedHostedIds.has(cacheId)) await forgetHostedSnapshot(cacheId);
  } catch {
    // Dashboard caching is opportunistic. Hosted routes still work online.
  }
}

// A few requests at a time, so a slow connection isn't flooded before it drops.
const SNAPSHOT_CONCURRENCY = 3;

async function runLimited(items, task) {
  const queue = [...items];
  const worker = async () => {
    while (queue.length > 0) await task(queue.shift());
  };
  await Promise.all(Array.from({ length: Math.min(SNAPSHOT_CONCURRENCY, queue.length) }, worker));
}

async function listUnclaimedSnapshotIds(userId) {
  try {
    const res = await localApi.get("/ide/hosted-cache/unclaimed", { params: { user_id: userId } });
    return Array.isArray(res.data?.project_ids) ? res.data.project_ids : [];
  } catch {
    return [];
  }
}

async function listAccountSnapshots(userId) {
  const res = await localApi.get("/ide/hosted-cache", { params: { user_id: userId } });
  return Array.isArray(res.data?.projects) ? res.data.projects : [];
}

// After a successful hosted list: the list becomes this account's dashboard access on this device,
// its snapshots refresh in the background, and projects opened from elsewhere (Explore) are
// rechecked so ones the account can no longer open drop out.
async function syncHostedSnapshots(hostedProjects, userId, isCurrentSync) {
  if (userId == null) return;
  let generation;
  try {
    const res = await localApi.post("/ide/hosted-cache/listing", {
      user_id: userId,
      project_ids: hostedProjects.map(getProjectRouteId).filter(Boolean),
    });
    generation = res.data?.generation;
  } catch {
    // The local service is down; nothing can be cached anyway.
    return;
  }
  await runLimited(hostedProjects, (project) => cacheHostedProjectSnapshot(project, userId, generation, isCurrentSync));
  // Snapshots an older version saved without an account (opened from Explore, say) go to this
  // account only if the hosted site confirms it can open them.
  const unclaimed = await listUnclaimedSnapshotIds(userId);
  await runLimited(unclaimed, async (cacheId) => {
    const claim = (source) =>
      localApi.post("/ide/hosted-cache/claim", { user_id: userId, project_ids: [cacheId], source }).catch(() => {});
    try {
      await api.get(`/projects/${cacheId}`);
      await claim("opened");
    } catch (err) {
      // Deleted on the hosted site: nobody can open it. Refused: not this account's, so stop offering it.
      // Anything else (offline, server error) leaves it for the next sync.
      if (err.response?.status === 404) await forgetHostedSnapshot(cacheId);
      else if (err.response?.status === 403) await claim("checked");
    }
  });
  const opened = await listAccountSnapshots(userId).catch(() => []);
  await runLimited(
    opened.filter((snapshot) => !snapshot.listed),
    async (snapshot) => {
      try {
        await api.get(`/projects/${snapshot.hosted_project_id}`);
      } catch (err) {
        if (![403, 404].includes(err.response?.status)) return;
        await localApi
          .post(`/ide/hosted-cache/${encodeURIComponent(snapshot.hosted_project_id)}/revoke`, { user_id: userId })
          .catch(() => {});
      }
    },
  );
}

// Offline, list the snapshots this account can open: its last dashboard list and projects it
// opened elsewhere. Card details come from the saved list when it has them.
async function readOpenableCachedProjects(userId) {
  if (userId == null) return [];
  const listed = readCachedProjects();
  try {
    // Snapshots saved before per-account tracking belong to the account whose saved list names them.
    await localApi
      .post("/ide/hosted-cache/claim", { user_id: userId, project_ids: listed.map(getProjectRouteId).filter(Boolean) })
      .catch(() => {});
    const listedById = new Map(listed.map((project) => [getProjectRouteId(project), project]));
    return (await listAccountSnapshots(userId)).map(
      (snapshot) =>
        listedById.get(snapshot.hosted_project_id) || {
          ...snapshot.project,
          public_id: snapshot.project?.public_id || snapshot.hosted_project_id,
          updated_at: snapshot.project?.updated_at || snapshot.cached_at,
        },
    );
  } catch {
    // Without the local service no snapshot can open, so list none rather than dead cards.
    return [];
  }
}

async function loadOfflineCopies() {
  try {
    const res = await localApi.get("/projects");
    const projects = Array.isArray(res.data) ? res.data : [];
    return projects.filter((project) => isOfflineCopyProject(project));
  } catch {
    return [];
  }
}

// Hosted ids and local copy ids are separate number spaces, so key them apart.
export const projectKey = (project) =>
  isOfflineCopyProject(project) ? `local:${project.id}` : `hosted:${getProjectRouteId(project)}`;

const sameProject = (a, b) => projectKey(a) === projectKey(b);

export default function useDashboardData({ hostedOnline = true, userId = null } = {}) {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("updated");
  const [notice, setNotice] = useState("");
  // True when the list came from this device's cache (offline, or the hosted list failed to load).
  const [showingCache, setShowingCache] = useState(!hostedOnline);
  const navigate = useNavigate();

  // Bumped by every load and every local change: a list fetched before a rename,
  // delete or visibility change is stale and must not overwrite it.
  const listVersion = useRef(0);
  // Bumped only by loads, so a rename mid-sync doesn't stop snapshot downloads.
  const syncVersion = useRef(0);

  const load = async () => {
    const version = ++listVersion.current;
    const sync = ++syncVersion.current;
    setLoading(true);
    setLoadFailed(false);
    const offlineCopies = await loadOfflineCopies();
    const showCached = async () => {
      const cachedProjects = await readOpenableCachedProjects(userId);
      const waitingForCheck = userId != null && (await listUnclaimedSnapshotIds(userId)).length > 0;
      if (version !== listVersion.current) return false;
      setProjects([...cachedProjects, ...offlineCopies]);
      setShowingCache(true);
      setNotice(waitingForCheck ? `${OFFLINE_NOTICE} ${LEGACY_NOTICE}` : OFFLINE_NOTICE);
      return cachedProjects.length > 0 || offlineCopies.length > 0;
    };
    try {
      if (!hostedOnline) {
        await showCached();
        return;
      }
      const res = await api.get("/projects");
      if (version !== listVersion.current) return;
      const hostedProjects = Array.isArray(res.data) ? res.data : [];
      setProjects([...hostedProjects, ...offlineCopies]);
      setShowingCache(false);
      setNotice("");
      writeCachedProjects(hostedProjects);
      syncHostedSnapshots(hostedProjects, userId, () => sync === syncVersion.current);
    } catch (err) {
      if (version !== listVersion.current) return;
      // A rejected session isn't an outage: sign out so the login page comes back here afterwards.
      if (err.response?.status === 401) {
        window.dispatchEvent(new Event("pycollab:session-expired"));
        return;
      }
      if (!(await showCached()) && version === listVersion.current) setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [hostedOnline, userId]);

  // Hosted changes need the hosted service; local copies are edited on this device.
  const requireHostedConnection = () => {
    if (hostedOnline && !showingCache) return false;
    showError(OFFLINE_NOTICE);
    return true;
  };

  const visibleProjects = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = needle
      ? projects.filter((p) => `${p.name} ${p.description || ""}`.toLowerCase().includes(needle))
      : projects;
    return [...matches].sort(SORTERS[sort]);
  }, [projects, query, sort]);

  const createProject = async ({ name, projectType }) => {
    if (!name.trim() || creating || requireHostedConnection()) return;
    setCreating(true);
    try {
      const res = await api.post("/projects", { name: name.trim(), project_type: projectType });
      setNewProjectOpen(false);
      navigate(toProjectPath(res.data));
    } catch (err) {
      showError(extractErrorDetail(err, "Couldn't create the project."));
    } finally {
      setCreating(false);
    }
  };

  // Resolves to an error message for the join form, or navigates on success.
  const joinProject = async (code) => {
    if (!hostedOnline || showingCache) return OFFLINE_NOTICE;
    const normalized = code.trim().toLowerCase();
    if (!/^[a-z0-9]{6}$/.test(normalized)) {
      return "Share codes are 6 letters or numbers.";
    }
    try {
      const res = await api.post(`/projects/access/${normalized}`);
      navigate(toProjectPath(res.data));
      return "";
    } catch (err) {
      if (err.response?.status === 404) return "No project uses that code. Check it with whoever shared it.";
      return extractErrorDetail(err, "That share code doesn't work. Check it with whoever shared it.");
    }
  };

  const updateProject = (project, fields) => {
    listVersion.current += 1;
    setProjects((prev) => {
      const next = prev.map((p) => (sameProject(p, project) ? { ...p, ...fields } : p));
      if (!isOfflineCopyProject(project)) writeCachedProjects(next);
      return next;
    });
  };

  const renameProject = async (project) => {
    const name = await promptDialog({ title: "Rename project", label: "Project name", defaultValue: project.name, confirmLabel: "Rename" });
    if (!name || name === project.name) return;
    const isOfflineCopy = isOfflineCopyProject(project);
    if (!isOfflineCopy && requireHostedConnection()) return;
    try {
      const res = isOfflineCopy
        ? await localApi.patch(`/projects/${project.id}`, { name })
        : await api.patch(`/projects/${project.id}`, { name, description: project.description || "" });
      updateProject(project, { name: res.data.name });
    } catch (err) {
      showError(extractErrorDetail(err, "Couldn't rename the project."));
    }
  };

  const toggleVisibility = async (project) => {
    if (requireHostedConnection()) return;
    const makePublic = !project.is_public;
    const confirmed = await confirmDialog({
      title: makePublic ? `Make "${project.name}" public?` : `Make "${project.name}" private?`,
      message: makePublic
        ? "Anyone can find it on Explore and on your profile, and view its code. Only collaborators can edit."
        : "Only you and your collaborators will be able to see it.",
      confirmLabel: makePublic ? "Make public" : "Make private",
    });
    if (!confirmed) return;
    try {
      const res = await api.patch(`/projects/${project.id}/visibility`);
      updateProject(project, { is_public: res.data.is_public });
    } catch (err) {
      showError(extractErrorDetail(err, "Couldn't change who can see the project."));
    }
  };

  const duplicateProject = async (project) => {
    if (isOfflineCopyProject(project) || requireHostedConnection()) return;
    try {
      const res = await api.post(`/projects/${project.id}/duplicate`);
      showSuccess(`Created "${res.data.name}"`);
      load();
    } catch (err) {
      showError(extractErrorDetail(err, "Couldn't duplicate the project."));
    }
  };

  const deleteProject = async (project) => {
    const isOfflineCopy = isOfflineCopyProject(project);
    const confirmed = await confirmDialog({
      title: `Delete "${project.name}"?`,
      message: isOfflineCopy
        ? "This deletes the offline copy and its checkpoints from this device. The hosted project isn't affected. It can't be undone."
        : "This deletes the project, its files and its checkpoints for everyone. It can't be undone.",
      confirmLabel: "Delete project",
      danger: true,
    });
    if (!confirmed) return;
    if (!isOfflineCopy && requireHostedConnection()) return;
    try {
      if (isOfflineCopy) await localApi.delete(`/projects/${project.id}`);
      else await api.delete(`/projects/${project.id}`);
      listVersion.current += 1;
      setProjects((prev) => {
        const next = prev.filter((p) => !sameProject(p, project));
        if (!isOfflineCopy) writeCachedProjects(next);
        return next;
      });
      if (!isOfflineCopy) forgetHostedSnapshot(getProjectRouteId(project));
    } catch (err) {
      showError(extractErrorDetail(err, "Couldn't delete the project."));
    }
  };

  // Local copies open in the local editor; hosted projects open read-only from the cache while offline.
  const projectHref = (project) => {
    if (isOfflineCopyProject(project)) return `/local/projects/${project.id}`;
    if (!hostedOnline || showingCache) return `/cached/projects/${getProjectRouteId(project)}`;
    return toProjectPath(project);
  };

  const openProject = (project) => navigate(projectHref(project));

  return {
    // Hosted actions need both the connection and a live hosted list.
    hostedAvailable: hostedOnline && !showingCache,
    projects,
    visibleProjects,
    loading,
    loadFailed,
    reload: load,
    notice,
    query,
    setQuery,
    sort,
    setSort,
    creating,
    newProjectOpen,
    setNewProjectOpen,
    createProject,
    joinProject,
    renameProject,
    toggleVisibility,
    duplicateProject,
    deleteProject,
    openProject,
    projectHref,
  };
}
