import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useSession } from '@/core/auth/AuthProvider';
import { useOnline, RequiresConnection } from '@/core/offline/useOnline';
import type { ItemFull } from '@/core/types';
import { ItemRow, effectiveDue } from '@/modules/items/ItemRow';
import { useHighlight, useItems } from '@/modules/items/hooks';
import { TASK_TABS } from './constants';

type AssigneeFilter = 'all' | 'me' | 'none' | string;

export function TasksPage() {
  const online = useOnline();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as 'task' | 'errand') ?? 'task';
  const { userId, activeMembers, nameOf } = useSession();
  const [assignee, setAssignee] = useState<AssigneeFilter>('all');
  const [q, setQ] = useState('');
  const { data: items, isLoading } = useItems(['task', 'errand']);

  const visible = useCallback(
    (i: ItemFull) => {
      if (assignee === 'me' && !i.assignees.includes(userId)) return false;
      if (assignee === 'none' && i.assignees.length) return false;
      if (assignee !== 'all' && assignee !== 'me' && assignee !== 'none' && !i.assignees.includes(assignee)) return false;
      if (q && !`${i.title} ${i.notes ?? ''}`.includes(q.trim())) return false;
      return true;
    },
    [assignee, q, userId],
  );
  const reset = useCallback(() => {
    setAssignee('all');
    setQ('');
  }, []);
  const { highlighted, filterNotice } = useHighlight(items, visible, reset);

  // after add, switch to the tab of the new item
  const target = items?.find((i) => i.id === highlighted);
  if (target && target.kind !== tab) setParams({ tab: target.kind }, { replace: true });

  if (!online) return <RequiresConnection />;

  const list = (items ?? [])
    .filter((i) => i.kind === tab && visible(i))
    .sort((a, b) => (effectiveDue(a).at ?? '9999').localeCompare(effectiveDue(b).at ?? '9999'));

  return (
    <>
      <h1 className="page-title">משימות</h1>
      <div className="tabs">
        {TASK_TABS.map((t) => (
          <button key={t.kind} className={tab === t.kind ? 'on' : ''} onClick={() => setParams({ tab: t.kind })}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="row" style={{ marginBottom: 8 }}>
        <select className="input" style={{ width: 'auto' }} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="all">כל האחראים</option>
          <option value="me">באחריותי</option>
          {activeMembers.filter((m) => m.user_id !== userId).map((m) => (
            <option key={m.user_id} value={m.user_id}>{nameOf(m.user_id)}</option>
          ))}
          <option value="none">ללא אחראי</option>
        </select>
        <input className="input grow" placeholder="חיפוש" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {filterNotice && <div className="chip warn">המסנן בוטל זמנית כדי להציג את הפריט החדש</div>}
      {isLoading && <div className="empty">טוען…</div>}
      {!isLoading && !list.length && <div className="empty">אין {tab === 'task' ? 'משימות' : 'סידורים'} פתוחים</div>}
      {list.map((i) => <ItemRow key={i.id} item={i} highlighted={highlighted === i.id} />)}
    </>
  );
}
