/**
 * IndexedDB persistence for the editor's offline draft.
 *
 * The store is intentionally small: one record per estimate, keyed by the
 * estimate id. Every read/write is best-effort — a browser with IndexedDB
 * disabled (private mode, storage pressure, an old engine) must still run the
 * editor, just without the offline copy. Nothing here touches the network.
 */
import type { DraftRecord } from "./draft";

const DATABASE_NAME = "smeta-offline";
const DATABASE_VERSION = 1;
const STORE_NAME = "drafts";

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (database: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      resolve(database);
    };

    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.addEventListener("upgradeneeded", () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: "estimateId" });
      }
    });
    request.addEventListener("success", () => finish(request.result));
    request.addEventListener("error", () => finish(null));
    request.addEventListener("blocked", () => finish(null));
  });
}

/** Read one estimate's draft, or null when there is none. */
export async function readDraft(
  estimateId: string,
): Promise<DraftRecord | null> {
  const database = await openDatabase();

  if (!database) return null;

  return new Promise((resolve) => {
    try {
      const request = database
        .transaction(STORE_NAME, "readonly")
        .objectStore(STORE_NAME)
        .get(estimateId);

      request.addEventListener("success", () => {
        const value = request.result as DraftRecord | undefined;
        resolve(value && value.estimateId === estimateId ? value : null);
        database.close();
      });
      request.addEventListener("error", () => {
        resolve(null);
        database.close();
      });
    } catch {
      resolve(null);
      database.close();
    }
  });
}

/** Write the whole draft record. An empty record is deleted instead. */
export async function writeDraft(draft: DraftRecord): Promise<void> {
  if (Object.keys(draft.blocks).length === 0) {
    return deleteDraft(draft.estimateId);
  }

  const database = await openDatabase();

  if (!database) return;

  await new Promise<void>((resolve) => {
    try {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).put(draft);
      transaction.addEventListener("complete", () => {
        resolve();
        database.close();
      });
      transaction.addEventListener("error", () => {
        resolve();
        database.close();
      });
      transaction.addEventListener("abort", () => {
        resolve();
        database.close();
      });
    } catch {
      resolve();
      database.close();
    }
  });
}

/** Remove one estimate's draft. */
export async function deleteDraft(estimateId: string): Promise<void> {
  const database = await openDatabase();

  if (!database) return;

  await new Promise<void>((resolve) => {
    try {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      transaction.objectStore(STORE_NAME).delete(estimateId);
      transaction.addEventListener("complete", () => {
        resolve();
        database.close();
      });
      transaction.addEventListener("error", () => {
        resolve();
        database.close();
      });
      transaction.addEventListener("abort", () => {
        resolve();
        database.close();
      });
    } catch {
      resolve();
      database.close();
    }
  });
}

export function emptyDraft(estimateId: string): DraftRecord {
  return { estimateId, blocks: {}, updatedAt: Date.now() };
}
