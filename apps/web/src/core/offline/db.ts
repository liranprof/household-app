// The only data kept on the device: pending ops, their photos (until uploaded), and the open shopping list.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export interface QueuedOp {
  id: string;
  type: string;
  payload: unknown;
  /** ids in the `files` store that belong to this op; deleted once uploaded */
  fileIds: string[];
  createdAt: string;
  lastError?: string;
}

export interface QueuedFile {
  id: string;
  name: string;
  type: string;
  blob: Blob;
}

interface OfflineSchema extends DBSchema {
  queue: { key: string; value: QueuedOp; indexes: { byCreated: string } };
  files: { key: string; value: QueuedFile };
  snapshots: { key: string; value: { key: string; data: unknown; savedAt: string } };
}

let dbPromise: Promise<IDBPDatabase<OfflineSchema>> | null = null;

export function offlineDb() {
  dbPromise ??= openDB<OfflineSchema>('household-offline', 1, {
    upgrade(db) {
      db.createObjectStore('queue', { keyPath: 'id' }).createIndex('byCreated', 'createdAt');
      db.createObjectStore('files', { keyPath: 'id' });
      db.createObjectStore('snapshots', { keyPath: 'key' });
    },
  });
  return dbPromise;
}

export async function saveSnapshot(key: string, data: unknown) {
  await (await offlineDb()).put('snapshots', { key, data, savedAt: new Date().toISOString() });
}

export async function readSnapshot<T>(key: string): Promise<T | null> {
  return ((await (await offlineDb()).get('snapshots', key))?.data as T) ?? null;
}

export async function clearOfflineData() {
  const db = await offlineDb();
  await Promise.all([db.clear('queue'), db.clear('files'), db.clear('snapshots')]);
}
