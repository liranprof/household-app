import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useSession } from '@/core/auth/AuthProvider';
import { fmtDue, fmtMoney, isOverdue, localToIso } from '@/core/format';
import { useToast, errorText } from '@/core/ui/Toast';
import type { ItemFull } from '@/core/types';
import { DONE_LABELS } from './constants';
import { setItemStatus, setOccurrenceStatus } from './api';
import { useInvalidateItems } from './hooks';

/** Next open occurrence of a recurring item (used for display, counters and marking). */
export function nextOpenOccurrence(item: ItemFull) {
  return item.task_occurrences.find((o) => o.status === 'open') ?? null;
}

export function effectiveDue(item: ItemFull): { at: string | null; hasTime: boolean } {
  if (item.recurrence) {
    const o = nextOpenOccurrence(item);
    return { at: o?.due_at ?? null, hasTime: item.due_has_time };
  }
  const p = item.expense_payments.find((x) => x.status === 'open');
  if (p) return { at: localToIso(p.due_on), hasTime: false };
  return { at: item.due_at, hasTime: item.due_has_time };
}

export function AssigneeBadge({ item }: { item: ItemFull }) {
  const { nameOf, activeMembers } = useSession();
  if (item.visibility === 'private') return <span className="chip">🔒 פרטי</span>;
  if (item.assignees.length === 0) return <span className="chip warn">ללא אחראי</span>;
  if (item.assignees.length > 1 && item.assignees.length >= activeMembers.length)
    return <span className="chip">{activeMembers.length === 2 ? 'שנינו' : 'כולם'}</span>;
  return <span className="chip">{item.assignees.map(nameOf).join(', ')}</span>;
}

export function ItemRow({ item, highlighted, extra }: { item: ItemFull; highlighted?: boolean; extra?: ReactNode }) {
  const toast = useToast();
  const invalidate = useInvalidateItems();
  const due = effectiveDue(item);
  const overdue = item.status === 'open' && isOverdue(due.at, due.hasTime);
  const occ = item.recurrence ? nextOpenOccurrence(item) : null;
  const doneLabel = DONE_LABELS[item.kind];
  // expenses are closed from the item screen (amount + method are required there)
  const canQuickMark = item.status === 'open' && item.kind !== 'expense' && (!item.recurrence || occ);

  const mark = async () => {
    try {
      if (occ) {
        await setOccurrenceStatus(occ.id, 'done');
        invalidate();
        toast({ text: `${doneLabel} · ${item.title}`, undo: async () => { await setOccurrenceStatus(occ.id, 'open'); invalidate(); } });
      } else {
        await setItemStatus(item.id, 'done');
        invalidate();
        toast({ text: `${doneLabel} · ${item.title}`, undo: async () => { await setItemStatus(item.id, 'open'); invalidate(); } });
      }
    } catch (err) {
      toast(errorText(err));
    }
  };

  return (
    <div
      id={`item-${item.id}`}
      className={`item-row kind-${item.kind}${highlighted ? ' highlight' : ''}${overdue ? ' overdue' : ''}${item.status !== 'open' ? ' done' : ''}`}
    >
      {canQuickMark && <button className="check" onClick={mark} aria-label={`סימון ${doneLabel}`} title={doneLabel} />}
      <Link className="body" to={`/item/${item.id}`}>
        <div className="title">{item.title}</div>
        <div className="meta">
          {due.at && <span>{overdue ? '⚠ ' : ''}{fmtDue(due.at, due.hasTime)}</span>}
          {item.recurrence && <span>🔁</span>}
          {item.expense_details?.amount != null && (
            <span>
              {item.expense_details.is_estimate ? '~' : ''}
              {fmtMoney(item.expense_details.amount)}
            </span>
          )}
          {item.location?.text && <span>📍 {item.location.text}</span>}
          <AssigneeBadge item={item} />
          {extra}
        </div>
      </Link>
    </div>
  );
}
