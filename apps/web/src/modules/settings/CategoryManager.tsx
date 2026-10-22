import { useState } from 'react';
import { useSession } from '@/core/auth/AuthProvider';
import { useToast, errorText } from '@/core/ui/Toast';
import { CategoryToggles, useCategories, useCategoryActions, type DisplayCategory } from '@/modules/shopping/categories';

/**
 * Personal name + order for every category, plus (by permission) adding, deleting and renaming the
 * system name. Shopping: anyone adds/deletes custom ones; system rename by request. Expense: admins only.
 */
export function CategoryManager({ kind }: { kind: 'shopping' | 'expense' }) {
  const cats = useCategories(kind);
  const actions = useCategoryActions();
  const { isAdmin } = useSession();
  const toast = useToast();
  const [newName, setNewName] = useState('');
  const canAdd = kind === 'shopping' || isAdmin;

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      if (ok) toast(ok);
    } catch (err) {
      toast(errorText(err));
    }
  };

  const move = (idx: number, dir: -1 | 1) => {
    const ids = cats.list.map((c) => c.id);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    if (cats.order !== 'mine') cats.setOrder('mine');
    void run(() => actions.saveOrder(ids));
  };

  return (
    <div className="card stack">
      <CategoryToggles {...cats} />
      {cats.list.map((c, idx) => (
        <CategoryRow key={c.id} c={c} kind={kind} onUp={() => move(idx, -1)} onDown={() => move(idx, 1)} run={run} />
      ))}
      {canAdd && (
        <div className="row nowrap">
          <input className="input grow" placeholder="קטגוריה חדשה" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button className="btn" disabled={!newName.trim()} onClick={() => run(async () => { await actions.add(kind, newName); setNewName(''); })}>הוספה</button>
        </div>
      )}
    </div>
  );
}

function CategoryRow({
  c,
  kind,
  onUp,
  onDown,
  run,
}: {
  c: DisplayCategory;
  kind: 'shopping' | 'expense';
  onUp: () => void;
  onDown: () => void;
  run: (fn: () => Promise<unknown>, ok?: string) => Promise<void>;
}) {
  const actions = useCategoryActions();
  const { isAdmin, userId } = useSession();
  const [personal, setPersonal] = useState(c.personalName ?? '');
  const [system, setSystem] = useState<string | null>(null);
  const canDelete = !c.is_default && (kind === 'shopping' || isAdmin);
  // default shopping categories: request + admin approval; custom ones: whoever added requests; expense: admin
  const canRequestRename = kind === 'expense' ? isAdmin : c.is_default || c.created_by === userId || isAdmin;

  return (
    <div className="stack" style={{ borderBottom: '1px solid var(--border)', paddingBottom: 6 }}>
      <div className="row nowrap">
        <span className="grow"><b>{c.system_name}</b>{c.is_default && <span className="muted small"> · ברירת מחדל</span>}</span>
        <button className="icon-btn" onClick={onUp} aria-label="למעלה">▲</button>
        <button className="icon-btn" onClick={onDown} aria-label="למטה">▼</button>
        {canDelete && (
          <button className="icon-btn" aria-label="מחיקה" title={kind === 'shopping' ? 'המוצרים יעברו ל"שונות"' : 'מחיקה'}
            onClick={() => run(() => actions.remove(c.id))}>✕</button>
        )}
      </div>
      <div className="row nowrap small">
        <input className="input grow" placeholder="שם אישי (רק אצלך)" value={personal} onChange={(e) => setPersonal(e.target.value)}
          onBlur={() => personal !== (c.personalName ?? '') && run(() => actions.setPersonal(c.id, { personal_name: personal.trim() || null }))} />
        {c.personalName && (
          <button className="btn small ghost" onClick={() => run(async () => { await actions.resetPersonalName(c.id); setPersonal(''); })}>החזר לשם המערכת</button>
        )}
        {canRequestRename && system === null && <button className="btn small ghost" onClick={() => setSystem(c.system_name)}>שינוי שם מערכת</button>}
      </div>
      {system !== null && (
        <div className="row nowrap small">
          <input className="input grow" value={system} onChange={(e) => setSystem(e.target.value)} />
          <button className="btn small" disabled={!system.trim() || system === c.system_name}
            onClick={() => run(async () => {
              const applied = await actions.renameSystem(c.id, system);
              setSystem(null);
              if (!applied) throw new Error('הבקשה נשלחה למנהלים. השם ישתנה אחרי האישור.');
            })}>{isAdmin ? 'שמירה' : 'שליחת בקשה'}</button>
          <button className="btn small ghost" onClick={() => setSystem(null)}>ביטול</button>
        </div>
      )}
    </div>
  );
}
