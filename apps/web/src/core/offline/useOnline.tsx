import { useEffect, useState, useSyncExternalStore } from 'react';
import { listQueue, onQueueChange } from './queue';
import type { QueuedOp } from './db';

function subscribe(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
}

export function usePendingOps(): QueuedOp[] {
  const [ops, setOps] = useState<QueuedOp[]>([]);
  useEffect(() => {
    const load = () => void listQueue().then(setOps);
    load();
    const off = onQueueChange(load);
    return () => {
      off();
    };
  }, []);
  return ops;
}

/** Message shown on screens that need a connection. */
export function RequiresConnection() {
  return <div className="empty">דורש חיבור</div>;
}
