export function createPybricksBlockOperation({ opId, workspaceJson }) {
  return {
    opId,
    event: {},
    workspaceJson,
    attemptPayload: null,
  };
}

export function enqueuePybricksBlockOperation(state, operation) {
  if (state.pending) {
    state.buffer = operation;
    return "buffered";
  }
  state.pending = operation;
  return "pending";
}

export function ensurePybricksBlockOperationAttempt(operation, context) {
  if (!operation.attemptPayload) {
    operation.attemptPayload = {
      projectId: context.projectId,
      documentId: context.documentId,
      baseRev: context.revision,
      ...(context.epoch ? { epoch: context.epoch } : {}),
      ...(context.workspaceHash ? { baseHash: context.workspaceHash } : {}),
      opId: operation.opId,
      event: operation.event,
      workspaceJson: operation.workspaceJson,
    };
  }
  return operation.attemptPayload;
}

export function classifyPybricksBlockOperationSnapshot(operation, snapshotOpId) {
  if (!operation?.attemptPayload) return "apply";
  return typeof snapshotOpId === "string" && snapshotOpId === operation.opId
    ? "reject"
    : "retry";
}

export function acknowledgePybricksBlockOperation(state, opId) {
  if (!state.pending || state.pending.opId !== opId) return false;
  state.pending = state.buffer;
  state.buffer = null;
  state.inFlight = false;
  return true;
}
