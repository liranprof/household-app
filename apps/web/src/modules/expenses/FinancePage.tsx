import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { useViewToggle } from '@/core/prefs';
import { fmtDate, fmtMoney, fmtMonth, localDateKey, isOverdue, localToIso } from '@/core/format';
import type { ItemFull } from '@/core/types';
import { ItemRow } from '@/modules/items/ItemRow';
import { useHighlight } from '@/modules/items/hooks';
import { useCategories } from '@/modules/shopping/categories';
import { FINANCE_TABS, REPORT_TOGGLES, UPCOMING_DAYS } from './constants';
import { fetchAnonymousTotals, fetchExpenses } from './api';

export function FinancePage() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as (typeof FINANCE_TABS)[number]['key']) ?? 'open';
  const { userId } = useSession();
  const { data: expenses = [], isLoading } = useQuery({ queryKey: ['items', 'expenses', userId], queryFn: () => fetchExpenses(userId) });

  return (
    <>
      <h1 className="page-title">כספים</h1>
      <div className="tabs">
        {FINANCE_TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'on' : ''} onClick={() => setParams({ tab: t.key })}>{t.label}</button>
        ))}
      </div>
      {isLoading ? <div className="empty">טוען…</div> : null}
      {tab === 'open' && <OpenExpenses expenses={expenses} />}
      {tab === 'upcoming' && <Upcoming expenses={expenses} />}
      {tab === 'reports' && <Reports expenses={expenses} />}
    </>
  );
}

function OpenExpenses({ expenses }: { expenses: ItemFull[] }) {
  const open = expenses.filter((e) => e.status === 'open');
  const { highlighted } = useHighlight(open, () => true, () => {});
  if (!open.length) return <div className="empty">אין הוצאות פתוחות</div>;
  return <div>{open.map((e) => <ItemRow key={e.id} item={e} highlighted={highlighted === e.id} />)}</div>;
}

function Upcoming({ expenses }: { expenses: ItemFull[] }) {
  const limit = localDateKey(new Date(Date.now() + UPCOMING_DAYS * 86400_000));
  const rows = expenses
    .filter((e) => e.status === 'open')
    .flatMap((e) => {
      const ps = e.expense_payments.filter((p) => p.status === 'open');
      if (ps.length) return ps.map((p) => ({ item: e, date: p.due_on, amount: Number(p.amount), label: `תשלום ${p.seq} מתוך ${e.expense_payments.length}` }));
      if (e.due_at) return [{ item: e, date: localDateKey(e.due_at), amount: e.expense_details?.amount ?? null, label: '' }];
      return [];
    })
    .filter((r) => r.date <= limit)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!rows.length) return <div className="empty">אין תשלומים ב-{UPCOMING_DAYS} הימים הקרובים</div>;
  return (
    <div className="stack">
      {rows.map((r, i) => (
        <Link key={i} to={`/item/${r.item.id}`} className={`item-row kind-expense${isOverdue(localToIso(r.date), false) ? ' overdue' : ''}`} style={{ color: 'inherit', textDecoration: 'none' }}>
          <div className="grow">
            <div className="title">{r.item.title}</div>
            <div className="meta"><span>{fmtDate(r.date)}</span>{r.label && <span>{r.label}</span>}</div>
          </div>
          <b>{r.item.expense_details?.is_estimate && !r.label ? '~' : ''}{fmtMoney(r.amount)}</b>
        </Link>
      ))}
    </div>
  );
}

const monthKey = (d: string) => d.slice(0, 7);

