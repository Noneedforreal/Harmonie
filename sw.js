// Keeps harmonie installable and opening offline. Always asks the network
// first (checking with the server, never trusting the browser cache), so a new
// version is picked up on the next load and its files always match.
const CACHE = 'harmonie-v23';
const SHELL = [
  './', 'index.html', 'app.css', 'manifest.webmanifest',
  'js/app.js', 'js/net.js', 'js/relay.js', 'js/call.js', 'js/media.js', 'js/worklet.js', 'js/ui.js', 'js/store.js', 'js/push.js', 'js/move.js',
  'js/ringtone.js', 'js/tunes.js', 'js/posts.js', 'js/wall.js', 'js/news.js', 'js/effects.js', 'js/camera.js', 'js/hub.js', 'js/chorus.js', 'js/encore.js', 'js/pwcheck.js', 'js/guard.js',
  'js/pages.js', 'js/streak.js', 'js/owner.js', 'js/credits.js',
  'vendor/peerjs.min.js', 'vendor/qrcode.mjs',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/badge-96.png', 'fonts/inter-latin.woff2', 'fonts/outfit-latin.woff2',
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
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); return res; }
        // Not there (if this address ever stops serving harmonie) or failing (while
        // GitHub has trouble): the copy from last time, so harmonie still opens.
        return kept(r).then(m => m || res);
      })
      .catch(() => kept(r).then(m => m || caches.match('index.html'))),
  );
});
const kept = r => caches.match(r, { ignoreSearch: true }).then(m => m || (r.mode === 'navigate' ? caches.match('index.html') : undefined));

// harmonie's own windows (other sites can share the address on GitHub Pages).
const windows = () => self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  .then(all => all.filter(w => w.url.startsWith(self.registration.scope)));

// A tap on a notification brings harmonie forward and opens what it is about.
// On a call's, Answer and Decline go to harmonie (Decline without showing it).
self.addEventListener('notificationclick', e => {
  const tag = e.notification.data?.tag || '', act = e.action || '', since = e.notification.data?.s || 0;
  e.notification.close();
  e.waitUntil(windows().then(async list => {
    const c = list.find(w => w.focused) || list.find(w => w.visibilityState === 'visible') || list[0];
    if (c) {
      c.postMessage({ open: tag, act });
      return act === 'decline' ? undefined : c.focus().catch(() => {});
    }
    // Declined while harmonie is closed: the missed call that follows comes quietly.
    if (act === 'decline') return tag.startsWith('call:') ? chatHash(tag.slice(5)).then(h => tx('kv', 'readwrite', o => o.put({ c: h, s: since }, 'declined'))).catch(() => {}) : undefined;
    // Answered: harmonie opens with a one-time ticket, so a link can't answer for you.
    let t = '';
    if (act === 'answer') {
      t = b64u(crypto.getRandomValues(new Uint8Array(16)));
      await tx('kv', 'readwrite', o => o.put({ t, tag, act, at: Date.now() }, 'act')).catch(() => { t = ''; });
    }
    return self.clients.openWindow(tag ? `./#open=${encodeURIComponent(tag)}${act ? '&act=' + act : ''}${t ? '&t=' + t : ''}` : './');
  }));
});

/* ---------- pushes: a friend's message or call while harmonie is closed ----------
   See js/push.js. A push says what to show. What the app should keep comes
   in a box sealed for the app, which is stored here unopened. */

let sdb = null;
const openShared = () => sdb ??= new Promise((res, rej) => {
  const r = indexedDB.open('harmonie-push', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('inbox', { autoIncrement: true }); };
  r.onsuccess = () => res(r.result);
  r.onerror = () => { sdb = null; rej(r.error); };
});
const tx = (store, mode, fn) => openShared().then(d => new Promise((res, rej) => {
  const t = d.transaction(store, mode), req = fn(t.objectStore(store));
  t.oncomplete = () => res(req?.result);
  t.onerror = t.onabort = () => rej(t.error);
}));
const txt = (x, n) => (typeof x === 'string' ? x.slice(0, n) : '');
const ub64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// A chat as the app names it here, without who it's with (as js/push.js chatHash).
// Whose push this is: a code (HMAC) made with the key this device gave that one
// friend (push.js pushMac), about a chat they're in. Without a right one, from an
// older harmonie or from someone who isn't a friend any more, a notification
// shows no name and no words.
const te = new TextEncoder();
const canon = d => 'harmonie-pushmac/1|' + JSON.stringify([d.t, d.s, d.c, d.n, d.g, d.x, d.v, d.b, d.f]);
async function fromFriend(d, keys) {
  if (typeof d.a !== 'string' || d.a.length > 100 || !Array.isArray(keys)) return null;
  let mac;
  try { mac = ub64u(d.a); } catch { return null; }
  const data = te.encode(canon(d));
  for (const k of keys.slice(0, 1000)) {
    try {
      const key = await crypto.subtle.importKey('raw', ub64u(k.m), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
      if (await crypto.subtle.verify('HMAC', key, mac, data)) return k;
    } catch {}
  }
  return null;
}
const chatHash = async conv => b64u(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('harmonie chat|' + conv)));

