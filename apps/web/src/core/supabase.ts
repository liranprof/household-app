import { createClient } from '@supabase/supabase-js';
import { env } from '@/env';

// The session is persisted on the device so the app opens offline too.
// Implicit flow: invitation / reset links work even when opened on another device.
export const supabase = createClient(env.supabaseUrl, env.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
});

/** Throws the PostgREST error so react-query / callers see it. */
export function unwrap<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data;
}
