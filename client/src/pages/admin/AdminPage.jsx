import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  FiActivity, FiBarChart2, FiCpu, FiFolder, FiGlobe, FiList, FiMessageSquare,
  FiRefreshCw, FiRepeat, FiShield, FiTarget, FiTrendingUp, FiUsers, FiZap,
} from "react-icons/fi";
import AnalyticsSection from "./AnalyticsSection";
import ProjectsTab from "./ProjectsTab";
import UsersTab from "./UsersTab";
import usePageTitle from "../../ui/usePageTitle";
import "./admin.css";

// Insight ids are the server's section names (server/analytics_report.py).
const NAV_GROUPS = [
  {
    label: "Insights",
    items: [
      { id: "overview", label: "Overview", icon: FiBarChart2, question: "The headline numbers at a glance." },
      { id: "growth", label: "Growth", icon: FiTrendingUp, question: "Is PyCollab growing, and how healthy are accounts?" },
      { id: "acquisition", label: "Acquisition", icon: FiTarget, question: "How do people find PyCollab, and who brings them in?" },
      { id: "geography", label: "Geography", icon: FiGlobe, question: "Where in the world are people using PyCollab?" },
      { id: "engagement", label: "Engagement", icon: FiActivity, question: "How often do people use PyCollab, and on what?" },
      { id: "retention", label: "Retention", icon: FiRepeat, question: "Do people come back after signing up?" },
      { id: "activation", label: "Activation", icon: FiZap, question: "Do new users get started with their first project and run?" },
      { id: "projects", label: "Projects", icon: FiFolder, question: "What are people building, and how big is it?" },
      { id: "execution", label: "Code & robots", icon: FiCpu, question: "How well do running code and connecting LEGO hubs work?" },
      { id: "community", label: "Community", icon: FiMessageSquare, question: "Are people working and talking together?" },
      { id: "safety", label: "Trust & safety", icon: FiShield, question: "What have admins done, and what is going wrong?" },
    ],
  },
  {
    label: "Manage",
    items: [
      { id: "users", label: "Users", icon: FiUsers, question: "Find accounts, see how they found PyCollab, and moderate them." },
      { id: "project-list", label: "Projects", icon: FiList, question: "Find projects and remove ones that break the rules." },
    ],
  },
];
const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);
const INSIGHT_IDS = new Set(NAV_GROUPS[0].items.map((item) => item.id));

const RANGES = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 365, label: "1 year" },
  { days: 0, label: "All time" },
];
const RANGE_KEY = "pycollab:adminRange";

const readRange = () => {
  try {
    const stored = localStorage.getItem(RANGE_KEY);
    return stored !== null && RANGES.some((r) => r.days === Number(stored)) ? Number(stored) : 30;
  } catch {
    return 30;
  }
};

export default function AdminPage({ user }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const current = NAV_ITEMS.find((item) => item.id === searchParams.get("tab")) || NAV_ITEMS[0];
  const isInsight = INSIGHT_IDS.has(current.id);
  const [days, setDays] = useState(readRange);
  const [refreshKey, setRefreshKey] = useState(0);
  usePageTitle(`${current.label} · Admin`);

  const chooseRange = (value) => {
    setDays(value);
    try {
      localStorage.setItem(RANGE_KEY, String(value));
    } catch {
      // Remembering the range is a convenience only.
    }
  };

  return (
    <div className="container page-shell admin-page">
      <h1 className="page-title">Admin</h1>
      <div className="admin-layout">
        <nav className="admin-nav" aria-label="Admin sections">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="admin-nav-group">
              <span className="admin-nav-group-label">{group.label}</span>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  className={`admin-nav-item ${item.id === current.id ? "active" : ""}`}
                  aria-current={item.id === current.id ? "page" : undefined}
                  onClick={() => setSearchParams({ tab: item.id })}
                >
                  <item.icon /> {item.label}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <main className="admin-main">
          <header className="admin-section-head">
            <div>
              <h2 className="admin-section-title">{current.label}</h2>
              <p className="admin-section-question">{current.question}</p>
            </div>
            <div className="admin-section-tools">
              {isInsight && (
                <div className="admin-range" role="group" aria-label="Date range">
                  {RANGES.map((r) => (
                    <button key={r.days} className={`admin-chip ${days === r.days ? "active" : ""}`} aria-pressed={days === r.days}
                      onClick={() => chooseRange(r.days)}>
                      {r.label}
                    </button>
                  ))}
                </div>
              )}
              <button className="admin-icon-btn" onClick={() => setRefreshKey((n) => n + 1)} aria-label="Refresh" title="Refresh">
                <FiRefreshCw />
              </button>
            </div>
          </header>

          {isInsight && <AnalyticsSection section={current.id} days={days} refreshKey={refreshKey} />}
          {current.id === "users" && <UsersTab currentUser={user} refreshKey={refreshKey} />}
          {current.id === "project-list" && <ProjectsTab refreshKey={refreshKey} />}
        </main>
      </div>
    </div>
  );
}
