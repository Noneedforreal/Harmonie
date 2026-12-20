// What does the public PeerJS server pass along, and what makes it hang up?
// Opens plain WebSockets the way the PeerJS client does and sends one kind of
// message per fresh connection, then reports for each: did the sender get cut
// off, and what (if anything) reached the other end.
//
//   node probe.mjs                                    # the public server
//   SRV='ws://127.0.0.1:9000/peerjs?key=peerjs' node probe.mjs
import WebSocket from 'ws';

const BASE = process.env.SRV || 'wss://0.peerjs.com:443/peerjs?key=peerjs';
const ORIGIN = 'https://pinkbingojam-hub.github.io';
const t0 = Date.now();
const sec = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(6);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const rid = () => 'hprobe' + Math.random().toString(36).slice(2, 12);
const rnd = n => { let s = ''; while (s.length < n) s += Math.random().toString(36).slice(2); return s.slice(0, n); };
const b64 = n => Buffer.from(rnd(Math.ceil(n * 3 / 4))).toString('base64').slice(0, n);

function connect(id = rid()) {
  return new Promise((resolve, reject) => {
    const token = Math.random().toString(36).slice(2);
    const ws = new WebSocket(`${BASE}&id=${id}&token=${token}&version=1.5.5`, { headers: { Origin: ORIGIN } });
    const s = { id, ws, got: [], closed: null, opened: false, hb: 0 };
    const timer = setTimeout(() => { reject(new Error('no OPEN for ' + id)); try { ws.terminate(); } catch {} }, 15000);
    ws.on('message', d => {
      const raw = d.toString();
      let m; try { m = JSON.parse(raw); } catch { m = { type: '(not json)', raw: raw.slice(0, 200) }; }
      m._at = Date.now(); m._len = raw.length;
      s.got.push(m);
      if (m.type === 'OPEN' && !s.opened) {
        s.opened = true; clearTimeout(timer); resolve(s);
        s.hb = setInterval(() => { if (ws.readyState === 1) ws.send('{"type":"HEARTBEAT"}'); }, 5000);
      }
    });
    ws.on('close', (code, reason) => {
      s.closed = { code, reason: reason.toString(), at: Date.now() };
      clearInterval(s.hb); clearTimeout(timer);
      if (!s.opened) reject(new Error(`closed before OPEN: ${code} ${reason}`));
    });
    ws.on('error', e => { s.err = String(e.message || e); });
  });
}
const shut = s => { clearInterval(s.hb); try { s.ws.close(); } catch {} };

// The receiving end: one long-lived connection, replaced if it ever drops.
let B = null;
async function receiver() {
  if (!B || B.closed) {
    if (B?.closed) console.log(`${sec()}  (receiver was cut off: ${B.closed.code} ${B.closed.reason}; reconnecting)`);
    B = await connect();
  }
  return B;
}

const realCand = 'candidate:842163049 1 udp 1677729535 203.0.113.7 46154 typ srflx raddr 0.0.0.0 rport 0 generation 0 ufrag Hn2Q network-cost 999';
const cand = (c = realCand, extra = {}) => ({ candidate: c, sdpMLineIndex: 0, sdpMid: '0', usernameFragment: 'Hn2Q', ...extra });
const std = (dst, mk, over = {}) => ({ type: 'CANDIDATE', dst, payload: { candidate: cand(), type: 'data', connectionId: 'dc_' + mk, ...over } });
const hm = mk => ({ v: 1, k: 'p', n: mk });

const results = [];
async function trial(name, build, { to = 'B', wait = 2000, count = 1, gap = 0 } = {}) {
  let a;
  try {
    const b = await receiver();
    a = await connect();
    const dst = to === 'self' ? a.id : to === 'nobody' ? rid() : b.id;
    const mk = rnd(10);
    const from = Date.now();
    let len = 0;
    for (let i = 0; i < count; i++) {
      const msg = JSON.stringify(build(dst, count > 1 ? `${mk}x${i}` : mk));
      len = Math.max(len, msg.length);
      if (a.ws.readyState !== 1) break;
      a.ws.send(msg);
      if (gap) await sleep(gap);
    }
    const until = Date.now() + wait;
    while (Date.now() < until && !(a.closed && Date.now() - a.closed.at > 300)) await sleep(50);
    const at = m => m._at >= from;
    const mine = m => JSON.stringify(m).includes(mk);
    const back = a.got.filter(m => at(m) && m.type !== 'OPEN');
    const there = (to === 'self' ? back : b.got.filter(at)).filter(m => m.type !== 'OPEN');
    const delivered = there.filter(mine).length;
    const r = {
      name, to, size: len, count,
      cut: a.closed ? `${a.closed.code}${a.closed.reason ? ' ' + a.closed.reason : ''} after ${a.closed.at - from} ms` : '',
      delivered: `${delivered}/${count}`,
      back: [...new Set(back.map(m => m.type + (m.type === 'EXPIRE' ? ` ${m._at - from}ms` : '') + (m.type === 'ERROR' ? ' ' + JSON.stringify(m.payload) : '')))].join(', '),
      sample: delivered ? JSON.stringify(Object.fromEntries(Object.entries(there.find(mine)).filter(([k]) => !k.startsWith('_')))).slice(0, 700) : '',
      took: delivered ? Math.max(...there.filter(mine).map(m => m._at)) - from : null,
      receiverCut: to === 'B' && b.closed ? `${b.closed.code} after ${b.closed.at - from} ms` : '',
    };
    results.push(r);
    console.log(`${sec()}  ${r.cut ? 'CUT ' : 'ok  '} ${name.padEnd(44)} delivered ${r.delivered.padEnd(6)} ${r.cut ? 'cut ' + r.cut : ''}${r.back ? '  back: ' + r.back : ''}${r.receiverCut ? '  RECEIVER CUT ' + r.receiverCut : ''}${count > 1 && r.took != null ? `  (last arrived after ${r.took} ms)` : ''}`);
    if (r.sample) console.log(`${' '.repeat(13)}arrived as ${r.sample}`);
  } catch (e) {
    results.push({ name, to, error: String(e.message || e) });
    console.log(`${sec()}  ERR  ${name}: ${e.message || e}`);
  } finally {
    if (a) shut(a);
    await sleep(300);
  }
}

