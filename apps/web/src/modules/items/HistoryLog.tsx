import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { fmtDate, fmtTime } from '@/core/format';
import { fetchHistory } from './api';
import { HISTORY_FIELD_LABELS } from './constants';

/** Who changed which field and when — including minor changes nobody was notified about. */
export function HistoryLog({ itemId }: { itemId: string }) {
  const { nameOf } = useSession();
  const { data = [] } = useQuery({ queryKey: ['item', itemId, 'history'], queryFn: () => fetchHistory(itemId) });
  if (!data.length) return null;
  return (
    <section>
      <div className="section-title">יומן שינויים</div>
      <div className="stack small">
        {data.map((h) => (
          <div key={h.id} className="row nowrap">
            <span className="muted" style={{ width: 92 }}>{fmtDate(h.at)} {fmtTime(h.at)}</span>
            <span>{h.actor_id ? nameOf(h.actor_id) : 'מערכת'}</span>
            <span className="muted grow">{h.changed_fields.map((f) => HISTORY_FIELD_LABELS[f] ?? f).join(', ')}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
