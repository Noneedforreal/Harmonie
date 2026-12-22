// Peer-to-peer networking.
// A PeerJS server only introduces devices to each other. After that, every
// packet goes straight from one device to the other over an encrypted
// WebRTC data channel. Each side proves it owns the key behind its ID, and
// the proof is bound to that channel's DTLS fingerprints, so a meddling
// introduction server can neither impersonate nor sit in the middle.
//
// Some networks (many phone networks among them) don't let two devices reach
// each other directly. Then packets go through the introduction server
// instead, end-to-end encrypted (relay.js), and a direct channel is tried
// again now and then.
//
// A direct channel shows each device the other's internet address, which
// tells roughly where you are. So only friends and groups get one: anyone
// else who knows your ID (someone asking to be friends, a friend of a friend
// who saw your post) reaches you through the server, and your device never
// answers their offer, which is what would hand over its address.
//
// The public PeerJS server is strict about what it passes on (measured in
// December 2026): it hangs up on a message that isn't shaped like PeerJS's own,
// on one over about 20 kB, and on a connection that sends more than 200
// messages in a burst (the allowance comes back at 10 a second). So our notes
// travel inside an ICE-candidate message, in pieces of 12 kB, paced.

import { db, sign, verify, idFromPub, uid, sleep, ID_RE } from './store.js';
import * as R from './relay.js';

const L = {};
export const on = (ev, fn) => (L[ev] ||= []).push(fn);
const emit = (ev, ...a) => {
  for (const f of L[ev] || []) { try { f(...a); } catch (e) { console.error(e); } }
};

let handler = null; // async (pid, packet) => void, set by the app
export const setHandler = fn => { handler = fn; };

let peer = null, cfg = null;
export let status = 'off'; // off | connecting | online | offline | elsewhere | taken | unsupported
const live = new Map();    // pid -> Set of authenticated connections, direct or relayed
const every = new Set();   // every direct connection, to time out ones that never authenticate
const dialing = new Map(); // pid -> outgoing direct connection still being set up
const backoff = new Map(); // pid -> { next, delay }: when to try someone who wasn't there
const upgrade = new Map(); // pid -> { next, delay }: when to try a direct channel again while relayed
const heard = new Map();   // pid -> last time we heard anything
const away = new Map();    // pid -> when the server last said they aren't connected to it
const relayed = new Map(); // pid -> when we last reached them only through the relay

// For the connection check: what happened lately, with the server and with each person.
const steps = new Map();   // pid -> [[when, what], ...], the last few
const info = { linkedAt: 0, drops: 0, err: '', errAt: 0, echoMs: null, echoAt: 0, cutoffs: 0, cutAt: 0, cutCode: 0, notesOff: false };
function step(pid, what) {
  const l = steps.get(pid) || [];
  l.push([Date.now(), what]);
  if (l.length > 8) l.shift();
  steps.set(pid, l);
}
// The kinds of the last packets in and out (never what's in them).
const trail = [];
function mark(dir, c, t) {
  trail.push([Date.now(), dir, String(t || '?').slice(0, 8), c.relay ? 'server' : 'direct', c.peer.slice(-5)]);
  if (trail.length > 40) trail.shift();
}

export const getPeer = () => peer;

function setStatus(s) {
  if (s === status) return;
  status = s;
  emit('status', s);
}

// A direct channel beats the relay; among equals the newest wins.
export function best(pid) {
  let b = null;
  for (const c of live.get(pid) || []) {
    if (!c.open) continue;
    if (!b || (b.relay && !c.relay) || (!!b.relay === !!c.relay && c.okAt > b.okAt)) b = c;
  }
  return b;
}
export const isOnline = pid => !!best(pid);
// How we reach someone: 'direct', 'relay', or '' with 'away' if the server says they're not there.
export function route(pid) {
  const b = best(pid);
  if (b) return b.relay ? 'relay' : 'direct';
  return away.has(pid) ? 'away' : '';
}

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

/* ---------- the introduction server ----------
   PeerJS's link to the server can stall: the server may take a long time to
   say we're in, or, after a phone wakes up, take us back without saying so at
   all. So every attempt is watched, and we ask the server directly whether it
   has us by sending a note to ourselves through it. */

let retryT = 0, retryDelay = 1500, takenTries = 0, watchT = 0, stalls = 0, quiet = false, leaving = false;

export function start(o) {
  cfg = o; // { id, pub, wanted: () => ids, blocked: id => bool, trusted: id => bool (may send files), direct: id => bool (may connect directly), server: () => PeerJS options }
  // The same for the life of this page, so after a sleep the server lets us have our place back.
  cfg.token = uid(20);
  bc?.addEventListener('message', onTab);
  boot();
  setInterval(tick, 4000);
  let hiddenAt = document.hidden ? Date.now() : 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else wake(Date.now() - hiddenAt > 3000);
  });
  addEventListener('pageshow', e => { leaving = false; if (e.persisted) wake(true); });
  addEventListener('online', () => wake(true));
  addEventListener('focus', () => wake(false));
  addEventListener('pagehide', () => {
    // Closing: answer nothing more. A friend who calls back in the moment
    // before this page is gone would think it's still here.
    leaving = true;
    for (const [pid, set] of live) {
      for (const c of set) if (c.relay) { toServer(pid, { v: 1, k: 'r', s: c.sid }, true); drop(c); }
      send(pid, { t: 'bye' });
    }
  });
}

function stop() {
  const p = peer;
  peer = null;
  clearTimeout(retryT); retryT = 0;
  clearTimeout(watchT);
  clearTimeout(probeT); probeN = '';
  dropRelays();
  if (p && !p.destroyed) { try { p.destroy(); } catch {} }
}