function Reports({ expenses }: { expenses: ItemFull[] }) {
  const { userId } = useSession();
  const { list: categories } = useCategories('expense');
  const [basis, setBasis] = useViewToggle<'charge' | 'purchase'>(REPORT_TOGGLES.basis, 'charge');
  const [expected, setExpected] = useViewToggle<boolean>(REPORT_TOGGLES.expected, false);
  const [noDate, setNoDate] = useViewToggle<boolean>(REPORT_TOGGLES.noDate, false);
  const [scope, setScope] = useViewToggle<'shared' | 'personal'>(REPORT_TOGGLES.scope, 'shared');
  const [month, setMonth] = useState(() => localDateKey(new Date()).slice(0, 7));

  const from = `${month}-01`;
  const to = localDateKey(new Date(new Date(`${month}-15T12:00:00Z`).setUTCMonth(new Date(`${month}-15T12:00:00Z`).getUTCMonth() + 1, 0)));
  const { data: anon = [] } = useQuery({
    queryKey: ['reports', 'anon', from, to, basis],
    queryFn: () => fetchAnonymousTotals(from, to, basis),
    enabled: scope === 'shared',
  });

  const report = useMemo(() => {
    const byCat = new Map<string, { paid: number; expected: number; estimate: boolean }>();
    let privateRow = { paid: 0, expected: 0 };
    const add = (key: string, paid: number, exp: number, estimate = false) => {
      const cur = byCat.get(key) ?? { paid: 0, expected: 0, estimate: false };
      byCat.set(key, { paid: cur.paid + paid, expected: cur.expected + exp, estimate: cur.estimate || estimate });
    };

    for (const e of expenses) {
      const det = e.expense_details;
      if (!det) continue;
      const mine = e.created_by === userId;
      if (scope === 'shared' && det.private_mode === 'hidden') continue;
      const anonymousRow = scope === 'shared' && det.private_mode === 'anonymous';
      const cat = det.category_id ?? 'none';
      const purchaseMonth = monthKey(localDateKey(e.opened_at));

      for (const p of e.expense_payments) {
        const m = basis === 'purchase' ? purchaseMonth : monthKey(p.due_on);
        if (m !== month) continue;
        const paid = p.status === 'paid' ? Number(p.amount) : 0;
        const exp = expected && p.status === 'open' ? Number(p.amount) : 0;
        if (anonymousRow) {
          if (mine) privateRow = { paid: privateRow.paid + paid, expected: privateRow.expected + exp };
        } else add(cat, paid, exp);
      }
      // open expenses without a payment series, due this month
      if (expected && e.status === 'open' && !e.expense_payments.length && e.due_at && monthKey(localDateKey(e.due_at)) === month) {
        if (anonymousRow) {
          if (mine) privateRow = { ...privateRow, expected: privateRow.expected + (det.amount ?? 0) };
        } else add(cat, 0, det.amount ?? 0, det.is_estimate);
      }
    }
    for (const a of anon) {
      if (a.month.slice(0, 7) === month) {
        privateRow = { paid: privateRow.paid + Number(a.paid ?? 0), expected: privateRow.expected + (expected ? Number(a.expected ?? 0) : 0) };
      }
    }
    return { byCat, privateRow };
  }, [expenses, userId, scope, basis, expected, month, anon]);

  const noDateList = expenses.filter((e) => e.status === 'open' && !e.due_at && !e.expense_payments.length);
  const catName = (id: string) => (id === 'none' ? 'ללא קטגוריה' : (categories.find((c) => c.id === id)?.name ?? '—'));
  const rows = [...report.byCat.entries()].filter(([, v]) => v.paid || v.expected);
  const total = rows.reduce((s, [, v]) => s + v.paid, 0) + report.privateRow.paid;
  const totalExpected = rows.reduce((s, [, v]) => s + v.expected, 0) + report.privateRow.expected;

  const shift = (n: number) => {
    const d = new Date(`${month}-15T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + n);
    setMonth(d.toISOString().slice(0, 7));
  };

  return (
    <div className="stack">
      <div className="row">
        <button className="icon-btn" onClick={() => shift(-1)} aria-label="חודש קודם">›</button>
        <b>{fmtMonth(new Date(`${month}-15T12:00:00Z`))}</b>
        <button className="icon-btn" onClick={() => shift(1)} aria-label="חודש הבא">‹</button>
        <span className="grow" />
        <div className="seg">
          <button className={scope === 'shared' ? 'on' : ''} onClick={() => setScope('shared')}>משותף</button>
          <button className={scope === 'personal' ? 'on' : ''} onClick={() => setScope('personal')}>אישי</button>
        </div>
      </div>
      <div className="row small">
        <div className="seg">
          <button className={basis === 'charge' ? 'on' : ''} onClick={() => setBasis('charge')}>לפי חודש החיוב</button>
          <button className={basis === 'purchase' ? 'on' : ''} onClick={() => setBasis('purchase')}>לפי תאריך הרכישה</button>
        </div>
        <label className="toggle"><input type="checkbox" checked={expected} onChange={(e) => setExpected(e.target.checked)} />צפוי</label>
        <label className="toggle"><input type="checkbox" checked={noDate} onChange={(e) => setNoDate(e.target.checked)} />ללא מועד</label>
      </div>
      <table className="report card">
        <thead>
          <tr><th>קטגוריה</th><th className="num">שולם</th>{expected && <th className="num">צפוי</th>}</tr>
        </thead>
        <tbody>
          {rows.map(([cat, v]) => (
            <tr key={cat}>
              <td>{catName(cat)}</td>
              <td className="num">{fmtMoney(v.paid)}</td>
              {expected && <td className="num">{v.estimate ? '~' : ''}{fmtMoney(v.expected)}</td>}
            </tr>
          ))}
          {scope === 'shared' && (report.privateRow.paid > 0 || report.privateRow.expected > 0) && (
            <tr>
              <td>הוצאות פרטיות</td>
              <td className="num">{fmtMoney(report.privateRow.paid)}</td>
              {expected && <td className="num">{fmtMoney(report.privateRow.expected)}</td>}
            </tr>
          )}
          <tr>
            <th>סה״כ</th>
            <th className="num">{fmtMoney(total)}</th>
            {expected && <th className="num">{fmtMoney(totalExpected)}</th>}
          </tr>
        </tbody>
      </table>
      {noDate && (
        <>
          <div className="section-title">הוצאות פתוחות ללא מועד</div>
          {noDateList.length ? noDateList.map((e) => <ItemRow key={e.id} item={e} />) : <div className="empty">אין</div>}
        </>
      )}
    </div>
  );
}
