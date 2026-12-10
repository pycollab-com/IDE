import { SidebarAvatar } from "./PeoplePanel";

const formatActivityTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// Recent things that happened in the project (joins, edits, runs). Clicking an
// entry about a file opens that file.
export default function ActivityPanel({ workspace, onJumpToFile }) {
  const { presence, activityFeed, resolveFileName } = workspace;

  if (activityFeed.length === 0) {
    return <div className="es-empty">Nothing yet. Joins, edits and runs show up here.</div>;
  }

  return (
    <ul className="es-activity-list">
      {activityFeed.map((entry) => {
        const person = entry.userId ? (presence || []).find((p) => p.user_id === entry.userId) : null;
        const clickable = typeof entry.fileId === "number";
        const content = (
          <>
            <SidebarAvatar person={person || { name: entry.text, color: "rgba(247, 247, 242, 0.2)" }} className="es-activity-avatar" />
            <span className="es-activity-text">{entry.text}</span>
            <time className="es-activity-time">{formatActivityTime(entry.ts)}</time>
          </>
        );
        return (
          <li key={entry.id}>
            {clickable ? (
              <button
                type="button"
                className="es-activity-row clickable"
                onClick={() => onJumpToFile(entry.fileId)}
                title={`Open ${resolveFileName(entry.fileId)}`}
              >
                {content}
              </button>
            ) : (
              <div className="es-activity-row">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
