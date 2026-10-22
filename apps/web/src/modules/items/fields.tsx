// Shared form fields for every item kind.
import { useSession } from '@/core/auth/AuthProvider';
import type { DefaultAssignee } from '@shared/users.ts';

/** אני / <other> / שנינו (כולם) / ללא */
export function AssigneePicker({ value, onChange, privateItem }: { value: string[]; onChange: (v: string[]) => void; privateItem?: boolean }) {
  const { userId, activeMembers } = useSession();
  const others = activeMembers.filter((m) => m.user_id !== userId);
  const all = activeMembers.map((m) => m.user_id);
  const is = (ids: string[]) => ids.length === value.length && ids.every((id) => value.includes(id));
  const allLabel = activeMembers.length === 2 ? 'שנינו' : 'כולם';

  return (
    <div className="seg" role="group" aria-label="באחריות">
      <button type="button" className={is([userId]) ? 'on' : ''} onClick={() => onChange([userId])}>
        אני
      </button>
      {!privateItem &&
        others.map((m) => (
          <button type="button" key={m.user_id} className={is([m.user_id]) ? 'on' : ''} onClick={() => onChange([m.user_id])}>
            {m.display_name}
          </button>
        ))}
      {!privateItem && others.length > 0 && (
        <button type="button" className={is(all) ? 'on' : ''} onClick={() => onChange(all)}>
          {allLabel}
        </button>
      )}
      <button type="button" className={value.length === 0 ? 'on' : ''} onClick={() => onChange([])}>
        ללא
      </button>
    </div>
  );
}

export function defaultAssignees(pref: DefaultAssignee, userId: string, allIds: string[]): string[] {
  if (pref === 'all') return allIds;
  if (pref === 'none') return [];
  return [userId];
}

export function DueInput({
  date,
  time,
  onChange,
  label = 'תאריך יעד',
}: {
  date: string;
  time: string;
  onChange: (date: string, time: string) => void;
  label?: string;
}) {
  return (
    <div className="field">
      <span>{label}</span>
      <div className="row nowrap">
        <input className="input" type="date" value={date} onChange={(e) => onChange(e.target.value, e.target.value ? time : '')} />
        <input className="input" type="time" value={time} disabled={!date} onChange={(e) => onChange(date, e.target.value)} style={{ maxWidth: 130 }} />
        {date && (
          <button type="button" className="icon-btn" onClick={() => onChange('', '')} aria-label="ניקוי תאריך">
            ✕
          </button>
        )}
      </div>
    </div>
  );
}

export function VisibilityPicker({ value, onChange, disabled }: { value: 'shared' | 'private'; onChange: (v: 'shared' | 'private') => void; disabled?: boolean }) {
  return (
    <div className="seg" role="group" aria-label="נראות">
      <button type="button" disabled={disabled} className={value === 'shared' ? 'on' : ''} onClick={() => onChange('shared')}>
        משותף
      </button>
      <button type="button" disabled={disabled} className={value === 'private' ? 'on' : ''} onClick={() => onChange('private')}>
        🔒 פרטי
      </button>
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
