// Registers this device for Web Push and stores the subscription (one row per device).
import { env } from '@/env';
import { supabase } from '@/core/supabase';

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export function pushPermission(): NotificationPermission | 'unsupported' {
  return pushSupported() ? Notification.permission : 'unsupported';
}

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iphone/i.test(ua)) return 'iPhone';
  if (/ipad/i.test(ua)) return 'iPad';
  if (/android/i.test(ua)) return 'Android';
  if (/windows/i.test(ua)) return 'Windows';
  if (/mac/i.test(ua)) return 'Mac';
  return 'דפדפן';
}

/** The browser did not grant permission: 'denied' (blocked) or 'default' (prompt dismissed or shown quietly). */
export class PushPermissionError extends Error {
  constructor(public readonly permission: NotificationPermission) {
    super(permission === 'denied' ? 'ההתראות חסומות בדפדפן' : 'ההתראות לא אושרו');
  }
}

/** Must be called from a user gesture (iOS requirement). */
export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error('הדפדפן לא תומך בהתראות. באייפון: קודם "הוספה למסך הבית".');
  if (!env.vapidPublicKey) throw new Error('חסר VITE_VAPID_PUBLIC_KEY');
  // must be the first await, so the browser still sees the user's click
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new PushPermissionError(permission);

  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(env.vapidPublicKey) }));
  const json = sub.toJSON();
  const { error } = await supabase.from('push_subscriptions').upsert(
    { endpoint: sub.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth, device_name: deviceName() },
    { onConflict: 'endpoint' },
  );
  if (error) throw new Error(error.message);
}

/** Keeps the stored subscription fresh when permission was already granted. */
export async function refreshPushSubscription(): Promise<void> {
  if (pushPermission() !== 'granted') return;
  try {
    await enablePush();
  } catch {
    /* offline or unsupported — next launch retries */
  }
}

export async function disablePushOnThisDevice(): Promise<void> {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}
