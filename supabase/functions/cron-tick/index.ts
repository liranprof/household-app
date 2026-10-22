// Called every minute by pg_cron (see migration 0900). Sends queued Web Push notifications
// and deletes storage objects whose attachment rows are gone.
import webpush from 'npm:web-push@3.6.7';
import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { ATTACHMENTS_BUCKET } from '../_shared/domain/attachments.ts';
import { json, requireEnv } from '../_shared/http.ts';

const BATCH = 200;
const MAX_ATTEMPTS = 5;

interface QueueRow {
  id: number;
  user_id: string;
  kind: string;
  item_id: string | null;
  payload: { title: string; body: string; url: string; count?: number };
  attempts: number;
}

interface Subscription {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Constant-time comparison so the secret can't be guessed byte by byte from response timing. */
function sameSecret(given: string | null, expected: string): boolean {
  const a = new TextEncoder().encode(given ?? '');
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ b[i];
  return diff === 0;
}

Deno.serve(async (req) => {
  if (!sameSecret(req.headers.get('x-cron-secret'), requireEnv('CRON_SECRET'))) {
    return json({ error: 'unauthorized' }, 401);
  }

  const admin = createClient(requireEnv('SUPABASE_URL'), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  });
  webpush.setVapidDetails(requireEnv('VAPID_SUBJECT'), requireEnv('VAPID_PUBLIC_KEY'), requireEnv('VAPID_PRIVATE_KEY'));

  const sent = await sendQueued(admin);
  const removed = await collectStorageGarbage(admin);
  return json({ sent, removed });
});

async function sendQueued(admin: SupabaseClient): Promise<number> {
  const { data: rows, error } = await admin
    .from('notification_queue')
    .select('id, user_id, kind, item_id, payload, attempts')
    .is('sent_at', null)
    .lte('send_after', new Date().toISOString())
    .lt('attempts', MAX_ATTEMPTS)
    .order('id')
    .limit(BATCH);
  if (error) throw error;
  if (!rows?.length) return 0;

  const userIds = [...new Set(rows.map((r) => r.user_id as string))];
  const { data: subs } = await admin
    .from('push_subscriptions')
    .select('id, user_id, endpoint, p256dh, auth')
    .in('user_id', userIds);
  const byUser = new Map<string, Subscription[]>();
  for (const s of (subs ?? []) as Subscription[]) {
    byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);
  }

  let sent = 0;
  for (const row of rows as QueueRow[]) {
    const payload = JSON.stringify({
      title: row.payload.title,
      body: row.payload.body,
      url: row.payload.url,
      kind: row.kind,
      tag: row.item_id ?? `${row.kind}-${row.id}`,
    });
    let failed = false;
    for (const sub of byUser.get(row.user_id) ?? []) {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
          { TTL: 60 * 60 * 24, urgency: row.kind === 'reminder' ? 'high' : 'normal' },
        );
        await admin.from('push_subscriptions').update({ last_used_at: new Date().toISOString() }).eq('id', sub.id);
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await admin.from('push_subscriptions').delete().eq('id', sub.id);
        } else {
          console.error('push failed', status, err);
          failed = true;
        }
      }
    }
    if (failed) {
      await admin.from('notification_queue').update({ attempts: row.attempts + 1 }).eq('id', row.id);
    } else {
      await admin.from('notification_queue').update({ sent_at: new Date().toISOString() }).eq('id', row.id);
      sent++;
    }
  }
  return sent;
}

async function collectStorageGarbage(admin: SupabaseClient): Promise<number> {
  const { data: rows } = await admin.from('storage_gc').select('path').limit(100);
  if (!rows?.length) return 0;
  const paths = rows.map((r) => r.path as string);
  const { error } = await admin.storage.from(ATTACHMENTS_BUCKET).remove(paths);
  if (error) {
    console.error('storage gc failed', error);
    return 0;
  }
  await admin.from('storage_gc').delete().in('path', paths);
  return paths.length;
}
