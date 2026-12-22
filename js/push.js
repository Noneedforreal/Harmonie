// Waking a friend's harmonie while it's closed: web push (RFC 8030) through
// harmonie's push relay (push-relay/worker.js).
//
// Each device that turns notifications on gets a push address from its
// browser's push service, made with its own signing key (VAPID, RFC 8292). It
// gives its friends, over harmonie's encrypted connection, the address, the
// keys to encrypt for it (RFC 8291), that signing key, and the public half of
// its inbox key. A friend whose message or call doesn't get through then
// encrypts a push for that device, signs it, and sends it through the relay.
// What the app should keep (a message, a missed call) also travels in a box
// sealed to the inbox key and signed with the sender's harmonie key, so the
// service worker stores it unread and only the unlocked app opens it.

export const RELAY = 'https://harmonie-push.pinkbingojam.workers.dev/';
const SUB = 'https://noneedforreal.github.io/Harmonie/'; // who sends, for the push services
// The push services harmonie sends to. The relay allows the same.
export const SERVICE = /^https:\/\/(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)+notify\.windows\.com)\//;
export const MAX = 3993; // the most a push can carry: 4096 bytes, less the encryption's own

const EC = { name: 'ECDH', namedCurve: 'P-256' };
const ES = { name: 'ECDSA', namedCurve: 'P-256' };
const te = new TextEncoder();
const td = new TextDecoder();

/* ---------- bytes ---------- */

export const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const ub64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const cat = (...parts) => {
  const arrs = parts.map(p => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
};
const sameBytes = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);
// A base64url string that decodes to exactly n bytes.
export const isKey = (s, n) => typeof s === 'string' && s.length < 200 && /^[\w-]+$/.test(s) && (() => { try { return ub64u(s).length === n; } catch { return false; } })();
export const size = data => te.encode(JSON.stringify(data)).length;
// How the service worker knows a chat without keeping who it's with (sw.js has the same).
export const chatHash = async conv => b64u(await crypto.subtle.digest('SHA-256', te.encode('harmonie chat|' + conv)));
// What a push says, sealed with a code (HMAC-SHA-256) made with the key the
// receiving device gave this one friend: its service worker shows a name and
// words only when the code is right. sw.js has the same.
const canon = d => 'harmonie-pushmac/1|' + JSON.stringify([d.t, d.s, d.c, d.n, d.g, d.x, d.v, d.b, d.f]);
export async function pushMac(key, d) {
  const k = await crypto.subtle.importKey('raw', ub64u(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', k, te.encode(canon(d))));
}
export const macKey = () => b64u(crypto.getRandomValues(new Uint8Array(32)));

/* ---------- RFC 8291: encrypted for one device ---------- */

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

// plain: bytes. p256dh, auth: the device's keys from its push subscription.
// fixed: { keys, salt } only for testing against the RFC's example.
export async function encrypt(plain, p256dh, auth, fixed) {
  const ua = ub64u(p256dh), secret = ub64u(auth);
  const as = fixed?.keys || await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const asPub = new Uint8Array(await crypto.subtle.exportKey('raw', as.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', ua, EC, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hmac(await hmac(secret, shared), cat(te.encode('WebPush: info\0'), ua, asPub, [1]));
  const salt = fixed?.salt || crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(te.encode('Content-Encoding: aes128gcm\0'), [1]))).slice(0, 16);
  const iv = (await hmac(prk, cat(te.encode('Content-Encoding: nonce\0'), [1]))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, cat(plain, [2])));
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return cat(salt, rs, [asPub.length], asPub, ct);
}

/* ---------- RFC 8292: signed with the device's own push key ---------- */

// k: the device's signing key as JWK parts { x, y, d }.
export async function vapid(endpoint, k, nowS = Math.floor(Date.now() / 1000)) {
  const part = o => b64u(te.encode(JSON.stringify(o)));
  const head = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: nowS + 12 * 3600, sub: SUB });
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: k.x, y: k.y, d: k.d, ext: true }, ES, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(head));
  return `vapid t=${head}.${b64u(sig)}, k=${b64u(publicKey(k))}`;
}
const publicKey = k => cat([4], ub64u(k.x), ub64u(k.y));

/* ---------- the inbox: sealed for the app, kept by the service worker ---------- */

async function boxKey(priv, other, ephPub, toPub) {
  const pk = await crypto.subtle.importKey('raw', other, EC, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pk }, priv, 256);
  const hk = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: cat(ephPub, toPub), info: te.encode('harmonie inbox 1') },
    hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(toPub, text) {
  const eph = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const ephPub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey)), to = ub64u(toPub);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await boxKey(eph.privateKey, to, ephPub, to), te.encode(text)));
  return b64u(cat(ephPub, iv, ct));
}
// Returns the text, or null if the box isn't for this key or was changed.
export async function unseal(inbox, box) {
  try {
    const b = ub64u(box), ephPub = b.slice(0, 65), mine = ub64u(inbox.pub);
    const priv = await crypto.subtle.importKey('jwk', inbox.priv, EC, false, ['deriveBits']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(65, 77) }, await boxKey(priv, ephPub, ephPub, mine), b.slice(77));
    return td.decode(pt);
  } catch { return null; }
}

