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
      sample: delivered ? JSON.stringify(Object.fromEntries(Object.entries(there.find(mine)).filter(([k]) => !k.startsWith('_')))).slice(0, 260) : '',
      receiverCut: to === 'B' && b.closed ? `${b.closed.code} after ${b.closed.at - from} ms` : '',
    };
    results.push(r);
    console.log(`${sec()}  ${r.cut ? 'CUT ' : 'ok  '} ${name.padEnd(44)} delivered ${r.delivered.padEnd(6)} ${r.cut ? 'cut ' + r.cut : ''}${r.back ? '  back: ' + r.back : ''}${r.receiverCut ? '  RECEIVER CUT ' + r.receiverCut : ''}`);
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

// The shapes harmonie v4/v5 use, to confirm.
await trial('harmonie v5 note {hm} to a friend', (dst, mk) => ({ type: 'CANDIDATE', dst, payload: { hm: hm(mk) } }));
await trial('harmonie v5 echo {hm} to self', (dst, mk) => ({ type: 'CANDIDATE', dst, payload: { hm: hm(mk) } }), { to: 'self' });

// A candidate exactly like the PeerJS client sends.
await trial('standard candidate', std);
await trial('standard candidate to self', std, { to: 'self' });
await trial('standard candidate to nobody', std, { to: 'nobody', wait: 7000 });

// What may vary in it?
await trial('standard + extra payload field hm', (dst, mk) => std(dst, mk, { hm: hm(mk) }));
await trial('standard + extra field in candidate', (dst, mk) => std(dst, mk, { candidate: cand(realCand, { hm: hm(mk) }) }));
await trial('no connectionId', (dst, mk) => { const m = std(dst, mk); delete m.payload.connectionId; m.payload.candidate.usernameFragment = mk; return m; });
await trial('no payload.type', (dst, mk) => { const m = std(dst, mk); delete m.payload.type; return m; });
await trial('payload.type "hm"', (dst, mk) => std(dst, mk, { type: 'hm' }));
await trial('connectionId "hm_..."', (dst, mk) => std(dst, mk, { connectionId: 'hm_' + mk }));
await trial('candidate string is data (200)', (dst, mk) => std(dst, mk, { candidate: cand('hm:' + mk + b64(200)) }));
await trial('candidate string empty', (dst, mk) => std(dst, mk, { candidate: cand('') }));
await trial('candidate is a plain string', (dst, mk) => std(dst, mk, { candidate: 'hm:' + mk + b64(200) }));
await trial('candidate null', (dst, mk) => std(dst, mk, { candidate: null }));
await trial('real candidate + data appended (200)', (dst, mk) => std(dst, mk, { candidate: cand(realCand + ' hm ' + mk + b64(200)) }));
await trial('sdpMid is data (200)', (dst, mk) => std(dst, mk, { candidate: { ...cand(), sdpMid: mk + b64(200) } }));
await trial('usernameFragment is data (200)', (dst, mk) => std(dst, mk, { candidate: { ...cand(), usernameFragment: mk + b64(200) } }));

// How big may it be?
for (const n of [2000, 8000, 16000, 32000, 48000, 64000, 100000, 200000])
  await trial(`candidate string data ${n}`, (dst, mk) => std(dst, mk, { candidate: cand('hm:' + mk + b64(n)) }), { wait: 2500 });

// How fast?
await trial('20 standard at once', std, { count: 20, wait: 2500 });
await trial('50 standard, 20 ms apart', std, { count: 50, gap: 20, wait: 2500 });
await trial('30 x 16k, 50 ms apart', (dst, mk) => std(dst, mk, { candidate: cand('hm:' + mk + b64(16000)) }), { count: 30, gap: 50, wait: 3000 });

// Other message types.
await trial('type HARMONIE', (dst, mk) => ({ type: 'HARMONIE', dst, payload: { hm: hm(mk), connectionId: 'dc_' + mk } }));
await trial('OFFER with metadata', (dst, mk) => ({ type: 'OFFER', dst, payload: { sdp: { type: 'offer', sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\n' }, type: 'data', connectionId: 'dc_' + mk, metadata: { hm: hm(mk) }, label: 'dc_' + mk, reliable: true, serialization: 'binary' } }));
await trial('ANSWER + extra field', (dst, mk) => ({ type: 'ANSWER', dst, payload: { sdp: { type: 'answer', sdp: 'v=0\r\n' }, type: 'data', connectionId: 'dc_' + mk, hm: hm(mk) } }));

// Finally: does a connection that only sends standard candidates stay up?
await trial('standard candidate, then 12 s quiet', std, { wait: 12000 });

console.log('\nRESULTS ' + JSON.stringify(results));
for (const s of [B]) if (s) shut(s);
setTimeout(() => process.exit(0), 500);
