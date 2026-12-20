// Keeps harmonie installable and opening offline. Always asks the network
// first (checking with the server, never trusting the browser cache), so a new
// version is picked up on the next load and its files always match.
const CACHE = 'harmonie-v9';
const SHELL = [
  './', 'index.html', 'app.css', 'manifest.webmanifest',
  'js/app.js', 'js/net.js', 'js/relay.js', 'js/call.js', 'js/media.js', 'js/worklet.js', 'js/ui.js', 'js/store.js',
  'vendor/peerjs.min.js', 'vendor/qrcode.mjs',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/badge-96.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  const fresh = r.mode === 'navigate' ? new Request(r.url, { cache: 'no-cache' }) : new Request(r, { cache: 'no-cache' });
  e.respondWith(
    fetch(fresh)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
        return res;
      })
      .catch(() => caches.match(r, { ignoreSearch: true }).then(m => m || caches.match('index.html'))),
  );
});

// A tap on a notification brings harmonie forward and opens what it is about.
// On a call's, Answer and Decline go to harmonie (Decline without showing it).
self.addEventListener('notificationclick', e => {
  const tag = e.notification.data?.tag || '', act = e.action || '';
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(all => {
    // Other sites can share the address (GitHub Pages): only harmonie's own windows.
    const list = all.filter(w => w.url.startsWith(self.registration.scope));
    const c = list.find(w => w.focused) || list.find(w => w.visibilityState === 'visible') || list[0];
    if (c) {
      c.postMessage({ open: tag, act });
      return act === 'decline' ? undefined : c.focus().catch(() => {});
    }
    if (act === 'decline') return undefined;
    return self.clients.openWindow(tag && !tag.startsWith('call:') ? './#open=' + encodeURIComponent(tag) : './');
  }));
});
