// First-time setup: creates the owner's account and the household, before anything else exists.
// Guarded by a one-time SETUP_CODE (the site is public) and refuses once a household exists.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { MIN_PASSWORD_LENGTH, isStrongPassword } from '../_shared/domain/users.ts';
import { corsHeaders, json, requireEnv } from '../_shared/http.ts';

interface SetupBody {
  action: 'status' | 'create';
  setupCode?: string;
  email?: string;
  password?: string;
  displayName?: string;
  householdName?: string;
}

function sameSecret(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const admin = createClient(requireEnv('SUPABASE_URL'), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  });
  const body = (await req.json().catch(() => ({}))) as SetupBody;

  const { data: needsSetup, error: statusError } = await admin.rpc('needs_setup');
  if (statusError) return json({ error: statusError.message }, 500);
  if (body.action === 'status') return json({ needsSetup });
  if (body.action !== 'create') return json({ error: 'bad request' }, 400);
  if (!needsSetup) return json({ error: 'ההגדרה הראשונית כבר בוצעה' }, 409);

  const expected = Deno.env.get('SETUP_CODE');
  if (!expected) return json({ error: 'קוד ההגדרה לא הוגדר בשרת' }, 503);
  if (!sameSecret((body.setupCode ?? '').trim(), expected)) {
    // slow down guessing
    await new Promise((r) => setTimeout(r, 1500));
    return json({ error: 'קוד ההגדרה שגוי' }, 403);
  }

  const email = body.email?.trim().toLowerCase() ?? '';
  const displayName = body.displayName?.trim() ?? '';
  const householdName = body.householdName?.trim() ?? '';
  const password = body.password ?? '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'אימייל לא תקין' }, 400);
  if (!displayName || !householdName) return json({ error: 'חסר שם' }, 400);
  if (!isStrongPassword(password)) {
    return json({ error: `סיסמה של לפחות ${MIN_PASSWORD_LENGTH} תווים, עם אותיות וספרות` }, 400);
  }

  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: displayName },
  });
  if (createError) {
    const exists = /already been registered|already registered|email_exists/i.test(createError.message);
    return json({ error: exists ? 'האימייל כבר רשום. אפשר להיכנס איתו ולהקים את משק הבית' : createError.message }, 400);
  }

  const { error: bootstrapError } = await admin.rpc('_bootstrap_household', {
    p_user: created.user.id,
    p_name: householdName,
    p_display_name: displayName,
  });
  if (bootstrapError) {
    // someone finished setup a moment earlier: don't leave a stray account behind
    await admin.auth.admin.deleteUser(created.user.id);
    return json({ error: bootstrapError.message }, 409);
  }
  return json({ ok: true });
});
