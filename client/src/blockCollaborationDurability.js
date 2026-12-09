export const BLOCK_COLLABORATION_PROTOCOL_VERSION = 1;
export const MAX_DEFERRED_BLOCK_UPDATES = 64;

const CLIENT_ID_KEY = "pycollab:block-client-id";
const TAB_ID_KEY = "pycollab:block-tab-id";
const TAB_COUNTER_KEY = "pycollab:block-op-counter";
const DATABASE_NAME = "pycollab-block-collaboration";
const DATABASE_VERSION = 1;
const OUTBOX_STORE = "outboxes";

function randomToken(byteLength = 12) {
  const bytes = new Uint8Array(byteLength);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`.slice(
    0,
    byteLength * 2,
  );
}

function readOrCreateStorageId(storage, key) {
  try {
    const current = storage?.getItem(key);
    if (typeof current === "string" && current) return current;
    const created = randomToken();
    storage?.setItem(key, created);
    return created;
  } catch {
    return randomToken();
  }
}

export function createBlockClientIdentity({
  localStorage = globalThis.localStorage,
  sessionStorage = globalThis.sessionStorage,
} = {}) {
  const clientId = readOrCreateStorageId(localStorage, CLIENT_ID_KEY);
  const tabId = readOrCreateStorageId(sessionStorage, TAB_ID_KEY);

  return {
    clientId,
    tabId,
    nextOperationId() {
      let counter = 0;
      try {
        counter = Number.parseInt(sessionStorage?.getItem(TAB_COUNTER_KEY) || "0", 10);
      } catch {
        counter = 0;
      }
      counter = Number.isSafeInteger(counter) && counter >= 0 ? counter + 1 : 1;
      try {
        sessionStorage?.setItem(TAB_COUNTER_KEY, String(counter));
      } catch {
        // The identity and random suffix still make this unique when storage is unavailable.
      }
      return `${clientId}:${tabId}:${counter.toString(36)}:${randomToken(6)}`;
    },
  };
}

export function getBlockProtocolCompatibility(serverVersion) {
  if (serverVersion == null || serverVersion === "") {
    return { compatible: true, negotiatedVersion: BLOCK_COLLABORATION_PROTOCOL_VERSION };
  }
  const parsed = Number(serverVersion);
  if (!Number.isInteger(parsed) || parsed !== BLOCK_COLLABORATION_PROTOCOL_VERSION) {
    return { compatible: false, negotiatedVersion: null };
  }
  return { compatible: true, negotiatedVersion: parsed };
}

export function addBlockProtocolIdentity(payload, identity) {
  return {
    ...payload,
    protocolVersion: BLOCK_COLLABORATION_PROTOCOL_VERSION,
    clientId: identity.clientId,
    tabId: identity.tabId,
  };
}

export function enqueueBoundedBlockUpdate(
  queue,
  apply,
  { limit = MAX_DEFERRED_BLOCK_UPDATES, applyFreshSnapshot } = {},
) {
  if (!Array.isArray(queue) || typeof apply !== "function") {
    throw new TypeError("A queue and apply callback are required");
  }
  const boundedLimit = Number.isInteger(limit) && limit > 0 ? limit : MAX_DEFERRED_BLOCK_UPDATES;
  if (queue.some((entry) => entry?.requiresFreshSnapshot)) {
    return { queued: false, overflowed: true };
  }
  if (queue.length >= boundedLimit) {
    queue.splice(0, queue.length, {
      apply: typeof applyFreshSnapshot === "function" ? applyFreshSnapshot : () => {},
      requiresFreshSnapshot: true,
    });
    return { queued: false, overflowed: true };
  }
  queue.push({ apply, requiresFreshSnapshot: false });
  return { queued: true, overflowed: false };
}

function cloneOutboxEntries(entries) {
  if (!Array.isArray(entries)) return [];
  try {
    return structuredClone(entries);
  } catch {
    return JSON.parse(JSON.stringify(entries));
  }
}

function openOutboxDatabase(indexedDB) {
  if (!indexedDB?.open) return Promise.resolve(null);
  return new Promise((resolve) => {
    let request;
    try {
      request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(OUTBOX_STORE)) {
        request.result.createObjectStore(OUTBOX_STORE, { keyPath: "documentKey" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

function runOutboxRequest(database, mode, operation) {
  if (!database) return Promise.resolve({ ok: false, result: null });
  return new Promise((resolve) => {
    let settled = false;
    let requestResult = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    let transaction;
    try {
      transaction = database.transaction(OUTBOX_STORE, mode);
      const request = operation(transaction.objectStore(OUTBOX_STORE));
      request.onsuccess = () => {
        requestResult = request.result ?? null;
      };
      request.onerror = () => finish({ ok: false, result: null });
      transaction.oncomplete = () => finish({ ok: true, result: requestResult });
      transaction.onerror = () => finish({ ok: false, result: null });
      transaction.onabort = () => finish({ ok: false, result: null });
    } catch {
      finish({ ok: false, result: null });
    }
  });
}

export function createBlockOutboxStore({ indexedDB = globalThis.indexedDB } = {}) {
  const databasePromise = openOutboxDatabase(indexedDB);
  let writes = Promise.resolve();

  const serializeWrite = (write) => {
    writes = writes.then(write, write);
    return writes;
  };

  return {
    async load(documentKey) {
      await writes;
      const database = await databasePromise;
      const { ok, result: record } = await runOutboxRequest(
        database,
        "readonly",
        (store) => store.get(documentKey),
      );
      if (!ok) return { epoch: null, entries: [] };
      return record
        ? {
            epoch: typeof record.epoch === "string" ? record.epoch : null,
            entries: cloneOutboxEntries(record.entries),
          }
        : { epoch: null, entries: [] };
    },
    replace(documentKey, epoch, entries) {
      const snapshot = cloneOutboxEntries(entries);
      return serializeWrite(async () => {
        const database = await databasePromise;
        if (!database) return false;
        let result;
        if (!snapshot.length) {
          result = await runOutboxRequest(database, "readwrite", (store) =>
            store.delete(documentKey),
          );
        } else {
          result = await runOutboxRequest(database, "readwrite", (store) =>
            store.put({ documentKey, epoch: epoch || null, entries: snapshot }),
          );
        }
        return result.ok;
      });
    },
    close() {
      void databasePromise.then((database) => database?.close?.());
    },
  };
}

export function blockOutboxDocumentKey(projectId, documentId) {
  return `${String(projectId || "unknown")}:${String(documentId || "unknown")}`;
}