console.log(`${sec()}  server: ${BASE.replace(/key=.*/, '')}`);

// Round 1 (shapes): the server hangs up on a CANDIDATE unless its payload has
// type 'data' or 'media', a non-empty connectionId and a candidate object with a
// candidate string; extra fields pass.
// Round 2: notes up to 20,000 characters pass, 24,000 don't (1009). About 200
// messages in a burst pass, then it hangs up (1000).
// Round 3: how fast the allowance comes back, and whether it is per connection.
const note = (dst, mk, hmx = {}) => ({ type: 'CANDIDATE', dst, payload: { type: 'data', connectionId: 'hm', candidate: { candidate: '', sdpMid: '0', sdpMLineIndex: 0, hm: { ...hm(mk), ...hmx } } } });

async function steady(name, perSec, secs) {
  const b = await receiver();
  const a = await connect();
  const mk = rnd(10), from = Date.now();
  let sent = 0;
  while (Date.now() - from < secs * 1000 && !a.closed) {
    const due = Math.floor((Date.now() - from) * perSec / 1000) + 1;
    while (sent < due && a.ws.readyState === 1) a.ws.send(JSON.stringify(note(b.id, `${mk}x${sent++}`)));
    await sleep(5);
  }
  await sleep(800);
  const got = b.got.filter(m => m._at >= from && JSON.stringify(m).includes(mk)).length;
  const r = { name, perSec, secs, sent, got, cut: a.closed ? `${a.closed.code} at ${((a.closed.at - from) / 1000).toFixed(1)} s` : '' };
  results.push(r);
  console.log(`${sec()}  ${r.cut ? 'CUT ' : 'ok  '} ${name.padEnd(30)} sent ${String(sent).padStart(4)}  delivered ${String(got).padStart(4)}  ${r.cut ? 'cut ' + r.cut : 'not cut in ' + secs + ' s'}`);
  shut(a);
  await sleep(500);
}

// Two connections at once from the same address, 100 a second each.
async function pair() {
  const b = await receiver();
  const [x, y] = await Promise.all([connect(), connect()]);
  const mk = rnd(10), from = Date.now();
  let n = 0;
  while (Date.now() - from < 4000) {
    for (const a of [x, y]) if (a.ws.readyState === 1) a.ws.send(JSON.stringify(note(b.id, `${mk}${a === x ? 'X' : 'Y'}${n}`)));
    n++;
    await sleep(10);
  }
  await sleep(800);
  const got = w => b.got.filter(m => m._at >= from && JSON.stringify(m).includes(mk + w)).length;
  const line = `two at once: X delivered ${got('X')} ${x.closed ? 'cut ' + x.closed.code : 'not cut'}, Y delivered ${got('Y')} ${y.closed ? 'cut ' + y.closed.code : 'not cut'} (each sent ${n})`;
  results.push({ name: 'pair', line });
  console.log(`${sec()}  ${line}`);
  shut(x); shut(y);
  await sleep(500);
}

await steady('100 a second', 100, 8);
await steady('40 a second', 40, 15);
await steady('20 a second', 20, 25);
await steady('10 a second', 10, 40);
await steady('5 a second', 5, 45);
await pair();
// After a burst of 150, how soon can it burst again?
{
  const b = await receiver();
  const a = await connect();
  const mk = rnd(10);
  const burst = async (k, n) => { for (let i = 0; i < n && a.ws.readyState === 1; i++) a.ws.send(JSON.stringify(note(b.id, `${mk}b${k}x${i}`))); await sleep(600); return b.got.filter(m => JSON.stringify(m).includes(`${mk}b${k}x`)).length; };
  const from = Date.now();
  const out = [];
  out.push(`150 at 0 s: ${await burst(0, 150)}`);
  for (const [k, wait] of [[1, 5000], [2, 10000], [3, 20000]]) {
    await sleep(wait);
    out.push(`100 more after ${wait / 1000} s: ${await burst(k, 100)}${a.closed ? ' (cut ' + a.closed.code + ' at ' + ((a.closed.at - from) / 1000).toFixed(1) + ' s)' : ''}`);
    if (a.closed) break;
  }
  results.push({ name: 'refill', out });
  console.log(`${sec()}  refill: ${out.join(' | ')}`);
  shut(a);
}

console.log('\nRESULTS ' + JSON.stringify(results));
for (const s of [B]) if (s) shut(s);
setTimeout(() => process.exit(0), 500);
