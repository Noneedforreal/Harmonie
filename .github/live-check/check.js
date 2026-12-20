// Live check: the real harmonie site and the public PeerJS server, used the way
// two friends use them. Most scenarios block direct connections in the browsers,
// as between two phones on mobile data, so everything has to go through the
// server route. It prints each step, and what went over the server connection.
const { chromium, webkit, devices } = require('playwright');
const fs = require('fs');
const path = require('path');

const LIVE = process.env.LIVE_URL || 'https://pinkbingojam-hub.github.io/harmonie/';
// For trying the check itself against a local copy and a local PeerJS server.
const START = LIVE + (process.env.SRV ? '#srv=' + encodeURIComponent(process.env.SRV) : '');
const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}s]`, ...a);
const since = t => ((Date.now() - t) / 1000).toFixed(1) + ' s';

// No direct connection can be made: no STUN/TURN, and only relay candidates allowed.
const BLOCK = () => {
  const Orig = window.RTCPeerConnection;
  if (!Orig) return;
  function Blocked(cfg = {}, ...rest) { return new Orig({ ...cfg, iceServers: [], iceTransportPolicy: 'relay' }, ...rest); }
  Blocked.prototype = Orig.prototype;
  Object.setPrototypeOf(Blocked, Orig);
  window.RTCPeerConnection = Blocked;
};

// Counts what goes over the connection to the server, by kind.
const WATCH = () => {
  const W = window.WebSocket;
  const s = window.__ws = { opened: 0, closed: [], errors: 0, out: {}, in: {}, biggest: 0, log: [] };
  const t0 = Date.now();
  const kind = (d, dir) => {
    if (typeof d !== 'string') return 'binary';
    try {
      const m = JSON.parse(d);
      const hm = m.payload && ((m.payload.candidate && m.payload.candidate.hm) || m.payload.hm);
      const k = (m.type || '?') + (hm ? ':' + (hm.k || '?') : '');
      // A timeline of everything but heartbeats and data frames.
      if (k !== 'HEARTBEAT' && k !== 'CANDIDATE:m' && s.log.length < 120) {
        const who = (dir === 'out' ? m.dst : m.src) || '';
        s.log.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${dir === 'out' ? '→' : '←'}${k}${who ? ' ' + who.slice(0, 6) : ''}${hm && hm.s ? ' #' + String(hm.s).slice(0, 4) : ''}`);
      }
      return k;
    } catch { return 'text'; }
  };
  class Watched extends W {
    constructor(...a) {
      super(...a);
      s.opened++;
      this.addEventListener('message', e => { const k = kind(e.data, 'in'); s.in[k] = (s.in[k] || 0) + 1; });
      this.addEventListener('close', e => s.closed.push(`${e.code}${e.reason ? ' ' + e.reason : ''} at ${Math.round(performance.now() / 1000)} s`));
      this.addEventListener('error', () => { s.errors++; });
    }
    send(d) {
      const k = kind(d, 'out');
      s.out[k] = (s.out[k] || 0) + 1;
      if (typeof d === 'string') s.biggest = Math.max(s.biggest, d.length);
      return super.send(d);
    }
  }
  window.WebSocket = Watched;
};

async function user(browser, name, opts, { block = true, grant = false } = {}) {
  const ctx = await browser.newContext({ ...opts });
  await ctx.addInitScript(WATCH);
  if (block) await ctx.addInitScript(BLOCK);
  // WebKit asks for microphone and camera access (Chromium here allows it by
  // its flags), and then uses its mock devices.
  if (grant) {
    await ctx.grantPermissions(['microphone', 'camera']).then(() => log(`${name}: microphone and camera allowed`), e => log(`${name}: can't allow the microphone and camera here (${e.message.split('\n')[0]})`));
  }
  const page = await ctx.newPage();
  const notes = [];
  page.on('pageerror', e => notes.push(`pageerror: ${e.message}`));
  page.on('console', m => {
    const t = m.text();
    if (['error', 'warning'].includes(m.type()) || /harmonie/i.test(t)) notes.push(`console.${m.type()}: ${t.slice(0, 300)}`);
  });
  return { name, ctx, page, notes };
}

