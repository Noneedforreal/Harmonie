// Signing in on another device. There is no account server: your account lives
// on your device. Signing in brings it over, either from your other device with
// a code, or from a backup file.
//
// With a code (16 letters and digits, 80 bits, shown by your other device):
// both devices turn it into a meeting address on the connection server and a
// key (HKDF-SHA-256). The new device says hello, sealed with the key, and your
// other device asks you before it sends anything. Your account then travels
// sealed with the key (AES-256-GCM): straight between the two devices when
// their networks allow it, otherwise in pieces through the connection server,
// which can't open them. The new device confirms with the key and a hash of
// what it got, and only then does your other device sign out.
//
// A backup file: your account sealed with your password (PBKDF2-SHA-256,
// 600 000 rounds, then AES-256-GCM), like harmonie keeps it on the device. It
// also moves an account between two copies of harmonie on one phone (Safari
// and the Home Screen, say), which can't both be open at once for a code.

import { db, uid, sleep, idFromPub, deviceKey, deviceSign } from './store.js';
import { b64, unb64 } from './relay.js';

const te = new TextEncoder(), td = new TextDecoder();
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const b32 = buf => Array.from(new Uint8Array(buf), b => B32[b & 31]).join('');

export const newCode = () => uid(16);
// Shown in capitals, in fours: 5FUP-S5DK-ZMX4-IWRH. Typed any way at all:
// small letters, spaces, dashes, and the digits people read for letters that
// look like them (a code has no 0, 1 or 8, so they mean O, I and B).
export const fmtCode = c => (c.toUpperCase().match(/.{1,4}/g) || []).join('-');
export const cleanCode = s => (typeof s === 'string'
  ? s.toLowerCase().replace(/0/g, 'o').replace(/1/g, 'i').replace(/8/g, 'b').replace(/[^a-z2-7]/g, '') : '');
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

const KV = ['me', 'keys', 'contacts', 'convs', 'blocked', 'settings', 'drafts', 'posts', 'taste'];
const BLOB = '\u0000blob';

export async function pack(extra = {}) {
  const kv = {};
  for (const k of KV) kv[k] = await db.get('kv', k);
  // Photos of friends' posts stay behind: friends send them again. Your own come along.
  const files = (await db.all('files')).filter(f => !f.post || f.own);
  const bundle = { v: 1, at: Date.now(), kv, msgs: await db.all('msgs'), files, outbox: await db.all('outbox'), ...extra };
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
// backup: it comes from a backup file, a copy from some time ago, so words and
// call time don't come back with it, nor unlimited from harmonie's owner (or a
// backup saved on a day with plenty would give them again and again; the
// owner's harmonie sends unlimited again if it still stands). Moving with a
// code brings them all: the other device stops using the account.
export async function unpack(b, { backup = false } = {}) {
  if (await idFromPub(b.kv.keys.pub) !== b.kv.me.id) throw new Error('bad');
  const settings = b.kv.settings && typeof b.kv.settings === 'object' ? { ...b.kv.settings } : null;
  if (settings) delete settings.dev; // microphones and cameras are this device's own
  if (settings && backup) {
    delete settings.gift;
    const st = settings.streak && typeof settings.streak === 'object' ? settings.streak : { n: 0, best: 0, last: '', ended: '', days: [], warned: '', quiet: 0 };
    settings.streak = { ...st, bank: { w: 0, s: 0, g: {}, hi: 1, d: 0, lw: 0, u: 2 } };
    settings.restored = 1;
  }
  for (const k of KV) {
    const v = k === 'settings' ? settings : b.kv[k];
    if (v != null) await db.put('kv', v, k);
  }
  for (const m of Array.isArray(b.msgs) ? b.msgs : []) if (m && typeof m.id === 'string') await db.put('msgs', m);
  for (const f of Array.isArray(b.files) ? b.files : []) if (f && typeof f.id === 'string' && f.blob instanceof Blob) await db.put('files', f);
  for (const e of Array.isArray(b.outbox) ? b.outbox : []) if (e && typeof e.k === 'string') await db.put('outbox', e);
  // Moved with a code: your other device's word that this device is yours now.
  if (Array.isArray(b.dkc) && b.dkc.at(-1)?.t === (await deviceKey()).pub) await db.put('kv', b.dkc.slice(-8), 'dkchain');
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

/* ---------- from your other device, with its code ---------- */

// Pieces of 12 kB: the most one note through the public server can carry
// (it hangs up on a message over about 20 kB), and plenty for a straight line.
const PART = 12000;
const until = (fn, ms, why) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error(why)), ms);
  fn(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
});
// A connection to the server under `id`. Only errors before it opens end it:
// later ones are about one message, or a lost connection that comes back.
const openPeer = (id, server) => until((res, rej) => {
  const p = new window.Peer(id, { debug: 0, ...server });
  const fail = e => { p.destroy(); rej(new Error(e?.type || 'server')); };
  p.on('error', fail);
  p.on('open', () => { p.off('error', fail); p.on('error', () => {}); res(p); });
}, 20000, 'server');
// Back on the server after the connection drops (a phone that slept, a new network).
function keepUp(peer, stopped) {
  let wait = 1000;
  const again = () => {
    if (stopped() || peer.destroyed || !peer.disconnected) { wait = 1000; return; }
    try { peer.reconnect(); } catch {}
    wait = Math.min(wait * 2, 15000);
    setTimeout(again, wait);
  };
  peer.on('disconnected', () => setTimeout(again, wait));
}

