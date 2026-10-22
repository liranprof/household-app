import type { Recurrence } from './constants';
import { FREQ_LABELS, RECURRENCE_FREQS } from './constants';

type EndMode = 'count' | 'until' | 'endless';

/** Frequency + range (number of occurrences, end date, or no end). Needs a due date as the first occurrence. */
export function RecurrenceEditor({ value, onChange, hasDue }: { value: Recurrence | null; onChange: (v: Recurrence | null) => void; hasDue: boolean }) {
  const end: EndMode = value?.endless ? 'endless' : value?.until ? 'until' : 'count';

  if (!value) {
    return (
      <button type="button" className="btn small" disabled={!hasDue} onClick={() => onChange({ freq: 'weekly', interval: 1, count: 10 })}>
        🔁 משימה חוזרת{!hasDue ? ' (צריך תאריך יעד)' : ''}
      </button>
    );
  }

  return (
    <div className="card stack">
      <div className="row">
        <span>כל</span>
        <input
          className="input"
          type="number"
          min={1}
          style={{ width: 70 }}
          value={value.interval}
          onChange={(e) => onChange({ ...value, interval: Math.max(1, Number(e.target.value) || 1) })}
        />
        <select className="input" style={{ width: 'auto' }} value={value.freq} onChange={(e) => onChange({ ...value, freq: e.target.value as Recurrence['freq'] })}>
          {RECURRENCE_FREQS.map((f) => (
            <option key={f} value={f}>
              {FREQ_LABELS[f]}
            </option>
          ))}
        </select>
        <span className="grow" />
        <button type="button" className="btn small ghost" onClick={() => onChange(null)}>
          ביטול חזרה
        </button>
      </div>
      <div className="row">
        <div className="seg">
          <button type="button" className={end === 'count' ? 'on' : ''} onClick={() => onChange({ ...value, count: value.count ?? 10, until: null, endless: false })}>
            מספר מופעים
          </button>
          <button type="button" className={end === 'until' ? 'on' : ''} onClick={() => onChange({ ...value, count: null, until: value.until ?? '', endless: false })}>
            עד תאריך
          </button>
          <button type="button" className={end === 'endless' ? 'on' : ''} onClick={() => onChange({ ...value, count: null, until: null, endless: true })}>
            ללא סוף
          </button>
        </div>
        {end === 'count' && (
          <input className="input" type="number" min={1} style={{ width: 80 }} value={value.count ?? 1}
            onChange={(e) => onChange({ ...value, count: Math.max(1, Number(e.target.value) || 1) })} />
        )}
        {end === 'until' && (
          <input className="input" type="date" style={{ width: 'auto' }} value={value.until ?? ''} onChange={(e) => onChange({ ...value, until: e.target.value })} />
        )}
      </div>
      {end === 'endless' && <span className="small muted">המועדים נפרסים תמיד 12 חודשים קדימה.</span>}
    </div>
  );
}

export function describeRecurrence(r: Recurrence): string {
  const every = r.interval === 1 ? `כל ${FREQ_LABELS[r.freq]}` : `כל ${r.interval} ${FREQ_LABELS[r.freq]}`;
  if (r.endless) return `${every}, ללא סוף`;
  if (r.until) return `${every}, עד ${r.until.split('-').reverse().join('.')}`;
  return `${every}, ${r.count} פעמים`;
}
