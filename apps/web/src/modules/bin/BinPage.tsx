import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { useOnline, RequiresConnection } from '@/core/offline/useOnline';
import { supabase, unwrap } from '@/core/supabase';
import { fmtDate } from '@/core/format';
import { Confirm } from '@/core/ui/Sheet';
import { useToast, errorText } from '@/core/ui/Toast';
import type { Item } from '@/core/types';
import { KIND_LABELS } from '@/modules/items/constants';
import { purgeFromBin, restoreFromBin } from '@/modules/items/api';
import { useState } from 'react';

/** My personal bin: a filtered view of the items that list me in bin_holders. */
export function BinPage() {
  const online = useOnline();
  const { userId } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const { data: items = [], isLoading, error } = useQuery({
    queryKey: ['bin', userId],
    queryFn: async () =>
      // jsonb containment needs the JSON text; supabase-js would serialize objects as "[object Object]"
      unwrap(
        await supabase
          .from('items')
          .select('*')
          .contains('bin_holders', JSON.stringify([{ user_id: userId }]))
          .order('updated_at', { ascending: false }),
      ) as Item[],
    enabled: online,
  });
  const { data: schedule } = useQuery({
    queryKey: ['bin', 'schedule', userId],
    queryFn: async () =>
      (await supabase.from('bin_empty_schedules').select('*').eq('target_user_id', userId).eq('cancelled', false).is('done_at', null).maybeSingle()).data,
    enabled: online,
  });

  if (!online) return <RequiresConnection />;
  const refresh = () => { for (const k of ['bin', 'items', 'today', 'calendar']) void qc.invalidateQueries({ queryKey: [k] }); };
  const binnedAt = (i: Item) => i.bin_holders.find((b) => b.user_id === userId)?.at;

  return (
    <>
      <h1 className="page-title">
        סל מחזור
        <span className="spacer" />
        {items.length > 0 && <button className="btn small danger" onClick={() => setConfirmEmpty(true)}>רוקן סל</button>}
      </h1>
      {schedule && <div className="card danger small" style={{ marginBottom: 8 }}>מנהל קבע ריקון של הסל ב-{fmtDate(schedule.run_at)}. אפשר לשחזר עד אז.</div>}
      <p className="small muted">פריט בסל מוסתר רק אצלך. הוא נמחק סופית רק כשכל מי שמשותף בו מחק אותו.</p>
      {isLoading && <div className="empty">טוען…</div>}
      {error && <div className="empty danger">{(error as Error).message}</div>}
      {!isLoading && !error && !items.length && <div className="empty">הסל ריק</div>}
      {items.map((i) => (
        <div key={i.id} className={`item-row kind-${i.kind}`}>
          <div className="grow">
            <div className="title">{i.title}</div>
            <div className="meta"><span>{KIND_LABELS[i.kind]}</span>{binnedAt(i) && <span>הועבר {fmtDate(binnedAt(i)!)}</span>}</div>
          </div>
          <button className="btn small" onClick={async () => { try { await restoreFromBin(i.id); refresh(); toast('שוחזר'); } catch (err) { toast(errorText(err)); } }}>שחזור</button>
          <button className="btn small danger" onClick={async () => { try { await purgeFromBin(i.id); refresh(); } catch (err) { toast(errorText(err)); } }}>מחיקה סופית</button>
        </div>
      ))}
      {confirmEmpty && (
        <Confirm
          title="ריקון הסל"
          text={`${items.length} פריטים יימחקו סופית מהסל שלך. אצל אחרים שמחזיקים בהם הם יישארו.`}
          confirmLabel="רוקן"
          danger
          onClose={() => setConfirmEmpty(false)}
          onConfirm={async () => {
            try {
              unwrap(await supabase.rpc('empty_my_bin'));
              refresh();
            } catch (err) {
              toast(errorText(err));
            }
          }}
        />
      )}
    </>
  );
}