// Notes through the server ride in an ICE candidate, as harmonie's own do (net.js),
// with what's binary in base64.
const NOTE = 'hm', BIN = ['iv', 'c', 'b'];
const wire = m => { const o = { ...m }; for (const k of BIN) if (o[k] != null) o[k] = b64(new Uint8Array(o[k].buffer ? o[k].buffer.slice(o[k].byteOffset, o[k].byteOffset + o[k].byteLength) : o[k])); return o; };
const unwire = m => { const o = { ...m }; for (const k of BIN) if (typeof o[k] === 'string') { try { o[k] = unb64(o[k]); } catch { delete o[k]; } } return o; };
function note(peer, dst, m) {
  try { peer.socket.send({ type: 'CANDIDATE', dst, payload: { type: 'data', connectionId: NOTE, candidate: { candidate: '', sdpMid: '0', sdpMLineIndex: 0, hm: wire(m) } } }); } catch {}
}
function onNotes(peer, fn) {
  peer.socket.on('message', m => {
    if (m?.type !== 'CANDIDATE' || m.payload?.connectionId !== NOTE || typeof m.src !== 'string') return;
    try { peer._lostMessages?.delete(NOTE); } catch {}
    const hm = m.payload.candidate?.hm;
    if (hm && typeof hm === 'object') fn(m.src, unwire(hm));
  });
}
// The server lets a connection send 200 messages at once, then 10 a second
// (net.js). Keep to 140 and 8, and don't pile up more than the line takes.
function pacer(peer) {
  const a = { n: 140, at: Date.now() };
  return async () => {
    for (;;) {
      const now = Date.now();
      a.n = Math.min(140, a.n + (now - a.at) * 8 / 1000);
      a.at = now;
      if (a.n >= 1 && !((peer.socket?._socket?.bufferedAmount || 0) > 1 << 18)) { a.n--; return; }
      await sleep(a.n >= 1 ? 50 : Math.ceil((1 - a.n) * 125));
    }
  };
}
// Straight lines (WebRTC data channels) take ArrayBuffers.
const straight = m => { const o = { ...m }; for (const k of BIN) if (o[k]?.buffer) o[k] = o[k].buffer.slice(o[k].byteOffset, o[k].byteOffset + o[k].byteLength); return o; };
async function drained(c) {
  while ((c.dataChannel?.bufferedAmount || 0) > 1 << 20) { if (!c.open) return false; await sleep(20); }
  return c.open;
}

// What arrives, one at a time.
function inbox() {
  const q = [], waiting = [];
  let closed = null;
  return {
    put(e) { if (closed) return; const w = waiting.shift(); if (w) w.go(e); else q.push(e); },
    take(ms) {
      if (q.length) return Promise.resolve(q.shift());
      if (closed) return Promise.reject(closed);
      return new Promise((res, rej) => {
        const w = { go: e => { clearTimeout(w.t); res(e); }, stop: rej };
        if (ms) w.t = setTimeout(() => { waiting.splice(waiting.indexOf(w), 1); rej(new Error('timeout')); }, ms);
        waiting.push(w);
      });
    },
    poll: () => q.shift(),
    close(e) { closed = e || new Error('stopped'); for (const w of waiting.splice(0)) { clearTimeout(w.t); w.stop(closed); } },
  };
}

