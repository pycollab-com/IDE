export const BLOCK_SNAPSHOT_EVENT_TYPE = "pycollab_snapshot";

export function serializeBlockEventTransaction(events, serializeEvent) {
  const candidates = Array.isArray(events) ? events : [events];
  return candidates
    .map((event) => serializeEvent(event))
    .filter((event) => event && typeof event === "object" && typeof event.type === "string");
}

export function createBlockOperationEntry({ opId, events, workspaceJson, serializeEvent }) {
  const transaction = serializeBlockEventTransaction(events, serializeEvent);
  const legacyCompatible = transaction.length <= 1;
  return {
    opId,
    events: transaction.length ? transaction : [{ type: BLOCK_SNAPSHOT_EVENT_TYPE }],
    legacyCompatible,
    workspaceJson,
    attemptPayload: null,
  };
}

export function createBlockOperationPayload({
  projectId,
  documentId,
  revision,
  epoch,
  workspaceHash,
  entry,
}) {
  return {
    projectId,
    documentId,
    baseRev: revision,
    ...(epoch ? { epoch } : {}),
    ...(workspaceHash ? { baseHash: workspaceHash } : {}),
    opId: entry.opId,
    events: entry.events,
    event: entry.legacyCompatible ? entry.events[entry.events.length - 1] : {},
    workspaceJson: entry.workspaceJson,
  };
}

export function ensureBlockOperationAttempt(entry, context) {
  if (!entry.attemptPayload) {
    entry.attemptPayload = createBlockOperationPayload({
      ...context,
      entry,
    });
  }
  return entry.attemptPayload;
}

export function clearBlockOperationAttempt(entry) {
  if (entry) entry.attemptPayload = null;
}

export function updateBlockConflictLocalWorkspace(conflict, workspaceJson) {
  if (!conflict || typeof workspaceJson !== "string") return conflict;
  return {
    ...conflict,
    localWorkspaceJson: workspaceJson,
  };
}

export function classifyBlockOperationSnapshot(entry, snapshotOpId) {
  if (!entry?.attemptPayload) return "apply";
  return typeof snapshotOpId === "string" && snapshotOpId === entry.opId
    ? "reject"
    : "retry";
}

export function acknowledgeHeadBlockOperation(outbox, opId) {
  if (!Array.isArray(outbox) || !outbox.length || outbox[0]?.opId !== opId) {
    return { acknowledged: false, entry: null, next: outbox?.[0] || null };
  }
  const [entry] = outbox.splice(0, 1);
  return { acknowledged: true, entry, next: outbox[0] || null };
}

export function getBlockOperationEvents(operation) {
  if (Array.isArray(operation?.events)) {
    return operation.events.filter(
      (event) => event && typeof event === "object" && typeof event.type === "string",
    );
  }
  const legacyEvent = operation?.event;
  return legacyEvent && typeof legacyEvent === "object" && typeof legacyEvent.type === "string"
    ? [legacyEvent]
    : [];
}

export function replayBlockEventTransaction(workspace, events, replayEvent) {
  let replayedAll = true;
  for (const event of events) {
    replayedAll = replayEvent(workspace, event) && replayedAll;
  }
  return replayedAll;
}

export function rebuildBlockOperationSnapshots(
  entries,
  workspace,
  { replayEvent, applyEntryMetadata, serializeWorkspace },
) {
  const rebuilt = [];
  for (const entry of entries) {
    const events = getBlockOperationEvents(entry);
    if (!events.length) return null;
    for (const event of events) {
      if (!replayEvent(workspace, event)) return null;
    }
    applyEntryMetadata?.(workspace, entry);
    rebuilt.push({
      ...entry,
      workspaceJson: serializeWorkspace(workspace, entry),
    });
  }
  return rebuilt;
}
