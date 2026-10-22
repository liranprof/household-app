import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { useOnline, RequiresConnection } from '@/core/offline/useOnline';
import { supabase, unwrap } from '@/core/supabase';
import { fmtDate, fmtMoney, isOverdue, localDateKey } from '@/core/format';
import type { BinRequest, CategoryRenameRequest } from '@/core/types';
import { ItemRow, effectiveDue } from '@/modules/items/ItemRow';
import { useItems } from '@/modules/items/hooks';

const UPCOMING_PAYMENT_DAYS = 7;

/** What's mine today and overdue, upcoming payments, and requests waiting for my answer. */
export function TodayPage() {
  const online = useOnline();
  const { userId, me, isAdmin } = useSession();
  const { data: items = [] } = useItems(undefined);
  const { data: binRequests = [] } = useQuery({
    queryKey: ['requests', 'bin', userId],
    queryFn: async () => unwrap(await supabase.from('bin_requests').select('*').is('answer', null)) as BinRequest[],
    enabled: online,
  });
  const { data: renameRequests = [] } = useQuery({
    queryKey: ['category-requests', me.household_id],
    queryFn: async () => unwrap(await supabase.from('category_name_requests').select('*').eq('status', 'pending')) as CategoryRenameRequest[],
    enabled: online && isAdmin,
  });

  if (!online) return <RequiresConnection />;

  const today = localDateKey(new Date());
  const mine = items.filter((i) => i.kind !== 'shopping' && (i.assignees.includes(userId) || (!i.assignees.length && i.designator_id === userId)));
  const dueToday = mine.filter((i) => {
    const d = effectiveDue(i);
    return d.at && (localDateKey(d.at) === today || isOverdue(d.at, d.hasTime));
  });
  const paymentsLimit = localDateKey(new Date(Date.now() + UPCOMING_PAYMENT_DAYS * 86400_000));
  const payments = items
    .filter((i) => i.kind === 'expense')
    .flatMap((i) => i.expense_payments.filter((p) => p.status === 'open' && p.due_on <= paymentsLimit).map((p) => ({ item: i, p })))
    .sort((a, b) => a.p.due_on.localeCompare(b.p.due_on));
  const requestCount = binRequests.length + renameRequests.length;

  return (
    <>
      <h1 className="page-title">היום</h1>

      {requestCount > 0 && (
        <Link to="/requests" className="card row" style={{ color: 'inherit', textDecoration: 'none', marginBottom: 12 }}>
          <b>{requestCount} בקשות מחכות לתשובה שלך</b>
          <span className="grow" />
          <span>←</span>
        </Link>
      )}

      <div className="section-title">באחריותי להיום ובאיחור</div>
      {dueToday.length ? dueToday.map((i) => <ItemRow key={i.id} item={i} />) : <div className="empty">אין מה לעשות היום 🎉</div>}

      <div className="section-title">תשלומים קרובים</div>
      {payments.length ? (
        payments.map(({ item, p }) => (
          <Link key={p.id} to={`/item/${item.id}`} className="item-row kind-expense" style={{ color: 'inherit', textDecoration: 'none' }}>
            <div className="grow">
              <div className="title">{item.title}</div>
              <div className="meta">
                <span>{fmtDate(p.due_on)}</span>
                <span>תשלום {p.seq} מתוך {item.expense_payments.length}</span>
              </div>
            </div>
            <b>{fmtMoney(p.amount)}</b>
          </Link>
        ))
      ) : (
        <div className="empty">אין תשלומים בשבוע הקרוב</div>
      )}
    </>
  );
}