async function traceStatus(page) {
  await page.evaluate(async () => {
    const net = await import('./js/net.js');
    const t0 = performance.now();
    const at = () => ((performance.now() - t0) / 1000).toFixed(1) + 's';
    window.__st = [];
    net.on('status', s => window.__st.push(`${at()} ${s}`));
    net.on('route', pid => window.__st.push(`${at()} ${pid.slice(0, 6)}:${net.route(pid) || 'none'}`));
  });
}

// What a page shows when it doesn't get to the welcome screen.
async function stuck(page) {
  return page.evaluate(() => ({
    url: location.href.slice(0, 60),
    ready: document.readyState,
    boot: document.querySelector('#boot') ? `${document.querySelector('#boot').hidden ? 'hidden' : 'shown'}: ${document.querySelector('#boot').innerText.trim().slice(0, 80)}` : 'none',
    hello: document.querySelector('#hello') ? (document.querySelector('#hello').hidden ? 'hidden' : 'shown') : 'none',
    css: getComputedStyle(document.documentElement).getPropertyValue('--harmonie').trim(),
    refreshed: sessionStorage.getItem('harmonie.refreshed'),
    loaded: performance.getEntriesByType('resource').map(e => `${e.name.split('/').pop() || '/'}:${Math.round(e.duration)}ms`).join(' '),
    nav: performance.getEntriesByType('navigation').map(e => `${e.type} ${Math.round(e.duration)}ms`).join(' '),
  })).catch(e => ({ error: e.message.split('\n')[0] }));
}

async function onboard(u, url) {
  const { page, name } = u;
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (!(await page.waitForSelector('#helloName', { state: 'visible', timeout: 30000 }).then(() => true, () => false))) {
    log(`${name}: no welcome screen after 30 s: ${JSON.stringify(await stuck(page))}`);
    throw new Error(`${name}: no welcome screen`);
  }
  await page.waitForTimeout(300); // it puts the cursor in the name field itself
  await traceStatus(page);
  const pw = 'live check ' + name;
  await page.fill('#helloName', name);
  await page.fill('#helloPw', pw);
  await page.fill('#helloPw2', pw);
  await page.check('#helloStay');
  await page.click('#helloGo');
  await page.waitForSelector('#shell:not([hidden])', { timeout: 30000 });
  const t = Date.now();
  await page.waitForFunction(() => document.querySelector('#dock .self.on'), null, { timeout: 60000 });
  log(`${name} set up harmonie and was on the server ${since(t)} later`);
}

