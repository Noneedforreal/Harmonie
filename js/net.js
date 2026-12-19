// Peer-to-peer networking.
// A PeerJS server only introduces devices to each other. After that, every
// packet goes straight from one device to the other over an encrypted
// WebRTC data channel. Each side proves it owns the key behind its ID, and
// the proof is bound to that channel's DTLS fingerprints, so a meddling
// introduction server can neither impersonate nor sit in the middle.

import { db, sign, verify, idFromPub, uid, sleep } from './store.js';

const L = {};
export const on = (ev, fn) => (L[ev] ||= []).push(fn);
const emit = (ev, ...a) => {
  for (const f of L[ev] || []) { try { f(...a); } catch (e) { console.error(e); } }
};

let handler = null; // async (pid, packet) => void, set by the app
export const setHandler = fn => { handler = fn; };

let peer = null, cfg = null;
export let status = 'off'; // off | connecting | online | offline | elsewhere | taken | unsupported
const live = new Map();    // pid -> Set of authenticated connections
const every = new Set();   // every connection, to time out ones that never authenticate
const dialing = new Map(); // pid -> outgoing connection still being set up
const backoff = new Map(); // pid -> { next, delay }
const heard = new Map();   // pid -> last time we heard anything

export const getPeer = () => peer;

function setStatus(s) {
  if (s === status) return;
  status = s;
  emit('status', s);
}

export function best(pid) {
  let b = null;
  for (const c of live.get(pid) || []) if (c.open && (!b || c.okAt > b.okAt)) b = c;
  return b;
}
export const isOnline = pid => !!best(pid);

const fp = sdp => (/a=fingerprint:\S+ (\S+)/.exec(sdp || '') || [])[1] || '';
export const fps = pc => [
  fp(pc?.currentLocalDescription?.sdp || pc?.localDescription?.sdp),
  fp(pc?.currentRemoteDescription?.sdp || pc?.remoteDescription?.sdp),
];

/* ---------- tabs: one identity can be online in one tab at a time ---------- */

const bc = 'BroadcastChannel' in self ? new BroadcastChannel('harmonie-tabs') : null;
let heardTab = false;
function onTab(e) {
  if (e.data === 'who' && status === 'online') bc.postMessage('here');
  else if (e.data === 'here') heardTab = true;
  else if (e.data === 'takeover' && status !== 'elsewhere') { stop(); setStatus('elsewhere'); }
}
export async function takeover() {
  bc?.postMessage('takeover');
  setStatus('connecting');
  await sleep(1500);
  boot();
}

/* ---------- the introduction server ---------- */

let retryT = 0, retryDelay = 1500, takenTries = 0;

export function start(o) {
  cfg = o; // { id, pub, wanted: () => ids, server: () => PeerJS options }
  bc?.addEventListener('message', onTab);
  boot();
  setInterval(tick, 4000);
  addEventListener('online', () => { if (!['online', 'elsewhere'].includes(status)) boot(); });
  addEventListener('pagehide', () => { for (const pid of live.keys()) send(pid, { t: 'bye' }); });
}

function stop() {
  const p = peer;
  peer = null;
  clearTimeout(retryT);
  if (p && !p.destroyed) { try { p.destroy(); } catch {} }
}

function retry(fn) {
  clearTimeout(retryT);
  retryT = setTimeout(fn, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 30000);
}

export function boot() {
  stop();
  if (!window.Peer) { setStatus('unsupported'); return; }
  setStatus('connecting');
  let p;
  try { p = peer = new window.Peer(cfg.id, { debug: 0, ...cfg.server() }); }
  catch { setStatus('offline'); retry(boot); return; }

  p.on('open', () => {
    if (p !== peer) return;
    retryDelay = 1500;
    takenTries = 0;
    setStatus('online');
    for (const id of cfg.wanted()) dial(id);
  });
  p.on('connection', c => { if (p === peer) setup(c); else c.close(); });
  p.on('call', mc => { if (p === peer) emit('call', mc); else mc.close(); });
  p.on('disconnected', () => {
    if (p !== peer || p.destroyed) return;
    setStatus('connecting');
    retry(() => { if (p !== peer) return; if (p.destroyed) boot(); else if (p.disconnected) p.reconnect(); });
  });
  p.on('error', e => {
    if (p !== peer) return;
    const t = e.type;
    if (t === 'peer-unavailable') {
      const id = (/peer (\S+)/.exec(e.message || '') || [])[1];
      if (id) failed(id);
      return;
    }
    if (t === 'webrtc') return;
    if (t === 'unavailable-id') { taken(); return; }
    if (t === 'browser-incompatible') { stop(); setStatus('unsupported'); return; }
    setStatus(navigator.onLine === false ? 'offline' : 'connecting');
    retry(() => { if (p !== peer) return; if (p.destroyed) boot(); else if (p.disconnected) p.reconnect(); });
  });
}

