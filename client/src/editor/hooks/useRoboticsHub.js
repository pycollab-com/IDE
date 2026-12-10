import { useCallback, useEffect, useRef, useState } from "react";
import { SpikeHostBridge } from "../../runtime/spikeHostBridge";
import { createPybricksLiveControlSource } from "../../runtime/pybricksLiveControl";
import { createSpikeLiveControlSource } from "../../runtime/spikeLiveControl";
import { getPrimaryReading } from "../../runtime/pybricksReadings";
import { isSpikeProject as projectUsesSpike, projectSupportsBlocks as projectUsesBlocks } from "../../projects/projectTypes";
import { track } from "../../analytics";
import { normalizeTerminalText } from "../runOutput";

const createEmptyPybricksHubState = () => ({
  connected: false,
  status: "disconnected",
  transport: null,
  transportLabel: "",
  deviceName: "",
  hubType: "",
  firmwareVersion: "",
  protocolVersion: "",
  maxWriteSize: 0,
  maxUserProgramSize: 0,
  featureFlags: 0,
  numOfSlots: 0,
  selectedSlot: 0,
  hubRunning: false,
  batteryState: "unknown",
  batteryVoltage: null,
  batteryPercent: null,
  ports: [],
  motion: null,
  buttons: [],
  telemetryAvailable: false,
  telemetryError: "",
  statusFlags: 0,
  warnings: [],
});

const createEmptySpikeHubState = () => ({
  connected: false,
  status: "disconnected",
  transport: null,
  transportLabel: "",
  deviceName: "SPIKE Prime",
  hubType: "SPIKE Prime",
  firmwareVersion: "",
  runtimeMode: "hardware",
  runtimeFamily: "spike",
  hubRunning: false,
  batteryState: "unknown",
  batteryVoltage: null,
  batteryPercent: null,
  ports: [],
  motion: null,
  buttons: [],
  telemetryAvailable: false,
  telemetryError: "",
  telemetryUpdatedAt: null,
  display: null,
  warnings: [],
});

export const formatPortReading = (port) => getPrimaryReading(port);

