import assert from "node:assert/strict";
import test from "node:test";

import {
  BLOCK_SNAPSHOT_EVENT_TYPE,
  acknowledgeHeadBlockOperation,
  classifyBlockOperationSnapshot,
  clearBlockOperationAttempt,
  createBlockOperationEntry,
  createBlockOperationPayload,
  ensureBlockOperationAttempt,
  getBlockOperationEvents,
  rebuildBlockOperationSnapshots,
  replayBlockEventTransaction,
  serializeBlockEventTransaction,
  updateBlockConflictLocalWorkspace,
} from "./spikeBlockCollaboration.js";

test("serializes every event in a local Blockly transaction in order", () => {
  const events = [
    { type: "create", blockId: "child" },
    { type: "move", blockId: "child", newParentId: "parent" },
    { type: "change", blockId: "child", name: "FIELD", newValue: "10" },
  ];

  assert.deepEqual(
    serializeBlockEventTransaction(events, (event) => ({ ...event })),
    events,
  );
});

test("builds one outbox entry containing the complete ordered transaction", () => {
  const events = [{ type: "create" }, { type: "move" }, { type: "change" }];

  assert.deepEqual(
    createBlockOperationEntry({
      opId: "op-1",
      events,
      workspaceJson: "{}",
      serializeEvent: (event) => event,
    }),
    {
      opId: "op-1",
      events,
      legacyCompatible: false,
      workspaceJson: "{}",
      attemptPayload: null,
    },
  );
});

test("creates a wire payload with ordered events and a legacy fallback", () => {
  const entry = {
    opId: "op-1",
    events: [{ type: "create" }, { type: "move" }, { type: "change" }],
    legacyCompatible: false,
    workspaceJson: "{}",
  };

  assert.deepEqual(
    createBlockOperationPayload({ projectId: 1, documentId: 2, revision: 3, entry }),
    {
      projectId: 1,
      documentId: 2,
      baseRev: 3,
      opId: "op-1",
      events: entry.events,
      event: {},
      workspaceJson: "{}",
    },
  );
});

test("adds durable document identity when the server supplies it", () => {
  const entry = {
    opId: "op-durable",
    events: [{ type: "create" }],
    legacyCompatible: true,
    workspaceJson: "{}",
  };

  assert.deepEqual(
    createBlockOperationPayload({
      projectId: 1,
      documentId: 2,
      revision: 3,
      epoch: "epoch-1",
      workspaceHash: "hash-1",
      entry,
    }),
    {
      projectId: 1,
      documentId: 2,
      baseRev: 3,
      epoch: "epoch-1",
      baseHash: "hash-1",
      opId: "op-durable",
      events: entry.events,
      event: entry.events[0],
      workspaceJson: "{}",
    },
  );
});

test("reuses the complete immutable first-attempt payload for exact retries", () => {
  const entry = {
    opId: "op-retry",
    events: [{ type: "create" }],
    legacyCompatible: true,
    workspaceJson: "original",
    attemptPayload: null,
  };

  const firstAttempt = ensureBlockOperationAttempt(entry, {
    projectId: 1,
    documentId: 2,
    revision: 3,
    epoch: "epoch-original",
    workspaceHash: "hash-original",
  });
  entry.events = [{ type: "change" }];
  entry.workspaceJson = "rebuilt";
  const retry = ensureBlockOperationAttempt(entry, {
    projectId: 1,
    documentId: 2,
    revision: 9,
    epoch: "epoch-current",
    workspaceHash: "hash-current",
  });

  assert.equal(retry, firstAttempt);
  assert.deepEqual(retry, {
    projectId: 1,
    documentId: 2,
    baseRev: 3,
    epoch: "epoch-original",
    baseHash: "hash-original",
    opId: "op-retry",
    events: [{ type: "create" }],
    event: { type: "create" },
    workspaceJson: "original",
  });
});