// Time on screen. A phone pauses harmonie while it's out of sight, and that
// time shouldn't count as the other device not answering.
function shownClock() {
  let spent = 0, since = document.hidden ? 0 : Date.now();
  const flip = () => { if (document.hidden) { if (since) spent += Date.now() - since; since = 0; } else since = Date.now(); };
  document.addEventListener('visibilitychange', flip);
  return { ms: () => spent + (since ? Date.now() - since : 0), off: () => document.removeEventListener('visibilitychange', flip) };
}

const hash = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// Their hello, if it is sealed with this code: { dev, v } (v 1 for version 11).
async function hello(key, m) {
  try {
    const x = JSON.parse(td.decode(await unlock(key, 'harmonie-move/1|hi', m)));
    return { dev: typeof x?.dev === 'string' ? x.dev.slice(0, 40) : '', v: Number.isSafeInteger(x?.v) ? x.v : 1, dk: typeof x?.dk === 'string' && /^[\w-]{87}$/.test(x.dk) ? x.dk : '' };
  } catch { return null; }
}

// Your device, giving your account to the new one. ask(device) asks you first;
// step(what, fraction) says how it goes.
// Returns { done: true once moved, false if you said no; stop() }.
export function give(code, server, { ask, step }) {
  let peer = null, stopped = false, box = null, talking = null;
  const done = (async () => {
    const { addr, key } = await derive(code);
    peer = await openPeer(addr, server);
    if (stopped) { peer.destroy(); return false; }
    keepUp(peer, () => stopped);
    box = inbox();
    const direct = new Map(); // their ID -> open straight line
    peer.on('connection', c => {
      c.on('open', () => direct.set(c.peer, c));
      c.on('data', m => box.put({ from: c.peer, via: c, m }));
      c.on('close', () => { if (direct.get(c.peer) === c) direct.delete(c.peer); });
    });
    onNotes(peer, (from, m) => box.put({ from, via: 'server', m }));
    step('wait');
    const seen = new Set();
    try {
      for (;;) {
        const e = await box.take();
        if (e.m?.t !== 'hi' || seen.has(e.from)) continue;
        const hi = await hello(key, e.m); // only someone with the code can say hello
        if (!hi) continue;
        seen.add(e.from);
        talking = { from: e.from, via: e.via, direct };
        const r = await serve(peer, key, box, talking, hi, ask, step).catch(err => { console.warn('harmonie: moving the account', err); return null; });
        talking = null;
        if (r !== null) return r;
        step('wait');
      }
    } finally { peer.destroy(); }
  })();
  return {
    done,
    stop: () => {
      stopped = true;
      // Closing this while they wait for your answer is a no.
      if (talking && peer) { say(peer, talking, { t: 'no' }); setTimeout(() => peer.destroy(), 400); } else peer?.destroy();
      box?.close();
    },
  };
}

// To the new device: straight when that line is open, and through the server
// (version 12 on, which listens there too).
function say(peer, to, m, server = to.v2) {
  const c = to.direct.get(to.from);
  if (c?.open) { try { c.send(straight(m)); } catch {} }
  if (server || !c?.open && to.via === 'server') note(peer, to.from, m);
}

