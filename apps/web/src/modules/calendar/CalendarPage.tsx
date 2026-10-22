import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useSession } from '@/core/auth/AuthProvider';
import { useOnline, RequiresConnection } from '@/core/offline/useOnline';
import { useViewToggle } from '@/core/prefs';
import { fmtMonth, fmtTime, localDateKey } from '@/core/format';
import { useItems } from '@/modules/items/hooks';
import { CALENDAR_BACK_MONTHS, CALENDAR_TOGGLES, CALENDAR_VIEWS, DESKTOP_MIN_WIDTH, WEEKDAYS, type CalendarView } from './constants';
import { buildEvents, counterDates, type CalEvent } from './events';

// --- local-date arithmetic on yyyy-mm-dd keys ---
const toUtc = (k: string) => new Date(`${k}T12:00:00Z`);
const keyOf = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (k: string, n: number) => { const d = toUtc(k); d.setUTCDate(d.getUTCDate() + n); return keyOf(d); };
const addMonths = (k: string, n: number) => { const d = toUtc(k); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); return keyOf(d); };
const startOfWeek = (k: string) => addDays(k, -toUtc(k).getUTCDay());
const startOfMonth = (k: string) => `${k.slice(0, 7)}-01`;
const endOfMonth = (k: string) => addDays(addMonths(startOfMonth(k), 1), -1);

function periodOf(view: CalendarView, anchor: string): { start: string; end: string } {
  if (view === 'day') return { start: anchor, end: anchor };
  if (view === 'week') return { start: startOfWeek(anchor), end: addDays(startOfWeek(anchor), 6) };
  return { start: startOfMonth(anchor), end: endOfMonth(anchor) };
}

