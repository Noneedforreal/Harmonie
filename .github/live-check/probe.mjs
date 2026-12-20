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
// Round 2: notes up to 20,000 characters pass, 24,000 don't (1009).
// Round 3: 200 messages in a burst per connection, refilling at 10 a second.
// Round 4: does the server keep the order of one sender's messages?
const note = (dst, mk, hmx = {}) => ({ type: 'CANDIDATE', dst, payload: { type: 'data', connectionId: 'hm', candidate: { candidate: '', sdpMid: '0', sdpMLineIndex: 0, hm: { ...hm(mk), ...hmx } } } });

async function order(name, n, gap, pad = 0) {
  const b = await receiver();
  const a = await connect();
  const mk = rnd(10), from = Date.now();
  const filler = 'x'.repeat(pad);
  for (let i = 0; i < n && a.ws.readyState === 1; i++) {
    a.ws.send(JSON.stringify(note(b.id, mk, { i, c: pad ? filler : undefined })));
    if (gap) await sleep(gap);
  }
  await sleep(2500);
  const seq = b.got.filter(m => m._at >= from && JSON.stringify(m).includes(mk)).map(m => m.payload.candidate.hm.i);
  let swaps = 0, maxBack = 0;
  for (let k = 1; k < seq.length; k++) if (seq[k] < seq[k - 1]) { swaps++; maxBack = Math.max(maxBack, seq[k - 1] - seq[k]); }
  const missing = n - new Set(seq).size;
  const line = `${name.padEnd(36)} sent ${n}, got ${seq.length}, missing ${missing}, out of order ${swaps}${swaps ? ` (up to ${maxBack} back)` : ''}${a.closed ? ', cut ' + a.closed.code : ''}`;
  results.push({ name, n, got: seq.length, swaps, maxBack, sample: swaps ? seq.slice(0, 40).join(',') : '' });
  console.log(`${sec()}  ${line}`);
  if (swaps) console.log(`${' '.repeat(10)}first arrivals: ${seq.slice(0, 40).join(',')}`);
  shut(a);
  await sleep(1500);
}

for (let r = 0; r < 3; r++) {
  await order(`120 small at once (#${r + 1})`, 120, 0);
  await order(`60 small, 5 ms apart (#${r + 1})`, 60, 5);
  await order(`40 x 12k at once (#${r + 1})`, 40, 0, 12000);
  await order(`20 x 12k, 20 ms apart (#${r + 1})`, 20, 20, 12000);
}
// The pattern after a key exchange: a short note, then at once three more.
{
  let flips = 0, total = 0;
  for (let k = 0; k < 20; k++) {
    const b = await receiver();
    const a = await connect();
    const mk = rnd(10), from = Date.now();
    for (let i = 0; i < 4; i++) a.ws.send(JSON.stringify(note(b.id, mk, { i, c: i ? 'y'.repeat(400) : undefined })));
    await sleep(900);
    const seq = b.got.filter(m => m._at >= from && JSON.stringify(m).includes(mk)).map(m => m.payload.candidate.hm.i);
    total++;
    if (seq.join() !== '0,1,2,3') { flips++; console.log(`${sec()}  4 in a row arrived as ${seq.join(',')}`); }
    shut(a);
    await sleep(200);
  }
  results.push({ name: '4 in a row', flips, total });
  console.log(`${sec()}  4 in a row: ${flips} of ${total} out of order`);
}

console.log('\nRESULTS ' + JSON.stringify(results));
for (const s of [B]) if (s) shut(s);
setTimeout(() => process.exit(0), 500);
