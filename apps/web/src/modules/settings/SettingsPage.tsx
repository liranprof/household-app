import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, useSession } from '@/core/auth/AuthProvider';
import { useOnline, RequiresConnection } from '@/core/offline/useOnline';
import { supabase, unwrap } from '@/core/supabase';
import { enablePush, pushPermission } from '@/core/push';
import { isIos, isStandalone } from '@/core/pwa/pwa';
import { clearOfflineData } from '@/core/offline/db';
import { useToast, errorText } from '@/core/ui/Toast';
import type { UserPrefs } from '@/core/types';
import { DEFAULT_ASSIGNEE_OPTIONS, isStrongPassword } from '@shared/users.ts';
import { CategoryManager } from './CategoryManager';

const ASSIGNEE_LABELS = { me: 'אני', all: 'שנינו / כולם', none: 'ללא' } as const;

export function SettingsPage() {
  const online = useOnline();
  const { me, prefs, isAdmin, reload } = useSession();
  const { signOut } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(me.display_name);
  const [draft, setDraft] = useState<UserPrefs>(prefs);
  const [password, setPassword] = useState('');
  const [perm, setPerm] = useState(pushPermission());

  if (!online) return <RequiresConnection />;
  const rd = draft.reminder_defaults;
  const setRd = (patch: Partial<UserPrefs['reminder_defaults']>) => setDraft({ ...draft, reminder_defaults: { ...rd, ...patch } });

  const save = async () => {
    try {
      if (name.trim() && name !== me.display_name) unwrap(await supabase.from('members').update({ display_name: name.trim() }).eq('user_id', me.user_id));
      unwrap(
        await supabase
          .from('user_prefs')
          .update({
            default_assignee: draft.default_assignee,
            reminder_defaults: draft.reminder_defaults,
            quiet_hours: draft.quiet_hours,
            cart_gap_hours: draft.cart_gap_hours,
          })
          .eq('user_id', me.user_id),
      );
      await reload();
      toast('נשמר');
    } catch (err) {
      toast(errorText(err));
    }
  };

  return (
    <>
      <h1 className="page-title">הגדרות</h1>
      {isAdmin && (
        <Link to="/settings/household" className="card row" style={{ textDecoration: 'none', color: 'inherit', marginBottom: 12 }}>
          <b>ניהול משק בית</b><span className="grow" /><span>←</span>
        </Link>
      )}

      <div className="card stack">
        <b>התראות במכשיר הזה</b>
        {perm === 'granted' ? (
          <span className="small">פעילות ✓</span>
        ) : perm === 'unsupported' ? (
          <span className="small muted">{isIos() && !isStandalone() ? 'באייפון: קודם "הוספה למסך הבית" ואז לפתוח מהאייקון.' : 'הדפדפן לא תומך בהתראות.'}</span>
        ) : (
          <button className="btn primary" onClick={async () => {
            try { await enablePush(); setPerm(pushPermission()); toast('ההתראות הופעלו'); } catch (err) { toast(errorText(err)); }
          }}>הפעלת התראות</button>
        )}
      </div>

      <div className="section-title">פרופיל</div>
      <div className="card stack">
        <label className="field"><span>שם</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="field"><span>אימייל</span><input className="input" value={me.email} disabled /></label>
        <div className="row nowrap">
          <input className="input grow" type="password" autoComplete="new-password" placeholder="סיסמה חדשה" value={password} onChange={(e) => setPassword(e.target.value)} />
          <button className="btn" disabled={!isStrongPassword(password)} onClick={async () => {
            const { error } = await supabase.auth.updateUser({ password });
            if (error) toast(error.message); else { setPassword(''); toast('הסיסמה עודכנה'); }
          }}>עדכון</button>
        </div>
      </div>

      <div className="section-title">ברירות מחדל</div>
      <div className="card stack">
        <div className="field">
          <span>אחראי ברירת מחדל לפריט חדש</span>
          <div className="seg">
            {DEFAULT_ASSIGNEE_OPTIONS.map((o) => (
              <button key={o} className={draft.default_assignee === o ? 'on' : ''} onClick={() => setDraft({ ...draft, default_assignee: o })}>{ASSIGNEE_LABELS[o]}</button>
            ))}
          </div>
        </div>
        <label className="field"><span>תאריך עם שעה: דקות לפני</span>
          <input className="input" type="number" min={0} value={rd.timedMinutesBefore} onChange={(e) => setRd({ timedMinutesBefore: Number(e.target.value) })} /></label>
        <label className="field"><span>תאריך בלי שעה: שעת התזכורת באותו יום</span>
          <input className="input" type="time" value={rd.untimedTime} onChange={(e) => setRd({ untimedTime: e.target.value })} /></label>
        <div className="row nowrap">
          <label className="field grow"><span>תשלום: ימים לפני</span>
            <input className="input" type="number" min={0} value={rd.paymentDaysBefore} onChange={(e) => setRd({ paymentDaysBefore: Number(e.target.value) })} /></label>
          <label className="field grow"><span>בשעה</span>
            <input className="input" type="time" value={rd.paymentTime} onChange={(e) => setRd({ paymentTime: e.target.value })} /></label>
        </div>
        <div className="row nowrap">
          <label className="field grow"><span>שעות שקט מ-</span>
            <input className="input" type="time" value={draft.quiet_hours.start} onChange={(e) => setDraft({ ...draft, quiet_hours: { ...draft.quiet_hours, start: e.target.value } })} /></label>
          <label className="field grow"><span>עד</span>
            <input className="input" type="time" value={draft.quiet_hours.end} onChange={(e) => setDraft({ ...draft, quiet_hours: { ...draft.quiet_hours, end: e.target.value } })} /></label>
        </div>
        <label className="field"><span>עגלות קנייה: הפרש שעות בין סימוני "נקנה"</span>
          <input className="input" type="number" min={0.5} step={0.5} value={draft.cart_gap_hours} onChange={(e) => setDraft({ ...draft, cart_gap_hours: Number(e.target.value) })} /></label>
        <button className="btn primary" onClick={save}>שמירה</button>
      </div>

      <div className="section-title">קטגוריות</div>
      <CategoryManager kind="shopping" />

      <div className="section-title">עוד</div>
      <div className="row">
        <Link className="btn" to="/history">היסטוריה</Link>
        <Link className="btn" to="/bin">סל מחזור</Link>
        <Link className="btn" to="/pending">ממתינים לשליחה</Link>
        <button className="btn danger" onClick={async () => { await clearOfflineData(); await signOut(); }}>התנתקות</button>
      </div>
    </>
  );
}
