import assert from "node:assert/strict";
import test from "node:test";

import {
  BLOCK_COLLABORATION_PROTOCOL_VERSION,
  MAX_DEFERRED_BLOCK_UPDATES,
  addBlockProtocolIdentity,
  blockOutboxDocumentKey,
  createBlockClientIdentity,
  createBlockOutboxStore,
  enqueueBoundedBlockUpdate,
  getBlockProtocolCompatibility,
} from "./blockCollaborationDurability.js";

function createStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
  };
}

function createFakeIndexedDB({ openOutcome = "success", holdWrites = false } = {}) {
  const records = new Map();
  const operations = [];
  const pendingWrites = [];
  const failures = [];
  let closed = false;
  const objectStoreNames = new Set();

  const database = {
    objectStoreNames: { contains: (name) => objectStoreNames.has(name) },
    createObjectStore(name) {
      objectStoreNames.add(name);
    },
    transaction(_storeName, mode) {
      const transaction = {
        objectStore() {
          const request = (type, value) => {
            const result = {};
            const documentKey = type === "put" ? value.documentKey : value;
            operations.push({ type, documentKey });
            const complete = () => {
              if (failures[0] === type) {
                failures.shift();
                result.onerror?.(new Error(`${type} failed`));
                return;
              }
              if (type === "get") {
                const record = records.get(documentKey);
                result.result = record == null ? undefined : structuredClone(record);
              } else if (type === "put") {
                records.set(documentKey, structuredClone(value));
                result.result = documentKey;
              } else {
                records.delete(documentKey);
              }
              result.onsuccess?.();
              queueMicrotask(() => transaction.oncomplete?.());
            };
            if (holdWrites && mode === "readwrite") pendingWrites.push(complete);
            else queueMicrotask(complete);
            return result;
          };
          return {
            get: (documentKey) => request("get", documentKey),
            put: (record) => request("put", record),
            delete: (documentKey) => request("delete", documentKey),
          };
        },
      };
      return transaction;
    },
    close() {
      closed = true;
    },
  };

  return {
    open() {
      if (openOutcome === "throw") throw new Error("open failed");
      const request = {};
      queueMicrotask(() => {
        if (openOutcome === "error") request.onerror?.(new Error("open failed"));
        else if (openOutcome === "blocked") request.onblocked?.();
        else {
          request.result = database;
          request.onupgradeneeded?.();
          request.onsuccess?.();
        }
      });
      return request;
    },
    failNext(type) {
      failures.push(type);
    },
    releaseNextWrite() {
      const complete = pendingWrites.shift();
      assert.ok(complete, "expected a pending IndexedDB write");
      complete();
    },
    records,
    operations,
    pendingWrites,
    get closed() {
      return closed;
    },
  };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

test("block collaboration keeps a browser identity and isolates tab identities", () => {
  const localStorage = createStorage();
  const firstTabStorage = createStorage();
  const secondTabStorage = createStorage();
  const first = createBlockClientIdentity({ localStorage, sessionStorage: firstTabStorage });
  const reloaded = createBlockClientIdentity({ localStorage, sessionStorage: firstTabStorage });
  const secondTab = createBlockClientIdentity({ localStorage, sessionStorage: secondTabStorage });

  assert.equal(reloaded.clientId, first.clientId);
  assert.equal(reloaded.tabId, first.tabId);
  assert.equal(secondTab.clientId, first.clientId);
  assert.notEqual(secondTab.tabId, first.tabId);
  assert.notEqual(first.nextOperationId(), reloaded.nextOperationId());
});

test("wire identity includes the negotiated protocol, client, and tab", () => {
  assert.deepEqual(
    addBlockProtocolIdentity({ opId: "op-1" }, { clientId: "client", tabId: "tab" }),
    {
      opId: "op-1",
      protocolVersion: BLOCK_COLLABORATION_PROTOCOL_VERSION,
      clientId: "client",
      tabId: "tab",
    },
  );
});

test("protocol negotiation accepts only the implemented collaboration version", () => {
  assert.equal(getBlockProtocolCompatibility(undefined).compatible, true);
  assert.equal(getBlockProtocolCompatibility(1).compatible, true);
  assert.equal(getBlockProtocolCompatibility("1").compatible, true);
  assert.equal(getBlockProtocolCompatibility(2).compatible, false);
  assert.equal(getBlockProtocolCompatibility("invalid").compatible, false);
});

test("drag-time updates stay bounded and collapse to one fresh-sync request", () => {
  const queue = [];
  let applied = 0;
  let syncRequests = 0;

  assert.equal(
    enqueueBoundedBlockUpdate(queue, () => { applied += 1; }, { limit: 2 }).queued,
    true,
  );
  enqueueBoundedBlockUpdate(queue, () => { applied += 1; }, { limit: 2 });
  const overflow = enqueueBoundedBlockUpdate(queue, () => { applied += 1; }, {
    limit: 2,
    applyFreshSnapshot: () => { syncRequests += 1; },
  });
  enqueueBoundedBlockUpdate(queue, () => { applied += 1; }, {
    limit: 2,
    applyFreshSnapshot: () => { syncRequests += 1; },
  });

  assert.deepEqual(overflow, { queued: false, overflowed: true });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].requiresFreshSnapshot, true);
  queue.splice(0).forEach((entry) => entry.apply());
  assert.equal(applied, 0);
  assert.equal(syncRequests, 1);
});

