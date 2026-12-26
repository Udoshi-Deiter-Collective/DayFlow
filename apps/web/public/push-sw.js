// The push carries nothing, so this shows a fixed sentence. The one thing this
// worker answers itself is a part of an encrypted video or sound, which it asks the
// page for: the page holds the key and does the opening. It keeps nothing, and every
// other request goes its own way.
const SEALED = '/sealed-media/';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SEALED)) return;
  event.respondWith(sealedPart(event, url.pathname.slice(SEALED.length)));
});

async function sealedPart(event, id) {
  const page = await self.clients.get(event.clientId);
  if (!page) return new Response(null, { status: 404 });
  const range = /^bytes=(\d+)-(\d*)$/.exec(event.request.headers.get('range') ?? '');
  const part = await new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 30_000);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timer);
      resolve(data);
    };
    page.postMessage(
      {
        type: 'sealed-range',
        id: decodeURIComponent(id),
        start: range ? Number(range[1]) : 0,
        end: range?.[2] ? Number(range[2]) : null,
        isRanged: range !== null,
      },
      [channel.port2],
    );
  });
  if (!part) return new Response(null, { status: 404 });
  if (!part.bytes) {
    return new Response(null, {
      status: 416,
      headers: { 'content-range': `bytes */${part.size}` },
    });
  }
  const headers = {
    'content-type': part.mime,
    'content-length': String(part.bytes.length),
    'accept-ranges': 'bytes',
    'cache-control': 'no-store',
    'content-security-policy': "default-src 'none'; sandbox",
    'x-content-type-options': 'nosniff',
  };
  if (!range) return new Response(part.bytes, { headers });
  const last = part.start + part.bytes.length - 1;
  headers['content-range'] = `bytes ${part.start}-${last}/${part.size}`;
  return new Response(part.bytes, { status: 206, headers });
}
self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('DayFlow', {
      body: 'You have a new message or call.',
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