/* ---------- this device ---------- */

export const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!window.indexedDB;

// New keys for this device: one to sign pushes (its friends get it), one for the inbox.
export async function newKeys() {
  const v = await crypto.subtle.generateKey(ES, true, ['sign', 'verify']);
  const i = await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const vj = await crypto.subtle.exportKey('jwk', v.privateKey);
  return {
    vapid: { x: vj.x, y: vj.y, d: vj.d },
    inbox: { priv: await crypto.subtle.exportKey('jwk', i.privateKey), pub: b64u(await crypto.subtle.exportKey('raw', i.publicKey)) },
  };
}

// A browser can take long to answer, or never (no push service reachable).
const timed = (p, ms, why) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(why)), ms))]);
const ready = () => timed(navigator.serviceWorker.ready, 15000, 'the service worker isn’t running');

// The push address for this device, made with its signing key. was: the one it
// had, kept if the browser still has it.
export async function subscribe(k, was) {
  const reg = await ready();
  const key = publicKey(k);
  let s = await reg.pushManager.getSubscription();
  if (s) {
    const used = s.options?.applicationServerKey ? new Uint8Array(s.options.applicationServerKey) : null;
    if (used ? !sameBytes(used, key) : s.endpoint !== was?.e) { await s.unsubscribe().catch(() => {}); s = null; }
  }
  // The first time can take half a minute (Chrome on a new profile).
  s ||= await timed(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), 60000, 'the browser’s push service didn’t answer');
  const j = s.toJSON();
  if (!SERVICE.test(j.endpoint || '')) throw new Error('this browser’s push service isn’t one harmonie knows');
  await shared.put('kv', b64u(key), 'vapid'); // for the service worker, should the address change
  return { e: j.endpoint, p: j.keys.p256dh, a: j.keys.auth };
}

export async function unsubscribe() {
  const reg = await navigator.serviceWorker?.getRegistration?.();
  const s = await reg?.pushManager?.getSubscription?.();
  if (s) await s.unsubscribe().catch(() => {});
}

/* ---------- sending ---------- */

// to: { e, p, a, k } as a friend shared it. Returns 'sent', 'gone' (that
// address no longer exists) or 'failed', with the relay's words as .why.
export async function send(to, data, { ttl = 86400, urgency = 'normal', topic = '' } = {}) {
  const plain = te.encode(JSON.stringify(data));
  if (plain.length > MAX) return { r: 'failed', why: 'too big' };
  try {
    const headers = { 'X-Push-To': to.e, 'X-Push-Auth': await vapid(to.e, to.k), 'X-Push-TTL': String(ttl), 'X-Push-Urgency': urgency };
    if (topic) headers['X-Push-Topic'] = topic;
    const res = await fetch(RELAY, { method: 'POST', headers, body: await encrypt(plain, to.p, to.a), cache: 'no-store', credentials: 'omit' });
    const why = `${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`.trim();
    if (res.status >= 200 && res.status < 300) return { r: 'sent', why };
    return { r: res.status === 404 || res.status === 410 ? 'gone' : 'failed', why };
  } catch (e) {
    return { r: 'failed', why: String(e?.message || e) };
  }
}

// Whether the relay is there.
export async function relayReady() {
  try {
    const r = await fetch(RELAY, { cache: 'no-store', credentials: 'omit' });
    return r.ok && /ready/.test(await r.text());
  } catch { return false; }
}

/* ---------- shared with the service worker ---------- */

// A small database the service worker can read: no secrets, only what it needs
// to word a notification, and the boxes it keeps for the app.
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
export const shared = {
  put: (store, v, k) => tx(store, 'readwrite', o => o.put(v, k)),
  get: (store, k) => tx(store, 'readonly', o => o.get(k)),
  del: (store, k) => tx(store, 'readwrite', o => o.delete(k)),
};
// A call answered on its notification while harmonie was closed: the service
// worker opens harmonie with a one-time ticket for that call. A link someone
// made can't carry one, so it can't answer a call for you.
export async function takeTicket(t, tag, act) {
  if (typeof t !== 'string' || !t) return false;
  const r = await shared.get('kv', 'act').catch(() => null);
  if (!r || r.t !== t) return false;
  await shared.del('kv', 'act').catch(() => {});
  return r.tag === tag && r.act === act && Date.now() - r.at < 120000;
}
// Erasing harmonie or moving away: no more notifications here, and nothing of
// the account left for the service worker (its keys, settings, or boxes).
export async function forget() {
  await unsubscribe().catch(() => {});
  await tx('kv', 'readwrite', o => o.clear()).catch(() => {});
  await tx('inbox', 'readwrite', o => o.clear()).catch(() => {});
}
// Everything the service worker kept for the app, taken out in one go.
export async function takeInbox() {
  const d = await openShared();
  return new Promise((res, rej) => {
    const t = d.transaction('inbox', 'readwrite'), o = t.objectStore('inbox'), all = o.getAll();
    all.onsuccess = () => o.clear();
    t.oncomplete = () => res(all.result || []);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