export function boot() {
  stop();
  if (!window.Peer) { setStatus('unsupported'); return; }
  knowEchoes();
  setStatus('connecting');
  let p;
  try { p = peer = new window.Peer(cfg.id, { debug: 0, token: cfg.token, ...cfg.server() }); }
  catch { setStatus('offline'); retry(); return; }

  p.socket?.on('message', m => { if (p === peer) fromServer(m); });
  count(p);
  p.on('open', () => { if (p === peer) linked(); });
  // Closed at once, before PeerJS answers the offer: an answer, and the
  // candidates after it, would show them this device's address.
  p.on('connection', c => {
    if (leaving) { try { c.close(); } catch {} return; }
    if (p !== peer || cfg.blocked?.(c.peer) || !directOk(c.peer)) { try { c.close(); } catch {} if (p === peer) refused(c.peer); return; }
    setup(c);
  });
  p.on('call', mc => { if (p === peer && directOk(mc.peer)) emit('call', mc); else { try { mc.close(); } catch {} if (p === peer) refused(mc.peer); } });
  p.on('disconnected', () => {
    if (p !== peer || p.destroyed || quiet) return;
    unlinked();
    retry();
  });
  p.on('error', e => {
    if (p !== peer) return;
    const t = e.type;
    if (t === 'peer-unavailable') {
      const id = (/peer (\S+)/.exec(e.message || '') || [])[1];
      if (id) unavailable(id);
      return;
    }
    if (t === 'webrtc') return;
    info.err = t || 'unknown';
    info.errAt = Date.now();
    if (t === 'unavailable-id') { taken(); return; }
    if (t === 'browser-incompatible') { stop(); setStatus('unsupported'); return; }
    unlinked(navigator.onLine === false ? 'offline' : 'connecting');
    retry();
  });
  knockOnOpen(p);
  watch(p);
}

function linked() {
  clearTimeout(watchT);
  if (peer) hookClose(peer);
  if (status === 'online') return;
  retryDelay = 1500;
  takenTries = 0;
  stalls = 0;
  lastProbe = Date.now();
  backoff.clear();
  away.clear();
  info.linkedAt = Date.now();
  setStatus('online');
  for (const id of cfg.wanted()) dial(id);
  if (!echoes) setTimeout(() => probe(true), 1500); // learn whether this server echoes
}

function unlinked(s = 'connecting') {
  if (status === 'online') info.drops++;
  setStatus(s);
  clearTimeout(probeT); probeN = '';
  // The fallback route runs through the server, so it is gone too.
  dropRelays();
}

// Try again after a while, waiting longer each time.
function retry() {
  if (retryT) return;
  retryT = setTimeout(() => { retryT = 0; if (status !== 'online') again(); }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 30000);
}

// Get back onto the server: reconnect this peer, which keeps its direct
// channels open, or start a new one if it can't.
function again() {
  clearTimeout(retryT); retryT = 0;
  clearTimeout(probeT); probeN = '';
  const p = peer;
  if (!p || p.destroyed) { boot(); return; }
  if (!p.disconnected) { quiet = true; try { p.disconnect(); } catch {} quiet = false; }
  unlinked(navigator.onLine === false ? 'offline' : 'connecting');
  try { p.reconnect(); } catch { boot(); return; }
  knockOnOpen(p);
  watch(p);
}

// When the server gives us our place back (same ID and token, while it still
// holds the old line) it doesn't say "open". So as soon as the line is up, ask.
function knockOnOpen(p) {
  try { p.socket._socket.addEventListener('open', () => { if (p === peer && status !== 'online') probe(true); }, { once: true }); } catch {}
}

// After 2 s without word, ask the server whether it has us. After 10 s, knock
// again, and after three of those start from scratch.
function watch(p) {
  clearTimeout(watchT);
  watchT = setTimeout(() => {
    if (p !== peer || status === 'online') return;
    probe(true);
    watchT = setTimeout(() => {
      if (p !== peer || status === 'online') return;
      if (++stalls >= 3) { stalls = 0; boot(); } else again();
    }, 8000);
  }, 2000);
}

// Our ID is already registered: another tab, or our previous session that the
// server has not noticed is gone yet (it notices within a minute or so).
async function taken() {
  stop();
  heardTab = false;
  bc?.postMessage('who');
  await sleep(700);
  if (peer || status === 'elsewhere') return;
  if (heardTab) { setStatus('elsewhere'); return; }
  if (++takenTries > 10) { setStatus('taken'); return; }
  setStatus('connecting');
  retryT = setTimeout(() => { retryT = 0; if (!peer) boot(); }, Math.min(2500 * takenTries, 15000));
}

// Coming back to the app (or the network coming back): check the link to the
// server, and try everyone again now rather than when the waits say.
let wokeAt = 0;
export function wake(check) {
  if (!cfg || status === 'elsewhere' || status === 'unsupported') return;
  const p = peer;
  if (!p || p.destroyed || status === 'taken') {
    if (!p && retryT && status !== 'taken') return; // taken() is about to try again
    takenTries = 0; retryDelay = 1500; boot(); return;
  }
  if (status !== 'online') {
    retryDelay = 1500;
    if (retryT || p.disconnected) again();
    return;
  }
  if (check) probe();
  const now = Date.now();
  if (now - wokeAt < 5000) return;
  wokeAt = now;
  backoff.clear();
  for (const id of cfg.wanted()) dial(id);
}

/* ---------- notes through the server ---------- */

// Our notes ride in an ICE candidate for a connection that doesn't exist. The
// server checks that a candidate message has a connection ID, a type and a
// candidate object with a candidate line, and passes the rest along untouched.
const NOTE = 'hm';
let frameSize = 12288; // bytes of packet per note: about 16.5k characters once sealed and wrapped

function note(p, dst, hm) {
  noteAt = Date.now();
  try { p.socket.send({ type: 'CANDIDATE', dst, payload: { type: 'data', connectionId: NOTE, candidate: { candidate: '', sdpMid: '0', sdpMLineIndex: 0, hm } } }); } catch {}
}

