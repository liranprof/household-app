import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { useOnline, RequiresConnection } from '@/core/offline/useOnline';
import { supabase, unwrap } from '@/core/supabase';
import { fmtDate, localDateKey } from '@/core/format';
import { useToast, errorText } from '@/core/ui/Toast';
import type { Item, ItemFull } from '@/core/types';
import { ITEM_KINDS, KIND_LABELS, STATUS_LABELS, type ItemKind } from '@/modules/items/constants';
import { ItemRow } from '@/modules/items/ItemRow';
import { setItemStatus } from '@/modules/items/api';
import { useInvalidateItems, useItems } from '@/modules/items/hooks';
import { downloadCsv } from './exportCsv';

export function HistoryPage() {
  const online = useOnline();
  const [params] = useSearchParams();
  const { activeMembers, nameOf } = useSession();
  const toast = useToast();
  const invalidate = useInvalidateItems();
  const [kind, setKind] = useState<ItemKind | ''>('');
  const [assignee, setAssignee] = useState('');
  const [month, setMonth] = useState('');
  const [q, setQ] = useState('');
  const { data: items = [], isLoading } = useItems(undefined, 'closed');
  const expiringOnly = params.get('expiring') === '1';
  const { data: expiring = [] } = useQuery({
    queryKey: ['history', 'expiring'],
    queryFn: async () => unwrap(await supabase.rpc('expiring_this_month')) as Item[],
    enabled: online,
  });

  const list = useMemo(() => {
    const exp = new Set(expiring.map((e) => e.id));
    return items
      .filter((i) => !expiringOnly || exp.has(i.id))
      .filter((i) => !kind || i.kind === kind)
      .filter((i) => !assignee || i.assignees.includes(assignee))
      .filter((i) => !month || localDateKey(i.closed_at!).startsWith(month))
      .filter((i) => !q || `${i.title} ${i.notes ?? ''}`.includes(q.trim()))
      .sort((a, b) => (b.closed_at ?? '').localeCompare(a.closed_at ?? ''));
  }, [items, expiring, expiringOnly, kind, assignee, month, q]);

  if (!online) return <RequiresConnection />;

  const reopen = async (i: ItemFull) => {
    try {
      await setItemStatus(i.id, 'open');
      invalidate();
      toast({ text: `הוחזר לפתוח · ${i.title}`, undo: async () => { await setItemStatus(i.id, i.status); invalidate(); } });
    } catch (err) {
      toast(errorText(err));
    }
  };

  return (
    <>
      <h1 className="page-title">
        היסטוריה
        <span className="spacer" />
        <button className="btn small" onClick={() => downloadCsv(expiringOnly ? list : list, nameOf, 'היסטוריה')}>ייצוא ל-Excel</button>
      </h1>
      {expiringOnly && <div className="card small" style={{ marginBottom: 8 }}>פריטים שיימחקו החודש ({list.length}). כדאי לייצא אותם אם רוצים לשמור.</div>}
      <div className="row" style={{ marginBottom: 8 }}>
        <select className="input" style={{ width: 'auto' }} value={kind} onChange={(e) => setKind(e.target.value as ItemKind | '')}>
          <option value="">כל הסוגים</option>
          {ITEM_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </select>
        <select className="input" style={{ width: 'auto' }} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">כל האחראים</option>
          {activeMembers.map((m) => <option key={m.user_id} value={m.user_id}>{nameOf(m.user_id)}</option>)}
        </select>
        <input className="input" type="month" style={{ width: 'auto' }} value={month} onChange={(e) => setMonth(e.target.value)} />
        <input className="input grow" placeholder="חיפוש" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {isLoading && <div className="empty">טוען…</div>}
      {!isLoading && !list.length && <div className="empty">אין פריטים</div>}
      {list.map((i) => (
        <ItemRow
          key={i.id}
          item={i}
          extra={
            <>
              <span>{STATUS_LABELS[i.status]} {fmtDate(i.closed_at!)}</span>
              <button className="btn small" onClick={(e) => { e.preventDefault(); void reopen(i); }}>החזר לפתוח</button>
            </>
          }
        />
      ))}
    </>
  );
}
