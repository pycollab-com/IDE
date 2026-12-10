import { useEffect, useMemo, useState } from "react";
import api from "../../api";
import { useSocketEvents } from "./useSocketEvents";
import { confirmDialog, promptDialog } from "../../ui/dialogs";
import { extractErrorDetail } from "../../utils/apiErrors";

export function useTasks({ socket, socketProjectId, projectApiId, canEdit, user, setError, workspace, resetKey }) {
  const [tasks, setTasks] = useState([]);
  const [taskDraft, setTaskDraft] = useState("");
  const [savingTask, setSavingTask] = useState(false);
  const [showOnlyMyTasks, setShowOnlyMyTasks] = useState(false);

  useEffect(() => {
    setTasks([]);
    setTaskDraft("");
  }, [resetKey]);

  const handleTaskCreated = (data) => {
    const task = data?.task;
    if (!task || typeof task.id !== "number") return;
    const creator = task.created_by_name || workspace.resolveUserName(task.created_by_user_id);
    workspace.pushActivity({
      kind: "task",
      text: `${creator} added task: ${task.content}`,
      userId: task.created_by_user_id,
    });
    setTasks((prev) => {
      const withoutExisting = prev.filter((item) => item.id !== task.id);
      return [task, ...withoutExisting];
    });
  };

  const handleTaskUpdated = (data) => {
    const task = data?.task;
    if (!task || typeof task.id !== "number") return;
    const actor = task.completed_by_name || task.assigned_to_name || workspace.resolveUserName(task.created_by_user_id);
    const statusText = task.is_done ? `completed task: ${task.content}` : `updated task: ${task.content}`;
    workspace.pushActivity({
      kind: "task",
      text: `${actor} ${statusText}`,
      userId: task.completed_by_user_id || task.assigned_to_user_id || task.created_by_user_id,
    });
    setTasks((prev) => {
      const exists = prev.some((item) => item.id === task.id);
      if (!exists) return [task, ...prev];
      return prev.map((item) => (item.id === task.id ? task : item));
    });
  };

  const handleTaskDeleted = (data) => {
    const taskId = data?.taskId;
    if (typeof taskId !== "number") return;
    workspace.pushActivity({
      kind: "task",
      text: "A task was removed from the board",
    });
    setTasks((prev) => prev.filter((item) => item.id !== taskId));
  };

  useSocketEvents(socket, {
    task_created: handleTaskCreated,
    task_updated: handleTaskUpdated,
    task_deleted: handleTaskDeleted,
  });

  const addTask = async () => {
    if (!canEdit) return;
    if (!projectApiId) return;
    const content = taskDraft.trim();
    if (!content) return;
    setSavingTask(true);
    try {
      await api.post(`/projects/${projectApiId}/tasks`, { content });
      setTaskDraft("");
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't create task."));
    } finally {
      setSavingTask(false);
    }
  };

  const updateTask = async (task, patch) => {
    if (!canEdit || !task?.id) return;
    if (!projectApiId) return;
    try {
      await api.patch(`/projects/${projectApiId}/tasks/${task.id}`, patch);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't update task."));
    }
  };

  const toggleTask = (task) => {
    if (!canEdit || !task?.id) return;
    updateTask(task, { is_done: !task.is_done });
  };

  const editTask = async (task) => {
    if (!canEdit || !task?.id) return;
    const content = await promptDialog({ title: "Edit task", label: "Task", defaultValue: task.content, confirmLabel: "Save" });
    if (content && content !== task.content) updateTask(task, { content });
  };

  const toggleTaskOwnership = (task) => {
    if (!canEdit || !task?.id) return;
    const nextAssignee = task.assigned_to_user_id === user?.id ? null : user?.id;
    updateTask(task, { assigned_to_user_id: nextAssignee });
  };

  const removeTask = async (taskId) => {
    if (!canEdit) return;
    if (!projectApiId) return;
    if (!taskId) return;
    const confirmed = await confirmDialog({ title: "Delete this task?", confirmLabel: "Delete", danger: true });
    if (!confirmed) return;
    try {
      await api.delete(`/projects/${projectApiId}/tasks/${taskId}`);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't delete task."));
    }
  };

  const sortedTasks = useMemo(
    () =>
      [...tasks].sort((a, b) => {
        if (a.is_done !== b.is_done) return Number(a.is_done) - Number(b.is_done);
        const aTime = new Date(a.created_at || 0).getTime();
        const bTime = new Date(b.created_at || 0).getTime();
        return bTime - aTime;
      }),
    [tasks]
  );
  const visibleTasks = useMemo(() => {
    if (!showOnlyMyTasks || !user?.id) return sortedTasks;
    return sortedTasks.filter((task) => task.assigned_to_user_id === user.id);
  }, [showOnlyMyTasks, sortedTasks, user?.id]);
  const openTaskCount = tasks.filter((task) => !task.is_done).length;
  const myTaskCount = tasks.filter((task) => task.assigned_to_user_id === user?.id && !task.is_done).length;
  const doneTaskCount = Math.max(0, tasks.length - openTaskCount);

  return {
    setTasks,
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
    openTaskCount,
    myTaskCount,
    doneTaskCount,
  };
}
