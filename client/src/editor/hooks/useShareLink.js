import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import api, { HOSTED_WEB_BASE, localApi } from "../../api";
import { freezeSerializable } from "../../session";
import { extractErrorDetail } from "../../utils/apiErrors";
import { confirmDialog } from "../../ui/dialogs";

export function useShareLink({ projectApiId, user, setProject, setError, navigate }) {
  const [sharePin, setSharePin] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const sharePinCardRef = useRef(null);
  // The route's public id is what the desktop offline cache is keyed by.
  const { id: routeProjectId } = useParams();

  // A share code belongs to one project; drop it when the project changes.
  useEffect(() => {
    setSharePin("");
    setCopiedCode(false);
    setCopiedLink(false);
  }, [projectApiId]);

  useEffect(() => {
    if (!sharePin) return;
    requestAnimationFrame(() => {
      sharePinCardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }, [sharePin]);

  // The Share button toggles the code card.
  const toggleShareCard = async () => {
    if (sharePin) {
      setSharePin("");
      return;
    }
    if (!projectApiId) return;
    try {
      const res = await api.post(`/projects/${projectApiId}/share`);
      setSharePin(res.data.token);
      setCopiedCode(false);
      setCopiedLink(false);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't get a share code."));
    }
  };

  const rotateShareCode = async () => {
    if (!projectApiId) return;
    const confirmed = await confirmDialog({
      title: "Reset the share code?",
      message: "The current code and link stop working. People who already joined keep their access.",
      confirmLabel: "Reset code",
      danger: true,
    });
    if (!confirmed) return;
    try {
      const res = await api.post(`/projects/${projectApiId}/share/rotate`);
      setSharePin(res.data.token);
      setCopiedCode(false);
      setCopiedLink(false);
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't reset the share code."));
    }
  };

  const removeCollaborator = async (userId, name) => {
    if (!projectApiId) return;
    const confirmed = await confirmDialog({
      title: `Remove ${name || "this collaborator"}?`,
      message: "They lose access to the project until they join again with a share code.",
      confirmLabel: "Remove",
      danger: true,
    });
    if (!confirmed) return;
    try {
      const res = await api.delete(`/projects/${projectApiId}/collaborators/${userId}`);
      setProject(freezeSerializable(res.data));
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't remove that collaborator."));
    }
  };

  const leaveProject = async () => {
    if (!projectApiId || !user?.id) return;
    const confirmed = await confirmDialog({
      title: "Leave this project?",
      message: "You'll need a share code to join again.",
      confirmLabel: "Leave project",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.delete(`/projects/${projectApiId}/collaborators/${user.id}`);
      // A project you left shouldn't stay available offline to you on this device.
      if (routeProjectId) {
        localApi.post(`/ide/hosted-cache/${encodeURIComponent(routeProjectId)}/revoke`, { user_id: user.id }).catch(() => {});
      }
      navigate("/");
    } catch (err) {
      setError(extractErrorDetail(err, "Couldn't leave the project."));
    }
  };

  const copyShareCode = async () => {
    if (!sharePin) return;
    await navigator.clipboard.writeText(sharePin);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const copyShareLink = async () => {
    if (!sharePin) return;
    const shareUrl = `${HOSTED_WEB_BASE}/share/${sharePin}`;
    await navigator.clipboard.writeText(shareUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  return {
    sharePin,
    copiedCode,
    copiedLink,
    sharePinCardRef,
    toggleShareCard,
    rotateShareCode,
    removeCollaborator,
    leaveProject,
    copyShareCode,
    copyShareLink,
  };
}
