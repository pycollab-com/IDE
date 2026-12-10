import { FiEdit2, FiPlus, FiTrash2 } from "react-icons/fi";

export default function TasksPanel({ taskBoard, canEdit, user }) {
  const {
    taskDraft,
    setTaskDraft,
    savingTask,
    showOnlyMyTasks,
    setShowOnlyMyTasks,
    addTask,
    toggleTask,
    editTask,
    toggleTaskOwnership,
    removeTask,
    visibleTasks,
    myTaskCount,
  } = taskBoard;

  return (
    <>
      <div className="es-task-detail-toolbar segmented" role="group" aria-label="Show tasks">
        <button
          type="button"
          className={`es-task-filter ${showOnlyMyTasks ? "" : "active"}`}
          aria-pressed={!showOnlyMyTasks}
          onClick={() => setShowOnlyMyTasks(false)}
        >
          All
        </button>
        <button
          type="button"
          className={`es-task-filter ${showOnlyMyTasks ? "active" : ""}`}
          aria-pressed={showOnlyMyTasks}
          onClick={() => setShowOnlyMyTasks(true)}
        >
          Assigned to me ({myTaskCount})
        </button>
      </div>

      {canEdit && (
        <form
          className="es-task-compose"
          onSubmit={(event) => {
            event.preventDefault();
            addTask();
          }}
        >
          <input
            className="es-task-input"
            type="text"
            value={taskDraft}
            maxLength={240}
            placeholder="Add a task…"
            aria-label="New task"
            onChange={(event) => setTaskDraft(event.target.value)}
            disabled={savingTask}
          />
          <button type="submit" className="es-task-add" disabled={savingTask || !taskDraft.trim()} aria-label="Add task" title="Add task">
            <FiPlus size={13} />
          </button>
        </form>
      )}

      <ul className="es-task-list">
        {visibleTasks.map((task) => {
          const assignedToMe = task.assigned_to_user_id === user?.id;
          return (
            <li key={task.id} className={`es-task-item ${task.is_done ? "done" : ""}`}>
              <input
                type="checkbox"
                className="es-task-toggle"
                checked={task.is_done}
                onChange={() => toggleTask(task)}
                disabled={!canEdit}
                aria-label={task.is_done ? `Mark "${task.content}" as not done` : `Mark "${task.content}" as done`}
              />
              <div className="es-task-main">
                <span className="es-task-content">{task.content}</span>
                <span className="es-task-meta">
                  {task.is_done
                    ? `Done by ${task.completed_by_name || "a teammate"}`
                    : `Added by ${task.created_by_name || "a teammate"}`}
                  {task.assigned_to_name && ` · Assigned to ${assignedToMe ? "you" : task.assigned_to_name}`}
                </span>
              </div>
              {canEdit && (
                <div className="es-task-row-actions">
                  <button
                    type="button"
                    className={`es-task-assign ${assignedToMe ? "active" : ""}`}
                    onClick={() => toggleTaskOwnership(task)}
                  >
                    {assignedToMe ? "Unassign" : "Assign to me"}
                  </button>
                  <button type="button" className="es-task-delete" onClick={() => editTask(task)} aria-label="Edit task" title="Edit task">
                    <FiEdit2 size={12} />
                  </button>
                  <button type="button" className="es-task-delete" onClick={() => removeTask(task.id)} aria-label="Delete task" title="Delete task">
                    <FiTrash2 size={12} />
                  </button>
                </div>
              )}
            </li>
          );
        })}
        {visibleTasks.length === 0 && (
          <li className="es-empty">
            {showOnlyMyTasks ? "No tasks are assigned to you." : canEdit ? "No tasks yet. Add the first one above." : "No tasks yet."}
          </li>
        )}
      </ul>
    </>
  );
}
