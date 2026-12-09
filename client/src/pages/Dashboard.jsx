import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FiCopy, FiEdit2, FiEye, FiEyeOff, FiFolder, FiLogIn, FiPlus, FiSearch, FiTrash2, FiWifiOff } from "react-icons/fi";
import DesktopWorkspacePanel from "../components/DesktopWorkspacePanel";
import ProjectCard from "../components/ProjectCard";
import Select from "../components/Select";
import { Skeleton } from "../components/Skeleton";
import { skeletonDebugEnabled } from "../utils/skeletonDebug";
import usePageTitle from "../ui/usePageTitle";
import NewProjectModal from "./dashboards/NewProjectModal";
import JoinProjectModal from "./dashboards/JoinProjectModal";
import useDashboardData, { projectKey } from "./dashboards/useDashboardData";
import { isOfflineCopyProject } from "../projects/projectTypes";
import "./dashboards/dashboards.css";

const SORT_OPTIONS = [
  { value: "updated", label: "Last edited" },
  { value: "name", label: "Name" },
];

function ProjectCardSkeleton() {
  return (
    <div className="project-card skeleton-card" aria-hidden="true">
      <Skeleton className="skeleton-heading-line" />
      <Skeleton className="skeleton-short-line" />
      <Skeleton className="skeleton-tiny-line" />
    </div>
  );
}

export default function Dashboard({ user, hostedOnline = true, desktopContext = null }) {
  const d = useDashboardData({ hostedOnline, userId: user?.id ?? null });
  const [joinOpen, setJoinOpen] = useState(false);
  const showSkeletons = skeletonDebugEnabled();
  const [searchParams, setSearchParams] = useSearchParams();
  usePageTitle("Dashboard");

  // "/?new=1" (the end of onboarding) opens the New project dialog.
  useEffect(() => {
    if (searchParams.get("new") !== "1") return;
    d.setNewProjectOpen(true);
    setSearchParams({}, { replace: true });
  }, [searchParams]);

  const projectActions = (project) => {
    if (isOfflineCopyProject(project)) {
      return [
        { label: "Rename", icon: <FiEdit2 size={14} />, onSelect: () => d.renameProject(project) },
        { label: "Delete", icon: <FiTrash2 size={14} />, onSelect: () => d.deleteProject(project), danger: true },
      ];
    }
    if (!d.hostedAvailable) return [];
    const canManage = Boolean(project.permissions?.can_manage);
    return [
      canManage && { label: "Rename", icon: <FiEdit2 size={14} />, onSelect: () => d.renameProject(project) },
      { label: "Duplicate", icon: <FiCopy size={14} />, onSelect: () => d.duplicateProject(project) },
      canManage && {
        label: project.is_public ? "Make private" : "Make public",
        icon: project.is_public ? <FiEyeOff size={14} /> : <FiEye size={14} />,
        onSelect: () => d.toggleVisibility(project),
      },
      canManage && { label: "Delete", icon: <FiTrash2 size={14} />, onSelect: () => d.deleteProject(project), danger: true },
    ].filter(Boolean);
  };

  const firstName = (user?.display_name || user?.username || "").trim().split(/\s+/)[0];
  const busy = d.loading || showSkeletons;
  const showEmptyState = !busy && !d.loadFailed && d.projects.length === 0;
  const showNoMatches = !busy && d.projects.length > 0 && d.visibleProjects.length === 0;

  return (
    <div className="dv5">
      <header className="dv5-header">
        <div>
          <h1 className="dv5-title">Dashboard</h1>
          {firstName && <p className="dv5-sub">Hi {firstName}</p>}
        </div>

        <div className="dv5-header-actions">
          <button className="btn-secondary" type="button" onClick={() => setJoinOpen(true)} disabled={!d.hostedAvailable}>
            <FiLogIn size={16} /> Join with code
          </button>
          <button className="btn" type="button" onClick={() => d.setNewProjectOpen(true)} disabled={!d.hostedAvailable}>
            <FiPlus size={16} /> New project
          </button>
        </div>
      </header>

      <DesktopWorkspacePanel desktopContext={desktopContext} />

      {d.notice && (
        <div className="dv5-notice" role="status">
          <FiWifiOff size={18} />
          <span>{d.notice}</span>
        </div>
      )}

      {d.projects.length > 0 && (
        <div className="dv5-toolbar">
          <div className="input-wrap dv5-search">
            <FiSearch className="input-icon" />
            <input
              className="input"
              type="search"
              placeholder="Search your projects…"
              aria-label="Search your projects"
              value={d.query}
              onChange={(event) => d.setQuery(event.target.value)}
            />
          </div>
          <div className="dv5-sort">
            <span aria-hidden="true">Sort by</span>
            <Select label="Sort by" value={d.sort} options={SORT_OPTIONS} onChange={d.setSort} />
          </div>
        </div>
      )}

      {d.loadFailed && (
        <div className="alert alert-error dv5-alert" role="alert">
          Couldn't load your projects.
          <button type="button" className="btn-ghost" onClick={d.reload}>Try again</button>
        </div>
      )}

      <section className="dv5-projects-shell" aria-label="Your projects">
        {showNoMatches ? (
          <div className="empty-state dv5-empty-state">
            <FiSearch size={36} />
            <div>No projects match "{d.query}"</div>
          </div>
        ) : showEmptyState ? (
          <div className="empty-state dv5-empty-state">
            <FiFolder size={48} />
            <div>{d.hostedAvailable ? "No projects yet" : "No cached hosted projects yet"}</div>
            <span>
              {d.hostedAvailable
                ? "Create one, or join a friend's project with their share code."
                : "Reconnect to Wi-Fi once to load your hosted projects into the desktop cache."}
            </span>
            {d.hostedAvailable && <div className="dv5-empty-actions">
              <button className="btn-secondary" type="button" onClick={() => setJoinOpen(true)}>
                <FiLogIn size={16} /> Join with code
              </button>
              <button className="btn" type="button" onClick={() => d.setNewProjectOpen(true)}>
                <FiPlus size={16} /> New project
              </button>
            </div>}
          </div>
        ) : (
          <div className="project-grid">
            {busy
              ? Array.from({ length: 6 }).map((_, index) => <ProjectCardSkeleton key={index} />)
              : d.visibleProjects.map((project) => (
                  <ProjectCard
                    key={projectKey(project)}
                    project={project}
                    href={d.projectHref(project)}
                    tag={isOfflineCopyProject(project) ? "Offline copy" : ""}
                    owner={isOfflineCopyProject(project) ? "" : project.owner_id === user?.id ? "You" : project.owner_name}
                    showVisibility={!isOfflineCopyProject(project) && typeof project.is_public === "boolean"}
                    actions={projectActions(project)}
                  />
                ))}
          </div>
        )}
      </section>

      <NewProjectModal
        open={d.newProjectOpen}
        creating={d.creating}
        onClose={() => d.setNewProjectOpen(false)}
        onCreate={d.createProject}
      />
      <JoinProjectModal open={joinOpen} onClose={() => setJoinOpen(false)} onJoin={d.joinProject} />
    </div>
  );
}
