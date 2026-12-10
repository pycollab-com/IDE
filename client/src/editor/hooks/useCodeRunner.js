import { useEffect, useRef, useState } from "react";
import { isSpikeHostBridgeSource } from "../../runtime/spikeHostBridge";
import { track } from "../../analytics";
import { normalizeTerminalText } from "../runOutput";
import { useSocketEvents } from "./useSocketEvents";

const configureSpikeHostBridge = (bridge, runner, runRequest) => {
  const entrySource =
    runRequest?.entryFileContent ??
    runRequest?.files?.find((file) => file.name === runRequest.entryFileName)?.content ??
    "";
  if (!isSpikeHostBridgeSource(entrySource)) {
    bridge.endRun();
    return;
  }
  if (typeof runner?.queueTunnelPayload !== "function") {
    bridge.endRun();
    throw new Error("The connected SPIKE runtime does not support browser host-bridge responses.");
  }
  const encoder = new TextEncoder();
  bridge.beginRun((payload) => runner.queueTunnelPayload(encoder.encode(payload)));
};

const EXCEPTION_LINE = /^([A-Za-z_][\w.]*(?:Error|Exception|Exit|Interrupt))\b/gm;

// Only the exception's class name leaves the browser, never code or output.
const lastExceptionName = (output) => {
  const match = [...(output || "").matchAll(EXCEPTION_LINE)].pop();
  return match ? match[1].split(".").pop() : undefined;
};

