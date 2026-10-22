import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/AuthProvider';
import { useOnline, RequiresConnection } from '@/core/offline/useOnline';
import { supabase, unwrap } from '@/core/supabase';
import { fmtBytes, fmtDate, fmtTime } from '@/core/format';
import { Confirm } from '@/core/ui/Sheet';
import { useToast, errorText } from '@/core/ui/Toast';
import type { Member } from '@/core/types';
import { STORAGE_QUOTA_BYTES } from '@shared/attachments.ts';
import { CategoryManager } from './CategoryManager';
import { RequestsPage } from '@/modules/bin/RequestsPage';

const ROLE_LABELS = { owner: 'בעלים', admin: 'מנהל', member: 'חבר' } as const;

export function HouseholdAdminPage() {
  const online = useOnline();
  const { isAdmin, isOwner, userId, members, reload } = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [emptyTarget, setEmptyTarget] = useState<Member | null>(null);

  const { data: binCounts = [] } = useQuery({
    queryKey: ['bin', 'counts'],
    queryFn: async () => unwrap(await supabase.rpc('bin_counts')) as { user_id: string; items: number }[],
    enabled: online && isAdmin,
  });
  const { data: schedules = [] } = useQuery({
    queryKey: ['bin', 'schedules'],
    queryFn: async () =>
      unwrap(await supabase.from('bin_empty_schedules').select('*').eq('cancelled', false).is('done_at', null)) as {
        id: string; target_user_id: string; run_at: string;
      }[],
    enabled: online && isAdmin,
  });
  const { data: usage = 0 } = useQuery({
    queryKey: ['attachments', 'usage'],
    queryFn: async () => Number(unwrap(await supabase.rpc('storage_usage')) ?? 0),
    enabled: online && isAdmin,
  });
  const { data: invites = [] } = useQuery({
    queryKey: ['invitations'],
    queryFn: async () => unwrap(await supabase.from('invitations').select('*').order('created_at', { ascending: false })) as {
      user_id: string; expires_at: string; created_at: string;
    }[],
    enabled: online && isAdmin,
  });

  if (!isAdmin) return <Navigate to="/settings" replace />;
  if (!online) return <RequiresConnection />;

  const refresh = async () => {
    await reload();
    for (const k of ['bin', 'invitations']) void qc.invalidateQueries({ queryKey: [k] });
  };

  const invite = async (inviteEmail: string, displayName: string) => {
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('invite-member', { body: { email: inviteEmail, displayName } });
      if (error) {
        const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
        throw new Error(body?.error ?? error.message);
      }
      if (data?.error) throw new Error(data.error);
      toast(`ההזמנה נשלחה ל-${inviteEmail}`);
      setEmail('');
      setName('');
      await refresh();
    } catch (err) {
      toast(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const updateMember = async (m: Member, patch: Partial<Member>) => {
    try {
      unwrap(await supabase.from('members').update(patch).eq('user_id', m.user_id));
      await refresh();
    } catch (err) {
      toast(errorText(err));
    }
  };

  const lastInvite = (uid: string) => invites.find((i) => i.user_id === uid);

  return (
    <>
      <h1 className="page-title">ניהול משק בית</h1>

      <div className="section-title">משתמשים</div>
      <div className="card stack">
        {members.map((m) => {
          const inv = lastInvite(m.user_id);
          const binCount = binCounts.find((b) => b.user_id === m.user_id)?.items ?? 0;
          const sched = schedules.find((s) => s.target_user_id === m.user_id);
          const isOwnerRow = m.role === 'owner';
          return (
            <div key={m.user_id} className="stack" style={{ borderBottom: '1px solid var(--border)', paddingBottom: 8 }}>
              <div className="row">
                <b>{m.display_name}</b>
                <span className="chip">{ROLE_LABELS[m.role]}</span>
                {!m.active && <span className="chip danger">מושבת</span>}
                <span className="muted small grow">{m.email}</span>
              </div>
              <div className="row small">
                <span className="muted">בסל: {binCount} פריטים</span>
                {sched && <span className="chip warn">ריקון ב-{fmtDate(sched.run_at)} {fmtTime(sched.run_at)}</span>}
                {inv && <span className="muted">הוזמן {fmtDate(inv.created_at)}</span>}
              </div>
              {!isOwnerRow && (
                <div className="row">
                  {isOwner && m.role === 'member' && <button className="btn small" onClick={() => updateMember(m, { role: 'admin' })}>מינוי למנהל</button>}
                  {isOwner && m.role === 'admin' && <button className="btn small" onClick={() => updateMember(m, { role: 'member' })}>הורדת ניהול</button>}
                  {m.active ? (
                    <button className="btn small danger" onClick={() => updateMember(m, { active: false })}>השבתה</button>
                  ) : (
                    <button className="btn small" onClick={() => updateMember(m, { active: true })}>הפעלה מחדש</button>
                  )}
                  <button className="btn small" disabled={busy} onClick={() => invite(m.email, m.display_name)}>שליחת הזמנה חדשה</button>
                  {binCount > 0 && !sched && <button className="btn small" onClick={() => setEmptyTarget(m)}>רוקן סל בעוד 24 שעות</button>}
                  {sched && (
                    <button className="btn small" onClick={async () => { unwrap(await supabase.rpc('cancel_bin_empty', { p_schedule: sched.id })); await refresh(); }}>ביטול הריקון</button>
                  )}
                </div>
              )}
              {isOwnerRow && m.user_id === userId && binCount > 0 && (
                <span className="small muted">את הסל שלך מרוקנים ממסך הסל.</span>
              )}
            </div>
          );
        })}
        <div className="stack">
          <b>הוספת משתמש</b>
          <div className="row nowrap">
            <input className="input" placeholder="שם" value={name} onChange={(e) => setName(e.target.value)} />
            <input className="input" type="email" placeholder="אימייל" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <button className="btn primary" disabled={busy || !email || !name} onClick={() => invite(email.trim(), name.trim())}>שליחת הזמנה</button>
          <span className="small muted">המשתמש מקבל מייל עם קישור לבחירת סיסמה (תקף 24 שעות). אם פג — "שליחת הזמנה חדשה".</span>
        </div>
      </div>

      <div className="section-title">קטגוריות הוצאות</div>
      <CategoryManager kind="expense" />

      <div className="section-title">בקשות</div>
      <RequestsPage />

      <div className="section-title">אחסון</div>
      <div className="card stack">
        <div className="row"><span className="grow">מסמכים מצורפים</span><b>{fmtBytes(usage)} מתוך 1GB</b></div>
        <div className="progress"><div style={{ width: `${Math.min(100, (usage / STORAGE_QUOTA_BYTES) * 100)}%` }} /></div>
      </div>

      {emptyTarget && (
        <Confirm
          title="ריקון סל"
          text={`${emptyTarget.display_name} יקבל/תקבל התראה, ובעוד 24 שעות הסל שלו/שלה יתרוקן. אפשר לבטל עד אז.`}
          confirmLabel="רוקן בעוד 24 שעות"
          onClose={() => setEmptyTarget(null)}
          onConfirm={async () => {
            try {
              unwrap(await supabase.rpc('schedule_bin_empty', { p_target: emptyTarget.user_id }));
              await refresh();
            } catch (err) {
              toast(errorText(err));
            }
          }}
        />
      )}
    </>
  );
}
