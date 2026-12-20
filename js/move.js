// Signing in on another device. There is no account server: your account lives
// on your device. Signing in brings it over, either straight from your other
// device or from a backup file.
//
// From your other device: it shows a code (16 letters and digits, 80 bits).
// Both devices turn the code into a meeting address on the connection server
// and a key (HKDF-SHA-256). The new device says hello, sealed with the key; your
// other device asks you before it sends anything, then sends your account
// sealed with the key (AES-256-GCM). The server only passes on what it can't
// open, and someone without the code can't even say hello. Once the new
// device has your account, the other one signs out.
//
// A backup file: your account sealed with your password (PBKDF2-SHA-256,
// 600 000 rounds, then AES-256-GCM), like harmonie keeps it on the device.

import { db, uid, sleep, idFromPub } from './store.js';

const te = new TextEncoder(), td = new TextDecoder();
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const b32 = buf => Array.from(new Uint8Array(buf), b => B32[b & 31]).join('');

export const newCode = () => uid(16);
export const fmtCode = c => (c.match(/.{1,4}/g) || []).join('-');
export const cleanCode = s => (typeof s === 'string' ? s.toLowerCase().replace(/[^a-z2-7]/g, '') : '');
export const codeOk = c => /^[a-z2-7]{16}$/.test(c);

async function derive(code) {
  const base = await crypto.subtle.importKey('raw', te.encode(code), 'HKDF', false, ['deriveKey', 'deriveBits']);
  const p = info => ({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('harmonie-move/1'), info: te.encode(info) });
  return {
    addr: 'hm' + b32(await crypto.subtle.deriveBits(p('address'), base, 192)).slice(0, 24),
    key: await crypto.subtle.deriveKey(p('key'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
  };
}
async function lock(key, what, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv, c: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(what) }, key, bytes) };
}
const unlock = (key, what, box) => crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(box.iv), additionalData: te.encode(what) }, key, box.c);

/* ---------- the account, as bytes ---------- */

const KV = ['me', 'keys', 'contacts', 'convs', 'blocked', 'settings', 'drafts'];
const BLOB = '\u0000blob';

export async function pack() {
  const kv = {};
  for (const k of KV) kv[k] = await db.get('kv', k);
  const bundle = { v: 1, at: Date.now(), kv, msgs: await db.all('msgs'), files: await db.all('files'), outbox: await db.all('outbox') };
  const blobs = [];
  const json = JSON.stringify(bundle, (k, x) => (x instanceof Blob ? { [BLOB]: blobs.push(x) - 1, t: x.type } : x));
  const parts = [te.encode(json), ...(await Promise.all(blobs.map(async b => new Uint8Array(await b.arrayBuffer()))))];
  const head = new DataView(new ArrayBuffer(4 + parts.length * 4));
  head.setUint32(0, parts.length, true);
  parts.forEach((x, i) => head.setUint32(4 + i * 4, x.length, true));
  return new Uint8Array(await new Blob([head.buffer, ...parts]).arrayBuffer());
}

function parse(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.getUint32(0, true);
  if (n < 1 || n > 1e6) throw new Error('bad');
  let o = 4 + n * 4;
  const parts = Array.from({ length: n }, (_, i) => { const l = dv.getUint32(4 + i * 4, true); const x = bytes.subarray(o, o + l); o += l; return x; });
  const b = JSON.parse(td.decode(parts[0]), (k, v) =>
    (v && typeof v === 'object' && typeof v[BLOB] === 'number' ? new Blob([parts[v[BLOB] + 1] || new Uint8Array()], { type: typeof v.t === 'string' ? v.t : '' }) : v));
  if (b?.v !== 1 || !b.kv?.me?.id || !b.kv?.keys?.pub) throw new Error('bad');
  return b;
}

// Puts an account into this device's (empty, unlocked) store.
export async function unpack(b) {
  if (await idFromPub(b.kv.keys.pub) !== b.kv.me.id) throw new Error('bad');
  const settings = b.kv.settings && typeof b.kv.settings === 'object' ? { ...b.kv.settings } : null;
  if (settings) delete settings.dev; // microphones and cameras are this device's own
  for (const k of KV) {
    const v = k === 'settings' ? settings : b.kv[k];
    if (v != null) await db.put('kv', v, k);
  }
  for (const m of Array.isArray(b.msgs) ? b.msgs : []) if (m && typeof m.id === 'string') await db.put('msgs', m);
  for (const f of Array.isArray(b.files) ? b.files : []) if (f && typeof f.id === 'string' && f.blob instanceof Blob) await db.put('files', f);
  for (const e of Array.isArray(b.outbox) ? b.outbox : []) if (e && typeof e.k === 'string') await db.put('outbox', e);
  return b.kv;
}

/* ---------- a backup file ---------- */

