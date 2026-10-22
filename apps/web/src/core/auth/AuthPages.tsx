import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { supabase } from '@/core/supabase';
import { MIN_PASSWORD_LENGTH, isStrongPassword } from '@shared/users.ts';
import { useAuth } from './AuthProvider';

const PASSWORD_HINT = `לפחות ${MIN_PASSWORD_LENGTH} תווים, עם אותיות וספרות`;

/** Asks the setup-owner function whether the household still needs its first-time setup (null while asking). */
function useNeedsSetup(): boolean | null {
  const [needs, setNeeds] = useState<boolean | null>(null);
  useEffect(() => {
    supabase.functions
      .invoke('setup-owner', { body: { action: 'status' } })
      .then(({ data }) => setNeeds(data?.needsSetup === true))
      .catch(() => setNeeds(false));
  }, []);
  return needs;
}

/** Email + password + "שכחתי סיסמה". No sign-up link — joining is by invitation only. */
export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needsSetup = useNeedsSetup();

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setMsg(error.message === 'Invalid login credentials' ? 'אימייל או סיסמה שגויים' : error.message);
  };

  const forgot = async () => {
    if (!email.trim()) return setMsg('כתבו את האימייל ואז "שכחתי סיסמה"');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/set-password` });
    setMsg(error ? error.message : 'אם האימייל רשום, נשלח אליו קישור לבחירת סיסמה חדשה.');
  };

  return (
    <div className="auth-page">
      <form className="card stack" onSubmit={login}>
        <h1 style={{ margin: 0 }}>ניהול הבית</h1>
        <label className="field"><span>אימייל</span>
          <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label className="field"><span>סיסמה</span>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        <button className="btn primary" disabled={busy}>כניסה</button>
        <button type="button" className="btn ghost" onClick={forgot}>שכחתי סיסמה</button>
        {msg && <div className="small">{msg}</div>}
        {needsSetup === true && (
          <Link className="btn" to="/setup">הגדרה ראשונית של הבעלים</Link>
        )}
      </form>
    </div>
  );
}

/**
 * First visit ever: the owner creates their account and the household in one step.
 * Requires the one-time setup code from the server env (SETUP_CODE). Gone once a household exists.
 */
export function SetupOwnerPage() {
  const navigate = useNavigate();
  const needsSetup = useNeedsSetup();
  const [household, setHousehold] = useState('הבית שלנו');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStrongPassword(password)) return setMsg(PASSWORD_HINT);
    if (password !== confirm) return setMsg('הסיסמאות לא זהות');
    setBusy(true);
    setMsg(null);
    try {
      const { data, error } = await supabase.functions.invoke('setup-owner', {
        body: { action: 'create', setupCode: code, email: email.trim(), password, displayName: name.trim(), householdName: household.trim() },
      });
      if (error) {
        const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
        throw new Error(body?.error ?? error.message);
      }
      if (data?.error) throw new Error(data.error);
      const { error: loginError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (loginError) throw new Error(loginError.message);
      navigate('/', { replace: true });
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'משהו השתבש');
    } finally {
      setBusy(false);
    }
  };

  // once a household exists the setup screen is gone (the server refuses it too)
  if (needsSetup === null) return <div className="empty">טוען…</div>;
  if (!needsSetup) return <Navigate to="/" replace />;

  return (
    <div className="auth-page">
      <form className="card stack" onSubmit={submit}>
        <h1 style={{ margin: 0 }}>הגדרה ראשונית</h1>
        <span className="small muted">יוצרים את חשבון הבעלים ואת משק הבית. את שאר בני הבית מזמינים אחר כך מההגדרות.</span>
        <label className="field"><span>שם משק הבית</span>
          <input className="input" value={household} onChange={(e) => setHousehold(e.target.value)} required /></label>
        <label className="field"><span>השם שלך</span>
          <input className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required /></label>
        <label className="field"><span>אימייל</span>
          <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label className="field"><span>סיסמה</span>
          <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        <label className="field"><span>אימות סיסמה</span>
          <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></label>
        <span className="small muted">{PASSWORD_HINT}</span>
        <label className="field"><span>קוד הגדרה</span>
          <input className="input" autoComplete="off" dir="ltr" placeholder="XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required /></label>
        <span className="small muted">
          הקוד הוא SETUP_CODE של השרת: בענן בקובץ <code>supabase/functions/.env.production</code>, ובסביבה המקומית ב-<code>supabase/functions/.env</code>.
        </span>
        {msg && <div className="form-error" role="alert">{msg}</div>}
        <button className="btn primary" disabled={busy}>{busy ? 'יוצר…' : 'יצירת חשבון ומשק בית'}</button>
      </form>
    </div>
  );
}

/** Landing page of invitation and reset links: the user picks their own password. */
export function SetPasswordPage() {
  const { state, reload } = useAuth();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  if (state.status === 'loading') return <div className="empty">טוען…</div>;
  if (state.status === 'signed_out') {
    return (
      <div className="auth-page">
        <div className="card stack">
          <b>הקישור פג או כבר נוצל</b>
          <span className="small">בקשו מהמנהל הזמנה חדשה, או השתמשו ב"שכחתי סיסמה".</span>
          <button className="btn" onClick={() => navigate('/')}>למסך הכניסה</button>
        </div>
      </div>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isStrongPassword(password)) return setMsg(PASSWORD_HINT);
    if (password !== confirm) return setMsg('הסיסמאות לא זהות');
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return setMsg(error.message);
    await reload();
    navigate('/', { replace: true });
  };

  return (
    <div className="auth-page">
      <form className="card stack" onSubmit={submit}>
        <h1 style={{ margin: 0 }}>בחירת סיסמה</h1>
        <label className="field"><span>סיסמה</span>
          <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <label className="field"><span>אימות סיסמה</span>
          <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
        <button className="btn primary">שמירה</button>
        {msg && <div className="small danger" role="alert">{msg}</div>}
      </form>
    </div>
  );
}

export function NoAccessPage() {
  const { signOut } = useAuth();
  return (
    <div className="auth-page">
      <div className="card stack">
        <b>אין גישה</b>
        <span className="small">החשבון לא פעיל במשק הבית. פנו למנהל.</span>
        <button className="btn" onClick={() => void signOut()}>יציאה</button>
      </div>
    </div>
  );
}

/** First sign-in ever: creates the household and makes this account its owner. */
export function BootstrapPage() {
  const { reload, signOut } = useAuth();
  const [household, setHousehold] = useState('הבית שלנו');
  const [name, setName] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const { error } = await supabase.rpc('bootstrap_household', { p_name: household.trim(), p_display_name: name.trim() });
    if (error) return setMsg(error.message);
    await reload();
  };

  return (
    <div className="auth-page">
      <form className="card stack" onSubmit={submit}>
        <h1 style={{ margin: 0 }}>הקמת משק הבית</h1>
        <span className="small muted">החשבון הזה יהיה הבעלים. אחר כך מזמינים את שאר בני הבית מההגדרות.</span>
        <label className="field"><span>שם משק הבית</span><input className="input" value={household} onChange={(e) => setHousehold(e.target.value)} required /></label>
        <label className="field"><span>השם שלך</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} required /></label>
        <button className="btn primary" disabled={!name.trim()}>יצירה</button>
        <button type="button" className="btn ghost" onClick={() => void signOut()}>יציאה</button>
        {msg && <div className="small danger">{msg}</div>}
      </form>
    </div>
  );
}
