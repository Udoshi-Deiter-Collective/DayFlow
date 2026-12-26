// The push of a new message carries nothing, so this shows a fixed sentence. No `fetch` handler:
// this worker never sees or keeps anything of the app.
self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('DayFlow', {
      body: 'You have a new message.',
      tag: 'dayflow-message',
      icon: '/dayflow-logo.png',
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (windows[0]) return windows[0].focus();
      return self.clients.openWindow(new URL('messages', self.registration.scope).href);
    })(),
  );
});
