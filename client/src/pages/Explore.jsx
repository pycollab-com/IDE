import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FiSearch } from "react-icons/fi";
import api from "../api";
import { track } from "../analytics";
import Avatar from "../components/Avatar";
import ProjectCard from "../components/ProjectCard";
import TeamBadge from "../components/TeamBadge";
import { Skeleton, SkeletonText } from "../components/Skeleton";
import { skeletonDebugEnabled } from "../utils/skeletonDebug";
import { toProfilePath } from "../utils/profileLinks";
import usePageTitle from "../ui/usePageTitle";

const SEARCH_DELAY_MS = 300;

function ProjectResultSkeleton() {
  return (
    <div className="project-card skeleton-card" aria-hidden="true">
      <Skeleton className="skeleton-heading-line" />
      <SkeletonText lines={2} />
    </div>
  );
}

export default function Explore() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get("q") || "";
  const [input, setInput] = useState(query);
  const [users, setUsers] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const showSkeletons = skeletonDebugEnabled();
  usePageTitle(query ? `${query} · Explore` : "Explore");

  // Keep the box in sync when back/forward changes the URL.
  useEffect(() => setInput(query), [query]);

  // Typing updates the URL (replacing, so each keystroke isn't a history entry).
  useEffect(() => {
    if (input.trim() === query) return undefined;
    const timer = setTimeout(() => {
      if (input.trim()) track("search", { surface: "explore" });
      setSearchParams(input.trim() ? { q: input.trim() } : {}, { replace: true });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [input, query, setSearchParams]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    // Drop the previous query's results so a failed search can't show them as if they matched.
    setUsers([]);
    setProjects([]);
    const request = query
      ? Promise.all([
          api.get(`/users/search?q=${encodeURIComponent(query)}`),
          api.get(`/projects/search?q=${encodeURIComponent(query)}`),
        ]).then(([userRes, projectRes]) => [userRes.data, projectRes.data])
      : api.get("/projects/explore/all").then((res) => [[], res.data]);
    request
      .then(([nextUsers, nextProjects]) => {
        if (cancelled) return;
        setUsers(nextUsers);
        setProjects(nextProjects);
      })
      .catch(() => !cancelled && setFailed(true))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [query, retryKey]);

  const busy = loading || showSkeletons;
  const nothingFound = !busy && !failed && query && users.length === 0 && projects.length === 0;

  return (
    <div className="container page-shell explore-page">
      <div className="page-header explore-header">
        <h1 className="page-title">Explore</h1>
        <p className="page-subtitle">Find public projects and people on PyCollab.</p>
      </div>

      <form className="explore-search" role="search" onSubmit={(event) => event.preventDefault()}>
        <div className="input-wrap">
          <FiSearch className="input-icon" />
          <input
            className="input search-input"
            type="search"
            placeholder="Search by project name, description, or person…"
            aria-label="Search projects and people"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            autoFocus
          />
        </div>
      </form>

      {failed && (
        <div className="alert alert-error" role="alert">
          Couldn't load results.
          <button type="button" className="btn-ghost" onClick={() => setRetryKey((key) => key + 1)}>
            Try again
          </button>
        </div>
      )}

      {nothingFound && (
        <div className="empty-state">
          <FiSearch size={36} />
          <div>Nothing matches "{query}"</div>
          <span>Try a different word, or check the spelling.</span>
        </div>
      )}

      {!busy && users.length > 0 && (
        <section className="explore-section" aria-labelledby="explore-people">
          <h2 id="explore-people" className="section-title">People</h2>
          <div className="results-grid">
            {users.map((u) => (
              <Link key={u.id} to={toProfilePath(u) || "#"} className="panel user-card">
                <Avatar user={u} className="user-avatar-lg" />
                <div className="user-card-text">
                  <div className="user-name">
                    {u.display_name}
                    {u.is_admin && <TeamBadge size={14} />}
                  </div>
                  <div className="muted">@{u.username}</div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {(busy || projects.length > 0) && (
        <section className="explore-section" aria-labelledby="explore-projects">
          <h2 id="explore-projects" className="section-title">
            {query ? "Projects" : "Recently updated projects"}
          </h2>
          <div className="project-grid">
            {busy
              ? Array.from({ length: 6 }).map((_, index) => <ProjectResultSkeleton key={index} />)
              : projects.map((p) => <ProjectCard key={p.id} project={p} owner={p.owner_name} />)}
          </div>
        </section>
      )}
    </div>
  );
}