// The server's allowance for each connection: 200 messages, coming back at 10 a
// second. We keep to 150 and 8, and count PeerJS's own messages (offers,
// answers, candidates) against it too. Notes wait for their turn: handshakes
// and other short notes first, then pieces of packets.
const allow = { cap: 150, rate: 8, n: 150, at: Date.now() };
const turns = [[], []]; // [short notes, pieces]
let pumpT = 0, noteAt = 0;
function topUp() {
  const now = Date.now();
  allow.n = Math.min(allow.cap, allow.n + (now - allow.at) * allow.rate / 1000);
  allow.at = now;
}
// While a call goes through the server, pieces leave some allowance for it.
let mediaAt = 0;
const keep = () => Date.now() - mediaAt < 2000 ? 16 : 0;
function pump() {
  clearTimeout(pumpT); pumpT = 0;
  topUp();
  const k = keep();
  while (turns[0].length && allow.n >= 1) { allow.n--; turns[0].shift()(); }
  while (turns[1].length && allow.n >= 1 + k) { allow.n--; turns[1].shift()(); }
  if (turns[0].length || turns[1].length) {
    const need = (turns[0].length ? 1 : 1 + k) - allow.n;
    pumpT = setTimeout(pump, Math.max(20, Math.ceil(need * 1000 / allow.rate)));
  }
}
const turn = piece => new Promise(go => { turns[piece ? 1 : 0].push(go); pump(); });
const spare = () => { topUp(); return allow.n; };

function count(p) {
  const sock = p.socket, send0 = sock?.send;
  if (!send0) return;
  sock.send = function (m) {
    if (m?.payload?.connectionId !== NOTE) { topUp(); allow.n--; }
    return send0.call(this, m);
  };
}

// A short note. `now` skips the queue (the page is closing).
function toServer(dst, hm, now) {
  const p = peer;
  if (!p || info.notesOff) return;
  if (now) { topUp(); allow.n--; note(p, dst, hm); return; }
  turn(false).then(() => { if (p === peer && !p.disconnected) note(p, dst, hm); });
}
const buffered = () => peer?.socket?._socket?.bufferedAmount || 0;

// A call's sound and picture through the server: one packet every few hundred
// ms. Late is no use, so nothing waits: without allowance, or with the line to
// the server backed up, a packet is dropped. Resolves with whether it went.
export const mediaRoom = () => frameSize;
export async function sendMedia(pid, bytes) {
  const c = best(pid), p = peer;
  if (!c || heldBack(pid)) return false;
  // A direct channel (while the call's own connection comes up): no allowance to keep to.
  if (!c.relay) return (c.dataChannel?.bufferedAmount || 0) < 1 << 16 && raw(c, { t: 'med', b: bytes });
  if (!p || p.disconnected || info.notesOff || bytes.length > frameSize) return false;
  mediaAt = Date.now();
  topUp();
  if (allow.n < 1 + turns[0].length || buffered() > 1 << 15) { c.mDrop++; return false; }
  allow.n--;
  const n = ++c.mtx;
  const s = await R.sealMedia(c.keys.tx, c.sid, n, bytes);
  if (c.dead || p !== peer) return false;
  note(p, pid, { v: 1, k: 'a', s: c.sid, i: n, c: s });
  return true;
}
async function mediaIn(pid, d) {
  if (!okStr(d.s, 40) || !Number.isSafeInteger(d.i) || !okStr(d.c, 40000)) return;
  const c = relayOf(pid, d.s);
  if (!c || d.i <= c.mrx) return;
  let bytes;
  try { bytes = await R.unsealMedia(c.keys.rx, c.sid, d.i, d.c); } catch { return; }
  if (c.dead || d.i <= c.mrx) return;
  c.mrx = d.i;
  heard.set(pid, Date.now());
  emit('media', pid, bytes);
}

// If the server hangs up right after a note, our notes are what it objects to.
// Too big: smaller pieces. Otherwise slow down, and after three in a row stop
// sending notes for now, so at least direct connections keep working.
const hooked = new WeakSet();
function hookClose(p) {
  const ws = p.socket?._socket;
  if (!ws || hooked.has(ws)) return;
  hooked.add(ws);
  ws.addEventListener('close', e => {
    if (p !== peer || Date.now() - noteAt > 1500 || ![1000, 1008, 1009].includes(e.code)) return;
    info.cutAt = Date.now();
    info.cutCode = e.code;
    if (e.code === 1009) { frameSize = Math.max(2048, frameSize >> 1); return; }
    allow.n = 0;
    allow.rate = Math.max(2, allow.rate / 2);
    if (++info.cutoffs >= 3) {
      info.notesOff = true;
      console.warn('harmonie: the introduction server hangs up on our notes, so the server route is off');
      dropRelays();
    }
  });
}

function fromServer(m) {
  if (leaving || m?.type !== 'CANDIDATE' || typeof m.src !== 'string') return;
  const pl = m.payload || {};
  // In a candidate since v6; v4 and v5 sent notes bare (only a self-hosted server passes those).
  const hm = pl.candidate?.hm || pl.hm;
  if (!hm || typeof hm !== 'object') return;
  // PeerJS keeps candidates for connections it doesn't know, in case one turns up.
  if (pl.connectionId === NOTE) { try { peer?._lostMessages?.delete(NOTE); } catch {} }
  info.cutoffs = 0;
  if (m.src === cfg.id) { if (hm.k === 'echo') echoed(hm.n); return; }
  if (!ID_RE.test(m.src) || cfg.blocked?.(m.src)) return;
  away.delete(m.src);
  enqueue(m.src, hm);
}
// Their notes are handled one at a time, in order.
function enqueue(pid, hm) {
  const q = (inbox.get(pid) || Promise.resolve()).then(() => relayStep(pid, hm)).catch(e => console.warn('harmonie: relay', e));
  inbox.set(pid, q);
  q.then(() => { if (inbox.get(pid) === q) inbox.delete(pid); });
}

