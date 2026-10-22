import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useSession } from '@/core/auth/AuthProvider';
import { useOnline } from '@/core/offline/useOnline';
import { useRealtimeInvalidation } from '@/core/realtime';
import { refreshPushSubscription } from '@/core/push';
import { InstallGuide, UpdateBar } from '@/core/pwa/pwa';
import { AddItemSheet } from '@/modules/items/AddItemSheet';
import type { ItemKind } from '@shared/items.ts';

const NAV = [
  { to: '/', label: 'היום', ico: '☀️', end: true },
  { to: '/tasks', label: 'משימות', ico: '✅' },
  { to: '/shopping', label: 'קניות', ico: '🛒' },
  { to: '/finance', label: 'כספים', ico: '₪' },
  { to: '/calendar', label: 'לוח שנה', ico: '📅' },
  { to: '/settings', label: 'פרופיל', ico: '👤' },
];

/** The add sheet opens with the kind of the screen you're on (and you can switch). */
function kindForPath(path: string, search: string): ItemKind {
  if (path.startsWith('/shopping')) return 'shopping';
  if (path.startsWith('/finance')) return 'expense';
  if (path.startsWith('/tasks') && search.includes('tab=errand')) return 'errand';
  return 'task';
}

export function AppLayout() {
  const { me } = useSession();
  const online = useOnline();
  const loc = useLocation();
  const [adding, setAdding] = useState(false);
  useRealtimeInvalidation(me.household_id);

  useEffect(() => {
    void refreshPushSubscription();
  }, []);

  return (
    <div className="app">
      <nav className="nav">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            <span className="ico" aria-hidden>{n.ico}</span>
            {n.label}
          </NavLink>
        ))}
      </nav>
      <div style={{ flex: 1, minWidth: 0 }}>
        {!online && <div className="offline-bar">אין חיבור. אפשר להוסיף פריטים ולהשתמש ברשימת הקניות.</div>}
        <UpdateBar />
        <main className="main">
          <Outlet />
        </main>
      </div>
      {/* the item screen has its own sticky save bar; the + button would cover it */}
      {!loc.pathname.startsWith('/item/') && (
        <button className="fab" onClick={() => setAdding(true)} aria-label="הוספה">+</button>
      )}
      {adding && <AddItemSheet initialKind={kindForPath(loc.pathname, loc.search)} onClose={() => setAdding(false)} />}
      <InstallGuide />
    </div>
  );
}