// Our ID is already registered: another tab, or our previous session that the
// server has not noticed is gone yet.
async function taken() {
  stop();
  heardTab = false;
  bc?.postMessage('who');
  await sleep(700);
  if (heardTab) { setStatus('elsewhere'); return; }
  if (++takenTries > 6) { setStatus('taken'); return; }
  setStatus('connecting');
  retryT = setTimeout(boot, 2500 * takenTries);
}

/* ---------- connections ---------- */

export function dial(pid, force) {
  if (!peer || status !== 'online' || !pid || pid === cfg.id || isOnline(pid) || dialing.has(pid)) return;
  const b = backoff.get(pid);
  if (!force && b && Date.now() < b.next) return;
  let c;
  try { c = peer.connect(pid, { reliable: true, serialization: 'binary' }); } catch { return; }
  if (!c) return;
  dialing.set(pid, c);
  setup(c);
}

function failed(pid) {
  const c = dialing.get(pid);
  dialing.delete(pid);
  if (c) drop(c);
  const b = backoff.get(pid) || { delay: 4000 };
  b.delay = Math.min(b.delay * 1.7, 90000);
  b.next = Date.now() + b.delay;
  backoff.set(pid, b);
}

export const poke = pid => { backoff.delete(pid); dial(pid, true); };

export function hangUp(pid) {
  for (const c of [...(live.get(pid) || [])]) drop(c);
  const d = dialing.get(pid);
  if (d) drop(d);
}

function setup(c) {
  c.born = Date.now();
  c.nonce = uid(20);
  c.chain = Promise.resolve();
  c.rx = {};
  every.add(c);
  c.on('open', () => {
    heard.set(c.peer, Date.now());
    raw(c, { t: 'hello', v: 1, pub: cfg.pub, n: c.nonce });
  });
  c.on('data', d => {
    c.chain = c.chain.then(() => handle(c, d)).catch(e => console.warn('harmonie: packet failed', e));
  });
  c.on('close', () => drop(c));
  c.on('error', () => drop(c));
}

function drop(c) {
  if (c.dead) return;
  c.dead = true;
  every.delete(c);
  const pid = c.peer;
  if (dialing.get(pid) === c) dialing.delete(pid);
  const set = live.get(pid);
  if (set?.delete(c) && !set.size) { live.delete(pid); emit('offline', pid); }
  try { c.close(); } catch {}
}

async function handle(c, d) {
  if (!d || typeof d !== 'object' || c.dead) return;
  const pid = c.peer;
  heard.set(pid, Date.now());

  if (d.t === 'hello') {
    if (c.rpub || typeof d.pub !== 'string' || typeof d.n !== 'string') return;
    if (await idFromPub(d.pub) !== pid) { drop(c); return; }
    c.rpub = d.pub;
    const [l, r] = fps(c.peerConnection);
    raw(c, { t: 'auth', s: await sign(`harmonie/1|${d.n}|${l}|${r}`) });
    return;
  }
  if (d.t === 'auth') {
    if (!c.rpub || c.ok || typeof d.s !== 'string') return;
    const [l, r] = fps(c.peerConnection);
    if (!(await verify(c.rpub, `harmonie/1|${c.nonce}|${r}|${l}`, d.s))) { drop(c); return; }
    if (c.dead) return;
    c.ok = true;
    c.okAt = Date.now();
    if (dialing.get(pid) === c) dialing.delete(pid);
    backoff.delete(pid);
    const was = isOnline(pid);
    if (!live.has(pid)) live.set(pid, new Set());
    live.get(pid).add(c);
    if (!was) emit('online', pid);
    emit('ready', pid, c.rpub);
    return;
  }
  if (!c.ok) return;

  switch (d.t) {
    case 'ping': return;
    case 'bye': hangUp(pid); return;
    case 'ack':
      if (typeof d.k === 'string') { await db.del('outbox', pid + '|' + d.k); emit('acked', pid, d.k); }
      return;
    case 'fc': return chunk(c, d);
  }
  if (handler) await handler(pid, d);
}

