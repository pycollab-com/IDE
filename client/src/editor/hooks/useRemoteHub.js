import { useEffect, useRef, useState } from "react";
import { normalizeTerminalText } from "../runOutput";
import { useSocketEvents } from "./useSocketEvents";

export function useRemoteHub({
  socket,
  socketRef,
  socketProjectId,
  projectApiIdRef,
  user,
  isBlocksProject,
  isSpikeProject,
  session,
  setError,
  setTerminalOpen,
  resetKey,
}) {
  const { appendCompilerOutput, setRunState, finalizeRunHistoryEntry, beginRunCapture } = session;
  const [remoteHubSession, setRemoteHubSessionState] = useState(null);
  const remoteHubSessionRef = useRef(null);
  const [remoteHubPendingRequests, setRemoteHubPendingRequests] = useState([]);
  const [remoteHubNotice, setRemoteHubNotice] = useState("");

  // The ref updates immediately so socket events arriving before the next
  // render already see the new session.
  const setRemoteHubSession = (nextSession) => {
    remoteHubSessionRef.current = nextSession;
    setRemoteHubSessionState(nextSession);
  };

  useEffect(() => {
    if (!remoteHubNotice) return undefined;
    const timer = window.setTimeout(() => setRemoteHubNotice(""), 4200);
    return () => window.clearTimeout(timer);
  }, [remoteHubNotice]);

  useEffect(() => {
    setRemoteHubSession(null);
    setRemoteHubPendingRequests([]);
    setRemoteHubNotice("");
  }, [resetKey]);

  const remoteHubHost = remoteHubSession?.host || null;
  const remoteHubGuest = (remoteHubSession?.guests || []).find((entry) => entry.userId === user?.id) || null;
  const remoteHubPendingUserIds = Array.isArray(remoteHubSession?.pendingUserIds)
    ? remoteHubSession.pendingUserIds
    : [];
  const isRemoteHubHost = Boolean(remoteHubHost && remoteHubHost.userId === user?.id);
  const hasRemoteHubGuestAccess = Boolean(remoteHubGuest);
  const remoteHubRequestPending = Boolean(user?.id && remoteHubPendingUserIds.includes(user.id));
  const remoteHubTakenByOther = Boolean(remoteHubHost && remoteHubHost.userId !== user?.id);
  const isRemoteHubGuestMode = Boolean(isBlocksProject && remoteHubTakenByOther && hasRemoteHubGuestAccess);
  const canConnectLocalRoboticsHub = Boolean(isBlocksProject && (!remoteHubHost || isRemoteHubHost));

  const publishRemoteHubHostState = (nextState) => {
    if (!isBlocksProject || !socketRef.current) return;
    const activeProjectId = projectApiIdRef.current;
    const activeSocketProjectId = activeProjectId != null ? String(activeProjectId) : null;
    if (!activeSocketProjectId) return;
    const currentSession = remoteHubSessionRef.current;
    const amHosting = currentSession?.host?.userId === user?.id;
    if (!nextState?.connected && !amHosting) {
      return;
    }
    socketRef.current.emit("remote_hub_host_state", {
      projectId: activeSocketProjectId,
      connected: Boolean(nextState?.connected),
      deviceName: nextState?.deviceName || "",
      hubType: nextState?.hubType || "",
      firmwareVersion: nextState?.firmwareVersion || "",
      protocolVersion: nextState?.protocolVersion || "",
      transport: nextState?.transport || "",
      transportLabel: nextState?.transportLabel || "",
      hubRunning: Boolean(nextState?.hubRunning),
      batteryState: nextState?.batteryState || "unknown",
      batteryVoltage: Number.isFinite(nextState?.batteryVoltage) ? nextState.batteryVoltage : null,
      batteryPercent: Number.isFinite(nextState?.batteryPercent) ? nextState.batteryPercent : null,
      ports: Array.isArray(nextState?.ports) ? nextState.ports : [],
      motion: nextState?.motion || null,
      buttons: Array.isArray(nextState?.buttons) ? nextState.buttons : [],
      display: Array.isArray(nextState?.display) ? nextState.display : null,
      telemetryAvailable: Boolean(nextState?.telemetryAvailable),
      telemetryError: nextState?.telemetryError || "",
      telemetryUpdatedAt: Number.isFinite(nextState?.telemetryUpdatedAt)
        ? nextState.telemetryUpdatedAt
        : null,
      runtimeFamily: nextState?.runtimeFamily || (isSpikeProject ? "spike" : "pybricks"),
      maxUserProgramSize: Number(nextState?.maxUserProgramSize) || 0,
      numOfSlots: Number(nextState?.numOfSlots) || 0,
      selectedSlot: Number(nextState?.selectedSlot) || 0,
      warnings: Array.isArray(nextState?.warnings) ? nextState.warnings : [],
    });
  };

  const relayRemoteHubRunStarted = ({ fileName, requestedByUserId, requestedByUserName }) => {
    if (!isBlocksProject || !socketRef.current) return;
    const activeProjectId = projectApiIdRef.current;
    const activeSocketProjectId = activeProjectId != null ? String(activeProjectId) : null;
    const currentSession = remoteHubSessionRef.current;
    if (!activeSocketProjectId || currentSession?.host?.userId !== user?.id || !currentSession?.guests?.length) return;
    socketRef.current.emit("remote_hub_run_started", {
      projectId: activeSocketProjectId,
      fileName,
      requestedByUserId,
      requestedByUserName,
    });
  };

  const relayRemoteHubRuntimeEvent = (kind, payload = {}) => {
    if (!isBlocksProject || !socketRef.current) return;
    const activeProjectId = projectApiIdRef.current;
    const activeSocketProjectId = activeProjectId != null ? String(activeProjectId) : null;
    const currentSession = remoteHubSessionRef.current;
    if (!activeSocketProjectId || currentSession?.host?.userId !== user?.id || !currentSession?.guests?.length) return;
    socketRef.current.emit("remote_hub_runtime_event", {
      projectId: activeSocketProjectId,
      kind,
      ...payload,
    });
  };

  const requestRemoteHubAccess = () => {
    if (
      !socketRef.current ||
      !socketProjectId ||
      !remoteHubTakenByOther ||
      remoteHubRequestPending ||
      hasRemoteHubGuestAccess
    ) {
      return;
    }
    socketRef.current.emit("remote_hub_request_access", { projectId: socketProjectId });
    setRemoteHubNotice(`Requested access to ${remoteHubHost?.userName || "the host"}'s hub.`);
  };

  const respondToRemoteHubRequest = (guestUserId, approved) => {
    if (!socketRef.current || !socketProjectId || !isRemoteHubHost) return;
    socketRef.current.emit("remote_hub_respond_request", {
      projectId: socketProjectId,
      guestUserId,
      approved,
    });
  };

  const revokeRemoteHubAccess = (guestUserId) => {
    if (!socketRef.current || !socketProjectId || !isRemoteHubHost) return;
    socketRef.current.emit("remote_hub_revoke_access", {
      projectId: socketProjectId,
      guestUserId,
    });
  };

  const handleRemoteHubState = (data) => {
    const previousSession = remoteHubSessionRef.current;
    const nextSession = data?.session || null;
    const previouslyApprovedGuest = Boolean(
      previousSession?.host?.userId !== user?.id &&
        (previousSession?.guests || []).some((entry) => entry.userId === user?.id)
    );
    setRemoteHubSession(nextSession);
    if (!nextSession) {
      setRemoteHubPendingRequests([]);
      if (previouslyApprovedGuest) {
        setRunState("stopped");
        setRemoteHubNotice("The remote hub session ended.");
      }
    }
  };

  const handleRemoteHubPendingRequests = (data) => {
    setRemoteHubPendingRequests(Array.isArray(data?.requests) ? data.requests : []);
  };

  const handleRemoteHubRequestResolved = (data) => {
    if (data?.approved) {
      setRemoteHubNotice(`Remote hub access granted by ${data?.hostUserName || "your host"}.`);
      return;
    }
    setRemoteHubNotice(`Remote hub access request declined by ${data?.hostUserName || "your host"}.`);
  };

  const handleRemoteHubAccessRevoked = (data) => {
    setRemoteHubPendingRequests([]);
    setRemoteHubNotice(`${data?.hostUserName || "The host"} removed your remote hub access.`);
    setRunState("stopped");
  };

  const handleRemoteHubHostConflict = (data) => {
    setError(data?.message || "Another collaborator is already hosting the project hub.");
  };

  const handleRemoteHubError = (data) => {
    const message = normalizeTerminalText(data?.message, "Remote hub request failed.");
    appendCompilerOutput(`[remote hub] ${message}\n`);
  };

  const handleRemoteHubRunStarted = (data) => {
    const currentSession = remoteHubSessionRef.current;
    const amApprovedGuest = Boolean(
      currentSession?.host?.userId !== user?.id &&
        (currentSession?.guests || []).some((entry) => entry.userId === user?.id)
    );
    if (!amApprovedGuest) return;
    beginRunCapture(data?.fileName);
    appendCompilerOutput(
      `[remote hub] ${data?.requestedByUserName || "A collaborator"} started ${data?.fileName || "a run"} on ${data?.hostUserName || "the host"}'s hub.\n`,
    );
    setTerminalOpen(true);
  };

  const handleRemoteHubRuntimeEvent = (data) => {
    const currentSession = remoteHubSessionRef.current;
    const amApprovedGuest = Boolean(
      currentSession?.host?.userId !== user?.id &&
        (currentSession?.guests || []).some((entry) => entry.userId === user?.id)
    );
    if (!amApprovedGuest) return;
    if (data?.kind === "stdout" || data?.kind === "stderr") {
      appendCompilerOutput(normalizeTerminalText(data?.data, ""));
      return;
    }
    if (data?.kind === "status") {
      setRunState(data?.state);
      return;
    }
    if (data?.kind === "run_result") {
      finalizeRunHistoryEntry({ runId: data?.runId || null, returnCode: data?.returnCode });
    }
  };

  useSocketEvents(socket, {
    remote_hub_state: handleRemoteHubState,
    remote_hub_pending_requests: handleRemoteHubPendingRequests,
    remote_hub_request_resolved: handleRemoteHubRequestResolved,
    remote_hub_access_revoked: handleRemoteHubAccessRevoked,
    remote_hub_host_conflict: handleRemoteHubHostConflict,
    remote_hub_error: handleRemoteHubError,
    remote_hub_run_started: handleRemoteHubRunStarted,
    remote_hub_runtime_event: handleRemoteHubRuntimeEvent,
  });

  return {
    remoteHubSession,
    setRemoteHubSession,
    remoteHubPendingRequests,
    setRemoteHubPendingRequests,
    remoteHubNotice,
    remoteHubHost,
    isRemoteHubHost,
    hasRemoteHubGuestAccess,
    remoteHubRequestPending,
    remoteHubTakenByOther,
    isRemoteHubGuestMode,
    canConnectLocalRoboticsHub,
    publishRemoteHubHostState,
    relayRemoteHubRunStarted,
    relayRemoteHubRuntimeEvent,
    requestRemoteHubAccess,
    respondToRemoteHubRequest,
    revokeRemoteHubAccess,
  };
}
