import { useState } from 'react';
import { fmtDate, fmtMoney } from '@/core/format';
import { Confirm, Sheet } from '@/core/ui/Sheet';
import { useToast, errorText } from '@/core/ui/Toast';
import type { ItemFull } from '@/core/types';
import { useInvalidateItems } from '@/modules/items/hooks';
import { UNDO_TOAST_MS } from '@/modules/items/constants';
import { METHOD_LABELS, PAYMENT_METHODS, type PaymentMethod } from './constants';
import { closeBalance, markExpensePaid, setPaymentStatus, updatePayment } from './api';

export function PaymentPanel({ item }: { item: ItemFull }) {
  const toast = useToast();
  const invalidate = useInvalidateItems();
  const det = item.expense_details;
  const payments = item.expense_payments.filter((p) => p.status !== 'cancelled');
  const paid = payments.filter((p) => p.status === 'paid');
  const balance = payments.filter((p) => p.status === 'open').reduce((s, p) => s + Number(p.amount), 0);
  const [finalize, setFinalize] = useState(false);
  const [closeMode, setCloseMode] = useState<'paid' | 'cancelled' | null>(null);
  const open = item.status === 'open';

  const doMark = async (final?: { amount: number; method: PaymentMethod }) => {
    try {
      const pid = await markExpensePaid(item.id, final);
      invalidate();
      toast({ text: 'שולם', undo: async () => { await setPaymentStatus(pid, 'open'); invalidate(); } });
    } catch (err) {
      toast(errorText(err));
    }
  };

  const onPaid = () => {
    if (!det?.amount || det.is_estimate || !det.method) setFinalize(true);
    else void doMark();
  };

  // closing the balance runs after the undo window, so "ביטול" simply never sends it
  const runClose = (mode: 'paid' | 'cancelled') => {
    let undone = false;
    toast({ text: 'היתרה נסגרה', undo: () => { undone = true; } });
    setTimeout(async () => {
      if (undone) return;
      try {
        await closeBalance(item.id, mode);
        invalidate();
      } catch (err) {
        toast(errorText(err));
      }
    }, UNDO_TOAST_MS);
  };

  const openCount = payments.filter((p) => p.status === 'open').length;
  const paidSum = paid.reduce((s, p) => s + Number(p.amount), 0);
  const closeText =
    closeMode === 'paid'
      ? `יירשם תשלום אחד של ${fmtMoney(balance || det?.amount || 0)}, וההוצאה תיסגר.`
      : `${openCount} תשלומים פתוחים יבוטלו, וסכום ההוצאה יעודכן ל-${fmtMoney(paidSum)}.`;

  return (
    <div className="card stack">
      {payments.length > 0 && (
        <>
          <div className="row">
            <b>שולמו {paid.length} מתוך {payments.length}</b>
            <span className="grow" />
            {balance > 0 && <span>יתרה {fmtMoney(balance)}</span>}
          </div>
          <div className="progress"><div style={{ width: `${(paid.length / payments.length) * 100}%` }} /></div>
          {item.expense_payments.map((p) => (
            <div key={p.id} className="row nowrap small">
              <span style={{ width: 90 }}>תשלום {p.seq} מתוך {item.expense_payments.length}</span>
              {p.status === 'open' ? (
                <input className="input" type="number" style={{ width: 100 }} defaultValue={p.amount}
                  onBlur={async (e) => {
                    const v = Number(e.target.value);
                    if (v !== Number(p.amount)) { await updatePayment(p.id, { amount: v }); invalidate(); }
                  }} />
              ) : (
                <span style={{ width: 100 }}>{fmtMoney(p.amount)}</span>
              )}
              <span className="grow">{fmtDate(p.due_on)}</span>
              {p.status === 'paid' && <span className="chip strong">שולם</span>}
              {p.status === 'cancelled' && <span className="chip">בוטל</span>}
              {p.status === 'open' && (
                <button className="btn small primary" onClick={async () => {
                  try {
                    await setPaymentStatus(p.id, 'paid');
                    invalidate();
                    toast({ text: `שולם · תשלום ${p.seq}`, undo: async () => { await setPaymentStatus(p.id, 'open'); invalidate(); } });
                  } catch (err) { toast(errorText(err)); }
                }}>שולם</button>
              )}
            </div>
          ))}
        </>
      )}
      {open && (
        <div className="row">
          {payments.length === 0 && <button className="btn primary" onClick={onPaid}>שולם</button>}
          <button className="btn" onClick={() => setCloseMode('paid')}>סגור יתרה: שולמה כל היתרה</button>
          {payments.length > 0 && <button className="btn" onClick={() => setCloseMode('cancelled')}>סגור יתרה: בוטלה היתרה</button>}
        </div>
      )}
      {finalize && det && (
        <FinalizeSheet
          initialAmount={det.amount}
          initialMethod={det.method}
          onClose={() => setFinalize(false)}
          onSubmit={(f) => { setFinalize(false); void doMark(f); }}
        />
      )}
      {closeMode && (
        <Confirm
          title="סגירת יתרה"
          text={closeText}
          confirmLabel="סגור יתרה"
          onClose={() => setCloseMode(null)}
          onConfirm={() => {
            if (closeMode === 'paid' && payments.length === 0) onPaid();
            else runClose(closeMode);
          }}
        />
      )}
    </div>
  );
}

/** Marking "שולם" requires a final amount and a payment method — that's what goes into the reports. */
export function FinalizeSheet({
  initialAmount,
  initialMethod,
  onSubmit,
  onClose,
}: {
  initialAmount: number | null;
  initialMethod: PaymentMethod | null;
  onSubmit: (f: { amount: number; method: PaymentMethod }) => void;
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(initialAmount?.toString() ?? '');
  const [method, setMethod] = useState<PaymentMethod | ''>(initialMethod ?? '');
  const ok = amount !== '' && Number(amount) >= 0 && method;
  return (
    <Sheet title="סימון שולם" onClose={onClose}>
      <div className="stack">
        <label className="field">
          <span>סכום סופי (₪)</span>
          <input className="input" type="number" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="field">
          <span>אמצעי תשלום</span>
          <select className="input" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
            <option value="">—</option>
            {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
          </select>
        </label>
        <button className="btn primary" disabled={!ok} onClick={() => ok && onSubmit({ amount: Number(amount), method: method as PaymentMethod })}>
          שולם
        </button>
      </div>
    </Sheet>
  );
}