async function reopen(u) {
  const { page, name } = u;
  await page.goto(LIVE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#shell:not([hidden])', { timeout: 30000 });
  await traceStatus(page);
  const t = Date.now();
  await page.waitForFunction(() => document.querySelector('#dock .self.on'), null, { timeout: 60000 });
  log(`${name} opened harmonie again: on the server after ${since(t)}`);
}

const myLink = u => u.page.$eval('.invite .input', e => e.value);
const idOf = link => /add=(h[a-z2-7]{25})/.exec(link)[1];
const route = (u, pid) => u.page.evaluate(async pid => (await import('./js/net.js')).route(pid), pid);

async function addByLink(u, link) {
  await u.page.click('#dock [data-act="add"]');
  await u.page.fill('.sheet #code', link);
  await u.page.click('.sheet [data-x="addcode"]');
}

async function friends(u, pid, timeout = 60000) {
  await u.page.waitForSelector(`#dock .f.on[data-open="${pid}"]:not(.pending)`, { timeout });
}

async function say(from, to, text) {
  const t = Date.now();
  await from.page.fill('#text', text);
  await from.page.click('#sendBtn');
  await to.page.waitForFunction(x => (document.querySelector('#feed')?.textContent || '').includes(x), text, { timeout: 30000 });
  log(`${from.name} → ${to.name}: "${text}" arrived in ${since(t)}`);
}

async function state(u) {
  try {
    const s = await u.page.evaluate(async () => {
      const net = await import('./js/net.js');
      const txt = el => (el?.innerText || '').replace(/\s+/g, ' ').trim();
      return {
        status: net.status,
        engine: `${typeof RTCPeerConnection === 'function' ? 'WebRTC' : 'no WebRTC'}, ${navigator.userAgent.slice(0, 90)}`,
        trace: window.__st || [],
        ws: window.__ws || {},
        top: txt(document.querySelector('#top')),
        dock: [...document.querySelectorAll('#dock .f')].map(f => txt(f) + (f.classList.contains('on') ? ' (on)' : '') + (f.classList.contains('pending') ? ' (pending)' : '')),
        toasts: [...document.querySelectorAll('.toast')].map(txt),
        tiles: [...document.querySelectorAll('#dock [data-open]')].map(f => f.getAttribute('title') || f.getAttribute('aria-label') || ''),
        diag: (() => { try { const d = net.diag([...document.querySelectorAll('#dock [data-open]')].map(f => f.dataset.open)); return { friends: d.friends.map(f => ({ who: f.pid.slice(0, 6), route: f.route, link: f.link, steps: f.steps.map(([t, w]) => `${((Date.now() - t) / 1000).toFixed(1)}s ago ${w}`) })), trail: (d.trail || []).map(([t, w]) => `${((Date.now() - t) / 1000).toFixed(1)}s ago ${w}`) }; } catch (e) { return { error: String(e) }; } })(),
      };
    });
    log(`  ${u.name}: status ${s.status} (${s.engine})`);
    log(`    changes: ${s.trace.join(' | ') || 'none'}`);
    log(`    server socket: opened ${s.ws.opened}, closed [${(s.ws.closed || []).join(', ')}], errors ${s.ws.errors}, biggest sent ${s.ws.biggest} chars`);
    log(`    sent: ${JSON.stringify(s.ws.out)}`);
    log(`    received: ${JSON.stringify(s.ws.in)}`);
    log(`    timeline: ${(s.ws.log || []).join(' | ')}`);
    log(`    header: ${s.top}`);
    log(`    friends bar: ${s.dock.join(' / ')}`);
    if (s.toasts.length) log(`    toasts: ${s.toasts.join(' / ')}`);
    log(`    tiles: ${s.tiles.join(' / ')}`);
    for (const f of s.diag.friends || []) log(`    ${f.who}: route ${f.route || 'none'}${f.link ? ' ' + JSON.stringify(f.link) : ''}; ${f.steps.join('; ')}`);
    if ((s.diag.trail || []).length) log(`    packets: ${s.diag.trail.join(' | ')}`);
    if (s.diag.error) log(`    diag error: ${s.diag.error}`);
  } catch (e) { log(`  ${u.name}: could not read the state (${e.message.split('\n')[0]})`); }
  for (const n of u.notes.slice(-40)) log(`    ${n}`);
}

async function photo(u) {
  return u.page.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 1200, height: 800 });
    const g = c.getContext('2d');
    for (let i = 0; i < 3000; i++) { g.fillStyle = `hsl(${i % 360} 70% ${30 + (i * 7) % 40}%)`; g.fillRect((i * 97) % 1200, (i * 53) % 800, 40, 30); }
    const b = await new Promise(r => c.toBlob(r, 'image/png'));
    return [...new Uint8Array(await b.arrayBuffer())];
  });
}

/* ---------- scenarios ---------- */

// One opens the other's invite link: friends at once.
async function befriend(A, B, wantRoute) {
  await onboard(A, START);
  const link = await myLink(A);
  const idA = idOf(link);
  const t = Date.now();
  await onboard(B, link);
  await friends(B, idA);
  await A.page.waitForSelector('#dock .f[data-open]', { timeout: 30000 });
  const idB = await A.page.$eval('#dock .f[data-open]', e => e.dataset.open);
  await friends(A, idB);
  log(`friends after ${since(t)}; routes: ${A.name} ${await route(A, idB)}, ${B.name} ${await route(B, idA)}`);
  if (wantRoute && (await route(A, idB) !== wantRoute || await route(B, idA) !== wantRoute)) throw new Error(`expected the ${wantRoute} route`);
  return { idA, idB };
}