// A note to ourselves: if it comes back, the server has us. Whether this
// server sends such notes back is remembered between visits, so the check
// after the network changes can rely on it from the start.
const ECHO_KEY = 'harmonie.echoes';
let probeN = '', probeT = 0, lastProbe = 0, echoes = false, misses = 0;
const serverKey = () => { const o = cfg?.server?.() || {}; return `${o.host || '0.peerjs.com'}:${o.port || 443}${o.path || '/'}`; };
function knowEchoes() { try { echoes = localStorage.getItem(ECHO_KEY) === serverKey(); } catch { echoes = false; } }
function sawEcho() {
  misses = 0;
  if (echoes) return;
  echoes = true;
  try { localStorage.setItem(ECHO_KEY, serverKey()); } catch {}
}
// A knock only asks (while connecting: whether the server has us back), and no
// answer proves nothing. A check expects the answer: without one the line is
// dead, so we reconnect. A check replaces a note already on its way, which may
// have left on a line that has since died, or never left at all.
function probe(knock = false) {
  const p = peer;
  if (!p || p.destroyed || p.disconnected || (probeN && knock)) return;
  probeN = uid(12);
  lastProbe = Date.now();
  toServer(cfg.id, { k: 'echo', n: probeN });
  clearTimeout(probeT);
  probeT = setTimeout(() => {
    if (p !== peer || !probeN) return;
    probeN = '';
    if (knock || status !== 'online') return;
    // Nothing came back: the line to the server died without anyone noticing.
    // (If this server has stopped sending notes back, every check would end
    // here: after three in a row, stop counting on it.)
    if (echoes && ++misses >= 3) { misses = 0; echoes = false; try { localStorage.removeItem(ECHO_KEY); } catch {} }
    again();
  }, 5000);
}
function echoed(n) {
  sawEcho(); // even a late one shows that this server sends them back
  const check = checks.get(n);
  if (check) { checks.delete(n); check(); return; }
  if (!probeN || n !== probeN) return;
  probeN = '';
  info.echoMs = Date.now() - lastProbe;
  info.echoAt = Date.now();
  clearTimeout(probeT);
  if (status === 'connecting' || status === 'offline') linked();
}

/* ---------- the connection check ---------- */

const checks = new Map(); // note -> what to do when it comes back

// A note to ourselves through the server: resolves with how long it took, or null.
export function echoTest(ms = 5000) {
  return new Promise(resolve => {
    if (!peer || status !== 'online') { resolve(null); return; }
    const n = 'c' + uid(10), t = Date.now();
    const timer = setTimeout(() => { checks.delete(n); resolve(null); }, ms);
    checks.set(n, () => {
      clearTimeout(timer);
      info.echoMs = Date.now() - t;
      info.echoAt = Date.now();
      resolve(info.echoMs);
    });
    toServer(cfg.id, { k: 'echo', n });
  });
}

// Is someone's harmonie connected to the server under this ID, and does it
// answer? A note that nobody takes comes back as "unavailable"; harmonie 6 and
// later answer a 'p' with a 'P'. Resolves with 'answers', 'quiet' (connected
// but no answer: an older harmonie, or another app), false (not connected), or
// null if we aren't on the server ourselves.
const pongs = new Map(); // pid -> when they last answered
const pongAt = new Map(); // pid -> when we last answered them
export function reachTest(pid, ms = 8000) {
  return new Promise(resolve => {
    if (!peer || status !== 'online') { resolve(null); return; }
    const t = Date.now();
    toServer(pid, { v: 1, k: 'p' });
    const iv = setInterval(() => {
      let r;
      if ((pongs.get(pid) || 0) >= t || isOnline(pid)) r = 'answers';
      else if ((away.get(pid) || 0) >= t) r = false;
      else if (status !== 'online') r = null;
      else if (Date.now() - t > ms) r = 'quiet';
      else return;
      clearInterval(iv);
      resolve(r);
    }, 200);
  });
}

export function diag(pids) {
  return {
    status, id: cfg?.id || '', echoes, probing: probeN ? lastProbe : 0, misses, ...info, frameSize, allowance: Math.floor(spare()), rate: allow.rate,
    friends: pids.map(pid => {
      const b = best(pid);
      return {
        pid, route: route(pid), away: away.get(pid) || 0, heard: heard.get(pid) || 0, steps: [...(steps.get(pid) || [])],
        link: b?.relay ? { out: b.txN, in: b.rxN, late: b.late, bad: b.bad, gaps: b.gaps, early: b.ahead.size, waiting: b.pend, mOut: b.mtx, mIn: b.mrx, mDrop: b.mDrop } : null,
      };
    }),
    trail: trail.map(([t, dir, k, via, who]) => [t, `${dir} ${k} ${via} …${who}`]),
  };
}

/* ---------- the relay ---------- */

const pending = new Map(); // `${pid}|${sid}` -> a key exchange under way
const asked = new Map();   // pid -> when we last started or asked for a relay session
const inbox = new Map();   // pid -> their notes, handled one at a time
const tried = new Map();   // pid -> when we last answered a key exchange of theirs
const resetAt = new Map(); // pid -> when we last told them a session was unknown
const waiting = new Map(); // `${pid}|${kind}` -> timer for a note that came too soon
let budget = { t: 0, n: 0 };
const RELAY_FILE = 3 << 20; // bigger files wait for a direct channel

const okStr = (x, max) => typeof x === 'string' && x.length > 0 && x.length <= max;
const relayOf = (pid, sid) => { for (const c of live.get(pid) || []) if (c.relay && c.sid === sid) return c; return null; };