export function useRoboticsHub({
  project,
  isPybricksProject,
  isSpikeProject,
  session,
  remoteHub,
  setError,
  setTerminalOpen,
  resetKey,
}) {
  const {
    runnerRef,
    runtimeReady,
    runningRef,
    setRunning,
    liveControlActiveRef,
    setLiveControlActive,
    runMetaRef,
    appendCompilerOutput,
    beginRunCapture,
  } = session;
  const { isRemoteHubGuestMode, remoteHubHost, canConnectLocalRoboticsHub, publishRemoteHubHostState } = remoteHub;
  const [pybricksHubState, setPybricksHubState] = useState(createEmptyPybricksHubState);
  const [spikeHubState, setSpikeHubState] = useState(createEmptySpikeHubState);
  const [spikeHostBridgeState, setSpikeHostBridgeState] = useState(null);
  const [pybricksConnectModalOpen, setPybricksConnectModalOpen] = useState(false);
  const [hubInfoOpen, setHubInfoOpen] = useState(false);
  const pybricksHubStateRef = useRef(createEmptyPybricksHubState());
  const spikeHubStateRef = useRef(createEmptySpikeHubState());
  const spikeHostBridgeRef = useRef(null);
  if (!spikeHostBridgeRef.current) {
    spikeHostBridgeRef.current = new SpikeHostBridge({ onStateChange: setSpikeHostBridgeState });
  }

  useEffect(() => {
    pybricksHubStateRef.current = pybricksHubState;
    spikeHubStateRef.current = spikeHubState;
  });

  useEffect(() => {
    setPybricksHubState(createEmptyPybricksHubState());
    setSpikeHubState(createEmptySpikeHubState());
    setPybricksConnectModalOpen(false);
  }, [resetKey]);

  const pybricksConnectionBusy = pybricksHubState.status === "connecting";
  const spikeConnectionBusy = spikeHubState.status === "connecting";
  const roboticsHubState = isPybricksProject ? pybricksHubState : isSpikeProject ? spikeHubState : null;
  const roboticsConnectionBusy = isPybricksProject ? pybricksConnectionBusy : spikeConnectionBusy;
  const roboticsRuntimeOnline = isPybricksProject
    ? isRemoteHubGuestMode
      ? Boolean(remoteHubHost)
      : pybricksHubState.connected
    : isSpikeProject
      ? isRemoteHubGuestMode
        ? Boolean(remoteHubHost)
        : spikeHubState.connected
      : runtimeReady;
  const visibleHubInfo = isRemoteHubGuestMode ? remoteHubHost : roboticsHubState;
  const visibleHubConnected = isRemoteHubGuestMode ? Boolean(remoteHubHost) : Boolean(roboticsHubState?.connected);
  const visibleHubPorts = Array.isArray(visibleHubInfo?.ports) ? visibleHubInfo.ports : [];
  const visibleTelemetryAvailable = Boolean(visibleHubInfo?.telemetryAvailable);
  const visibleActivePorts = visibleTelemetryAvailable
    ? visibleHubPorts.filter((port) => port?.kind && port.kind !== "empty")
    : [];
  const visibleHubTitle = visibleTelemetryAvailable
    ? [
        Number.isFinite(visibleHubInfo?.batteryPercent)
          ? `${visibleHubInfo.batteryPercent}% battery`
          : "",
        Number.isFinite(visibleHubInfo?.batteryVoltage)
          ? `${(visibleHubInfo.batteryVoltage / 1000).toFixed(2)} V`
          : "",
        ...visibleActivePorts.map((port) => `${port.port}: ${port.device || "Device"} ${formatPortReading(port)}`),
      ]
        .filter(Boolean)
        .join(" · ")
    : visibleHubInfo?.telemetryError
      ? visibleHubInfo.telemetryError
      : visibleHubInfo?.hubRunning
        ? "Live hub readings pause while your program is running"
        : "Reading connected ports";

  useEffect(() => {
    if (!visibleHubConnected) setHubInfoOpen(false);
  }, [visibleHubConnected]);

  const resetHubStates = () => {
    setPybricksHubState(createEmptyPybricksHubState());
    setSpikeHubState(createEmptySpikeHubState());
  };

  const handlePybricksConnectionChange = (state) => {
    pybricksHubStateRef.current = state;
    setPybricksHubState(state);
    if (!state.connected && liveControlActiveRef.current) {
      liveControlActiveRef.current = false;
      setLiveControlActive(false);
    }
    publishRemoteHubHostState(state);
  };

  const handleSpikeConnectionChange = (state) => {
    const nextState = { ...spikeHubStateRef.current, ...state };
    spikeHubStateRef.current = nextState;
    setSpikeHubState(nextState);
    if (!state.connected && liveControlActiveRef.current) {
      liveControlActiveRef.current = false;
      setLiveControlActive(false);
    }
    publishRemoteHubHostState(nextState);
  };

  const publishConnectedHubState = () => {
    const connectedHubState = projectUsesSpike(project) ? spikeHubStateRef.current : pybricksHubStateRef.current;
    if (projectUsesBlocks(project) && connectedHubState?.connected) {
      publishRemoteHubHostState(connectedHubState);
    }
  };

  const startLiveControl = async (config) => {
    const runner = runnerRef.current;
    const connectedHubState = isSpikeProject ? spikeHubStateRef.current : pybricksHubStateRef.current;
    if (!runner || !runtimeReady || !connectedHubState.connected) {
      throw new Error(`Connect a ${isSpikeProject ? "SPIKE" : "Pybricks"} hub before starting live control.`);
    }
    if (runningRef.current) {
      throw new Error("Stop the current program before starting live control.");
    }

    const source = isSpikeProject
      ? createSpikeLiveControlSource(config)
      : createPybricksLiveControlSource(config);
    beginRunCapture("WASD live control");
    liveControlActiveRef.current = true;
    setTerminalOpen(true);
    appendCompilerOutput("[drive] Building live WASD controller...\n");

    try {
      spikeHostBridgeRef.current.endRun();
      await runner.run({
        files: [],
        entryFileId: -1,
        entryFileName: "__pycollab_drive__.py",
        entryFileContent: source,
      });
      runMetaRef.current = {
        ...runMetaRef.current,
        runId: runner.currentRunId || null,
      };
      const runnerIsRunning = Boolean(runner.running);
      setRunning(runnerIsRunning);
      runningRef.current = runnerIsRunning;
      setLiveControlActive(runnerIsRunning);
      liveControlActiveRef.current = runnerIsRunning;
    } catch (error) {
      liveControlActiveRef.current = false;
      setLiveControlActive(false);
      setRunning(false);
      runningRef.current = false;
      runMetaRef.current = { runId: null, startedAt: 0, fileName: "", capture: null };
      throw error;
    }
  };

  const sendLiveControlCommand = useCallback((command) => {
    if (!liveControlActiveRef.current) return false;
    return runnerRef.current?.sendStdin(command) || false;
  }, []);

  const sendHubAction = useCallback((command) => runnerRef.current?.sendHubAction(command) || false, []);

  const stopLiveControl = useCallback(async () => {
    const runner = runnerRef.current;
    if (!runner || !liveControlActiveRef.current) return;
    try {
      await runner.sendStdinAsync("x");
    } catch {
      // The transport may already be gone; still ask the runner to stop.
    }
    try {
      await runner.stop();
    } catch (err) {
      const stopError = normalizeTerminalText(err?.message, "Couldn't stop live control.");
      appendCompilerOutput(`[drive] ${stopError}\n`);
    }
  }, []);

  // Hub model and firmware only; the hub's name can identify a person or team.
  const trackHubConnection = (hub, transport, state) => {
    track("hub_connected", {
      hub,
      transport,
      ok: Boolean(state),
      hub_type: state?.hubType || undefined,
      firmware: state?.firmwareVersion || undefined,
    }, project?.id);
  };

  const connectPybricksHub = async (transport) => {
    const runner = runnerRef.current;
    if (!runner || !isPybricksProject || !canConnectLocalRoboticsHub) return;
    try {
      if (transport === "usb") {
        await runner.connectUsb();
      } else {
        await runner.connectBluetooth();
      }
      trackHubConnection("pybricks", transport === "usb" ? "usb" : "bluetooth", pybricksHubStateRef.current);
      setPybricksConnectModalOpen(false);
    } catch (err) {
      trackHubConnection("pybricks", transport === "usb" ? "usb" : "bluetooth", null);
      const connectError =
        normalizeTerminalText(err?.message, "") ||
        normalizeTerminalText(err?.response?.data?.detail, "") ||
        "Couldn't connect to hub.";
      setError(connectError);
      appendCompilerOutput(`[pybricks] ${connectError}\n`);
    }
  };

  const disconnectPybricksHub = async () => {
    const runner = runnerRef.current;
    if (!runner || !isPybricksProject || !canConnectLocalRoboticsHub) return;
    try {
      await runner.disconnect();
    } catch (err) {
      const disconnectError = normalizeTerminalText(err?.message, "Couldn't disconnect hub.");
      appendCompilerOutput(`[pybricks] ${disconnectError}\n`);
    }
  };

  const connectSpikeHub = async (transport) => {
    const runner = runnerRef.current;
    if (!runner || !isSpikeProject || !canConnectLocalRoboticsHub) return;
    try {
      if (transport === "serial") {
        await runner.connectSerial();
      } else {
        await runner.connectBluetooth();
      }
      trackHubConnection("spike", transport === "serial" ? "serial" : "bluetooth", spikeHubStateRef.current);
      setPybricksConnectModalOpen(false);
      appendCompilerOutput(`[spike] ${transport === "serial" ? "Wired" : "Bluetooth"} hub connected.\n`);
    } catch (err) {
      trackHubConnection("spike", transport === "serial" ? "serial" : "bluetooth", null);
      const connectError =
        normalizeTerminalText(err?.message, "") ||
        normalizeTerminalText(err?.response?.data?.detail, "") ||
        "Couldn't connect to SPIKE hub.";
      setError(connectError);
      appendCompilerOutput(`[spike] ${connectError}\n`);
    }
  };

  const disconnectSpikeHub = async () => {
    const runner = runnerRef.current;
    if (!runner || !isSpikeProject) return;
    try {
      await runner.disconnect();
    } catch (err) {
      const disconnectError = normalizeTerminalText(err?.message, "Couldn't disconnect SPIKE hub.");
      appendCompilerOutput(`[spike] ${disconnectError}\n`);
    }
  };

  return {
    pybricksHubState,
    spikeHubState,
    spikeHostBridgeRef,
    spikeHostBridgeState,
    pybricksConnectModalOpen,
    setPybricksConnectModalOpen,
    hubInfoOpen,
    setHubInfoOpen,
    roboticsHubState,
    roboticsConnectionBusy,
    roboticsRuntimeOnline,
    visibleHubInfo,
    visibleHubConnected,
    visibleTelemetryAvailable,
    visibleActivePorts,
    visibleHubTitle,
    resetHubStates,
    handlePybricksConnectionChange,
    handleSpikeConnectionChange,
    publishConnectedHubState,
    startLiveControl,
    sendLiveControlCommand,
    sendHubAction,
    stopLiveControl,
    connectPybricksHub,
    disconnectPybricksHub,
    connectSpikeHub,
    disconnectSpikeHub,
  };
}