test("bounded updates reject invalid inputs and preserve an existing fresh-sync sentinel", () => {
  assert.throws(() => enqueueBoundedBlockUpdate(null, () => {}), TypeError);
  assert.throws(() => enqueueBoundedBlockUpdate([], null), TypeError);

  const sentinel = { apply: () => {}, requiresFreshSnapshot: true };
  const queue = [sentinel];
  assert.deepEqual(enqueueBoundedBlockUpdate(queue, () => {}, { limit: 1 }), {
    queued: false,
    overflowed: true,
  });
  assert.deepEqual(queue, [sentinel]);
});

test("invalid queue limits use the default bound and overflow only once it is full", () => {
  const queue = [];
  for (let index = 0; index < MAX_DEFERRED_BLOCK_UPDATES; index += 1) {
    assert.equal(enqueueBoundedBlockUpdate(queue, () => {}, { limit: 0 }).queued, true);
  }
  assert.equal(queue.length, MAX_DEFERRED_BLOCK_UPDATES);
  assert.deepEqual(enqueueBoundedBlockUpdate(queue, () => {}, { limit: 0 }), {
    queued: false,
    overflowed: true,
  });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].requiresFreshSnapshot, true);
  assert.doesNotThrow(() => queue[0].apply());
});

test("outbox writes are serialized and snapshot their inputs", async () => {
  const indexedDB = createFakeIndexedDB({ holdWrites: true });
  const outbox = createBlockOutboxStore({ indexedDB });
  const firstEntries = [{ opId: "first", mutation: { x: 1 } }];

  const firstWrite = outbox.replace("project:document", "epoch-1", firstEntries);
  firstEntries[0].mutation.x = 99;
  const secondWrite = outbox.replace("project:document", "epoch-2", [{ opId: "second" }]);
  await flushMicrotasks();

  assert.deepEqual(indexedDB.operations, [{ type: "put", documentKey: "project:document" }]);
  assert.equal(indexedDB.pendingWrites.length, 1);
  indexedDB.releaseNextWrite();
  assert.equal(await firstWrite, true);
  await flushMicrotasks();
  assert.deepEqual(indexedDB.operations, [
    { type: "put", documentKey: "project:document" },
    { type: "put", documentKey: "project:document" },
  ]);

  indexedDB.releaseNextWrite();
  assert.equal(await secondWrite, true);
  assert.deepEqual(await outbox.load("project:document"), {
    epoch: "epoch-2",
    entries: [{ opId: "second" }],
  });
});

test("outbox loads return detached values and empty replacements delete the record", async () => {
  const indexedDB = createFakeIndexedDB();
  const outbox = createBlockOutboxStore({ indexedDB });
  await outbox.replace("project:document", "epoch", [{ opId: "one", nested: { value: 1 } }]);

  const loaded = await outbox.load("project:document");
  loaded.entries[0].nested.value = 2;
  assert.equal((await outbox.load("project:document")).entries[0].nested.value, 1);

  assert.equal(await outbox.replace("project:document", "epoch", []), true);
  assert.deepEqual(await outbox.load("project:document"), { epoch: null, entries: [] });
});

test("outbox storage failures degrade safely and do not poison later writes", async () => {
  for (const openOutcome of ["throw", "error", "blocked"]) {
    const indexedDB = createFakeIndexedDB({ openOutcome });
    const outbox = createBlockOutboxStore({ indexedDB });
    assert.equal(await outbox.replace("project:document", "epoch", [{ opId: "one" }]), false);
    assert.deepEqual(await outbox.load("project:document"), { epoch: null, entries: [] });
    outbox.close();
  }

  const indexedDB = createFakeIndexedDB();
  const outbox = createBlockOutboxStore({ indexedDB });
  indexedDB.failNext("put");
  assert.equal(
    await outbox.replace("project:document", "epoch-1", [{ opId: "failed" }]),
    false,
  );
  assert.equal(
    await outbox.replace("project:document", "epoch-2", [{ opId: "saved" }]),
    true,
  );
  assert.deepEqual(await outbox.load("project:document"), {
    epoch: "epoch-2",
    entries: [{ opId: "saved" }],
  });

  indexedDB.failNext("get");
  assert.deepEqual(await outbox.load("project:document"), { epoch: null, entries: [] });
  outbox.close();
  await flushMicrotasks();
  assert.equal(indexedDB.closed, true);
});

test("durable outboxes are scoped to a project and document", () => {
  assert.equal(blockOutboxDocumentKey(7, 11), "7:11");
  assert.notEqual(blockOutboxDocumentKey(7, 11), blockOutboxDocumentKey(8, 11));
});
