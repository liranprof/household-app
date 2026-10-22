import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { enqueue } from '@/core/offline/queue';
import { useOnline } from '@/core/offline/useOnline';
import { localToIso } from '@/core/format';
import { Sheet } from '@/core/ui/Sheet';
import { useToast, errorText } from '@/core/ui/Toast';
import type { ItemLocation } from '@shared/location.ts';
import type { Recurrence } from '@shared/tasks.ts';
import { LocationInput } from '@/modules/location/LocationInput';
import { RecurrenceEditor } from '@/modules/tasks/RecurrenceEditor';
import { UNITS } from '@/modules/shopping/constants';
import { useCategories } from '@/modules/shopping/categories';
import { ExpenseFields, emptyExpense, type ExpenseDraft } from '@/modules/expenses/ExpenseFields';
import { FinalizeSheet } from '@/modules/expenses/PaymentPanel';
import type { PaymentMethod } from '@/modules/expenses/constants';
import { ITEM_KINDS, KIND_LABELS, KIND_ROUTES, QUEUE_OP_CREATE, type ItemKind } from './constants';
import { AssigneePicker, DueInput, VisibilityPicker, defaultAssignees } from './fields';
import { createItem, type NewItemInput } from './api';

export function AddItemSheet({ initialKind, onClose }: { initialKind: ItemKind; onClose: () => void }) {
  const { me, userId, prefs, activeMembers } = useSession();
  const online = useOnline();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);

  const [kind, setKind] = useState<ItemKind>(initialKind);
  const [title, setTitle] = useState('');
  const [more, setMore] = useState(false);
  const [notes, setNotes] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [assignees, setAssignees] = useState(() => defaultAssignees(prefs.default_assignee, userId, activeMembers.map((m) => m.user_id)));
  const [visibility, setVisibility] = useState<'shared' | 'private'>('shared');
  const [location, setLocation] = useState<ItemLocation | null>(null);
  const [recurrence, setRecurrence] = useState<Recurrence | null>(null);
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [expense, setExpense] = useState<ExpenseDraft>(emptyExpense);
  const [alreadyPaid, setAlreadyPaid] = useState(false);
  const [askFinal, setAskFinal] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const { list: shoppingCats } = useCategories('shopping');

  const isPrivate = kind === 'expense' ? expense.private_mode !== 'shared' : visibility === 'private';

  const submit = async (final?: { amount: number; method: PaymentMethod }) => {
    if (!title.trim() || busy) return;
    if (kind === 'expense' && alreadyPaid && !final) {
      if (expense.amount == null || !expense.method) return setAskFinal(true);
      final = { amount: expense.amount, method: expense.method };
    }
    const input: NewItemInput = {
      clientId: crypto.randomUUID(),
      householdId: me.household_id,
      kind,
      title: title.trim(),
      notes: notes.trim() || null,
      dueAt: dueDate ? localToIso(dueDate, dueTime || null) : null,
      dueHasTime: !!(dueDate && dueTime),
      assignees: isPrivate ? assignees.filter((a) => a === userId) : assignees,
      visibility: isPrivate ? 'private' : 'shared',
      location: kind === 'task' || kind === 'errand' ? location : null,
      recurrence: (kind === 'task' || kind === 'errand') && dueDate ? recurrence : null,
      openedAt: new Date().toISOString(),
      shopping: kind === 'shopping' ? { quantity: quantity ? Number(quantity) : null, unit: unit || null, category_id: categoryId || null } : undefined,
      expense: kind === 'expense' ? (final ? { ...expense, amount: final.amount, method: final.method, is_estimate: false } : expense) : undefined,
      alreadyPaid: kind === 'expense' && final ? final : null,
    };

    setBusy(true);
    try {
      if (!online) {
        await enqueue(QUEUE_OP_CREATE, input, files);
        onClose();
        navigate('/pending');
        return;
      }
      const id = await createItem(input, files);
      for (const k of ['items', 'calendar', 'today']) void qc.invalidateQueries({ queryKey: [k] });
      onClose();
      navigate(KIND_ROUTES[kind], { state: { highlight: id } });
    } catch (err) {
      if (!navigator.onLine || err instanceof TypeError) {
        await enqueue(QUEUE_OP_CREATE, input, files);
        onClose();
        navigate('/pending');
      } else {
        toast(errorText(err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="הוספה" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="seg" role="group" aria-label="סוג">
          {ITEM_KINDS.map((k) => (
            <button key={k} type="button" className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
              {KIND_LABELS[k]}
            </button>
          ))}
        </div>
        <input className="input" autoFocus placeholder="כותרת" value={title} onChange={(e) => setTitle(e.target.value)} />

        {!more && (
          <button type="button" className="btn ghost" onClick={() => setMore(true)}>
            עוד אפשרויות ▾
          </button>
        )}

        {more && (
          <div className="stack">
            {kind === 'shopping' && (
              <div className="row nowrap">
                <label className="field" style={{ width: 90 }}>
                  <span>כמות</span>
                  <input className="input" type="number" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
                </label>
                <label className="field" style={{ width: 110 }}>
                  <span>יחידה</span>
                  <select className="input" value={unit} onChange={(e) => setUnit(e.target.value)}>
                    <option value="">—</option>
                    {UNITS.map((u) => <option key={u}>{u}</option>)}
                  </select>
                </label>
                <label className="field grow">
                  <span>קטגוריה</span>
                  <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} disabled={!online}>
                    <option value="">{online ? 'לפי המאגר' : 'תתעדכן אחרי השליחה'}</option>
                    {shoppingCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              </div>
            )}

            {kind === 'expense' && <ExpenseFields value={expense} onChange={setExpense} />}
            {kind === 'expense' && (
              <label className="toggle">
                <input type="checkbox" checked={alreadyPaid} onChange={(e) => setAlreadyPaid(e.target.checked)} />
                כבר שולם
              </label>
            )}

            <DueInput date={dueDate} time={dueTime} onChange={(d, t) => { setDueDate(d); setDueTime(t); }} />

            {(kind === 'task' || kind === 'errand') && (
              <>
                <RecurrenceEditor value={recurrence} onChange={setRecurrence} hasDue={!!dueDate} />
                <LocationInput value={location} onChange={setLocation} />
              </>
            )}

            <div className="field">
              <span>באחריות</span>
              <AssigneePicker value={assignees} onChange={setAssignees} privateItem={isPrivate} />
            </div>

            {(kind === 'task' || kind === 'errand') && (
              <div className="field">
                <span>נראות</span>
                <VisibilityPicker value={visibility} onChange={setVisibility} />
              </div>
            )}

            <label className="field">
              <span>הערות</span>
              <textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>

            <div className="row">
              <button type="button" className="btn small" onClick={() => fileInput.current?.click()}>
                📷 צילום / מסמך
              </button>
              {files.map((f, i) => (
                <span key={i} className="chip">
                  {f.name}
                  <button type="button" className="icon-btn" onClick={() => setFiles(files.filter((_, j) => j !== i))}>✕</button>
                </span>
              ))}
              <input
                ref={fileInput}
                type="file"
                hidden
                multiple
                accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
                capture={undefined}
                onChange={(e) => setFiles([...files, ...Array.from(e.target.files ?? [])])}
              />
            </div>
          </div>
        )}

        <button type="submit" className="btn primary" disabled={!title.trim() || busy}>
          {busy ? 'שומר…' : 'הוסף'}
        </button>
        {!online && <span className="small muted">אין חיבור — הפריט יישלח כשהחיבור יחזור.</span>}
      </form>
      {askFinal && (
        <FinalizeSheet
          initialAmount={expense.amount}
          initialMethod={expense.method}
          onClose={() => setAskFinal(false)}
          onSubmit={(f) => { setAskFinal(false); void submit(f); }}
        />
      )}
    </Sheet>
  );
}
