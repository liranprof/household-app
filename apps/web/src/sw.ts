/// <reference lib="webworker" />
// Service worker: precaches the app shell (opens offline), receives Web Push, opens the item on click.
import { precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare const self: ServiceWorkerGlobalScope;

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
// every navigation is the SPA shell (in dev the precache is empty and Vite serves it)
try {
  registerRoute(new NavigationRoute(createHandlerBoundToURL('/index.html')));
} catch {
  /* not precached — dev mode */
}

// the page asks to activate a new version ("גרסה חדשה זמינה"); the IndexedDB queue is untouched
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});

interface PushPayload {
  title: string;
  body: string;
  url: string;
  kind: string;
  tag?: string;
}

self.addEventListener('push', (event) => {
  let data: PushPayload;
  try {
    data = event.data?.json() as PushPayload;
  } catch {
    data = { title: 'ניהול הבית', body: event.data?.text() ?? '', url: '/', kind: 'other' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.tag,
      data: { url: data.url },
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      lang: 'he',
      dir: 'rtl',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // only ever open pages of this app
  const target = new URL((event.notification.data?.url as string) ?? '/', self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin + '/';
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of wins) {
        if ('focus' in w) {
          await w.focus();
          (w as WindowClient).navigate(url);
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