// Friends, then messages and a photo.
async function inviteLink(A, B, wantRoute) {
  await befriend(A, B, wantRoute);
  await say(B, A, `Hello ${A.name}, from ${B.name} 👋`);
  await say(A, B, `Hello ${B.name}, got it`);
  const png = await photo(A);
  const t2 = Date.now();
  await B.page.setInputFiles('#fileIn', { name: 'colours.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await B.page.click('#sendBtn');
  await A.page.waitForSelector('#feed .msg.them .img img', { timeout: 60000 });
  log(`${B.name} → ${A.name}: a ${(png.length / 1024).toFixed(0)} kB photo arrived in ${since(t2)}`);
}

// What u gets of pid's call through the server: packets, pieces of sound and
// pictures, how loud it is (over ms), and whether u's sound output runs.
async function hearing(u, pid, ms) {
  return u.page.evaluate(async ([pid, ms]) => {
    const m = await import('./js/call.js');
    const r = m.call.relayed.get(pid);
    if (!r) return { none: true, direct: !!(m.call.peers.get(pid) || {}).up };
    const buf = new Float32Array(512);
    let top = 0;
    const t0 = r.ctx.currentTime;
    for (const end = Date.now() + ms; Date.now() < end;) {
      r.an.getFloatTimeDomainData(buf);
      let s = 0;
      for (const x of buf) s += x * x;
      top = Math.max(top, Math.sqrt(s / buf.length));
      await new Promise(res => setTimeout(res, 30));
    }
    return { ...r.stats, loudest: +top.toFixed(3), sound: r.stats.sound, ctx: r.ctx.state, clock: +(r.ctx.currentTime - t0).toFixed(2), rate: r.ctx.sampleRate };
  }, [pid, ms]);
}
// How much of pid's picture (drawn from what came through the server) isn't dark.
async function lit(u, pid) {
  return u.page.evaluate(async pid => {
    const m = await import('./js/call.js');
    const c = m.call.relayed.get(pid)?.canvas;
    if (!c || !c.width) return 0;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) n++;
    return +(n / (d.length / 4)).toFixed(2);
  }, pid);
}
const sending = u => u.page.evaluate(async () => { const m = await import('./js/call.js'); const s = m.sending(); return { ...s, to: s.to.length, silent: !!m.call.silent, cam: !!m.call.cam }; });
const closes = u => u.page.evaluate(() => (window.__ws && window.__ws.closed.length) || 0);
// The camera track and every video element on the page, and what playing them says.
const camState = u => u.page.evaluate(async () => {
  const m = await import('./js/call.js');
  const t = m.call.camTrack;
  const videos = [];
  for (const v of document.querySelectorAll('video')) {
    const tr = (v.srcObject && v.srcObject.getVideoTracks && v.srcObject.getVideoTracks()) || [];
    const play = await Promise.race([v.play().then(() => 'ok', e => `${e.name}: ${e.message}`), new Promise(r => setTimeout(() => r('still waiting after 2 s'), 2000))]);
    videos.push(`${v.closest('[data-tile]') ? 'tile' : 'hidden'}: ${v.paused ? 'paused' : 'playing'}, ready ${v.readyState}, ${v.videoWidth}x${v.videoHeight}, ${tr.length} video track(s)${t && tr.includes(t) ? ' incl. the camera' : ''}, play() → ${play}, then ready ${v.readyState} ${v.videoWidth}x${v.videoHeight}`);
  }
  let frame = 'no camera';
  if (t) {
    const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: new MediaStream([t]) });
    document.body.append(v);
    v.style.cssText = 'position:fixed;left:0;top:0;width:160px;height:120px';
    const p = await Promise.race([v.play().then(() => 'ok', e => `${e.name}`), new Promise(r => setTimeout(() => r('waiting'), 2000))]);
    await new Promise(r => setTimeout(r, 1000));
    frame = `a new visible video: play() → ${p}, ready ${v.readyState}, ${v.videoWidth}x${v.videoHeight}`;
    v.remove();
  }
  return { cam: t ? { state: t.readyState, muted: t.muted, enabled: t.enabled, label: t.label, settings: t.getSettings ? t.getSettings() : null } : null, videos, frame };
});

