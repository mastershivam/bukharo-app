// Bukharo service worker: shows payload-less pushes as a generic notification.
self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('Bukharo', { body: 'Your game has an update', icon: '/icon.png' }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const win = wins.find((c) => new URL(c.url).origin === self.location.origin);
      if (win) return win.focus();
      return self.clients.openWindow('/');
    })(),
  );
});
