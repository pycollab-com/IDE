import { motion, AnimatePresence } from "framer-motion";
import { FiCheck, FiCopy, FiDownload, FiEye, FiEyeOff, FiLogOut, FiRefreshCw, FiShare2 } from "react-icons/fi";
import api, { HOSTED_WEB_BASE } from "../../api";
import { freezeSerializable } from "../../session";
import { extractErrorDetail } from "../../utils/apiErrors";
import { confirmDialog } from "../../ui/dialogs";
import { showError } from "../../ui/toasts";

export default function SharePanel({ project, setProject, projectApiId, projectPermissions, share, checkpoints }) {
  const {
    sharePin,
    copiedCode,
    copiedLink,
    sharePinCardRef,
    toggleShareCard,
    rotateShareCode,
    leaveProject,
    copyShareCode,
    copyShareLink,
  } = share;
  const { exportProjectBundle, exportingProjectBundle } = checkpoints;

  const toggleVisibility = async () => {
    const makePublic = !project?.is_public;
    const confirmed = await confirmDialog({
      title: makePublic ? "Make this project public?" : "Make this project private?",
      message: makePublic
        ? "Anyone can find it on Explore and on your profile, and view its code. Only collaborators can edit."
        : "Only you and your collaborators will be able to see it.",
      confirmLabel: makePublic ? "Make public" : "Make private",
    });
    if (!confirmed) return;
    try {
      const res = await api.patch(`/projects/${projectApiId}/visibility`);
      setProject(freezeSerializable(res.data));
    } catch (err) {
      showError(extractErrorDetail(err, "Couldn't change who can see this project."));
    }
  };

  return (
    <div className="es-footer">
      {projectPermissions.can_toggle_visibility && (
        <button
          type="button"
          className="es-visibility-btn"
          onClick={toggleVisibility}
          title={project?.is_public ? "Anyone can view this project. Click to make it private." : "Only collaborators can see this project. Click to make it public."}
        >
          {project?.is_public ? <><FiEye size={13} /> Public</> : <><FiEyeOff size={13} /> Private</>}
        </button>
      )}
      <div className="es-footer-row">
        <button
          type="button"
          className="es-share-btn"
          onClick={exportProjectBundle}
          disabled={!projectApiId || exportingProjectBundle}
          title="Download every file in this project as a .zip"
        >
          <FiDownload size={13} /> {exportingProjectBundle ? "Downloading…" : "Download .zip"}
        </button>
        {projectPermissions.can_share && (
          <button type="button" className={`es-share-btn${sharePin ? " active" : ""}`} onClick={toggleShareCard} aria-expanded={Boolean(sharePin)}>
            <FiShare2 size={13} /> Share
          </button>
        )}
      </div>

      <AnimatePresence>
        {sharePin && (
          <motion.div
            key="share-pin"
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="es-pin-card"
            ref={sharePinCardRef}
          >
            <p className="es-pin-help">Anyone with this code or link can join and edit.</p>
            <div className="es-pin-row">
              <div className="es-pin-meta">
                <span className="es-pin-label">Share code</span>
                <span className="es-pin-code">{sharePin}</span>
              </div>
              <button type="button" className="es-icon-btn" onClick={copyShareCode} aria-label="Copy share code" title="Copy share code">
                {copiedCode ? <FiCheck size={14} color="var(--success)" /> : <FiCopy size={14} />}
              </button>
            </div>
            <div className="es-pin-row es-pin-link-row">
              <div className="es-pin-meta">
                <span className="es-pin-label">Share link</span>
                <span className="es-pin-url">{HOSTED_WEB_BASE}/share/{sharePin}</span>
              </div>
              <button type="button" className="es-icon-btn" onClick={copyShareLink} aria-label="Copy share link" title="Copy share link">
                {copiedLink ? <FiCheck size={14} color="var(--success)" /> : <FiCopy size={14} />}
              </button>
            </div>
            {projectPermissions.can_manage && (
              <button type="button" className="es-pin-link-toggle" onClick={rotateShareCode}>
                <FiRefreshCw size={12} /> Reset code
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {projectPermissions.is_collaborator && !projectPermissions.is_owner && (
        <button type="button" className="es-share-btn" onClick={leaveProject}>
          <FiLogOut size={13} /> Leave project
        </button>
      )}
    </div>
  );
}
