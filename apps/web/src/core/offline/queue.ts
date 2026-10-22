// Outbox for actions taken without reception. Modules register a handler per op type;
// the queue replays ops in order when the connection returns, and deletes each op (and its files) once sent.
import { offlineDb, type QueuedFile, type QueuedOp } from './db';

type Handler = (payload: unknown, files: QueuedFile[]) => Promise<void>;
const handlers = new Map<string, Handler>();
const listeners = new Set<() => void>();
let flushing: Promise<void> | null = null;

export function registerOpHandler(type: string, handler: Handler) {
  handlers.set(type, handler);
}

export function onQueueChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const notify = () => listeners.forEach((fn) => fn());

export async function enqueue(type: string, payload: unknown, files: File[] = []) {
  const db = await offlineDb();
  const fileIds: string[] = [];
  for (const f of files) {
    const id = crypto.randomUUID();
    await db.put('files', { id, name: f.name, type: f.type, blob: f });
    fileIds.push(id);
  }
  await db.put('queue', { id: crypto.randomUUID(), type, payload, fileIds, createdAt: new Date().toISOString() });
  notify();
}

export async function listQueue(): Promise<QueuedOp[]> {
  return (await offlineDb()).getAllFromIndex('queue', 'byCreated');
}

export async function removeOp(id: string) {
  const db = await offlineDb();
  const op = await db.get('queue', id);
  for (const fid of op?.fileIds ?? []) await db.delete('files', fid);
  await db.delete('queue', id);
  notify();
}

/** Sends every queued op in order. Stops at the first network failure; other errors are kept on the op. */
export function flushQueue(): Promise<void> {
  flushing ??= (async () => {
    try {
      const db = await offlineDb();
      for (const op of await listQueue()) {
        const handler = handlers.get(op.type);
        if (!handler) continue;
        const files = (await Promise.all(op.fileIds.map((id) => db.get('files', id)))).filter(Boolean) as QueuedFile[];
        try {
          await handler(op.payload, files);
          await removeOp(op.id);
        } catch (err) {
          if (!navigator.onLine || err instanceof TypeError) break; // still offline / fetch failed
          await db.put('queue', { ...op, lastError: err instanceof Error ? err.message : String(err) });
          notify();
        }
      }
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

export function startQueueAutoFlush() {
  window.addEventListener('online', () => void flushQueue());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) void flushQueue();
  });
  if (navigator.onLine) void flushQueue();
}