export function CalendarPage() {
  const online = useOnline();
  const navigate = useNavigate();
  const { userId } = useSession();
  const today = localDateKey(new Date());
  const minDay = startOfMonth(addMonths(today, -CALENDAR_BACK_MONTHS));
  const [view, setView] = useState<CalendarView>(() => (window.innerWidth >= DESKTOP_MIN_WIDTH ? 'month' : 'list'));
  const [anchor, setAnchor] = useState(today);
  const [focus, setFocus] = useState<string | null>(null);
  const [showDone, setShowDone] = useViewToggle(CALENDAR_TOGGLES.showDone, false);
  const [hideExpenses, setHideExpenses] = useViewToggle(CALENDAR_TOGGLES.hideExpenses, false);
  const [countBoth, setCountBoth] = useViewToggle(CALENDAR_TOGGLES.countBoth, false);
  const [countNone, setCountNone] = useViewToggle(CALENDAR_TOGGLES.countNone, false);

  const { data: openItems = [] } = useItems(undefined, 'open');
  const { data: closedItems = [] } = useItems(undefined, 'closed');
  const items = useMemo(() => (showDone ? [...openItems, ...closedItems] : openItems), [showDone, openItems, closedItems]);
  // open recurring/series items also hold finished rows; those show only with "הצג גם מה שהסתיים"
  const events = useMemo(() => buildEvents(items, userId, showDone, hideExpenses), [items, userId, showDone, hideExpenses]);
  const counted = useMemo(() => counterDates(openItems, userId, countBoth, countNone, hideExpenses), [openItems, userId, countBoth, countNone, hideExpenses]);

  if (!online) return <RequiresConnection />;

  const { start, end } = periodOf(view, anchor);
  const before = counted.filter((c) => c.day < start && c.day >= minDay);
  const after = counted.filter((c) => c.day > end);

  const jump = (target: { day: string; itemId: string } | undefined) => {
    if (!target) return;
    setAnchor(target.day);
    setFocus(target.itemId);
    setTimeout(() => document.querySelector(`[data-item="${target.itemId}"]`)?.scrollIntoView({ block: 'center' }), 50);
  };

  const step = (dir: 1 | -1) => {
    const next = view === 'day' ? addDays(anchor, dir) : view === 'week' ? addDays(anchor, 7 * dir) : addMonths(anchor, dir);
    if (periodOf(view, next).end < minDay) return;
    setAnchor(next < minDay ? minDay : next);
  };
  const canBack = start > minDay;

  const open = (e: CalEvent) => {
    if (e.kind === 'shopping-day') navigate(`/shopping?tab=list&day=${e.day}`);
    else navigate(`/item/${e.itemId}`);
  };

  const evLink = (e: CalEvent) => (
    <a
      key={e.key}
      data-item={e.itemId}
      className={`cal-ev kind-${e.kind === 'shopping-day' ? 'shopping' : e.kind}${e.overdue ? ' overdue' : ''}${e.done ? ' done' : ''}`}
      style={focus === e.itemId ? { outline: '2px solid var(--primary)' } : undefined}
      onClick={() => open(e)}
    >
      {e.hasTime ? `${fmtTime(e.at)} ` : ''}
      {e.title}
      {e.openedTag && <b> · נפתח</b>}
      {e.tags.length > 0 && <span className="muted"> · {e.tags.join(' ')}</span>}
    </a>
  );

  const beforeBtn = before.length > 0 && (
    <button className="counter-btn" onClick={() => jump(before[before.length - 1])} title="קפיצה לפריט הפתוח הקרוב לפני">
      {before.length} לפני
    </button>
  );
  const afterBtn = after.length > 0 && (
    <button className="counter-btn" onClick={() => jump(after[0])} title="קפיצה לפריט הפתוח הקרוב אחרי">
      {after.length} אחרי
    </button>
  );

  const inRange = events.filter((e) => e.day >= start && e.day <= end);
  const title =
    view === 'day' ? toUtc(anchor).toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long' })
    : view === 'week' ? `${toUtc(start).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })} – ${toUtc(end).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}`
    : fmtMonth(toUtc(anchor));

  return (
    <>
      <h1 className="page-title">
        <span>לוח שנה</span>
        <span className="spacer" />
        <div className="seg">
          {CALENDAR_VIEWS.map((v) => (
            <button key={v.key} className={view === v.key ? 'on' : ''} onClick={() => setView(v.key)}>{v.label}</button>
          ))}
        </div>
      </h1>

      <div className="row" style={{ marginBottom: 8 }}>
        {view !== 'list' && beforeBtn}
        <button className="icon-btn" onClick={() => step(-1)} disabled={!canBack} aria-label="הקודם">›</button>
        <b>{title}</b>
        <button className="icon-btn" onClick={() => step(1)} aria-label="הבא">‹</button>
        {view !== 'list' && afterBtn}
        <span className="grow" />
        <button className="btn small" onClick={() => setAnchor(today)}>היום</button>
      </div>

      <div className="row small" style={{ marginBottom: 8 }}>
        <label className="toggle"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />הצג גם מה שהסתיים</label>
        <label className="toggle"><input type="checkbox" checked={hideExpenses} onChange={(e) => setHideExpenses(e.target.checked)} />הסתר הוצאות</label>
        <span className="muted">מונים:</span>
        <label className="toggle"><input type="checkbox" checked={countBoth} onChange={(e) => setCountBoth(e.target.checked)} />שנינו</label>
        <label className="toggle"><input type="checkbox" checked={countNone} onChange={(e) => setCountNone(e.target.checked)} />ללא אחראי</label>
      </div>

      {view === 'month' && (
        <div className="cal-grid">
          {WEEKDAYS.map((w) => <div key={w} className="cal-head">{w}</div>)}
          {Array.from({ length: 42 }, (_, i) => addDays(startOfWeek(start), i))
            .filter((d, i) => i < 35 || d <= end)
            .map((d) => (
              <div key={d} className={`cal-cell${d.slice(0, 7) !== start.slice(0, 7) ? ' other' : ''}${d === today ? ' today' : ''}`}>
                <div className="day-num">{Number(d.slice(8))}</div>
                {events.filter((e) => e.day === d).map(evLink)}
              </div>
            ))}
        </div>
      )}

      {view === 'week' && (
        <div className="stack">
          {Array.from({ length: 7 }, (_, i) => addDays(start, i)).map((d) => (
            <div key={d} className={`card${d === today ? ' today' : ''}`}>
              <div className="day-num small">{WEEKDAYS[i(d)]} {toUtc(d).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}</div>
              {events.filter((e) => e.day === d).map(evLink)}
            </div>
          ))}
        </div>
      )}

      {view === 'day' && (
        <div className="card">
          {inRange.length ? inRange.map(evLink) : <div className="empty">אין פריטים ביום הזה</div>}
        </div>
      )}

      {view === 'list' && (
        <div className="stack">
          {beforeBtn && <div className="row">{beforeBtn}</div>}
          {groupByDay(inRange).map(([d, evs]) => (
            <div key={d}>
              <div className="section-title">
                {WEEKDAYS[i(d)]} {toUtc(d).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}
                {d === today ? ' · היום' : ''}
              </div>
              <div className="card">{evs.map(evLink)}</div>
            </div>
          ))}
          {!inRange.length && <div className="empty">אין פריטים פתוחים בתקופה הזו</div>}
          {afterBtn && <div className="row">{afterBtn}</div>}
        </div>
      )}
      <p className="small muted">
        <Link to="/tasks">משימות</Link> · <Link to="/shopping">קניות</Link> · <Link to="/finance">כספים</Link>
      </p>
    </>
  );
}

const i = (d: string) => toUtc(d).getUTCDay();

function groupByDay(events: CalEvent[]): [string, CalEvent[]][] {
  const m = new Map<string, CalEvent[]>();
  for (const e of events) m.set(e.day, [...(m.get(e.day) ?? []), e]);
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}
