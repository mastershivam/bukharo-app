// Bukharo service worker: shows pushes as a generic notification. A push with {turn: true} also
// sets the Home Screen badge; the app sets the exact count the next time it looks at the games.
self.addEventListener('push', (event) => {
  let turn = false;
  try {
    turn = event.data?.json().turn === true;
  } catch {
    turn = false;
  }
  event.waitUntil(
    (async () => {
      await self.registration.showNotification('Bukharo', { body: 'Your game has an update', icon: '/icon.png' });
      if (turn && 'setAppBadge' in navigator) await navigator.setAppBadge(1).catch(() => {});
    })(),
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