test("captures queued operation identity lazily when it reaches the head", () => {
  const first = createBlockOperationEntry({
    opId: "op-a",
    events: [{ type: "create" }],
    workspaceJson: "a",
    serializeEvent: (event) => event,
  });
  const second = createBlockOperationEntry({
    opId: "op-b",
    events: [{ type: "change" }],
    workspaceJson: "b",
    serializeEvent: (event) => event,
  });

  ensureBlockOperationAttempt(first, {
    projectId: 1,
    documentId: 2,
    revision: 3,
    epoch: "epoch-1",
    workspaceHash: "hash-3",
  });
  assert.equal(second.attemptPayload, null);
  const secondAttempt = ensureBlockOperationAttempt(second, {
    projectId: 1,
    documentId: 2,
    revision: 4,
    epoch: "epoch-1",
    workspaceHash: "hash-4",
  });
  assert.equal(secondAttempt.baseRev, 4);
  assert.equal(secondAttempt.baseHash, "hash-4");
});

test("clears a rejected attempt before retrying against a new base", () => {
  const entry = createBlockOperationEntry({
    opId: "op-reject",
    events: [{ type: "change" }],
    workspaceJson: "next",
    serializeEvent: (event) => event,
  });
  ensureBlockOperationAttempt(entry, {
    projectId: 1,
    documentId: 2,
    revision: 3,
    epoch: "epoch-1",
    workspaceHash: "hash-3",
  });

  clearBlockOperationAttempt(entry);
  const retry = ensureBlockOperationAttempt(entry, {
    projectId: 1,
    documentId: 2,
    revision: 5,
    epoch: "epoch-1",
    workspaceHash: "hash-5",
  });
  assert.equal(retry.baseRev, 5);
  assert.equal(retry.baseHash, "hash-5");
});

test("acknowledges only the FIFO head and exposes the next operation", () => {
  const outbox = [{ opId: "op-a" }, { opId: "op-b" }];

  assert.deepEqual(acknowledgeHeadBlockOperation(outbox, "op-b"), {
    acknowledged: false,
    entry: null,
    next: outbox[0],
  });
  assert.deepEqual(acknowledgeHeadBlockOperation(outbox, "op-a"), {
    acknowledged: true,
    entry: { opId: "op-a" },
    next: { opId: "op-b" },
  });
  assert.deepEqual(outbox, [{ opId: "op-b" }]);
  assert.equal(acknowledgeHeadBlockOperation(outbox, "op-a").acknowledged, false);
});

test("keeps single-event operations meaningful for legacy servers", () => {
  const entry = createBlockOperationEntry({
    opId: "op-single",
    events: [{ type: "create", blockId: "block-1" }],
    workspaceJson: "{}",
    serializeEvent: (event) => event,
  });

  const payload = createBlockOperationPayload({
    projectId: 1,
    documentId: 2,
    revision: 0,
    entry,
  });
  assert.equal(entry.legacyCompatible, true);
  assert.deepEqual(payload.event, { type: "create", blockId: "block-1" });
});

test("represents snapshot-only workspace updates as explicit transactions", () => {
  const entry = createBlockOperationEntry({
    opId: "op-snapshot",
    events: [{}],
    workspaceJson: "{}",
    serializeEvent: () => ({}),
  });

  assert.deepEqual(entry.events, [{ type: BLOCK_SNAPSHOT_EVENT_TYPE }]);
  assert.equal(entry.legacyCompatible, true);
});

test("reads ordered transactions and accepts legacy single-event operations", () => {
  const events = [{ type: "create" }, { type: "move" }];

  assert.deepEqual(getBlockOperationEvents({ events }), events);
  assert.deepEqual(getBlockOperationEvents({ event: { type: "change" } }), [{ type: "change" }]);
  assert.deepEqual(getBlockOperationEvents({ events: [] }), []);
});

test("replays all transaction events even when one replay reports failure", () => {
  const replayed = [];
  const success = replayBlockEventTransaction(
    {},
    [{ type: "create" }, { type: "move" }, { type: "change" }],
    (_workspace, event) => {
      replayed.push(event.type);
      return event.type !== "move";
    },
  );

  assert.equal(success, false);
  assert.deepEqual(replayed, ["create", "move", "change"]);
});

