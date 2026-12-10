import { useEffect, useState } from "react";
import { Outlet, NavLink, Link, useLocation } from "react-router-dom";
import { FiHome, FiSettings, FiCompass, FiUser, FiMessageCircle, FiShield, FiSidebar, FiLogOut } from "react-icons/fi";
import TeamBadge from "./TeamBadge";
import { avatarUrl, toProfilePath } from "../utils/profileLinks";
import useUnreadMessageCount from "../messaging/useUnreadMessageCount";
import { claimShortcut, isSidebarShortcut, SIDEBAR_SHORTCUT_LABEL } from "../ui/shortcuts";

export default function Layout({ user, onLogout, children, navigationLocked = false }) {
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia("(max-width: 768px)").matches : false
  );
  const unreadMessages = useUnreadMessageCount(location.pathname, !navigationLocked);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mediaQuery = window.matchMedia("(max-width: 768px)");
    const handleChange = (event) => {
      setIsMobile(event.matches);
      if (event.matches) setSidebarOpen(true);
    };

    setIsMobile(mediaQuery.matches);
    if (mediaQuery.matches) setSidebarOpen(true);

    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    if (isMobile || navigationLocked) return undefined;
    const handleShortcut = (event) => {
      if (!isSidebarShortcut(event)) return;
      claimShortcut(event);
      setSidebarOpen((prev) => !prev);
    };

    window.addEventListener("keydown", handleShortcut, true);
    return () => window.removeEventListener("keydown", handleShortcut, true);
  }, [isMobile, navigationLocked]);

  const navItems = [
    { label: "Dashboard", path: "/", icon: <FiHome />, end: true },
    { label: "Explore", path: "/explore", icon: <FiCompass /> },
    { label: "Messages", path: "/messages", icon: <FiMessageCircle />, badge: unreadMessages },
    { label: "Settings", path: "/settings", icon: <FiSettings /> },
    ...(user?.is_admin ? [{ label: "Admin", path: "/admin", icon: <FiShield /> }] : []),
  ];
  const profilePath = toProfilePath(user);
  const pictureUrl = avatarUrl(user?.profile_picture_path);

  return (
    <div className={`app-shell ${sidebarOpen && !navigationLocked ? "sidebar-open" : "sidebar-collapsed"} ${navigationLocked ? "nav-locked" : ""}`}>
      {/* Offline, only the dashboard works, so the app hides navigation to everything else. */}
      {!navigationLocked && <aside className={`app-sidebar ${sidebarOpen ? "open" : "closed"}`}>
        <div className="sidebar-head">
          <Link to="/" className="sidebar-brand">
            <span className="text-gradient">PyCollab</span>
          </Link>
          {!isMobile && (
            <button
              className="btn-ghost nav-icon-btn"
              type="button"
              aria-label="Hide sidebar"
              title={`Hide sidebar (${SIDEBAR_SHORTCUT_LABEL})`}
              onClick={() => setSidebarOpen(false)}
            >
              <FiSidebar size={18} />
            </button>
          )}
        </div>

        <nav className="sidebar-nav" aria-label="Main">
          {navItems.map((item) => (
            <NavLink
              key={item.label}
              to={item.path}
              end={item.end}
              className={({ isActive }) => `sidebar-link ${isActive ? "active" : ""}`}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge > 0 && (
                <span className="sidebar-link-badge" aria-label={`${item.badge} unread`}>
                  {item.badge > 99 ? "99+" : item.badge}
                </span>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <Link to={profilePath || "/settings"} className="sidebar-profile" aria-label="Your profile">
            <div className="user-avatar">
              {pictureUrl ? <img src={pictureUrl} alt="" /> : <FiUser color="currentColor" />}
            </div>
            <div className="sidebar-profile-meta">
              <div className="sidebar-profile-name">
                {user?.display_name || user?.username}
                {user?.is_admin && <TeamBadge size={14} />}
              </div>
              <div className="sidebar-profile-subtitle">@{user?.username}</div>
            </div>
          </Link>
        </div>
      </aside>}

      <div className="app-main">
        {navigationLocked && (
          <div className="app-lock-actions">
            <button onClick={onLogout} className="btn-ghost nav-icon-btn danger" title="Log out" aria-label="Log out">
              <FiLogOut size={18} />
            </button>
          </div>
        )}

        {!navigationLocked && !isMobile && !sidebarOpen && (
          <button
            type="button"
            className="btn-ghost nav-icon-btn sidebar-reopen"
            aria-label="Show sidebar"
            title={`Show sidebar (${SIDEBAR_SHORTCUT_LABEL})`}
            onClick={() => setSidebarOpen(true)}
          >
            <FiSidebar size={18} />
          </button>
        )}

        <main className="app-content">
          {children ?? <Outlet />}
        </main>
      </div>
    </div>
  );
}