async function serve(peer, key, box, to, hi, ask, step) {
  to.v2 = hi.v >= 2;
  // So the new device can tell you to answer here (again now and then, in case it's lost).
  const asking = () => { if (to.v2) say(peer, to, { t: 'asking' }); };
  asking();
  const again = setInterval(asking, 4000);
  const yes = await ask(hi.dev || 'a device').finally(() => clearInterval(again));
  if (!yes) { say(peer, to, { t: 'no' }); await sleep(300); say(peer, to, { t: 'no' }); return false; }
  step('pack');
  // This device vouches for the new one, so your friends' harmonie takes it without asking.
  let dkc;
  if (hi.dk) {
    const acct = (await db.get('kv', 'me'))?.id, at = Date.now(), f = (await deviceKey()).pub;
    const cert = { f, t: hi.dk, at, s: await deviceSign(`harmonie-dk/1|move|${acct}|${hi.dk}|${at}`) };
    dkc = [...((await db.get('kv', 'dkchain')) || []), cert].slice(-8);
  }
  const sealed = await lock(key, 'harmonie-move/1|account', await pack(dkc ? { dkc } : {}));
  const all = new Uint8Array(sealed.c), n = Math.max(1, Math.ceil(all.length / PART)), sum = await hash(all);
  const pace = pacer(peer);
  // One piece, straight if that line is open, else through the server.
  const send = async m => {
    const c = to.direct.get(to.from);
    if (c?.open && await drained(c)) { try { c.send(straight(m)); return; } catch {} }
    if (!to.v2) throw new Error('gone'); // version 11 only listens on a straight line
    await pace();
    note(peer, to.from, m);
  };
  // On the line the pieces take, so it comes first; a copy through the server in case.
  const meta = { t: 'meta', v: 2, iv: sealed.iv, n, size: all.length, part: PART };
  await send(meta);
  if (to.v2 && to.direct.get(to.from)?.open) note(peer, to.from, meta);
  const todo = [...Array(n).keys()];
  let sent = 0;
  // What they say: pieces they're missing, or that they have it all.
  const heard = async e => {
    if (e.from !== to.from) return false;
    if (e.m?.t === 'need' && Array.isArray(e.m.miss)) {
      for (const i of e.m.miss.slice(0, 500)) if (Number.isSafeInteger(i) && i >= 0 && i < n && !todo.includes(i)) todo.push(i);
      return false;
    }
    if (e.m?.t !== 'got') return false;
    if (!to.v2) return true;
    // Only the new device can say so: sealed with the code, with a hash of what it got.
    try { return same(new Uint8Array(await unlock(key, 'harmonie-move/2|got', e.m)), sum); } catch { return false; }
  };
  for (;;) {
    for (let e; (e = box.poll());) if (await heard(e)) return true;
    if (todo.length) {
      const i = todo.shift();
      // Each piece says what the first message does, in case that one is lost.
      await send({ t: 'part', i, b: all.subarray(i * PART, (i + 1) * PART), ...(to.v2 ? { v: 2, n, size: all.length, part: PART, iv: sealed.iv } : {}) });
      if (i >= sent) { sent = i + 1; step('send', sent / n); }
      continue;
    }
    const e = await box.take(120000).catch(() => null);
    if (!e) throw new Error('slow');
    if (await heard(e)) return true;
  }
}