// What the browser offers for calls through the server, tried for real.
async function mediaProbe(u) {
  return u.page.evaluate(async () => {
    const r = { mediaDevices: !!navigator.mediaDevices };
    try {
      const st = await navigator.mediaDevices.getUserMedia({ audio: true });
      r.mic = 'ok: ' + st.getAudioTracks().map(t => `${t.label || t.kind} ${t.readyState}`).join(', ');
      st.getTracks().forEach(t => t.stop());
    } catch (e) { r.mic = `${e.name}: ${e.message}`; }
    r.webcodecs = `AudioEncoder ${typeof window.AudioEncoder}, AudioDecoder ${typeof window.AudioDecoder}`;
    try { r.opus = await (await import('./js/media.js')).opus(); } catch (e) { r.opus = String(e); }
    // What this browser's Opus decoder puts out for 20 ms of a tone.
    r.decoder = await (async () => {
      const out = [];
      try {
        const d = new AudioDecoder({
          output: ad => {
            const o = { format: ad.format, rate: ad.sampleRate, channels: ad.numberOfChannels, frames: ad.numberOfFrames };
            try { o.plane0 = ad.allocationSize({ planeIndex: 0 }); } catch (e) { o.plane0 = e.name; }
            out.push(o);
            ad.close();
          },
          error: e => out.push(`error ${e.name}: ${e.message}`),
        });
        d.configure({ codec: 'opus', sampleRate: 16000, numberOfChannels: 1 });
        d.decode(new EncodedAudioChunk({ type: 'key', timestamp: 0, data: Uint8Array.from(atob('SJwbn3Wc/ElKL8YCmrVKhsJrVYlmRnG9SW5ZWXKiJ/B9CY0KvFi0svFRbXmkUEo5PEPTHhTHyA=='), c => c.charCodeAt(0)) }));
        await d.flush();
        d.close();
      } catch (e) { out.push(`${e.name}: ${e.message}`); }
      return out;
    })();
    r.worklet = !!window.AudioWorkletNode;
    r.jpeg = await new Promise(res => { try { const c = Object.assign(document.createElement('canvas'), { width: 32, height: 24 }); c.getContext('2d').fillRect(0, 0, 8, 8); c.toBlob(b => res(b ? `${b.type} ${b.size} bytes` : 'none'), 'image/jpeg', 0.6); } catch (e) { res(String(e)); } });
    r.bitmap = typeof window.createImageBitmap;
    return r;
  });
}
const toasts = u => u.page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.innerText.replace(/\s+/g, ' ').trim()));
const looping = u => u.page.evaluate(async () => (await import('./js/ui.js')).looping());

// Screenshots, kept with the run on GitHub.
const SHOTS = path.join(__dirname, 'shots');
let shots = 0;
async function shot(u, what) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = path.join(SHOTS, `${String(++shots).padStart(2, '0')}-${u.name}-${what}.png`);
  await u.page.screenshot({ path: file }).then(() => log(`  screenshot ${path.basename(file)}`), e => log(`  no screenshot of ${u.name}: ${e.message.split('\n')[0]}`));
  // With [shots] in the commit message, WebKit's screenshots also go into the
  // log as text, for when the run's files can't be downloaded.
  if (process.env.SHOTS_IN_LOG === 'true' && u.ctx.browser()?.browserType().name() === 'webkit') {
    const b = await u.page.screenshot({ type: 'jpeg', quality: 75, scale: 'css' }).catch(() => null);
    const t = b ? b.toString('base64') : '';
    for (let i = 0; i < t.length; i += 6000) console.log(`SHOT ${path.basename(file, '.png')} ${i / 6000} ${t.slice(i, i + 6000)}`);
  }
}

