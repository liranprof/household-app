import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { useOnline, RequiresConnection } from '@/core/offline/useOnline';
import { fmtDateYear, fmtDue, fmtTime, isOverdue, isoToLocalInputs, localToIso } from '@/core/format';
import { useToast, errorText } from '@/core/ui/Toast';
import type { ItemFull } from '@/core/types';
import type { ItemLocation } from '@shared/location.ts';
import type { Recurrence } from '@shared/tasks.ts';
import { LocationInput } from '@/modules/location/LocationInput';
import { RecurrenceEditor, describeRecurrence } from '@/modules/tasks/RecurrenceEditor';
import { OCCURRENCE_LABELS } from '@/modules/tasks/constants';
import { UNITS } from '@/modules/shopping/constants';
import { useCategories } from '@/modules/shopping/categories';
import { ExpenseFields, expenseDraftOf, type ExpenseDraft } from '@/modules/expenses/ExpenseFields';
import { PaymentPanel } from '@/modules/expenses/PaymentPanel';
import { SnoozeBar } from '@/modules/notifications/SnoozeBar';
import { DONE_LABELS, KIND_LABELS, STATUS_LABELS } from './constants';
import { AssigneePicker, DueInput, Toggle, VisibilityPicker } from './fields';
import {
  fetchItem,
  moveToBin,
  purgeFromBin,
  restoreFromBin,
  setItemStatus,
  setOccurrenceStatus,
  updateExpense,
  updateItem,
  updateShopping,
} from './api';
import { useInvalidateItems } from './hooks';
import { AttachmentsPanel } from './AttachmentsPanel';
import { HistoryLog } from './HistoryLog';
import { effectiveDue } from './ItemRow';

export function ItemPage() {
  const { id } = useParams<{ id: string }>();
  const online = useOnline();
  const { data: item, isLoading, error } = useQuery({ queryKey: ['item', id], queryFn: () => fetchItem(id!), enabled: online && !!id });

  if (!online) return <RequiresConnection />;
  if (isLoading) return <div className="empty">טוען…</div>;
  if (error) return <div className="empty danger">{(error as Error).message}</div>;
  if (!item) return <div className="empty">הפריט לא נמצא (אולי נמחק או שאין לך גישה)</div>;
  return <ItemEditor key={item.id + item.updated_at} item={item} />;
}

const OFFSET_OPTIONS = [
  { v: '', label: 'לפי ברירת המחדל' },
  { v: '0', label: 'בזמן היעד' },
  { v: '15', label: '15 דקות לפני' },
  { v: '60', label: 'שעה לפני' },
  { v: '180', label: '3 שעות לפני' },
  { v: '1440', label: 'יום לפני' },
  { v: '10080', label: 'שבוע לפני' },
];