// The new device, taking your account. step(what, fraction, throughServer) says
// how it goes: 'find', then 'ask' (answer on your other device), then 'get'.
// Resolves with { account, ok() to tell your other device it arrived (it then
// signs out), stop() }.
export async function take(code, server, step, dev) {
  const { addr, key } = await derive(code);
  const peer = await openPeer('hn' + uid(24), server);
  let stopped = false;
  const clock = shownClock();
  const stop = () => { stopped = true; clock.off(); document.removeEventListener('visibilitychange', back); peer.destroy(); };
  keepUp(peer, () => stopped);
  const box = inbox();
  peer.on('error', e => box.put({ m: { t: 'error', why: e?.type || '' } }));
  onNotes(peer, (from, m) => { if (from === addr) box.put({ via: 'server', m }); });
  const c = peer.connect(addr, { reliable: true, serialization: 'binary' });
  const sealed = await lock(key, 'harmonie-move/1|hi', te.encode(JSON.stringify({ dev, v: 2, dk: (await deviceKey()).pub })));
  const hi = { t: 'hi', iv: sealed.iv, c: sealed.c };
  c.on('open', () => { try { c.send(straight(hi)); } catch {} box.put({ m: { t: 'open' } }); });
  c.on('data', m => box.put({ via: 'direct', m }));
  // Both ways at once: the server route works on any network, the straight one is faster.
  note(peer, addr, hi);
  const tell = m => { if (c.open) { try { c.send(straight(m)); } catch {} } note(peer, addr, m); };
  // Back on screen: say hello again, in case it was lost meanwhile.
  let finding = true;
  function back() { if (!document.hidden && finding) note(peer, addr, hi); }
  document.addEventListener('visibilitychange', back);
  try {
    // 1. Your other device hears us (version 11 only on a straight line).
    step('find');
    const piece = m => m.t === 'part' && m.v >= 2;
    let e;
    for (;;) {
      const left = 25000 - clock.ms();
      if (left <= 0) throw new Error('reach');
      e = await box.take(Math.min(left, 5000)).catch(() => null);
      if (!e) { note(peer, addr, hi); continue; } // lost on the way? Say it again.
      if (e.m.t === 'error' && e.m.why === 'peer-unavailable') throw new Error('peer-unavailable');
      if (['asking', 'open', 'meta', 'no'].includes(e.m.t) || piece(e.m)) break;
    }
    // 2. You answer there.
    finding = false;
    step('ask');
    const asked0 = clock.ms();
    while (!['meta', 'no'].includes(e.m.t) && !piece(e.m)) {
      e = await box.take(5000).catch(() => null) || e;
      if (clock.ms() - asked0 > 180000) throw new Error('slow');
    }
    if (e.m.t === 'no') throw new Error('no');
    const meta = e.m.t === 'meta' ? e.m : { t: 'meta', v: e.m.v, iv: e.m.iv, n: e.m.n, size: e.m.size, part: e.m.part };
    const early = piece(e.m) ? [e] : [];
    const v2 = meta.v >= 2;
    if (!(meta.n > 0) || !(meta.size > 0) || meta.size > 2 ** 31 || (v2 && !(meta.part > 0 && meta.n === Math.ceil(meta.size / meta.part)))) throw new Error('bad');
    // 3. The pieces, either way and in any order. Missing ones are asked for again.
    const all = new Uint8Array(meta.size), have = new Uint8Array(meta.n);
    let count = 0, o = 0, top = -1, last = clock.ms(), asked = 0, server = false;
    while (count < meta.n) {
      const idle = clock.ms() - last;
      if (idle > 60000) throw new Error('slow');
      // Nothing new for a while: ask again for the gaps behind the newest piece,
      // and after a long silence for everything still missing.
      if (v2 && idle > 4000 && Date.now() - asked > 4000) {
        const miss = [];
        for (let i = 0; i < meta.n && miss.length < 400; i++) if (!have[i] && (i < top || idle > 9000)) miss.push(i);
        if (miss.length) tell({ t: 'need', miss });
        asked = Date.now();
      }
      const x = early.shift() || await box.take(4000).catch(() => null);
      if (!x) continue;
      const p = x.m;
      if (p.t !== 'part' || !Number.isSafeInteger(p.i) || p.i < 0 || p.i >= meta.n || have[p.i] || !p.b) continue;
      const b = new Uint8Array(p.b);
      if (v2) {
        if (b.length > meta.part || p.i * meta.part + b.length > meta.size) throw new Error('bad');
        all.set(b, p.i * meta.part);
      } else {
        // Version 11: one after another, on a straight line.
        if (p.i !== count || o + b.length > meta.size) throw new Error('bad');
        all.set(b, o);
        o += b.length;
      }
      have[p.i] = 1;
      count++;
      top = Math.max(top, p.i);
      last = clock.ms();
      server ||= x.via === 'server';
      step('get', count / meta.n, server);
    }
    let bytes;
    try { bytes = await unlock(key, 'harmonie-move/1|account', { iv: meta.iv, c: all }); } catch { throw new Error('bad'); }
    const account = parse(new Uint8Array(bytes)), sum = await hash(all);
    return {
      account,
      ok: async () => {
        const g = await lock(key, 'harmonie-move/2|got', sum);
        for (let k = 0; k < 3; k++) { tell({ t: 'got', iv: g.iv, c: g.c }); await sleep(600); }
        stop();
      },
      stop,
    };
  } catch (err) { stop(); throw err; }
}

// How a device introduces itself to your other one.
export function deviceName() {
  const u = navigator.userAgent;
  const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Macintosh/.test(u) ? (navigator.maxTouchPoints > 1 ? 'iPad' : 'Mac') : /Windows/.test(u) ? 'Windows' : /CrOS/.test(u) ? 'Chromebook' : /Linux/.test(u) ? 'Linux' : 'a device';
  const br = /Edg\//.test(u) ? 'Edge' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : 'a browser';
  return `${br} on ${os}`;
}
