import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { FiActivity, FiCheckSquare, FiChevronLeft, FiChevronRight, FiClock, FiEdit2, FiHome, FiSidebar, FiX } from "react-icons/fi";
import api from "../../api";
import { extractErrorDetail } from "../../utils/apiErrors";
import { promptDialog } from "../../ui/dialogs";
import { showError } from "../../ui/toasts";
import { SIDEBAR_SHORTCUT_LABEL } from "../../ui/shortcuts";
import { freezeSerializable } from "../../session";
import { Skeleton } from "../../components/Skeleton";
import Modal from "../../components/Modal";
import { firstLine } from "../../utils/firstLine";
import FileTree from "./FileTree";
import PeoplePanel, { SidebarAvatar } from "./PeoplePanel";
import ActivityPanel from "./ActivityPanel";
import TasksPanel from "./TasksPanel";
import CheckpointsPanel from "./CheckpointsPanel";
import SharePanel from "./SharePanel";

export default function EditorSidebar({
  open,
  isMobileViewport,
  setSidebarOpen,
  activeSidebarScreen,
  setActiveSidebarScreen,
  navigate,
  project,
  setProject,
  projectApiId,
  projectPermissions,
  editorSkeletonActive,
  wsConnected,
  canEdit,
  user,
  isBlocksProject,
  files,
  folders,
  blockDocuments,
  visibleBlockDocuments,
  isEditorEntryActive,
  openEditorEntry,
  selectFile,
  workspace,
  remoteHub,
  tree,
  taskBoard,
  checkpoints,
  share,
}) {
  const { presence } = workspace;
  const { openTaskCount, doneTaskCount } = taskBoard;
  const { sortedSnapshots } = checkpoints;
  const sidebarPresencePreview = (presence || []).slice(0, 3);
  const sidebarPresenceOverflow = Math.max(0, presence.length - sidebarPresencePreview.length);
  const taskSummary =
    openTaskCount + doneTaskCount === 0 ? "No tasks yet" : `${openTaskCount} to do · ${doneTaskCount} done`;
  const checkpointSummary =
    sortedSnapshots.length === 0
      ? "No checkpoints yet"
      : sortedSnapshots.length === 1
        ? "1 checkpoint"
        : `${sortedSnapshots.length} checkpoints`;

  const [descriptionOpen, setDescriptionOpen] = useState(false);
  const descriptionPreview = firstLine(project?.description);
  const activityCount = workspace.activityFeed.length;
  const activitySummary = activityCount === 0 ? "Nothing yet" : workspace.activityFeed[0].text;
  const SCREENS = {
    tasks: { title: "Tasks", subtitle: taskSummary },
    checkpoints: { title: "Checkpoints", subtitle: checkpointSummary },
    activity: { title: "Activity", subtitle: "What's happened in this project" },
  };

  const editDescription = async () => {
    setDescriptionOpen(false);
    const description = await promptDialog({
      title: "Project description",
      label: "Description",
      defaultValue: project?.description || "",
      placeholder: "What is this project about?",
      multiline: true,
      allowEmpty: true,
      maxLength: 500,
    });
    if (description === null) return;
    try {
      const res = await api.patch(`/projects/${projectApiId}`, { name: project?.name, description });
      setProject(freezeSerializable(res.data));
    } catch (err) {
      showError(extractErrorDetail(err, "Couldn't save the description."));
    }
  };

  const openSidebarScreen = (screen) => {
    tree.setCreateFileMenuOpen(false);
    setActiveSidebarScreen(screen);
  };

  return (
    <>
      <AnimatePresence mode="wait">
        {open && (
          <motion.aside
            className="editor-sidebar"
            initial={isMobileViewport ? { x: "-100%", opacity: 1 } : { x: -260, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={isMobileViewport ? { x: "-100%", opacity: 1 } : { x: -260, opacity: 0 }}
            transition={{ duration: 0.25, ease: "circOut" }}
          >
            <div className="es-header">
              <button
                type="button"
                className="es-back-btn es-dashboard-back"
                onClick={() => navigate("/")}
                title="Dashboard"
                aria-label="Dashboard"
              >
                <FiHome size={17} />
              </button>
              <div className="es-project-heading">
                <div className="es-project-name">
                  {editorSkeletonActive ? <Skeleton className="skeleton-editor-title" /> : project?.name || "Untitled project"}
                </div>
                <div className="es-project-presence">
                  <span className={`es-presence-dot ${wsConnected ? "online" : ""}`} />
                  <span>{wsConnected ? `${Math.max(presence.length, 1)} online` : "Reconnecting…"}</span>
                  {wsConnected && sidebarPresencePreview.length > 0 && (
                    <span className="es-presence-stack" aria-hidden="true">
                      {sidebarPresencePreview.map((person) => (
                        <span className="es-presence-avatar-wrap" key={person.user_id}>
                          <SidebarAvatar person={person} />
                        </span>
                      ))}
                      {sidebarPresenceOverflow > 0 && <span className="es-presence-overflow">+{sidebarPresenceOverflow}</span>}
                    </span>
                  )}
                </div>
              </div>
              <div className="es-header-actions">
                <button
                  type="button"
                  className="es-icon-btn"
                  onClick={() => setSidebarOpen(false)}
                  aria-label="Hide sidebar"
                  title={`Hide sidebar (${SIDEBAR_SHORTCUT_LABEL})`}
                >
                  <FiSidebar size={17} />
                </button>
              </div>
            </div>

            {activeSidebarScreen ? (
              <motion.div
                key={activeSidebarScreen}
                className="es-sidebar-screen"
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 12 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
              >
                <div className="es-sidebar-screen-header">
                  <button
                    type="button"
                    className="es-back-btn"
                    onClick={() => setActiveSidebarScreen("")}
                    aria-label="Back to files"
                    title="Back to files"
                  >
                    <FiChevronLeft size={18} />
                  </button>
                  <div className="es-sidebar-screen-title-wrap">
                    <span className="es-sidebar-screen-title">{SCREENS[activeSidebarScreen]?.title}</span>
                    <span className="es-sidebar-screen-subtitle">{SCREENS[activeSidebarScreen]?.subtitle}</span>
                  </div>
                </div>
                <div className="es-sidebar-screen-body">
                  {activeSidebarScreen === "tasks" ? (
                    <TasksPanel taskBoard={taskBoard} canEdit={canEdit} user={user} />
                  ) : activeSidebarScreen === "activity" ? (
                    <ActivityPanel workspace={workspace} onJumpToFile={selectFile} />
                  ) : (
                    <CheckpointsPanel checkpoints={checkpoints} canEdit={canEdit} projectApiId={projectApiId} />
                  )}
                </div>
              </motion.div>
            ) : (
              <>
                {(descriptionPreview || projectPermissions.can_manage) && (
                  <div className="es-description">
                    {/* One line here; the full text opens in a dialog. */}
                    <button
                      type="button"
                      className="es-description-text"
                      onClick={() => (descriptionPreview ? setDescriptionOpen(true) : editDescription())}
                      title={descriptionPreview ? "Show the full description" : undefined}
                    >
                      {descriptionPreview || <span className="es-description-empty">Add a description…</span>}
                    </button>
                  </div>
                )}

                <FileTree
                  tree={tree}
                  canEdit={canEdit}
                  isBlocksProject={isBlocksProject}
                  editorSkeletonActive={editorSkeletonActive}
                  files={files}
                  folders={folders}
                  blockDocuments={blockDocuments}
                  isEditorEntryActive={isEditorEntryActive}
                  openEditorEntry={openEditorEntry}
                />

                <PeoplePanel
                  project={project}
                  workspace={workspace}
                  remoteHub={remoteHub}
                  user={user}
                  isBlocksProject={isBlocksProject}
                  files={files}
                  blockDocuments={visibleBlockDocuments}
                  canManage={projectPermissions.can_manage}
                  onRemoveCollaborator={share.removeCollaborator}
                />

                <div className="es-summary-stack">
                  <div className="es-summary-card">
                    <button type="button" className="es-summary-card-button" onClick={() => openSidebarScreen("tasks")}>
                      <span className="es-summary-icon tasks">
                        <FiCheckSquare size={18} />
                      </span>
                      <span className="es-summary-main">
                        <span className="es-summary-title">Tasks</span>
                        <span className="es-summary-subtitle">{taskSummary}</span>
                      </span>
                      <FiChevronRight className="es-summary-chevron" size={18} />
                    </button>
                  </div>

                  <div className="es-summary-card">
                    <button type="button" className="es-summary-card-button" onClick={() => openSidebarScreen("checkpoints")}>
                      <span className="es-summary-icon checkpoints">
                        <FiClock size={17} />
                      </span>
                      <span className="es-summary-main">
                        <span className="es-summary-title">Checkpoints</span>
                        <span className="es-summary-subtitle">{checkpointSummary}</span>
                      </span>
                      <FiChevronRight className="es-summary-chevron" size={18} />
                    </button>
                  </div>

                  <div className="es-summary-card">
                    <button type="button" className="es-summary-card-button" onClick={() => openSidebarScreen("activity")}>
                      <span className="es-summary-icon activity">
                        <FiActivity size={17} />
                      </span>
                      <span className="es-summary-main">
                        <span className="es-summary-title">Activity</span>
                        <span className="es-summary-subtitle">{activitySummary}</span>
                      </span>
                      <FiChevronRight className="es-summary-chevron" size={18} />
                    </button>
                  </div>
                </div>

                <SharePanel
                  project={project}
                  setProject={setProject}
                  projectApiId={projectApiId}
                  projectPermissions={projectPermissions}
                  share={share}
                  checkpoints={checkpoints}
                />
              </>
            )}
          </motion.aside>
        )}
      </AnimatePresence>

      <Modal open={descriptionOpen} onClose={() => setDescriptionOpen(false)} label="Project description" className="panel modal-card dialog-card">
        <div className="dialog-form">
          <div className="modal-header">
            <h2 className="dialog-title">{project?.name}</h2>
            <button type="button" className="btn-ghost modal-close" onClick={() => setDescriptionOpen(false)} aria-label="Close">
              <FiX size={18} />
            </button>
          </div>
          <p className="es-description-full">{project?.description}</p>
          {projectPermissions.can_manage && (
            <div className="dialog-actions">
              <button type="button" className="btn-secondary" onClick={editDescription}>
                <FiEdit2 size={14} /> Edit description
              </button>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