// Key exchanges cost some work, so strangers can't make us do many: one per
// person every 1.5 s, and 40 a minute in all. A note that comes too soon is
// handled when its turn comes (the latest of each kind), as it may be the one
// that counts: the one before can be stale, held by the server while we were away.
function spend(pid, d) {
  const now = Date.now();
  const wait = 1500 - (now - (tried.get(pid) || 0));
  if (wait > 0) {
    if (d) {
      const key = pid + '|' + d.k;
      clearTimeout(waiting.get(key));
      waiting.set(key, setTimeout(() => { waiting.delete(key); enqueue(pid, d); }, wait + 20));
    }
    return false;
  }
  if (now - budget.t > 60000) budget = { t: now, n: 0 };
  if (++budget.n > 40) return false;
  tried.set(pid, now);
  return true;
}
// Key exchanges under way with someone: the newest few stay, as an answer can be
// to any of them (one may have waited at the server while they were away).
function prune(pid, role) {
  const mine = [...pending].filter(([, s]) => s.pid === pid && s.role === role).sort((x, y) => y[1].at - x[1].at);
  for (const [k] of mine.slice(2)) pending.delete(k);
}
const fresh = pid => [...(live.get(pid) || [])].some(c => c.relay && Date.now() - c.okAt < 3000);

// The device with the smaller ID starts; the other one asks it to.
function relayStart(pid, force) {
  const now = Date.now();
  if (!force && now - (asked.get(pid) || 0) < 8000) return;
  asked.set(pid, now);
  if (cfg.id < pid) offer(pid).catch(() => {});
  else { toServer(pid, { v: 1, k: 'h0' }); step(pid, 'server route: asked them to start'); }
}

async function offer(pid) {
  prune(pid, 'a');
  const e = await R.ephemeral(), sid = uid(16), n = uid(16);
  pending.set(pid + '|' + sid, { pid, role: 'a', e, n, at: Date.now() });
  toServer(pid, { v: 1, k: 'h1', s: sid, pub: cfg.pub, e: e.pub, n });
  step(pid, 'server route: offered');
}

async function relayStep(pid, d) {
  switch (d.k) {
    case 'm': return frame(pid, d);
    case 'a': return mediaIn(pid, d);
    case 'h0': {
      step(pid, 'server route: they asked');
      // They have no session with us: offer one, unless one has just opened (this crossed it).
      if (cfg.id > pid || fresh(pid)) return;
      if (spend(pid, d)) { asked.set(pid, Date.now()); await offer(pid); }
      return;
    }
    case 'h1': return answer(pid, d);
    case 'h2': return confirm(pid, d);
    case 'h3': return confirmed(pid, d);
    case 'p': {
      const now = Date.now();
      if (now - (pongAt.get(pid) || 0) < 2000) return;
      pongAt.set(pid, now);
      toServer(pid, { v: 1, k: 'P' });
      return;
    }
    case 'P': pongs.set(pid, Date.now()); return;
    case 'r': {
      const c = okStr(d.s, 40) && relayOf(pid, d.s);
      if (!c) return;
      step(pid, 'server route: they closed it');
      drop(c);
      asked.delete(pid);
      if (!isOnline(pid) && cfg.wanted().includes(pid)) dial(pid, true);
    }
  }
}

// h1, at the answering side: prove who we are and fix the keys.
async function answer(pid, d) {
  if (cfg.id < pid || !okStr(d.s, 40) || !okStr(d.pub, 200) || !okStr(d.e, 200) || !okStr(d.n, 40)) return;
  if (!spend(pid, d)) return;
  if (await idFromPub(d.pub) !== pid) return;
  prune(pid, 'b');
  const e = await R.ephemeral(), n = uid(16);
  const s = { pid, role: 'b', sid: d.s, a: pid, b: cfg.id, ea: d.e, eb: e.pub, na: d.n, nb: n, rpub: d.pub, at: Date.now() };
  s.t = R.transcript(s);
  try { s.keys = await R.sessionKeys(e.priv, d.e, s.t, false); } catch { return; }
  pending.set(pid + '|' + d.s, s);
  toServer(pid, { v: 1, k: 'h2', s: d.s, pub: cfg.pub, e: e.pub, n, g: await sign(s.t + '|b') });
  step(pid, 'server route: answered');
}

// h2, at the starting side: check their proof, send ours, and the session is open.
async function confirm(pid, d) {
  const key = pid + '|' + d.s, s = pending.get(key);
  if (!s || s.role !== 'a' || !okStr(d.pub, 200) || !okStr(d.e, 200) || !okStr(d.n, 40) || !okStr(d.g, 200)) return;
  pending.delete(key);
  if (await idFromPub(d.pub) !== pid) return;
  const t = R.transcript({ a: cfg.id, b: pid, ea: s.e.pub, eb: d.e, na: s.n, nb: d.n, sid: d.s });
  if (!(await verify(d.pub, t + '|b', d.g))) { emit('alert', 'mitm', pid, { what: 'relay' }); return; }
  let keys;
  try { keys = await R.sessionKeys(s.e.priv, d.e, t, true); } catch { return; }
  toServer(pid, { v: 1, k: 'h3', s: d.s, g: await sign(t + '|a') });
  opened(pid, d.s, keys, d.pub);
}

// h3, at the answering side: their proof completes it.
async function confirmed(pid, d) {
  const key = pid + '|' + d.s, s = pending.get(key);
  if (!s || s.role !== 'b' || !okStr(d.g, 200)) return;
  if (!(await verify(s.rpub, s.t + '|a', d.g))) { emit('alert', 'mitm', pid, { what: 'relay' }); return; }
  pending.delete(key);
  opened(pid, d.s, s.keys, s.rpub);
}

