import type { ExpenseDetails } from '@/core/types';
import { useCategories } from '@/modules/shopping/categories';
import { METHOD_LABELS, PAYMENT_METHODS, PRIVATE_MODES, PRIVATE_MODE_HINTS, PRIVATE_MODE_LABELS } from './constants';

export type ExpenseDraft = Omit<ExpenseDetails, 'item_id'>;

export const emptyExpense = (): ExpenseDraft => ({
  amount: null,
  is_estimate: true,
  payee: null,
  category_id: null,
  method: null,
  card_label: null,
  card_last4: null,
  installments: 1,
  first_charge_on: null,
  private_mode: 'shared',
});

/** Editable columns only (drops item_id). */
export const expenseDraftOf = (e: ExpenseDraft): ExpenseDraft => ({
  amount: e.amount,
  is_estimate: e.is_estimate,
  payee: e.payee,
  category_id: e.category_id,
  method: e.method,
  card_label: e.card_label,
  card_last4: e.card_last4,
  installments: e.installments,
  first_charge_on: e.first_charge_on,
  private_mode: e.private_mode,
});

export function ExpenseFields({
  value,
  onChange,
  canChangePrivacy = true,
}: {
  value: ExpenseDraft;
  onChange: (v: ExpenseDraft) => void;
  canChangePrivacy?: boolean;
}) {
  const { list: categories } = useCategories('expense');
  const set = (patch: Partial<ExpenseDraft>) => onChange({ ...value, ...patch });

  return (
    <div className="stack">
      <div className="row nowrap">
        <label className="field grow">
          <span>סכום (₪)</span>
          <input className="input" type="number" inputMode="decimal" min={0} step="0.01" value={value.amount ?? ''}
            onChange={(e) => set({ amount: e.target.value === '' ? null : Number(e.target.value) })} />
        </label>
        <div className="field">
          <span>&nbsp;</span>
          <div className="seg">
            <button type="button" className={value.is_estimate ? 'on' : ''} onClick={() => set({ is_estimate: true })}>הערכה</button>
            <button type="button" className={!value.is_estimate ? 'on' : ''} onClick={() => set({ is_estimate: false })}>סופי</button>
          </div>
        </div>
      </div>
      <label className="field">
        <span>למי משלמים</span>
        <input className="input" value={value.payee ?? ''} onChange={(e) => set({ payee: e.target.value || null })} />
      </label>
      <label className="field">
        <span>קטגוריה</span>
        <select className="input" value={value.category_id ?? ''} onChange={(e) => set({ category_id: e.target.value || null })}>
          <option value="">—</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>אמצעי תשלום</span>
        <select className="input" value={value.method ?? ''} onChange={(e) => set({ method: (e.target.value || null) as ExpenseDraft['method'] })}>
          <option value="">—</option>
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>{METHOD_LABELS[m]}</option>
          ))}
        </select>
      </label>
      {value.method === 'credit' && (
        <div className="row nowrap">
          <label className="field grow">
            <span>כינוי לכרטיס</span>
            <input className="input" value={value.card_label ?? ''} onChange={(e) => set({ card_label: e.target.value || null })} />
          </label>
          <label className="field" style={{ width: 120 }}>
            <span>4 ספרות אחרונות</span>
            <input className="input" inputMode="numeric" maxLength={4} pattern="[0-9]{4}" value={value.card_last4 ?? ''}
              onChange={(e) => set({ card_last4: e.target.value.replace(/\D/g, '').slice(0, 4) || null })} />
          </label>
        </div>
      )}
      <div className="row nowrap">
        <label className="field" style={{ width: 120 }}>
          <span>מספר תשלומים</span>
          <input className="input" type="number" min={1} max={120} value={value.installments}
            onChange={(e) => set({ installments: Math.min(120, Math.max(1, Number(e.target.value) || 1)) })} />
        </label>
        {value.installments > 1 && (
          <label className="field grow">
            <span>תאריך החיוב הראשון</span>
            <input className="input" type="date" value={value.first_charge_on ?? ''} onChange={(e) => set({ first_charge_on: e.target.value || null })} />
          </label>
        )}
      </div>
      {canChangePrivacy && (
        <div className="field">
          <span>נראות</span>
          <div className="seg">
            {PRIVATE_MODES.map((m) => (
              <button key={m} type="button" className={value.private_mode === m ? 'on' : ''} onClick={() => set({ private_mode: m })}>
                {PRIVATE_MODE_LABELS[m]}
              </button>
            ))}
          </div>
          <span className="small muted">{PRIVATE_MODE_HINTS[value.private_mode]}</span>
        </div>
      )}
    </div>
  );
}