export function useCodeRunner({
  project,
  isPybricksProject,
  isSpikeProject,
  isBlocksProject,
  user,
  canEdit,
  socket,
  socketRef,
  socketProjectId,
  session,
  remoteHub,
  robotics,
  setError,
  setTerminalOpen,
  files,
  currentFile,
  isBlockEditorActive,
  currentBlockDocument,
  generatedBlockCode,
  generatedBlockCodeRef,
  spikeGeneratedCodeProviderRef,
  editorViewRef,
  flushEdits,
}) {
  const {
    runnerRef,
    setRuntimeReady,
    runtimeEverReadyRef,
    running,
    setRunning,
    runningRef,
    setLiveControlActive,
    liveControlActiveRef,
    stdinLine,
    setStdinLine,
    setAwaitingInput,
    setInputPrompt,
    runMetaRef,
    appendCompilerOutput,
    setRunState,
    finalizeRunHistoryEntry,
    clearTerminal,
    beginRunCapture,
  } = session;
  const { isRemoteHubGuestMode, remoteHubHost, relayRemoteHubRunStarted, relayRemoteHubRuntimeEvent } = remoteHub;
  const { spikeHostBridgeRef, pybricksHubState, spikeHubState } = robotics;
  // The Python runtime is a whole Pyodide in a worker: boot it on the first
  // sign the user means to run (editor focus, Run hover, Run), not on open.
  const startsOnDemand = !isPybricksProject && !isSpikeProject;
  const [runtimeStarting, setRuntimeStarting] = useState(false);
  // Resolves to the project's runner once its module has loaded.
  const runnerLoadRef = useRef(null);
  const runtimeBootRef = useRef(null);
  const runWaitingForRuntimeRef = useRef(false);
  const [runQueued, setRunQueued] = useState(false);
  const runtimeName = isPybricksProject ? "pybricks" : isSpikeProject ? "spike" : "pyodide";
  const isHubProject = isPybricksProject || isSpikeProject;

  const trackRun = (entry) => {
    track("run_finished", {
      runtime: runtimeName,
      outcome: entry.statusTone,
      duration_ms: entry.durationMs,
      exception: entry.statusTone === "failed" ? lastExceptionName(entry.output) : undefined,
      used_input: entry.usedInput,
      remote: entry.remote,
      blocks: Boolean(isBlocksProject),
    }, project?.id);
  };

  const trackRunStartFailure = () => {
    track("run_finished", { runtime: runtimeName, outcome: "start_failed", blocks: Boolean(isBlocksProject) }, project?.id);
    if (isHubProject) track("hub_program_download", { hub: runtimeName, ok: false }, project?.id);
  };

  useEffect(() => {
    if (!project?.project_type) {
      return undefined;
    }

    let active = true;
    const loadStartedAt = performance.now();
    let loadReported = false;
    const reportLoad = (ok) => {
      if (loadReported) return;
      loadReported = true;
      track("runtime_loaded", { runtime: runtimeName, ok, ms: Math.round(performance.now() - loadStartedAt) }, project.id);
    };
    setRuntimeReady(false);
    runtimeEverReadyRef.current = false;
    robotics.resetHubStates();

    const sharedRunnerCallbacks = {
      onReady: () => {
        if (!active) return;
        reportLoad(true);
        setRuntimeReady(true);
        runtimeEverReadyRef.current = true;
      },
      onStatus: ({ state }) => {
        if (!active) return;
        setRunState(state);
        relayRemoteHubRuntimeEvent("status", { state });
      },
      onStdout: (data) => {
        if (!active) return;
        const text = normalizeTerminalText(data, "");
        if (isSpikeProject) {
          try {
            if (spikeHostBridgeRef.current.consumeConsoleMessage(text)) return;
          } catch (bridgeError) {
            const message = normalizeTerminalText(
              bridgeError?.message,
              "SPIKE browser host-bridge request failed.",
            );
            appendCompilerOutput(`[spike host] ${message}\n`);
            relayRemoteHubRuntimeEvent("stderr", { data: `[spike host] ${message}\n` });
            return;
          }
        }
        appendCompilerOutput(text);
        relayRemoteHubRuntimeEvent("stdout", { data: text });
      },
      onStderr: (data) => {
        if (!active) return;
        const text = normalizeTerminalText(data, "");
        appendCompilerOutput(text);
        relayRemoteHubRuntimeEvent("stderr", { data: text });
      },
      onRunResult: ({ runId, returnCode }) => {
        if (!active) return;
        spikeHostBridgeRef.current.endRun();
        trackRun(finalizeRunHistoryEntry({ runId, returnCode }));
        relayRemoteHubRuntimeEvent("run_result", { runId, returnCode });
      },
      onError: (message) => {
        if (!active) return;
        const errorText = normalizeTerminalText(message, "Runtime failed.");
        if (!runtimeEverReadyRef.current) {
          reportLoad(false);
          setRuntimeReady(false);
        }
        setError(errorText);
        appendCompilerOutput(`[compiler] ${errorText}\n`);
      },
    };

    // Each project type loads only its own runner.
    const createRunner = isPybricksProject
      ? import("../../runtime/pybricksRunner").then(
          ({ default: PybricksRunner }) =>
            new PybricksRunner({
              ...sharedRunnerCallbacks,
              onConnectionChange: (state) => {
                if (!active) return;
                robotics.handlePybricksConnectionChange(state);
              },
            })
        )
      : isSpikeProject
        ? import("../../runtime/spikeHubRunner").then(
            ({ default: SpikeHubRunner }) =>
              new SpikeHubRunner({
                ...sharedRunnerCallbacks,
                onConnectionChange: (state) => {
                  if (!active) return;
                  robotics.handleSpikeConnectionChange(state);
                },
              })
          )
        : import("../../runtime/pyodideRunner").then(
            ({ default: PyodideRunner }) => new PyodideRunner(sharedRunnerCallbacks)
          );

    let runner = null;
    runnerLoadRef.current = createRunner.then((created) => {
      if (!active) {
        created.dispose();
        return null;
      }
      runner = created;
      runnerRef.current = created;
      if (!startsOnDemand) {
        created.init().catch(() => {
          // Error is handled via onError callback.
        });
      }
      return created;
    });

    return () => {
      active = false;
      spikeHostBridgeRef.current.endRun();
      runner?.dispose();
      if (runner && runnerRef.current === runner) {
        runnerRef.current = null;
      }
      setRuntimeReady(false);
      runtimeEverReadyRef.current = false;
      setRunning(false);
      runningRef.current = false;
      setLiveControlActive(false);
      liveControlActiveRef.current = false;
      setAwaitingInput(false);
      setInputPrompt("");
    };
  }, [project?.id, project?.project_type]);

  const handleRemoteHubExecuteRun = async (data) => {
    if (!isBlocksProject) return;
    const runner = runnerRef.current;
    const runRequest = data?.runRequest;
    if (!runner || !runRequest) return;

    const requestedByUserName = data?.requestedByUserName || "A collaborator";
    relayRemoteHubRunStarted({
      fileName: runRequest.fileName || runMetaRef.current?.fileName || "unknown.py",
      requestedByUserId: data?.requestedByUserId,
      requestedByUserName,
    });

    beginRunCapture(runRequest.fileName);
    runMetaRef.current.remote = true;
    appendCompilerOutput(`[remote hub] ${requestedByUserName} started a remote run.\n`);

    try {
      if (isSpikeProject) {
        configureSpikeHostBridge(spikeHostBridgeRef.current, runner, runRequest);
      } else {
        spikeHostBridgeRef.current.endRun();
      }
      await runner.run(runRequest);
      if (isHubProject) track("hub_program_download", { hub: runtimeName, ok: true }, project?.id);
      runMetaRef.current = {
        ...runMetaRef.current,
        runId: runner.currentRunId || null,
      };
      const runnerIsRunning = Boolean(runner.running);
      setRunning(runnerIsRunning);
      runningRef.current = runnerIsRunning;
    } catch (err) {
      spikeHostBridgeRef.current.endRun();
      const runError =
        normalizeTerminalText(err?.message, "") ||
        normalizeTerminalText(err?.response?.data?.detail, "") ||
        "Run failed";
      appendCompilerOutput(`${runError}\n`);
      relayRemoteHubRuntimeEvent("stderr", { data: `${runError}\n` });
      relayRemoteHubRuntimeEvent("run_result", { runId: null, returnCode: 1 });
      setRunState("stopped");
      finalizeRunHistoryEntry({ runId: null, returnCode: 1 });
      trackRunStartFailure();
    }
  };

  const handleRemoteHubExecuteStop = () => {
    const runner = runnerRef.current;
    if (!runner) return;
    runner.stop().catch((err) => {
      const stopError = normalizeTerminalText(err?.message, "Couldn't stop run.");
      appendCompilerOutput(`[compiler] ${stopError}\n`);
      relayRemoteHubRuntimeEvent("stderr", { data: `[compiler] ${stopError}\n` });
    });
  };

  useSocketEvents(socket, {
    remote_hub_execute_run: handleRemoteHubExecuteRun,
    remote_hub_execute_stop: handleRemoteHubExecuteStop,
  });

  const buildRunRequest = async () => {
    if (!currentFile && !isBlockEditorActive) return null;

    let runtimeFiles = files;
    let entryFileId = currentFile?.id;
    let entryFileName = currentFile?.name;
    let entryFileContent;
    let fileName = currentFile?.name || "unknown.py";

    if (isBlockEditorActive && currentBlockDocument) {
      entryFileId = currentBlockDocument.id * -1;
      entryFileName = currentBlockDocument.generated_entry_module || "main.py";
      entryFileContent = isSpikeProject
        ? spikeGeneratedCodeProviderRef.current?.() ||
          (await import("../../spike-blocks/spikeToolbox")).generateSpikeCodeFromWorkspaceJson(
            currentBlockDocument.workspace_json
          )
        : generatedBlockCodeRef.current || generatedBlockCode || "";
      runtimeFiles = files.filter((file) => file.name !== entryFileName);
      fileName = `${currentBlockDocument.name} / ${entryFileName}`;
    } else if (currentFile) {
      await flushEdits(currentFile.id);
      const editorSnapshot = editorViewRef.current?.state.doc.toString();
      runtimeFiles =
        typeof editorSnapshot === "string"
          ? files.map((file) => (file.id === currentFile.id ? { ...file, content: editorSnapshot } : file))
          : files;
    }

    return {
      entryFileId,
      entryFileName,
      entryFileContent,
      files: runtimeFiles,
      fileName,
    };
  };

  const prepareRuntime = () => {
    if (!startsOnDemand || runtimeEverReadyRef.current) return Promise.resolve();
    if (!runtimeBootRef.current) {
      setRuntimeStarting(true);
      runtimeBootRef.current = (async () => {
        try {
          const runner = runnerRef.current ?? (await runnerLoadRef.current);
          await runner?.init();
        } catch {
          // Reported through onError.
        } finally {
          runtimeBootRef.current = null;
          setRuntimeStarting(false);
        }
      })();
    }
    return runtimeBootRef.current;
  };

  const runCode = async () => {
    if (!currentFile && !isBlockEditorActive) return;
    if (isBlocksProject && !canEdit) return;
    setTerminalOpen(true);

    if (isRemoteHubGuestMode) {
      if (!socketRef.current || !socketProjectId) return;
      try {
        const runRequest = await buildRunRequest();
        if (!runRequest) return;
        clearTerminal();
        appendCompilerOutput(
          `[remote hub] Sent run request to ${remoteHubHost?.userName || "the host"}.\n`
        );
        socketRef.current.emit("remote_hub_run_request", {
          projectId: socketProjectId,
          runRequest,
        });
      } catch (err) {
        const runError =
          normalizeTerminalText(err?.message, "") ||
          normalizeTerminalText(err?.response?.data?.detail, "") ||
          "Run failed";
        appendCompilerOutput(`[remote hub] ${runError}\n`);
      }
      return;
    }

    if (!runtimeEverReadyRef.current) {
      // A click while the runtime boots runs once it's up; further clicks wait with it.
      if (runWaitingForRuntimeRef.current) return;
      runWaitingForRuntimeRef.current = true;
      setRunQueued(true);
      try {
        await prepareRuntime();
      } finally {
        runWaitingForRuntimeRef.current = false;
        setRunQueued(false);
      }
    }
    const runner = runnerRef.current;
    if (!runner || !runtimeEverReadyRef.current) {
      appendCompilerOutput(
        isPybricksProject
          ? "\n[compiler] Pybricks compiler is not ready.\n"
          : isSpikeProject
            ? "\n[compiler] SPIKE hub runtime is not ready.\n"
          : "\n[compiler] Browser runtime is not ready.\n",
      );
      return;
    }

    try {
      const runRequest = await buildRunRequest();
      if (!runRequest) return;
      beginRunCapture(runRequest.fileName);
      if (isBlocksProject) {
        relayRemoteHubRunStarted({
          fileName: runRequest.fileName,
          requestedByUserId: user?.id,
          requestedByUserName: user?.display_name || user?.username || "Host",
        });
      }
      if (isSpikeProject) {
        configureSpikeHostBridge(spikeHostBridgeRef.current, runner, runRequest);
      } else {
        spikeHostBridgeRef.current.endRun();
      }
      await runner.run(runRequest);
      if (isHubProject) track("hub_program_download", { hub: runtimeName, ok: true }, project?.id);
      runMetaRef.current = {
        ...runMetaRef.current,
        runId: runner.currentRunId || null,
      };
      const runnerIsRunning = Boolean(runner.running);
      setRunning(runnerIsRunning);
      runningRef.current = runnerIsRunning;
    } catch (err) {
      spikeHostBridgeRef.current.endRun();
      trackRunStartFailure();
      const runError =
        normalizeTerminalText(err?.message, "") ||
        normalizeTerminalText(err?.response?.data?.detail, "") ||
        "Run failed";
      appendCompilerOutput(`${runError}\n`);
      if (isBlocksProject) {
        relayRemoteHubRuntimeEvent("stderr", { data: `${runError}\n` });
        relayRemoteHubRuntimeEvent("run_result", { runId: null, returnCode: 1 });
      }
      setRunning(false);
      runningRef.current = false;
      runMetaRef.current = { runId: null, startedAt: 0, fileName: "", capture: null };
    }
  };

  const stopCode = () => {
    if (isRemoteHubGuestMode) {
      if (!socketRef.current || !socketProjectId) return;
      socketRef.current.emit("remote_hub_stop_request", { projectId: socketProjectId });
      appendCompilerOutput("[remote hub] Stop request sent to the host.\n");
      return;
    }
    const runner = runnerRef.current;
    if (!runner) return;
    runner.stop().catch((err) => {
      const stopError = normalizeTerminalText(err?.message, "Couldn't stop run.");
      appendCompilerOutput(`[compiler] ${stopError}\n`);
    });
  };

  const submitInputLine = () => {
    if (!running || isRemoteHubGuestMode) return;
    const runner = runnerRef.current;
    if (!runner) return;
    const line = stdinLine;
    if (runner.sendStdin(`${line}\n`)) {
      appendCompilerOutput(`${line}\n`);
      setStdinLine("");
      setAwaitingInput(false);
      setInputPrompt("");
    } else {
      appendCompilerOutput("\n[compiler] Failed to write stdin.\n");
    }
  };

  const runDisabled =
    (!currentFile && !isBlockEditorActive) ||
    running ||
    (
      isPybricksProject
        ? !canEdit ||
          (isRemoteHubGuestMode
            ? !remoteHubHost
            : !pybricksHubState.connected)
        : isSpikeProject
          ? !canEdit ||
            (isRemoteHubGuestMode
              ? !remoteHubHost
              : !spikeHubState.connected)
        : false
    );
  // The Run button is always labelled "Run"; this explains where it runs, or why it can't.
  const usesHub = isPybricksProject || isSpikeProject;
  const hubReady = isRemoteHubGuestMode
    ? Boolean(remoteHubHost)
    : isPybricksProject
      ? pybricksHubState.connected
      : spikeHubState.connected;
  const runHint = running
    ? "Stop the running program"
    : !currentFile && !isBlockEditorActive
      ? "Open a file to run it"
      : usesHub && !canEdit
        ? "Only editors can run code on a hub"
        : usesHub && !hubReady
          ? "Connect a hub to run"
          : !usesHub && runtimeStarting
            ? "Python is starting…"
            : isRemoteHubGuestMode
              ? `Run on ${remoteHubHost?.userName || "the host"}'s hub`
              : isPybricksProject
                ? "Download to the hub and run"
                : isSpikeProject
                  ? "Run on the hub"
                  : "Run the current file";

  return {
    prepareRuntime,
    runCode,
    stopCode,
    submitInputLine,
    runDisabled,
    runHint,
    runQueued,
  };
}