test("rebuilds queued snapshots after each ordered operation", () => {
  const workspace = { applied: [] };
  const entries = [
    { opId: "op-a", events: [{ type: "create" }], workspaceJson: "stale-a" },
    { opId: "op-b", events: [{ type: "change" }], workspaceJson: "stale-b" },
  ];

  const rebuilt = rebuildBlockOperationSnapshots(entries, workspace, {
    replayEvent: (target, event) => {
      target.applied.push(event.type);
      return true;
    },
    serializeWorkspace: (target) => JSON.stringify(target.applied),
  });

  assert.deepEqual(
    rebuilt.map((entry) => entry.workspaceJson),
    ['["create"]', '["create","change"]'],
  );
  assert.deepEqual(entries.map((entry) => entry.workspaceJson), ["stale-a", "stale-b"]);
});

test("classifies snapshots before rebasing an ambiguous in-flight operation", () => {
  const pending = {
    opId: "op-a",
    attemptPayload: { opId: "op-a", baseRev: 3 },
  };

  assert.equal(classifyBlockOperationSnapshot(pending, undefined), "retry");
  assert.equal(classifyBlockOperationSnapshot(pending, "op-b"), "retry");
  assert.equal(classifyBlockOperationSnapshot(pending, "op-a"), "reject");
  assert.equal(
    classifyBlockOperationSnapshot({ opId: "op-a", attemptPayload: null }, "op-a"),
    "apply",
  );
});

test("snapshot rebuilding preserves an immutable in-flight attempt", () => {
  const entry = {
    opId: "op-a",
    events: [{ type: "create" }],
    legacyCompatible: true,
    workspaceJson: "stale-a",
    attemptPayload: {
      projectId: 1,
      documentId: 2,
      baseRev: 3,
      epoch: "epoch-1",
      baseHash: "hash-3",
      opId: "op-a",
      events: [{ type: "create" }],
      event: { type: "create" },
      workspaceJson: "stale-a",
    },
  };

  const [rebuilt] = rebuildBlockOperationSnapshots([entry], { applied: [] }, {
    replayEvent: (workspace, event) => {
      workspace.applied.push(event.type);
      return true;
    },
    serializeWorkspace: (workspace) => JSON.stringify(workspace.applied),
  });

  assert.equal(rebuilt.workspaceJson, '["create"]');
  assert.equal(rebuilt.attemptPayload, entry.attemptPayload);
  assert.equal(rebuilt.attemptPayload.workspaceJson, "stale-a");
});

test("keeps the downloadable conflict branch current after later local edits", () => {
  const conflict = {
    canonicalWorkspaceJson: "shared",
    localWorkspaceJson: "local-at-conflict",
    metadata: { rev: 4 },
  };

  const updated = updateBlockConflictLocalWorkspace(
    conflict,
    "local-after-conflict",
  );

  assert.equal(updated.localWorkspaceJson, "local-after-conflict");
  assert.equal(updated.canonicalWorkspaceJson, "shared");
  assert.deepEqual(updated.metadata, { rev: 4 });
  assert.equal(conflict.localWorkspaceJson, "local-at-conflict");
});


test("aborts queued snapshot rebuilding without changing source entries", () => {
  const entries = [
    { opId: "op-a", events: [{ type: "create" }], workspaceJson: "original-a" },
    { opId: "op-b", events: [{ type: "change" }], workspaceJson: "original-b" },
  ];

  const rebuilt = rebuildBlockOperationSnapshots(entries, { applied: [] }, {
    replayEvent: (workspace, event) => {
      workspace.applied.push(event.type);
      return event.type !== "change";
    },
    serializeWorkspace: (workspace) => JSON.stringify(workspace.applied),
  });

  assert.equal(rebuilt, null);
  assert.deepEqual(entries.map((entry) => entry.workspaceJson), ["original-a", "original-b"]);
});
