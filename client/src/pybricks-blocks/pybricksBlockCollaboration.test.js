import assert from "node:assert/strict";
import test from "node:test";

import {
  acknowledgePybricksBlockOperation,
  classifyPybricksBlockOperationSnapshot,
  createPybricksBlockOperation,
  enqueuePybricksBlockOperation,
  ensurePybricksBlockOperationAttempt,
} from "./pybricksBlockCollaboration.js";

test("Pybricks retries reuse the complete first-attempt payload", () => {
  const operation = createPybricksBlockOperation({
    opId: "op-a",
    workspaceJson: "original",
  });
  const firstAttempt = ensurePybricksBlockOperationAttempt(operation, {
    projectId: 1,
    documentId: 2,
    revision: 3,
    epoch: "epoch-1",
    workspaceHash: "hash-3",
  });

  operation.workspaceJson = "newer-local-snapshot";
  const retry = ensurePybricksBlockOperationAttempt(operation, {
    projectId: 1,
    documentId: 2,
    revision: 8,
    epoch: "epoch-2",
    workspaceHash: "hash-8",
  });

  assert.equal(retry, firstAttempt);
  assert.deepEqual(retry, {
    projectId: 1,
    documentId: 2,
    baseRev: 3,
    epoch: "epoch-1",
    baseHash: "hash-3",
    opId: "op-a",
    event: {},
    workspaceJson: "original",
  });
});

test("Pybricks classifies snapshots before resolving an ambiguous retry", () => {
  const pending = createPybricksBlockOperation({ opId: "op-a", workspaceJson: "a" });
  pending.attemptPayload = { opId: "op-a", baseRev: 3 };

  assert.equal(classifyPybricksBlockOperationSnapshot(pending, undefined), "retry");
  assert.equal(classifyPybricksBlockOperationSnapshot(pending, "op-b"), "retry");
  assert.equal(classifyPybricksBlockOperationSnapshot(pending, "op-a"), "reject");
  pending.attemptPayload = null;
  assert.equal(classifyPybricksBlockOperationSnapshot(pending, "op-a"), "apply");
});

test("Pybricks queues disconnected edits before transport attempts", () => {
  const state = {
    pending: null,
    buffer: null,
    inFlight: false,
    syncing: true,
  };
  const first = createPybricksBlockOperation({
    opId: "offline-a",
    workspaceJson: "offline workspace a",
  });
  const second = createPybricksBlockOperation({
    opId: "offline-b",
    workspaceJson: "offline workspace b",
  });

  assert.equal(enqueuePybricksBlockOperation(state, first), "pending");
  assert.equal(state.pending, first);
  assert.equal(state.pending.attemptPayload, null);
  assert.equal(enqueuePybricksBlockOperation(state, second), "buffered");
  assert.equal(state.pending, first);
  assert.equal(state.buffer, second);
  assert.equal(state.inFlight, false);

  ensurePybricksBlockOperationAttempt(state.pending, {
    projectId: 1,
    documentId: 2,
    revision: 7,
    epoch: "epoch-1",
    workspaceHash: "hash-7",
  });
  assert.equal(state.pending.attemptPayload.baseRev, 7);

  state.inFlight = true;
  assert.equal(acknowledgePybricksBlockOperation(state, "offline-a"), true);
  assert.equal(state.pending, second);
  assert.equal(state.pending.workspaceJson, "offline workspace b");
  assert.equal(state.pending.attemptPayload, null);
});


test("Pybricks buffer promotion preserves the next operation", () => {
  const pending = createPybricksBlockOperation({ opId: "op-a", workspaceJson: "a" });
  const buffer = createPybricksBlockOperation({ opId: "op-b", workspaceJson: "b" });
  const state = { pending, buffer, inFlight: true };

  assert.equal(acknowledgePybricksBlockOperation(state, "op-a"), true);
  assert.equal(state.pending, buffer);
  assert.equal(state.buffer, null);
  assert.equal(state.inFlight, false);
  assert.equal(state.pending.attemptPayload, null);
});

test("Pybricks ignores duplicate and out-of-order acknowledgements", () => {
  const pending = createPybricksBlockOperation({ opId: "op-a", workspaceJson: "a" });
  const state = { pending, buffer: null, inFlight: true };

  assert.equal(acknowledgePybricksBlockOperation(state, "op-b"), false);
  assert.equal(state.pending, pending);
  assert.equal(state.inFlight, true);

  assert.equal(acknowledgePybricksBlockOperation(state, "op-a"), true);
  assert.equal(acknowledgePybricksBlockOperation(state, "op-a"), false);
});
