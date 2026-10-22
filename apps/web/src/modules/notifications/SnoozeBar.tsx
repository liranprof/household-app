import { useSession } from '@/core/auth/AuthProvider';
import { fmtDue, localDateKey, localToIso } from '@/core/format';
import { useToast, errorText } from '@/core/ui/Toast';
import { snooze } from '@/modules/items/api';
import { SNOOZE_OPTIONS, snoozeLabel, type SnoozeOption } from './constants';

/**
 * "הזכר לי בעוד". Only options that end by the due time are offered (a date without time is due at
 * the end of that day); once the item is overdue every option is back. Always shown on the screen that
 * a notification opens, because iPhone limits buttons inside notifications.
 */
export function SnoozeBar({ itemId, rowId, dueAt, hasTime }: { itemId: string; rowId: string | null; dueAt: string | null; hasTime: boolean }) {
  const toast = useToast();
  const { prefs } = useSession();
  const now = Date.now();
  const due = dueAt ? (hasTime ? new Date(dueAt).getTime() : new Date(localToIso(localDateKey(dueAt), '23:59')).getTime()) : null;
  const overdue = due != null && due < now;

  const endOf = (o: SnoozeOption) => {
    if (o !== 'tomorrow') return now + o * 60_000;
    const tomorrow = localDateKey(new Date(now + 86400_000));
    return new Date(localToIso(tomorrow, prefs.reminder_defaults.untimedTime)).getTime();
  };
  const options = SNOOZE_OPTIONS.filter((o) => overdue || due == null || endOf(o) <= due);

  if (!options.length) return null;
  return (
    <div className="card stack">
      <span className="small muted">הזכר לי בעוד</span>
      <div className="row">
        {options.map((o) => (
          <button
            key={String(o)}
            className="btn small"
            onClick={async () => {
              try {
                const at = await snooze(itemId, rowId, o === 'tomorrow' ? null : o);
                toast(`תזכורת ב-${fmtDue(at, true)}`);
              } catch (err) {
                toast(errorText(err));
              }
            }}
          >
            {snoozeLabel(o)}
          </button>
        ))}
      </div>
    </div>
  );
}