const ROUNDS = 600000;
async function passKey(pw, salt) {
  const base = await crypto.subtle.importKey('raw', te.encode(pw.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const hex = a => Array.from(a, x => x.toString(16).padStart(2, '0')).join('');
const unhex = s => Uint8Array.from(s.match(/../g) || [], x => parseInt(x, 16));

export async function backup(password, name) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const box = await lock(await passKey(password, salt), 'harmonie-backup/1', await pack());
  const head = { harmonie: 'backup', v: 1, name: String(name || '').slice(0, 40), at: new Date().toISOString(), rounds: ROUNDS, salt: hex(salt), iv: hex(box.iv) };
  return new Blob([JSON.stringify(head) + '\n', box.c], { type: 'application/octet-stream' });
}

// What a file says about itself, before the password: null if it isn't a backup.
export async function backupHead(file) {
  try {
    const start = new Uint8Array(await file.slice(0, 1024).arrayBuffer()), nl = start.indexOf(10);
    const h = JSON.parse(td.decode(start.subarray(0, nl)));
    return h?.harmonie === 'backup' && h.v === 1 && h.rounds === ROUNDS ? { ...h, skip: nl + 1 } : null;
  } catch { return null; }
}

// The account in a backup file; null for a wrong password.
export async function restore(file, password) {
  const h = await backupHead(file);
  if (!h) throw new Error('bad');
  let bytes;
  try {
    bytes = await unlock(await passKey(password, unhex(h.salt)), 'harmonie-backup/1', { iv: unhex(h.iv), c: await file.slice(h.skip).arrayBuffer() });
  } catch { return null; }
  return parse(new Uint8Array(bytes));
}

/* ---------- straight from your other device ---------- */

const PART = 60000;
const until = (fn, ms, why) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(why)), ms);
  fn(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
});
const openPeer = (id, server) => until((res, rej) => {
  const p = new window.Peer(id, { debug: 0, ...server });
  p.on('open', () => res(p));
  p.on('error', e => { p.destroy(); rej(new Error(e?.type || 'server')); });
}, 20000, 'server');

// Your device, giving your account to the new one. ask(device) asks you first.
// Returns { done: true once moved, false if you said no; stop() }.
export function give(code, server, { ask, step }) {
  let peer = null, stopped = false;
  const done = (async () => {
    const { addr, key } = await derive(code);
    peer = await openPeer(addr, server);
    if (stopped) { peer.destroy(); return false; }
    step('wait');
    try {
      for (;;) {
        const c = await new Promise(res => peer.on('connection', res));
        const r = await serve(c, key, ask, step).catch(() => null);
        try { c.close(); } catch {}
        if (r !== null) return r;
      }
    } finally { peer.destroy(); }
  })();
  return { done, stop: () => { stopped = true; peer?.destroy(); } };
}

async function serve(c, key, ask, step) {
  const msgs = [];
  let wake = null, gone = false;
  c.on('data', d => { msgs.push(d); wake?.(); });
  c.on('close', () => { gone = true; wake?.(); });
  const next = ms => until((res, rej) => {
    const look = () => (msgs.length ? res(msgs.shift()) : gone ? rej(new Error('gone')) : (wake = look));
    look();
  }, ms, 'slow');
  const hi = await next(20000);
  // Only someone with the code can say hello.
  const dev = JSON.parse(td.decode(await unlock(key, 'harmonie-move/1|hi', hi))).dev;
  if (!(await ask(String(dev || 'a device').slice(0, 40)))) { c.send({ t: 'no' }); await sleep(300); return false; }
  step('pack');
  const box = await lock(key, 'harmonie-move/1|account', await pack());
  const all = new Uint8Array(box.c), n = Math.ceil(all.length / PART);
  c.send({ t: 'meta', iv: box.iv.buffer, n, size: all.length });
  for (let i = 0; i < n; i++) {
    while ((c.dataChannel?.bufferedAmount || 0) > 1 << 20) { if (!c.open) throw new Error('gone'); await sleep(20); }
    c.send({ t: 'part', i, b: all.slice(i * PART, (i + 1) * PART).buffer });
    step('send', (i + 1) / n);
  }
  const got = await next(120000);
  return got?.t === 'got';
}

// The new device, taking your account: resolves with it, and ok() to tell your
// other device it arrived (it then signs out).
export async function take(code, server, step, dev) {
  const { addr, key } = await derive(code);
  const peer = await openPeer('hn' + uid(24), server);
  try {
    const c = peer.connect(addr, { reliable: true, serialization: 'binary' });
    const msgs = [];
    let wake = null, gone = false;
    c.on('data', d => { msgs.push(d); wake?.(); });
    c.on('close', () => { gone = true; wake?.(); });
    peer.on('error', e => { gone = e?.type || 'gone'; wake?.(); });
    const next = ms => until((res, rej) => {
      const look = () => (msgs.length ? res(msgs.shift()) : gone ? rej(new Error(gone === true ? 'gone' : gone)) : (wake = look));
      look();
    }, ms, 'slow');
    await until((res, rej) => { c.on('open', res); peer.on('error', e => rej(new Error(e?.type || 'gone'))); }, 25000, 'reach');
    const hi = await lock(key, 'harmonie-move/1|hi', te.encode(JSON.stringify({ dev })));
    c.send({ t: 'hi', iv: hi.iv.buffer, c: hi.c });
    step('ask');
    const meta = await next(180000);
    if (meta?.t === 'no') throw new Error('no');
    if (meta?.t !== 'meta' || !(meta.n > 0) || meta.size > 2 ** 31) throw new Error('bad');
    const all = new Uint8Array(meta.size);
    for (let i = 0, o = 0; i < meta.n; i++) {
      const p = await next(60000);
      if (p?.t !== 'part' || p.i !== i) throw new Error('bad');
      const b = new Uint8Array(p.b);
      all.set(b, o);
      o += b.length;
      step('get', (i + 1) / meta.n);
    }
    const b = parse(new Uint8Array(await unlock(key, 'harmonie-move/1|account', { iv: meta.iv, c: all })));
    return { account: b, ok: async () => { c.send({ t: 'got' }); await sleep(800); peer.destroy(); }, stop: () => peer.destroy() };
  } catch (e) { peer.destroy(); throw e; }
}

// How a device introduces itself to your other one.
export function deviceName() {
  const u = navigator.userAgent;
  const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Macintosh/.test(u) ? (navigator.maxTouchPoints > 1 ? 'iPad' : 'Mac') : /Windows/.test(u) ? 'Windows' : /CrOS/.test(u) ? 'Chromebook' : /Linux/.test(u) ? 'Linux' : 'a device';
  const br = /Edg\//.test(u) ? 'Edge' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'a browser';
  return `${br} on ${os}`;
}
