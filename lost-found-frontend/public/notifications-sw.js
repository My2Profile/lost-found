// Only handles clicks on Lost & Found notifications. It caches nothing and has no fetch handler.
self.addEventListener('install', () => self.skipWaiting());
// Control already open tabs, so a click can navigate them.
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.link ?? '/alerts', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const [tab] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (!tab) return self.clients.openWindow(url);
      await tab.focus();
      // navigate() only works on pages this worker controls.
      return tab.navigate(url).catch(() => self.clients.openWindow(url));
    })(),
  );
});