class Relay {
  constructor(pid, sid, keys, rpub) {
    Object.assign(this, {
      peer: pid, sid, keys, rpub, relay: true, ok: true, okAt: Date.now(), born: Date.now(), dead: false,
      rx: new Map(), chain: Promise.resolve(), out: Promise.resolve(), txN: 0, rxN: 0, parts: [], size: 0, pend: 0,
      ahead: new Map(), gapT: 0, late: 0, bad: 0, gaps: 0, mtx: 0, mrx: 0, mDrop: 0,
    });
  }
  get open() { return !this.dead && !!peer; }
  close() { this.dead = true; clearTimeout(this.gapT); this.ahead.clear(); }
  send(p) {
    const body = R.pack(p);
    this.pend += body.length;
    this.out = this.out.then(() => this.push(body)).catch(() => {}).then(() => { this.pend -= body.length; });
  }
  async push(body) {
    for (let o = 0, size = frameSize; o < body.length; o += size, size = frameSize) {
      while (!this.dead && buffered() > 1 << 18) await sleep(40);
      if (this.dead) return;
      await turn(true);
      const p = peer;
      if (this.dead || !p || p.disconnected) return;
      const n = ++this.txN, more = o + size < body.length;
      const c = await R.seal(this.keys.tx, this.sid, n, more, body.subarray(o, o + size));
      if (this.dead || p !== peer) return;
      note(p, this.peer, more ? { v: 1, k: 'm', s: this.sid, i: n, c, m: 1 } : { v: 1, k: 'm', s: this.sid, i: n, c });
    }
  }
}

function opened(pid, sid, keys, rpub) {
  if (!peer) return;
  for (const [k, s] of pending) if (s.pid === pid) pending.delete(k);
  for (const k of ['h0', 'h1']) { clearTimeout(waiting.get(pid + '|' + k)); waiting.delete(pid + '|' + k); }
  const was = route(pid);
  step(pid, 'server route: connected');
  const c = new Relay(pid, sid, keys, rpub);
  if (!live.has(pid)) live.set(pid, new Set());
  live.get(pid).add(c);
  for (const o of [...live.get(pid)]) if (o.relay && o !== c) drop(o);
  heard.set(pid, Date.now());
  backoff.delete(pid);
  if (!upgrade.has(pid)) upgrade.set(pid, { next: Date.now() + 20000, delay: 20000 });
  // Whether they may connect directly, as of now: if that changes (your link
  // makes you friends a second from now), the next look tries a direct channel
  // at once, rather than at the next try 20 s on.
  if (!allowed.has(pid)) allowed.set(pid, directOk(pid));
  if (was !== 'direct') relayed.set(pid, Date.now());
  if (was !== 'direct' && was !== 'relay') emit('online', pid);
  if (was !== 'direct') emit('ready', pid, rpub);
  emit('route', pid);
}

async function frame(pid, d) {
  if (!okStr(d.s, 40)) return;
  const c = relayOf(pid, d.s);
  if (!c) {
    // A session we don't know (we restarted): they should start a new one.
    const now = Date.now();
    if (now - (resetAt.get(pid) || 0) > 5000) { resetAt.set(pid, now); toServer(pid, { v: 1, k: 'r', s: d.s }); }
    return;
  }
  if (!Number.isSafeInteger(d.i) || d.i <= c.rxN || !okStr(d.c, 100000)) { c.late++; return; }
  // The server doesn't promise to keep the order: a piece that comes early
  // waits for the ones before it.
  if (d.i > c.rxN + 1) {
    if (c.ahead.size < 300) c.ahead.set(d.i, d);
    if (!c.gapT) c.gapT = setTimeout(() => skip(pid, c), 4000);
    return;
  }
  await take(pid, c, d);
  while (!c.dead && c.ahead.has(c.rxN + 1)) {
    const n = c.ahead.get(c.rxN + 1);
    c.ahead.delete(n.i);
    await take(pid, c, n);
  }
  // Another gap gets its own few seconds.
  clearTimeout(c.gapT);
  c.gapT = c.ahead.size && !c.dead ? setTimeout(() => skip(pid, c), 4000) : 0;
}

// A piece that hasn't come in a few seconds isn't coming. The packet it was
// part of is lost: go on from the next piece that is here.
function skip(pid, c) {
  c.gapT = 0;
  if (c.dead || !c.ahead.size) return;
  const next = Math.min(...c.ahead.keys()), d = c.ahead.get(next);
  c.ahead.delete(next);
  c.gaps++;
  c.parts = [];
  c.size = 0;
  c.rxN = next - 1;
  enqueue(pid, d);
}

async function take(pid, c, d) {
  let bytes;
  try { bytes = await R.unseal(c.keys.rx, c.sid, d.i, !!d.m, d.c); }
  catch { c.bad++; c.rxN = d.i; c.parts = []; c.size = 0; emit('alert', 'tamper', pid, { what: 'message' }); return; }
  if (c.dead) return;
  c.rxN = d.i;
  heard.set(pid, Date.now());
  c.parts.push(bytes);
  c.size += bytes.length;
  if (c.size > 1 << 20) { c.parts = []; c.size = 0; return; }
  if (d.m) return;
  const body = R.join(c.parts);
  c.parts = [];
  c.size = 0;
  let p;
  try { p = R.unpack(body); } catch { return; }
  c.chain = c.chain.then(() => handle(c, p)).catch(e => console.warn('harmonie: packet failed', e));
}

function dropRelays() {
  pending.clear();
  asked.clear();
  for (const t of waiting.values()) clearTimeout(t);
  waiting.clear();
  for (const set of [...live.values()]) for (const c of [...set]) if (c.relay) drop(c);
}

// The server says they're not connected to it.
function unavailable(pid) {
  away.set(pid, Date.now());
  step(pid, 'server: their harmonie isn’t connected');
  for (const c of [...(live.get(pid) || [])]) if (c.relay) drop(c);
  for (const [k, s] of pending) if (s.pid === pid) pending.delete(k);
  asked.delete(pid);
  failed(pid);
  emit('route', pid);
}

/* ---------- connections ---------- */

// Whether someone may have a direct channel (see the top of this file).
const directOk = pid => !!cfg?.direct?.(pid);
// Someone who may not connect directly tried to: what for, how often.
const refusals = new Map(); // pid -> [when, how many]
function refused(pid) {
  if (!ID_RE.test(pid || '')) return;
  const r = refusals.get(pid) || [0, 0];
  r[0] = Date.now(); r[1]++;
  refusals.set(pid, r);
  if (refusals.size > 200) refusals.delete(refusals.keys().next().value);
  step(pid, 'direct: refused (not a friend), the server route instead');
  emit('refused', pid, r[1]);
}
export const refusedCount = () => [...refusals.values()].reduce((n, r) => n + r[1], 0);

