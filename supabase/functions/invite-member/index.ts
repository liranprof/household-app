// Admin invites a new household member by email (or re-sends an expired invitation).
// The invited user picks a password from the email link; the admin never knows it.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { INVITE_VALID_HOURS } from '../_shared/domain/users.ts';
import { corsHeaders, json, requireEnv } from '../_shared/http.ts';

interface InviteBody {
  email: string;
  displayName: string;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const admin = createClient(requireEnv('SUPABASE_URL'), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  });

  const token = req.headers.get('Authorization')?.replace('Bearer ', '');
  const caller = token ? (await admin.auth.getUser(token)).data.user : null;
  if (!caller) return json({ error: 'לא מחובר' }, 401);

  const { data: me } = await admin
    .from('members')
    .select('household_id, role, active')
    .eq('user_id', caller.id)
    .maybeSingle();
  if (!me?.active || !['owner', 'admin'].includes(me.role)) {
    return json({ error: 'רק מנהל מזמין משתמשים' }, 403);
  }

  const body = (await req.json()) as InviteBody;
  const email = body.email?.trim().toLowerCase();
  const displayName = body.displayName?.trim();
  if (!email || !displayName || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return json({ error: 'צריך שם ואימייל תקין' }, 400);
  }

  const { data: existing } = await admin
    .from('members')
    .select('user_id, household_id')
    .eq('email', email)
    .maybeSingle();
  if (existing && existing.household_id !== me.household_id) {
    return json({ error: 'המשתמש שייך למשק בית אחר' }, 409);
  }

  // Supabase re-sends the invitation for a user who has not set a password yet;
  // for a confirmed user it fails with "already registered".
  const { data: invited, error } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { display_name: displayName },
    redirectTo: `${requireEnv('APP_URL')}/set-password`,
  });
  if (error) {
    const already = /already been registered|already registered|email_exists/i.test(error.message);
    return json(
      { error: already ? 'המשתמש כבר הצטרף. אם שכח סיסמה — "שכחתי סיסמה" במסך הכניסה' : error.message },
      400,
    );
  }
  const userId = invited.user.id;

  if (!existing) {
    const { error: memberError } = await admin.from('members').insert({
      user_id: userId,
      household_id: me.household_id,
      display_name: displayName,
      email,
      role: 'member',
    });
    if (memberError) return json({ error: memberError.message }, 500);
  }

  await admin.from('invitations').insert({
    household_id: me.household_id,
    user_id: userId,
    email,
    display_name: displayName,
    invited_by: caller.id,
    expires_at: new Date(Date.now() + INVITE_VALID_HOURS * 3600_000).toISOString(),
  });

  return json({ ok: true, userId });
});