// The call screen (v9): it fits on the screen, covers the app, rings, and the
// caller learns that it rings.
async function ringing(A, B, idB, t, problems) {
  await B.page.waitForTimeout(700); // it fades in
  const s = await B.page.evaluate(async () => {
    const ui = await import('./js/ui.js');
    const el = document.querySelector('.callin'), W = innerWidth, H = innerHeight;
    const off = [...el.querySelectorAll('.ci-acts button, .ci-msg')].filter(b => {
      const r = b.getBoundingClientRect();
      return !r.width || r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1;
    }).map(b => b.dataset.x || b.className);
    const f = document.activeElement;
    return {
      sound: ui.looping() || 'none', soundUnlocked: ui.soundReady(), appCovered: document.querySelector('#shell')?.inert,
      focus: f?.dataset?.x || f?.className || f?.tagName, offScreen: off, screen: `${W}x${H}`,
      notifications: typeof Notification === 'undefined' ? 'none' : Notification.permission,
    };
  });
  log(`  ${B.name}'s call screen: ${JSON.stringify(s)}`);
  await shot(B, 'ringing');
  if (s.offScreen.length) problems.push(`${B.name}'s call screen has buttons off the screen: ${s.offScreen.join(', ')}`);
  if (s.sound !== 'ring') problems.push(`${B.name}'s harmonie doesn't ring (sound: ${s.sound})`);
  if (s.appCovered !== true) problems.push(`the app behind ${B.name}'s call screen can still be used`);
  if (s.focus !== 'yes') problems.push(`${B.name}'s Answer button doesn't have the focus (${s.focus})`);
  const back = await A.page.waitForFunction(id => /ringing…/.test((document.querySelector(`#stage [data-tile="${id}"] .name`) || {}).textContent || ''), idB, { timeout: 20000 }).then(() => true, () => false);
  log(`  ${A.name} ${back ? 'sees "ringing…"' : 'never sees "ringing…"'} (${since(t)} after calling), and plays: ${(await looping(A)) || 'nothing'}`);
  await shot(A, 'calling');
  if (!back) problems.push(`${A.name} never learns that ${B.name}'s harmonie rings`);
}