const relayT = new Map();
export function dial(pid, force) {
  if (!peer || status !== 'online' || !pid || pid === cfg.id) return;
  const b = best(pid), ok = directOk(pid);
  if (b) {
    // Relayed: now and then try for a direct channel again. One side is enough.
    if (!ok || !b.relay || (cfg.id > pid && !force)) return;
    const u = upgrade.get(pid) || { next: 0, delay: 20000 };
    if (!force && Date.now() < u.next) return;
    u.next = Date.now() + u.delay;
    u.delay = Math.min(u.delay * 2, 5 * 60000);
    upgrade.set(pid, u);
    direct(pid, force);
    return;
  }
  const bo = backoff.get(pid);
  if (!force && bo && Date.now() < bo.next) return;
  // Not a friend (yet): only ever through the server.
  if (!ok) { relayStart(pid, force); return; }
  direct(pid, force);
  // Give the direct channel a head start, unless it didn't work with them lately.
  // If it isn't up soon, take the relay.
  const now = force || Date.now() - (relayed.get(pid) || 0) < 15 * 60000;
  if (now || !relayT.has(pid)) {
    clearTimeout(relayT.get(pid));
    relayT.set(pid, setTimeout(() => {
      relayT.delete(pid);
      if (status === 'online' && !isOnline(pid)) relayStart(pid, force);
    }, now ? 0 : 2500));
  }
}

// A direct attempt. Asked for on purpose, one that has been stuck a while is replaced.
function direct(pid, fresh) {
  if (!directOk(pid)) return;
  const d = dialing.get(pid);
  if (d && fresh && Date.now() - d.born > 3000) drop(d);
  if (dialing.has(pid)) return;
  // An attempt sends the server an offer and several candidates: leave room in
  // the allowance for notes. The next round of tries comes soon enough.
  if (spare() < 20) return;
  let c;
  try { c = peer.connect(pid, { reliable: true, serialization: 'binary' }); } catch { return; }
  if (!c) return;
  dialing.set(pid, c);
  setup(c);
  step(pid, 'direct: trying');
}

function failed(pid) {
  const c = dialing.get(pid);
  if (c) drop(c); // which notes the failure
  else later(pid);
}

// They weren't reachable: wait a while before trying again, longer each time.
function later(pid) {
  if (isOnline(pid)) return;
  const b = backoff.get(pid) || { delay: 4000 };
  b.delay = Math.min(b.delay * 1.7, document.hidden ? 90000 : 20000);
  b.next = Date.now() + b.delay;
  backoff.set(pid, b);
}

export const poke = pid => { backoff.delete(pid); asked.delete(pid); dial(pid, true); };

// Every way to them, the server route too, and they're told: otherwise a
// server route kept beside a direct channel stays up on their side, and they
// see this device as there until it times out (a minute).
export function hangUp(pid, told) {
  if (!told) {
    send(pid, { t: 'bye' });
    for (const c of live.get(pid) || []) if (c.relay) toServer(pid, { v: 1, k: 'r', s: c.sid });
  }
  for (const c of [...(live.get(pid) || [])]) drop(c);
  const d = dialing.get(pid);
  if (d) drop(d);
}

function setup(c) {
  c.born = Date.now();
  c.nonce = uid(20);
  c.chain = Promise.resolve();
  c.rx = new Map();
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
  if (dialing.get(pid) === c) { dialing.delete(pid); if (!c.ok) { later(pid); step(pid, 'direct: no luck'); } }
  if (c.relay) step(pid, 'server route: closed');
  const set = live.get(pid);
  if (set?.delete(c)) {
    if (!set.size) { live.delete(pid); emit('offline', pid); }
    else { emit('route', pid); flush(pid); } // what was on its way goes the other way
  }
  try { c.close(); } catch {}
}

async function handle(c, d) {
  if (!d || typeof d !== 'object' || c.dead || leaving) return;
  const pid = c.peer;
  if (d.t !== 'fc' && d.t !== 'med') mark('in', c, d.t);
  heard.set(pid, Date.now());
  away.delete(pid);

  if (d.t === 'hello') {
    if (c.rpub || typeof d.pub !== 'string' || typeof d.n !== 'string') return;
    if (await idFromPub(d.pub) !== pid) { drop(c); emit('alert', 'impostor', pid); return; }
    c.rpub = d.pub;
    const [l, r] = fps(c.peerConnection);
    raw(c, { t: 'auth', s: await sign(`harmonie/1|${d.n}|${l}|${r}`) });
    return;
  }
  if (d.t === 'auth') {
    if (!c.rpub || c.ok || typeof d.s !== 'string') return;
    const [l, r] = fps(c.peerConnection);
    if (!(await verify(c.rpub, `harmonie/1|${c.nonce}|${r}|${l}`, d.s))) { drop(c); emit('alert', 'mitm', pid); return; }
    if (c.dead) return;
    c.ok = true;
    c.okAt = Date.now();
    step(pid, 'direct: connected');
    if (dialing.get(pid) === c) dialing.delete(pid);
    backoff.delete(pid);
    upgrade.delete(pid);
    relayed.delete(pid);
    const was = route(pid);
    if (!live.has(pid)) live.set(pid, new Set());
    live.get(pid).add(c);
    if (was !== 'direct' && was !== 'relay') emit('online', pid);
    emit('ready', pid, c.rpub);
    emit('route', pid);
    return;
  }
  if (!c.ok) return;

  switch (d.t) {
    case 'ping': return;
    case 'bye': hangUp(pid, true); return;
    case 'ack':
      if (typeof d.k === 'string') { await db.del('outbox', pid + '|' + d.k); emit('acked', pid, d.k); }
      return;
    case 'fc': return chunk(c, d);
    case 'med': {
      const b = d.b instanceof ArrayBuffer ? new Uint8Array(d.b) : ArrayBuffer.isView(d.b) ? new Uint8Array(d.b.buffer, d.b.byteOffset, d.b.byteLength) : null;
      if (b && b.length <= 65536) emit('media', pid, b);
      return;
    }
  }
  if (handler) await handler(pid, d);
}