self.addEventListener('push', e => e.waitUntil(onPush(e).catch(() =>
  self.registration.showNotification('harmonie', { body: 'Something new. Open harmonie to see it.', tag: 'harmonie', icon: 'icons/icon-192.png', badge: 'icons/badge-96.png' }))));

async function onPush(e) {
  let d = null;
  try { d = e.data ? e.data.json() : null; } catch {}
  const prefs = (await tx('kv', 'readonly', o => o.get('prefs')).catch(() => null)) || {};
  const sub = await self.registration.pushManager.getSubscription().catch(() => null);
  // Safari takes the push address away if a push shows nothing, even with harmonie in front.
  const apple = /push\.apple\.com/.test(sub?.endpoint || '');
  if (!d || d.h !== 1 || !/^(msg|call|end|test)$/.test(d.t)) throw new Error('not harmonie’s');

  if (typeof d.b === 'string' && d.b.length < 8000 && /^[\w-]+$/.test(d.b)) {
    // Kept for the app, the newest 300 at most: a flood can't fill the phone.
    await tx('inbox', 'readwrite', o => {
      o.add({ t: d.t, b: d.b, at: Date.now() });
      const n = o.count();
      n.onsuccess = () => { if (n.result > 300) { const old = o.getAllKeys(null, n.result - 300); old.onsuccess = () => old.result.forEach(k => o.delete(k)); } };
    }).catch(() => {});
  }
  const list = await windows();
  for (const w of list) w.postMessage({ inbox: true });
  // harmonie is open in front: it shows what came in itself.
  if (!apple && d.t !== 'test' && list.some(w => w.focused && w.visibilityState === 'visible')) return;

  const conv = txt(d.c, 80), chat = await chatHash(conv), friend = d.t === 'test' ? null : await fromFriend(d, prefs.keys);
  // And about one of their chats, so one friend can't write as another.
  const k = friend && Array.isArray(friend.c) && friend.c.includes(chat) ? friend : null;
  const who = k ? txt(d.n, 40).trim() || 'A friend' : 'harmonie', group = k ? txt(d.g, 60).trim() : '';
  const quiet = (Array.isArray(prefs.muted) && prefs.muted.includes(chat)) || prefs.sounds === false;
  const base = { icon: 'icons/icon-192.png', badge: 'icons/badge-96.png', timestamp: Number(d.s) || Date.now(), silent: quiet };
  const show = (title, o) => self.registration.showNotification(title, { ...base, ...o, data: { tag: o.tag, s: Number(d.s) || 0 }, renotify: !!o.tag });

  if (d.t === 'test') return show('harmonie', { body: 'Notifications work, even when harmonie is closed.', tag: 'test' });
  if (d.t === 'msg') {
    const body = !k ? 'Something new. Open harmonie to see it.' : prefs.preview === false ? 'New message' : txt(d.x, 160) || 'New message';
    return show(group ? `${who} in ${group}` : who, { body, tag: conv });
  }
  const callTag = 'call:' + conv, kind = d.v ? 'video' : 'voice';
  // A call that's over, or a push that arrived too late for one: missed.
  if (d.t === 'end' || Date.now() - (Number(d.s) || 0) > 60000) {
    for (const n of await self.registration.getNotifications({ tag: callTag })) n.close();
    const no = await tx('kv', 'readonly', o => o.get('declined')).catch(() => null);
    const declined = no?.c === chat && no.s === (Number(d.s) || 0);
    return show(who, { body: group ? `Missed call in ${group}` : `Missed ${kind} call`, tag: conv, silent: quiet || declined });
  }
  const o = {
    body: group ? `${who} started a call` : k ? `Incoming ${kind} call` : 'Someone is calling you. Open harmonie to answer.', tag: callTag,
    actions: [{ action: 'answer', title: group ? 'Join' : 'Answer' }, { action: 'decline', title: group ? 'Not now' : 'Decline' }],
    requireInteraction: !group && !quiet,
  };
  if (!quiet) o.vibrate = [700, 300, 700, 300, 700, 300, 700, 300, 700];
  return show(group || who, o).catch(() => show(group || who, { ...o, actions: undefined }));
}

// The browser changed this device's push address: make a new one with the same
// key, and leave it for harmonie to pass on to friends when it next opens.
self.addEventListener('pushsubscriptionchange', e => e.waitUntil((async () => {
  const key = await tx('kv', 'readonly', o => o.get('vapid')).catch(() => null);
  if (!key) return;
  const s = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: ub64u(key) }).catch(() => null);
  if (s) await tx('kv', 'readwrite', o => o.put(s.toJSON(), 'resub'));
})()));
