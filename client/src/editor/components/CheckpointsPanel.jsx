import { FiMoreVertical } from "react-icons/fi";
import { parseServerTime } from "../../utils/relativeTime";

export default function CheckpointsPanel({ checkpoints, canEdit, projectApiId }) {
  const {
    sortedSnapshots,
    snapshotDraft,
    setSnapshotDraft,
    creatingSnapshot,
    exportingSnapshotId,
    openSnapshotMenuId,
    setOpenSnapshotMenuId,
    createSnapshot,
    inspectSnapshot,
    removeSnapshot,
    exportSnapshot,
  } = checkpoints;

  return (
    <>
      {canEdit && (
        <form
          className="es-snapshot-compose"
          onSubmit={(event) => {
            event.preventDefault();
            createSnapshot();
          }}
        >
          <input
            className="es-snapshot-input"
            type="text"
            value={snapshotDraft}
            maxLength={120}
            placeholder="Name (optional)"
            aria-label="Checkpoint name"
            onChange={(event) => setSnapshotDraft(event.target.value)}
            disabled={creatingSnapshot}
          />
          <button
            type="submit"
            className="es-snapshot-add"
            disabled={creatingSnapshot}
            title="Save a copy of every file as it is now, so you can compare or restore later"
          >
            {creatingSnapshot ? "Creating…" : "Create"}
          </button>
        </form>
      )}
      <div className="es-snapshot-list">
        {sortedSnapshots.map((snapshot) => (
          <div key={snapshot.id} className="es-snapshot-item">
            <button
              type="button"
              className="es-snapshot-main"
              onClick={() => inspectSnapshot(snapshot)}
              title={`View changes since ${snapshot.name}`}
            >
              <span className="es-snapshot-name">{snapshot.name}</span>
              <span className="es-snapshot-meta">
                {snapshot.created_by_name || "A teammate"} · {snapshot.file_count === 1 ? "1 file" : `${snapshot.file_count || 0} files`} ·{" "}
                {snapshot.created_at
                  ? parseServerTime(snapshot.created_at).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : "Unknown time"}
              </span>
            </button>
            <div className="es-snapshot-actions">
              <button
                type="button"
                className="es-snapshot-menu-trigger"
                onClick={() => setOpenSnapshotMenuId((prev) => (prev === snapshot.id ? null : snapshot.id))}
                aria-label={`Checkpoint actions for ${snapshot.name}`}
                aria-expanded={openSnapshotMenuId === snapshot.id}
                title="Checkpoint actions"
              >
                <FiMoreVertical size={14} />
              </button>
              {openSnapshotMenuId === snapshot.id && (
                <div className="es-snapshot-menu" role="menu">
                  <button type="button" className="es-snapshot-menu-item" onClick={() => inspectSnapshot(snapshot)}>
                    View changes
                  </button>
                  <button
                    type="button"
                    className="es-snapshot-menu-item"
                    onClick={() => exportSnapshot(snapshot)}
                    disabled={!projectApiId || exportingSnapshotId === snapshot.id}
                  >
                    {exportingSnapshotId === snapshot.id ? "Downloading…" : "Download .zip"}
                  </button>
                  {canEdit && (
                    <button type="button" className="es-snapshot-menu-item danger" onClick={() => removeSnapshot(snapshot.id)}>
                      Delete
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
        {sortedSnapshots.length === 0 && (
          <div className="es-empty">
            No checkpoints yet. A checkpoint saves a copy of every file so you can compare or restore it later.
          </div>
        )}
      </div>
    </>
  );
}