function raw(c, p) {
  if (!c.open || c.dead) return false;
  try { c.send(p); return true; } catch { return false; }
}

export function send(pid, p) {
  const c = best(pid);
  return c ? raw(c, p) : false;
}

/* ---------- outbox: packets wait on this device until the friend is online ---------- */

let lastTs = 0;
export async function durable(pid, key, pkt) {
  const ts = lastTs = Math.max(Date.now(), lastTs + 0.001);
  const e = { k: pid + '|' + key, to: pid, key, pkt, ts };
  await db.put('outbox', e);
  if (isOnline(pid)) deliver(pid, e);
  else dial(pid);
}
export const unqueue = (pid, key) => db.del('outbox', pid + '|' + key);
export async function queued(pid, key) { return !!(await db.get('outbox', pid + '|' + key)); }

async function deliver(pid, e) {
  const c = best(pid);
  if (!c) return;
  if (e.pkt.t === 'file') return sendFile(c, e);
  raw(c, { ...e.pkt, k: e.key });
}

const flushing = new Set();
export async function flush(pid, small) {
  if (flushing.has(pid)) return;
  flushing.add(pid);
  try {
    const list = (await db.all('outbox')).filter(e => e.to === pid && !(small && e.pkt.t === 'file')).sort((a, b) => a.ts - b.ts);
    for (const e of list) {
      if (!isOnline(pid)) break;
      await deliver(pid, e);
    }
  } finally { flushing.delete(pid); }
}

const CH = 64000;
async function sendFile(c, e) {
  const f = await db.get('files', e.pkt.id);
  if (!f) { await db.del('outbox', e.k); return; }
  c.tx ||= new Set();
  if (c.tx.has(f.id)) return;
  c.tx.add(f.id);
  try {
    const buf = await f.blob.arrayBuffer();
    const n = Math.max(1, Math.ceil(buf.byteLength / CH));
    for (let i = 0; i < n; i++) {
      while (c.open && !c.dead && ((c.dataChannel?.bufferedAmount || 0) > 1 << 20 || c.bufferSize > 0)) await sleep(30);
      if (!c.open || c.dead) return;
      const p = { t: 'fc', id: f.id, i, n, ty: f.type, b: buf.slice(i * CH, (i + 1) * CH) };
      if (i === n - 1) p.k = e.key;
      raw(c, p);
      emit('progress', f.id, (i + 1) / n);
    }
  } finally { c.tx.delete(f.id); }
}

async function chunk(c, d) {
  const b = d.b instanceof ArrayBuffer || ArrayBuffer.isView(d.b) ? d.b : null;
  if (typeof d.id !== 'string' || !b || !(d.n > 0) || d.n > 600) return;
  let r = c.rx[d.id];
  if (d.i === 0 || !r) r = c.rx[d.id] = { parts: [], n: d.n };
  if (d.i !== r.parts.length) return;
  r.parts.push(b);
  emit('progress', d.id, r.parts.length / r.n);
  if (r.parts.length < r.n) return;
  delete c.rx[d.id];
  if (handler) await handler(c.peer, { t: 'file', id: d.id, blob: new Blob(r.parts), ty: d.ty, k: d.k });
}

/* ---------- housekeeping ---------- */

// Safety net: re-send small packets that have waited a while without an ack,
// in case the channel they went out on died. Files wait for the next connection.
async function sweep() {
  const old = Date.now() - 15000;
  const pids = new Set((await db.all('outbox')).filter(e => e.ts < old && e.pkt.t !== 'file').map(e => e.to));
  for (const pid of pids) if (isOnline(pid)) flush(pid, true);
}

let lastPing = 0, lastSweep = 0;
function tick() {
  const now = Date.now();
  if (now - lastSweep > 30000) { lastSweep = now; sweep().catch(() => {}); }
  // Give up on attempts that stall: 12 s to open the channel, 25 s to prove who they are.
  for (const c of every) {
    if (c.ok || now - c.born < (c.open ? 25000 : 12000)) continue;
    if (dialing.get(c.peer) === c) failed(c.peer); else drop(c);
  }
  if (now - lastPing > 15000) {
    lastPing = now;
    for (const pid of live.keys()) send(pid, { t: 'ping' });
  }
  for (const [pid, set] of live) {
    if (now - (heard.get(pid) || 0) > 60000) for (const c of [...set]) drop(c);
  }
  if (status === 'online') for (const id of cfg.wanted()) dial(id);
}