function ItemEditor({ item }: { item: ItemFull }) {
  const { userId, nameOf, activeMembers } = useSession();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const invalidate = useInvalidateItems();
  const { list: shoppingCats } = useCategories('shopping');

  const inBinOnly = !item.shared_with.includes(userId);
  const due0 = isoToLocalInputs(item.due_at);
  const [title, setTitle] = useState(item.title);
  const [notes, setNotes] = useState(item.notes ?? '');
  const [dueDate, setDueDate] = useState(due0.date);
  const [dueTime, setDueTime] = useState(item.due_has_time ? due0.time : '');
  const [assignees, setAssignees] = useState(item.assignees);
  const [visibility, setVisibility] = useState(item.visibility);
  const [location, setLocation] = useState<ItemLocation | null>(item.location);
  const [recurrence, setRecurrence] = useState<Recurrence | null>(item.recurrence);
  const [offset, setOffset] = useState(item.reminder_offset_minutes?.toString() ?? '');
  const [designator, setDesignator] = useState(item.designator_id);
  const [kind, setKind] = useState(item.kind);
  const [quantity, setQuantity] = useState(item.shopping_details?.quantity?.toString() ?? '');
  const [unit, setUnit] = useState(item.shopping_details?.unit ?? '');
  const [categoryId, setCategoryId] = useState(item.shopping_details?.category_id ?? '');
  const [expense, setExpense] = useState<ExpenseDraft | null>(item.expense_details ? expenseDraftOf(item.expense_details) : null);
  const [notify, setNotify] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (params.get('remind')) document.getElementById('snooze')?.scrollIntoView({ block: 'center' });
  }, [params]);

  const isCreator = item.created_by === userId;
  const isPrivate = kind === 'expense' ? expense?.private_mode !== 'shared' : visibility === 'private';
  const someoneElseResponsible = item.assignees.some((a) => a !== userId);
  const dueAt = dueDate ? localToIso(dueDate, dueTime || null) : null;
  const open = item.status === 'open';
  const due = effectiveDue(item);

  const save = async () => {
    setSaving(true);
    try {
      await updateItem(
        item.id,
        {
          title: title.trim() || item.title,
          notes: notes || null,
          due_at: dueAt,
          due_has_time: !!(dueDate && dueTime),
          assignees: isPrivate ? assignees.filter((a) => a === userId) : assignees,
          visibility: kind === 'expense' ? item.visibility : visibility,
          location,
          recurrence: dueAt ? recurrence : null,
          reminder_offset_minutes: offset === '' ? null : Number(offset),
          designator_id: designator,
          kind,
        },
        notify,
      );
      if (item.kind === 'shopping') {
        await updateShopping(item.id, { quantity: quantity ? Number(quantity) : null, unit: unit || null, category_id: categoryId || null });
      }
      if (item.kind === 'expense' && expense) {
        const patch = expenseDraftOf(expense);
        await updateExpense(item.id, isCreator ? patch : { ...patch, private_mode: item.expense_details!.private_mode });
      }
      invalidate();
      toast('נשמר');
    } catch (err) {
      toast(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const mark = async (status: 'done' | 'cancelled' | 'open') => {
    try {
      await setItemStatus(item.id, status);
      invalidate();
      const label = status === 'done' ? DONE_LABELS[item.kind] : status === 'cancelled' ? 'בוטל' : 'הוחזר לפתוח';
      toast({ text: label, undo: async () => { await setItemStatus(item.id, item.status); invalidate(); } });
    } catch (err) {
      toast(errorText(err));
    }
  };

  const toBin = async () => {
    try {
      await moveToBin(item.id);
      invalidate();
      toast({ text: 'הועבר לסל', undo: async () => { await restoreFromBin(item.id); invalidate(); } });
      navigate(-1);
    } catch (err) {
      toast(errorText(err));
    }
  };

  if (inBinOnly) {
    return (
      <div className="stack">
        <h1 className="page-title">{item.title}</h1>
        <div className="card">הפריט נמצא בסל שלך. אפשר לשחזר או למחוק סופית.</div>
        <div className="row">
          <button className="btn primary" onClick={async () => { await restoreFromBin(item.id); invalidate(); }}>שחזור</button>
          <button className="btn danger" onClick={async () => { await purgeFromBin(item.id); invalidate(); navigate('/bin'); }}>מחיקה סופית</button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <div className="row nowrap">
        <span className={`chip kind-${item.kind}`} style={{ borderColor: 'var(--kind)' }}>{KIND_LABELS[item.kind]}</span>
        {!open && <span className="chip">{STATUS_LABELS[item.status]}</span>}
        {open && isOverdue(due.at, due.hasTime) && <span className="chip danger">באיחור</span>}
        {item.visibility === 'private' && <span className="chip">🔒</span>}
        <span className="grow" />
        <button className="icon-btn" onClick={toBin} title="העברה לסל" aria-label="העברה לסל">🗑</button>
      </div>

      <input className="input" style={{ fontSize: '1.2rem', fontWeight: 600 }} value={title} onChange={(e) => setTitle(e.target.value)} />

      <div className="small muted">🔒 נפתח {fmtDateYear(item.opened_at)} {fmtTime(item.opened_at)} · {nameOf(item.created_by)}</div>

      {/* status actions */}
      {item.kind !== 'expense' && !item.recurrence && (
        <div className="row">
          {open ? (
            <>
              <button className="btn primary" onClick={() => mark('done')}>{DONE_LABELS[item.kind]}</button>
              <button className="btn" onClick={() => mark('cancelled')}>ביטול הפריט</button>
            </>
          ) : (
            <button className="btn" onClick={() => mark('open')}>החזר לפתוח</button>
          )}
        </div>
      )}
      {item.kind === 'expense' && <PaymentPanel item={item} />}
      {item.recurrence && (
        <div className="card stack">
          <div className="row">
            <b>🔁 {describeRecurrence(item.recurrence)}</b>
            <span className="grow" />
            {open ? (
              <button className="btn small" onClick={() => mark('cancelled')}>ביטול המשימה</button>
            ) : (
              <button className="btn small" onClick={() => mark('open')}>החזר לפתוח</button>
            )}
          </div>
          <div style={{ maxHeight: 260, overflowY: 'auto' }} className="stack">
            {item.task_occurrences.map((o) => (
              <div key={o.id} className={`row nowrap small${o.status === 'open' && isOverdue(o.due_at, item.due_has_time) ? ' danger' : ''}`}>
                <span className="grow">{fmtDue(o.due_at, item.due_has_time)}</span>
                {o.status !== 'open' ? (
                  <>
                    <span className="chip">{OCCURRENCE_LABELS[o.status]}{o.done_by ? ` · ${nameOf(o.done_by)}` : ''}</span>
                    {o.status !== 'cancelled' && (
                      <button className="btn small ghost" onClick={async () => { await setOccurrenceStatus(o.id, 'open'); invalidate(); }}>החזר</button>
                    )}
                  </>
                ) : (
                  <>
                    <button className="btn small primary" onClick={async () => {
                      await setOccurrenceStatus(o.id, 'done'); invalidate();
                      toast({ text: 'בוצע', undo: async () => { await setOccurrenceStatus(o.id, 'open'); invalidate(); } });
                    }}>בוצע</button>
                    <button className="btn small" onClick={async () => {
                      await setOccurrenceStatus(o.id, 'skipped'); invalidate();
                      toast({ text: 'דולג', undo: async () => { await setOccurrenceStatus(o.id, 'open'); invalidate(); } });
                    }}>דולג</button>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {open && (due.at || item.recurrence) && (
        <div id="snooze">
          <SnoozeBar
            itemId={item.id}
            rowId={params.get('row')}
            dueAt={due.at}
            hasTime={due.hasTime}
          />
        </div>
      )}

      {/* fields */}
      {(item.kind === 'task' || item.kind === 'errand') && (
        <div className="seg">
          <button className={kind === 'task' ? 'on' : ''} onClick={() => setKind('task')}>משימה</button>
          <button className={kind === 'errand' ? 'on' : ''} onClick={() => setKind('errand')}>סידור</button>
        </div>
      )}

      {item.kind === 'shopping' && (
        <div className="row nowrap">
          <label className="field" style={{ width: 90 }}>
            <span>כמות</span>
            <input className="input" type="number" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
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
            <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {shoppingCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        </div>
      )}

      {item.kind === 'expense' && expense && <ExpenseFields value={expense} onChange={setExpense} canChangePrivacy={isCreator} />}

      <DueInput date={dueDate} time={dueTime} onChange={(d, t) => { setDueDate(d); setDueTime(t); }} />

      {(kind === 'task' || kind === 'errand') && (
        <>
          <RecurrenceEditor value={recurrence} onChange={setRecurrence} hasDue={!!dueDate} />
          {item.recurrence && <span className="small muted">שינוי התדירות מחשב מחדש רק את המועדים הפתוחים בעתיד.</span>}
          <LocationInput value={location} onChange={setLocation} />
        </>
      )}

      <div className="field">
        <span>באחריות</span>
        <AssigneePicker value={assignees} onChange={setAssignees} privateItem={isPrivate} />
      </div>

      {assignees.length === 0 && !isPrivate && (
        <label className="field">
          <span>ממנה (מחליט מי יהיה האחראי)</span>
          <select className="input" value={designator ?? ''} disabled={designator !== userId} onChange={(e) => setDesignator(e.target.value)}>
            {activeMembers.filter((m) => item.shared_with.includes(m.user_id)).map((m) => (
              <option key={m.user_id} value={m.user_id}>{nameOf(m.user_id)}</option>
            ))}
          </select>
        </label>
      )}

      {(item.kind === 'task' || item.kind === 'errand') && (
        <div className="field">
          <span>נראות</span>
          <VisibilityPicker value={visibility} onChange={setVisibility} disabled={!isCreator} />
        </div>
      )}

      {dueDate && (
        <label className="field">
          <span>תזכורת</span>
          <select className="input" value={offset} onChange={(e) => setOffset(e.target.value)}>
            {OFFSET_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
          </select>
        </label>
      )}

      <label className="field">
        <span>הערות</span>
        <textarea className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>

      <div className="row" style={{ position: 'sticky', bottom: 'calc(var(--nav-h) + 8px)', background: 'var(--bg)', padding: '8px 0' }}>
        <button className="btn primary" onClick={save} disabled={saving}>שמור</button>
        {someoneElseResponsible && <Toggle checked={notify} onChange={setNotify} label="שלח התראה" />}
      </div>

      <AttachmentsPanel item={item} />
      <HistoryLog itemId={item.id} />
    </div>
  );
}