function raw(c, p) {
  if (!c.open || c.dead) return false;
  if (p?.t !== 'fc' && p?.t !== 'med') mark('out', c, p?.t);
  try { c.send(p); return true; } catch { return false; }
}

// While harmonie checks the device someone's account is on (or waits for you to
// say it's really them), only the packets for that check go to it.
const CHECK = new Set(['dkq', 'dk', 'dkwait', 'dkseen', 'dkok']);
const heldBack = pid => !!cfg?.held?.(pid);
export function send(pid, p) {
  if (heldBack(pid) && !CHECK.has(p?.t)) return false;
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
// What still waits for this friend, oldest first.
export async function queuedFor(pid) { return (await db.all('outbox')).filter(e => e.to === pid).sort((a, b) => a.ts - b.ts); }

async function deliver(pid, e) {
  const c = best(pid);
  if (!c || (heldBack(pid) && !CHECK.has(e.pkt?.t))) return;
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
const FILE_ID = /^[a-z2-7]{16}$/;
const sending = new Set(); // `${pid}|${file id}` on its way
const held = new Set();    // `${pid}|${file id}` too big for the relay, waiting for a direct channel
export const isHeld = (pid, fid) => held.has(pid + '|' + fid);
const busy = c => (c.relay ? c.pend > 1 << 18 : (c.dataChannel?.bufferedAmount || 0) > 1 << 20 || c.bufferSize > 0);
export const waitsForDirect = size => size > RELAY_FILE;
async function sendFile(c, e) {
  const f = await db.get('files', e.pkt.id);
  if (!f) { await db.del('outbox', e.k); return; }
  const key = c.peer + '|' + f.id;
  if (c.relay && waitsForDirect(f.blob.size)) { // too big for the relay: it waits for a direct channel
    if (!held.has(key)) { held.add(key); emit('held', f.id); }
    return;
  }
  if (sending.has(key)) return;
  if (held.delete(key)) emit('held', f.id);
  sending.add(key);
  try {
    const buf = await f.blob.arrayBuffer();
    const n = Math.max(1, Math.ceil(buf.byteLength / CH));
    for (let i = 0; i < n; i++) {
      while (c.open && !c.dead && busy(c)) await sleep(30);
      if (!c.open || c.dead) return;
      const p = { t: 'fc', id: f.id, i, n, ty: f.type, b: buf.slice(i * CH, (i + 1) * CH) };
      if (i === n - 1) p.k = e.key;
      raw(c, p);
      emit('progress', f.id, (i + 1) / n);
    }
  } finally { sending.delete(key); }
}

// Pieces of a file are kept until it is whole. Only from people who may send you
// files, only pieces the size harmonie sends, and a few files at a time: a
// stranger can't fill your memory with pieces of files that never finish.
const MAX_PARTS = 420; // 25 MB in 64 kB pieces, and some room
async function chunk(c, d) {
  const b = d.b instanceof ArrayBuffer || ArrayBuffer.isView(d.b) ? d.b : null;
  if (!cfg.trusted?.(c.peer) || !FILE_ID.test(d.id) || !b || b.byteLength > CH
    || !Number.isSafeInteger(d.n) || d.n < 1 || d.n > MAX_PARTS || !Number.isSafeInteger(d.i)) return;
  let r = c.rx.get(d.id);
  if (d.i === 0) {
    c.rx.delete(d.id);
    if (c.rx.size >= 3) c.rx.delete(c.rx.keys().next().value); // the oldest unfinished one gives way
    c.rx.set(d.id, r = { parts: [], n: d.n });
  }
  if (!r || d.i !== r.parts.length || d.n !== r.n) return;
  r.parts.push(b);
  emit('progress', d.id, r.parts.length / r.n);
  if (r.parts.length < r.n) return;
  c.rx.delete(d.id);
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

const allowed = new Map(); // pid -> whether they could connect directly at the last look
function lost() {
  const m = peer?._lostMessages;
  if (!(m instanceof Map) || m.size < 20) return;
  const known = new Set();
  for (const list of peer._connections?.values?.() || []) for (const c of list || []) known.add(c.connectionId);
  for (const k of [...m.keys()]) if (!known.has(k)) m.delete(k);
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
  for (const [k, s] of pending) if (now - s.at > 20000) pending.delete(k);
  if (now - lastPing > 15000) {
    lastPing = now;
    for (const pid of live.keys()) send(pid, { t: 'ping' });
  }
  for (const [pid, set] of live) {
    if (now - (heard.get(pid) || 0) > 60000) for (const c of [...set]) drop(c);
  }
  // Who may connect directly changes: a new friend gets a direct channel now,
  // rather than at the next try; someone who is no longer one loses theirs.
  for (const pid of new Set([...live.keys(), ...dialing.keys()])) {
    const ok = directOk(pid);
    if (!ok) {
      const d = dialing.get(pid);
      if (d) drop(d);
      for (const c of [...(live.get(pid) || [])]) if (!c.relay) drop(c);
    } else if (allowed.get(pid) === false && status === 'online') { upgrade.delete(pid); dial(pid, true); }
    allowed.set(pid, ok);
  }
  // PeerJS keeps the candidates of connections it doesn't know, in case one
  // turns up, and never throws them away: someone sending made-up ones could
  // fill this device's memory.
  lost();
  if (status !== 'online') return;
  if (now - lastProbe > 60000) probe(!echoes);
  for (const id of cfg.wanted()) dial(id);
}