// A calls B with no direct connection possible: sound and pictures go both
// ways through the server, messages still get through, and the server never
// hangs up on either of them.
async function callThroughServer(A, B) {
  const { idA, idB } = await befriend(A, B, 'relay');
  for (const u of [A, B]) log(`${u.name}'s browser: ${JSON.stringify(await mediaProbe(u))}`);
  const cut0 = [await closes(A), await closes(B)];
  await A.page.click(`#dock .f[data-open="${idB}"]`);
  await B.page.click(`#dock .f[data-open="${idA}"]`);
  const t = Date.now(), problems = [];
  await A.page.click('#top [data-act="call"]');
  await B.page.waitForSelector('.callin', { timeout: 30000 });
  log(`${B.name}'s harmonie rings ${since(t)} after ${A.name} called`);
  await ringing(A, B, idB, t, problems);
  await B.page.click('.callin [data-x="yes"]');
  const via = (u, id) => u.page.waitForFunction(id => /through the server/.test((document.querySelector(`#stage [data-tile="${id}"] .name`) || {}).textContent || ''), id, { timeout: 30000 });
  await Promise.all([via(A, idB), via(B, idA)]);
  log(`the call goes through the server on both sides, ${since(t)} after calling`);
  await B.page.waitForFunction(() => !document.querySelector('.callin'), null, { timeout: 3000 }).catch(() => {}); // it fades out
  const after = { [A.name]: (await looping(A)) || 'nothing', [B.name]: (await looping(B)) || 'nothing', callScreen: await B.page.$$eval('.callin', e => e.length), appCovered: await B.page.evaluate(() => document.querySelector('#shell')?.inert) };
  log(`  once answered, sounds: ${JSON.stringify(after)}`);
  if (after[A.name] !== 'nothing' || after[B.name] !== 'nothing' || after.callScreen || after.appCovered) problems.push(`still ringing or covered after answering: ${JSON.stringify(after)}`);
  await shot(B, 'in-call');
  for (const u of [A, B]) { const n = await toasts(u); if (n.length) log(`  ${u.name}'s messages: ${n.join(' / ')}`); }

  // Sound, both ways.
  await A.page.waitForTimeout(5000);
  const [ha, hb] = await Promise.all([hearing(A, idB, 3000), hearing(B, idA, 3000)]);
  log(`${A.name} gets from ${B.name}: ${JSON.stringify(ha)}`);
  log(`${B.name} gets from ${A.name}: ${JSON.stringify(hb)}`);
  log(`${A.name} sends: ${JSON.stringify(await sending(A))}; ${B.name} sends: ${JSON.stringify(await sending(B))}`);
  const heard = (h, who) => {
    if (!h || h.none) throw new Error(`${who}: nothing arrives through the server`);
    if (h.packets < 10 || h.sound < 10) throw new Error(`${who}: too little arrives (${h.packets} packets, ${h.sound} pieces of sound)`);
    if (h.ctx !== 'running') { log(`  NOTE ${who}: the browser's sound output is ${h.ctx} here, so nothing plays (no sound device on this machine?)`); return; }
    if (h.loudest < 0.01) throw new Error(`${who}: the sound that arrives is silent`);
  };
  heard(ha, `${A.name} hearing ${B.name}`);
  heard(hb, `${B.name} hearing ${A.name}`);

  // Cameras, one after the other.
  for (const [from, to, idFrom] of [[A, B, idA], [B, A, idB]]) {
    const tc = Date.now();
    await from.page.click('#stage [data-call="cam"]');
    const shown = await to.page.waitForSelector(`#stage [data-tile="${idFrom}"].vid canvas.rv`, { timeout: 20000 }).then(() => true, () => false);
    if (!shown) {
      log(`${from.name} sends: ${JSON.stringify(await sending(from))}; ${to.name} gets: ${JSON.stringify(await hearing(to, idFrom, 200))}`);
      const cs = await camState(from);
      log(`${from.name}'s camera: ${JSON.stringify(cs)}`);
      // WebKit on Linux shows no camera frames in any video, not even a new
      // visible one: nothing to take pictures from on this machine.
      if (/a new visible video: .* 0x0$/.test(cs.frame) && cs.videos.every(v => / 0x0$/.test(v))) {
        log(`  NOTE ${from.name}'s browser can't show its own camera in a video here, so it has no pictures to send; skipping that direction`);
        await from.page.click('#stage [data-call="cam"]');
        continue;
      }
      throw new Error(`${from.name}'s camera doesn't arrive at ${to.name}`);
    }
    await to.page.waitForTimeout(3000);
    const h = await hearing(to, idFrom, 200), l = await lit(to, idFrom);
    log(`${to.name} sees ${from.name}'s camera ${since(tc)} after it went on: ${h.pictures} pictures so far, ${Math.round(l * 100)}% of the picture lit; ${from.name} made them from: ${JSON.stringify((await sending(from)).pictures)}`);
    // (WebKit's mock camera is mostly black, so just not all of it.)
    if (h.pictures < 5 || l < 0.02) throw new Error(`${from.name}'s camera doesn't arrive at ${to.name}`);
  }

  // A message while all that goes on.
  await say(A, B, 'Can you hear me?');

  // A while longer: the server mustn't hang up on anyone.
  await A.page.waitForTimeout(15000);
  const [la, lb] = await Promise.all([hearing(A, idB, 2000), hearing(B, idA, 2000)]);
  log(`after 15 s more: ${A.name} got ${la.packets} packets (${la.pictures} pictures, ${la.skipped} skipped), ${B.name} got ${lb.packets} (${lb.pictures} pictures, ${lb.skipped} skipped)`);
  for (const [u, id] of [[A, idB], [B, idA]]) {
    const link = await u.page.evaluate(async id => (await import('./js/net.js')).diag([id]).friends[0].link, id);
    log(`  ${u.name}'s server route: ${JSON.stringify(link)}`);
  }
  const cut1 = [await closes(A), await closes(B)];
  if (cut1[0] > cut0[0] || cut1[1] > cut0[1]) throw new Error(`the server hung up during the call (${cut1[0] - cut0[0]} / ${cut1[1] - cut0[1]} times)`);
  if (la.none || lb.none) throw new Error('the call stopped arriving');

  await A.page.click('#stage [data-call="leave"]');
  await B.page.waitForFunction(() => document.querySelector('#stage').hidden, null, { timeout: 30000 });
  log('call ended on both sides');
  if (problems.length) throw new Error(problems.join('; '));
}

