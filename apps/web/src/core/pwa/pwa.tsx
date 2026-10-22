import { useEffect, useState } from 'react';
import { Workbox } from 'workbox-window';

let wb: Workbox | null = null;
const waitingListeners = new Set<() => void>();
let waiting = false;

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  wb = new Workbox(import.meta.env.DEV ? '/dev-sw.js?dev-sw' : '/sw.js', {
    type: import.meta.env.DEV ? 'module' : 'classic',
  });
  wb.addEventListener('waiting', () => {
    waiting = true;
    waitingListeners.forEach((fn) => fn());
  });
  wb.addEventListener('controlling', () => window.location.reload());
  void wb.register();
  // look for a new version every hour while the app is open
  setInterval(() => void wb?.update(), 60 * 60 * 1000);
}

/** "גרסה חדשה זמינה" bar. Updating keeps the offline queue (it lives in IndexedDB). */
export function UpdateBar() {
  const [show, setShow] = useState(waiting);
  useEffect(() => {
    const fn = () => setShow(true);
    waitingListeners.add(fn);
    return () => {
      waitingListeners.delete(fn);
    };
  }, []);
  if (!show) return null;
  return (
    <div className="update-bar">
      <span>גרסה חדשה זמינה</span>
      <button className="btn small" onClick={() => wb?.messageSkipWaiting()}>
        עדכון
      </button>
    </div>
  );
}

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isMobile = () => /android|iphone|ipad|ipod/i.test(navigator.userAgent);

const INSTALL_DISMISSED = 'household.install-guide-dismissed';

/** First visit from a phone: short guide to add to the home screen (required on iPhone for notifications). */
export function InstallGuide() {
  const [open, setOpen] = useState(() => {
    try {
      return isMobile() && !isStandalone() && !localStorage.getItem(INSTALL_DISMISSED);
    } catch {
      return false;
    }
  });
  if (!open) return null;
  const close = () => {
    try {
      localStorage.setItem(INSTALL_DISMISSED, '1');
    } catch {
      /* ignore */
    }
    setOpen(false);
  };
  return (
    <div className="backdrop" onClick={close}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h2>התקנה למסך הבית</h2>
        {isIos() ? (
          <ol>
            <li>
              לוחצים על כפתור השיתוף <b>⬆︎</b> בתחתית ספארי.
            </li>
            <li>
              בוחרים <b>"הוספה למסך הבית"</b>.
            </li>
            <li>פותחים את האפליקציה מהאייקון החדש.</li>
          </ol>
        ) : (
          <ol>
            <li>
              פותחים את תפריט הדפדפן <b>⋮</b>.
            </li>
            <li>
              בוחרים <b>"התקנת האפליקציה"</b> או <b>"הוספה למסך הבית"</b>.
            </li>
          </ol>
        )}
        <p className="muted small">
          {isIos()
            ? 'באייפון התראות מגיעות רק לאפליקציה שנפתחה מהאייקון במסך הבית (iOS 16.4 ומעלה).'
            : 'אחרי ההתקנה האפליקציה נפתחת גם בלי קליטה.'}
        </p>
        <button className="btn primary" onClick={close}>
          הבנתי
        </button>
      </div>
    </div>
  );
}
