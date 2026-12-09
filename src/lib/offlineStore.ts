import {
  buildOfflineSnapshotKey,
  type OfflineOperationalSnapshot,
  type QueuedInspectionEntry,
} from '../shared/offlineSync.ts';

const DB_NAME = 'fleetcore_offline_v1';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshots';
const OUTBOX_STORE = 'inspection_outbox';
const FALLBACK_SNAPSHOT_PREFIX = 'fleetcore:offline-snapshot:';
const FALLBACK_OUTBOX_KEY = 'fleetcore:offline-outbox';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = window.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
            db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'snapshotKey' });
          }
          if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
            db.createObjectStore(OUTBOX_STORE, { keyPath: 'localId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function readFallbackOutbox(): QueuedInspectionEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(FALLBACK_OUTBOX_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFallbackOutbox(entries: QueuedInspectionEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(FALLBACK_OUTBOX_KEY, JSON.stringify(entries));
  } catch {
    // Ignore quota errors
  }
}

export async function readOfflineSnapshot(
  userUid: string,
  organizationId: string
): Promise<OfflineOperationalSnapshot | null> {
  const key = buildOfflineSnapshotKey(userUid, organizationId);
  const db = await openOfflineDb();
  if (db) {
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
        const store = tx.objectStore(SNAPSHOT_STORE);
        const req = store.get(key);
        req.onsuccess = () => resolve((req.result as OfflineOperationalSnapshot | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(`${FALLBACK_SNAPSHOT_PREFIX}${key}`);
    return raw ? (JSON.parse(raw) as OfflineOperationalSnapshot) : null;
  } catch {
    return null;
  }
}

export async function writeOfflineSnapshot(snapshot: OfflineOperationalSnapshot): Promise<void> {
  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
        tx.objectStore(SNAPSHOT_STORE).put(snapshot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `${FALLBACK_SNAPSHOT_PREFIX}${snapshot.snapshotKey}`,
      JSON.stringify(snapshot)
    );
  } catch {
    // Ignore quota errors
  }
}

export async function listQueuedInspections(
  userUid: string,
  organizationId: string
): Promise<QueuedInspectionEntry[]> {
  const db = await openOfflineDb();
  let all: QueuedInspectionEntry[] = [];
  if (db) {
    all = await new Promise((resolve) => {
      try {
        const tx = db.transaction(OUTBOX_STORE, 'readonly');
        const req = tx.objectStore(OUTBOX_STORE).getAll();
        req.onsuccess = () => resolve((req.result as QueuedInspectionEntry[]) || []);
        req.onerror = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  } else {
    all = readFallbackOutbox();
  }
  return all
    .filter((entry) => entry.userUid === userUid && entry.organizationId === organizationId)
    .sort((a, b) => new Date(a.queuedAt).getTime() - new Date(b.queuedAt).getTime());
}

export async function putQueuedInspection(entry: QueuedInspectionEntry): Promise<void> {
  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(OUTBOX_STORE, 'readwrite');
        tx.objectStore(OUTBOX_STORE).put(entry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  const existing = readFallbackOutbox().filter((item) => item.localId !== entry.localId);
  existing.push(entry);
  writeFallbackOutbox(existing);
}

export async function deleteQueuedInspection(localId: string): Promise<void> {
  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(OUTBOX_STORE, 'readwrite');
        tx.objectStore(OUTBOX_STORE).delete(localId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  writeFallbackOutbox(readFallbackOutbox().filter((item) => item.localId !== localId));
}

export async function clearOfflineDataForUser(userUid: string): Promise<void> {
  const db = await openOfflineDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction([SNAPSHOT_STORE, OUTBOX_STORE], 'readwrite');
        const snapStore = tx.objectStore(SNAPSHOT_STORE);
        const snapReq = snapStore.getAll();
        snapReq.onsuccess = () => {
          const rows = (snapReq.result as OfflineOperationalSnapshot[]) || [];
          for (const row of rows) {
            if (row.userUid === userUid) snapStore.delete(row.snapshotKey);
          }
        };
        const outStore = tx.objectStore(OUTBOX_STORE);
        const outReq = outStore.getAll();
        outReq.onsuccess = () => {
          const items = (outReq.result as QueuedInspectionEntry[]) || [];
          for (const item of items) {
            if (item.userUid === userUid) outStore.delete(item.localId);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const prefix = `${FALLBACK_SNAPSHOT_PREFIX}${userUid}::`;
      for (let i = window.localStorage.length - 1; i >= 0; i--) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(prefix)) {
          window.localStorage.removeItem(k);
        }
      }
      writeFallbackOutbox(readFallbackOutbox().filter((item) => item.userUid !== userUid));
    } catch {
      // Ignore storage errors
    }
  }
}