// Like the report: each sent the other a request while the other wasn't there,
// so both see "pending". Then both have harmonie open at the same time.
async function crossedRequests(C, D) {
  await onboard(C, START);
  const linkC = (await myLink(C)).replace(/&k=[a-z2-7]+/, '');
  await onboard(D, START);
  const linkD = (await myLink(D)).replace(/&k=[a-z2-7]+/, '');
  const idC = idOf(linkC), idD = idOf(linkD);
  await C.page.goto('about:blank');
  await addByLink(D, linkC);
  log(`${D.name} sent ${C.name} a request while she was away`);
  await D.page.waitForTimeout(2000);
  await D.page.goto('about:blank');
  await reopen(C);
  await addByLink(C, linkD);
  log(`${C.name} sent ${D.name} a request while he was away`);
  await C.page.waitForTimeout(1500);
  log(`  ${C.name} right after: ${JSON.stringify(await C.page.evaluate(async id => {
    const net = await import('./js/net.js');
    const d = net.diag([id]);
    return { status: net.status, toasts: [...document.querySelectorAll('.toast')].map(t => t.innerText.replace(/\s+/g, ' ')), sheet: !!document.querySelector('.sheet'), tile: document.querySelector(`#dock [data-open="${id}"]`)?.getAttribute('title') || null, steps: d.friends[0].steps.map(([t, w]) => w) };
  }, idD))}`);
  await C.page.waitForTimeout(500);
  const t = Date.now();
  await reopen(D);
  await friends(D, idC);
  await friends(C, idD);
  log(`both open: friends after ${since(t)}; routes: ${C.name} ${await route(C, idD)}, ${D.name} ${await route(D, idC)}`);
  await C.page.click(`#dock .f[data-open="${idD}"]`);
  await D.page.click(`#dock .f[data-open="${idC}"]`);
  await say(C, D, 'Finally!');
}

(async () => {
  const res = await fetch(LIVE + 'index.html', { cache: 'no-store' });
  const html = await res.text();
  log(`live site: HTTP ${res.status}, harmonie version ${(/harmonie-version" content="(\d+)"/.exec(html) || [])[1]}`);

  const results = [];
  const chrome = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'] });
  async function run(title, make, fn) {
    log(`=== ${title}`);
    const users = await make();
    const t = Date.now();
    try {
      await fn(...users);
      results.push(`PASS ${title} (${since(t)})`);
    } catch (e) {
      results.push(`FAIL ${title}: ${e.message.split('\n')[0]}`);
      log(`FAILED: ${e.message.split('\n')[0]}`);
    }
    for (const u of users) await state(u);
    for (const u of users) await u.ctx.close().catch(() => {});
  }

  const desk = { viewport: { width: 1280, height: 820 } };
  const phone = { ...devices['iPhone 13'] };
  delete phone.defaultBrowserType;
  const android = { ...devices['Pixel 7'] };
  delete android.defaultBrowserType;

  await run('invite link, no direct connection possible (two phones on mobile data)',
    async () => [await user(chrome, 'Mila', desk), await user(chrome, 'Theo', phone)], (a, b) => inviteLink(a, b, 'relay'));
  await run('crossed friend requests, no direct connection possible',
    async () => [await user(chrome, 'Ana', android), await user(chrome, 'Ben', phone)], crossedRequests);
  await run('call with no direct connection possible (two computers)',
    async () => [await user(chrome, 'Ivy', desk), await user(chrome, 'Jon', desk)], callThroughServer);
  await run('invite link, direct connection allowed',
    async () => [await user(chrome, 'Eve', desk, { block: false }), await user(chrome, 'Finn', phone, { block: false })], (a, b) => inviteLink(a, b, 'direct'));

  // Safari's engine, as on an iPhone.
  let wk = null;
  try { wk = await webkit.launch(); } catch (e) { results.push(`SKIP WebKit: ${e.message.split('\n')[0]}`); }
  if (wk) {
    await run('invite link, iPhone engine (WebKit) and a computer, no direct connection possible',
      async () => [await user(chrome, 'Gus', desk), await user(wk, 'Hana', { ...devices['iPhone 13'] })], (a, b) => inviteLink(a, b, 'relay'));
    await run('call between a computer and the iPhone engine (WebKit), no direct connection possible',
      async () => [await user(chrome, 'Kai', desk), await user(wk, 'Lou', { ...devices['iPhone 13'] }, { grant: true })], callThroughServer);
    await wk.close();
  }
  await chrome.close();

  log('=== results');
  for (const r of results) log(r);
  process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { log('CRASHED:', e.stack); process.exit(2); });
