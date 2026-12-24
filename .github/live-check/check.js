// Live check: the real harmonie site and the public PeerJS server, used the way
// two friends use them. Most scenarios block direct connections in the browsers,
// as between two phones on mobile data, so everything has to go through the
// server route. It prints each step, and what went over the server connection.
const { chromium, webkit, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const LIVE = process.env.LIVE_URL || 'https://noneedforreal.github.io/Harmonie/';
// For trying the check itself against a local copy and a local PeerJS server.
const START = LIVE + (process.env.SRV ? '#srv=' + encodeURIComponent(process.env.SRV) : '');
const T0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(6)}s]`, ...a);
const since = t => ((Date.now() - t) / 1000).toFixed(1) + ' s';

// What the browsers' microphones send: Chrome's own test sound is a beep at
// full scale, a square wave that nothing can make louder, and version 13's
// louder chain lifts a voice by evening it out. So this is voice-like
// instead: a hum with a voice's overtones and two moving resonances, in
// syllables that rise and fall, with pauses. 6 seconds, played in a loop.
function testVoice() {
  const sr = 48000, n = sr * 6, x = new Float32Array(n);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let t = 0.1; t < 5.8;) {
    const len = 0.14 + rnd() * 0.18, amp = 0.45 + rnd() * 0.55, f1 = 450 + rnd() * 400, f2 = 1100 + rnd() * 1000, lift = rnd() * 40 - 20;
    const a = Math.floor(t * sr), b = Math.min(n, Math.floor((t + len) * sr));
    let ph = 0;
    for (let i = a; i < b; i++) {
      const s = (i - a) / (b - a), f0 = 125 + lift + 25 * Math.sin(2 * Math.PI * 0.6 * i / sr) - 15 * s;
      ph += 2 * Math.PI * f0 / sr;
      let v = 0;
      for (let k = 1; k * f0 < 4000; k++) {
        const f = k * f0;
        v += Math.sin(k * ph) / k ** 0.6 * (0.4 + 3 * Math.exp(-(((f - f1) / 160) ** 2)) + 2 * Math.exp(-(((f - f2) / 260) ** 2)));
      }
      x[i] = v * amp * Math.sin(Math.PI * s) ** 2;
    }
    t += len + 0.04 + rnd() * 0.08 + (rnd() < 0.2 ? 0.35 : 0);
  }
  let top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(x[i] / top * 0.5 * 32767), 44 + i * 2);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'harmonie-voice-')), 'voice.wav');
  fs.writeFileSync(file, buf);
  return file;
}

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

// Since version 12, harmonie in an iPhone's browser first asks to be added to the
// Home Screen. These people chose to use it in the browser, as that screen offers.
const STAY = () => { try { localStorage.setItem('harmonie.here', '1'); } catch {} };
// Every audio element the page makes, to find where a phone's louder call sound comes out.
const AUDIOS = () => {
  const A0 = window.Audio;
  window.__audios = [];
  window.Audio = function (...a) { const e = new A0(...a); window.__audios.push(e); return e; };
  window.Audio.prototype = A0.prototype;
};

async function user(browser, name, opts, { block = true, grant = false } = {}) {
  const ctx = await browser.newContext({ ...opts });
  await ctx.addInitScript(WATCH);
  await ctx.addInitScript(STAY);
  await ctx.addInitScript(AUDIOS);
  if (block) await ctx.addInitScript(BLOCK);
  // WebKit asks for microphone and camera access (Chromium here allows it by
  // its flags), and then uses its mock devices.
  if (grant) {
    await ctx.grantPermissions(['microphone', 'camera']).then(() => log(`${name}: microphone and camera allowed`), e => log(`${name}: can't allow the microphone and camera here (${e.message.split('\n')[0]})`));
  }
  const u = { name, ctx, page: await ctx.newPage(), notes: [] };
  wire(u, u.page);
  return u;
}
// What goes wrong in a page goes into its user's notes.
function wire(u, page) {
  page.on('pageerror', e => u.notes.push(`pageerror: ${e.message}`));
  page.on('console', m => {
    const t = m.text();
    if (['error', 'warning'].includes(m.type()) || /harmonie/i.test(t)) u.notes.push(`console.${m.type()}: ${t.slice(0, 300)}`);
  });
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

const pwOf = u => 'live check ' + u.name;
// Since version 16, moving an account asks for its password first.
async function movePassword(u) {
  const gate = await u.page.waitForSelector('#mvPw', { timeout: 8000 }).catch(() => null);
  if (!gate) return;
  await u.page.fill('#mvPw', pwOf(u));
  await u.page.click('#mvGo');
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
  const pw = pwOf(u);
  await page.fill('#helloName', name);
  await page.fill('#helloPw', pw);
  await page.fill('#helloPw2', pw);
  if (u.stay !== false) await page.check('#helloStay');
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

// Since version 16, harmonie connects straight only to friends: before the
// link makes them friends, they meet through the server, then switch.
async function directSoon(A, idB, B, idA, ms = 30000) {
  const t = Date.now();
  while (Date.now() - t < ms && (await route(A, idB) !== 'direct' || await route(B, idA) !== 'direct')) await A.page.waitForTimeout(300);
  log(`routes ${since(t)} after becoming friends: ${A.name} ${await route(A, idB)}, ${B.name} ${await route(B, idA)}`);
}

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
  if (wantRoute === 'direct') await directSoon(A, idB, B, idA);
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

// Since version 14: Posts. A posts a photo. A's friend B gets it, and with C,
// B's friend C too, as a friend of a friend. C's (or B's) like and comment get
// back to A.
async function homeOf(u) {
  if (await u.page.$('#home:not([hidden])')) return;
  await u.page.locator('#top [data-home]:visible').first().click();
  await u.page.waitForSelector('#home:not([hidden])');
}
// The home screen is redrawn whenever something changes (a friend comes
// online), which replaces the big button: find it again until it holds still.
async function bigButton(u) {
  let err = null;
  for (let i = 0; i < 30; i++) {
    try {
      const l = u.page.locator('#home .hub.big');
      await l.scrollIntoViewIfNeeded({ timeout: 5000 });
      const b = await l.boundingBox();
      if (b) return b;
    } catch (e) { err = e; }
    await u.page.waitForTimeout(100);
  }
  throw err || new Error('the big button never held still');
}
// Since version 15 the home screen's big button opens the camera, and held, it
// splits into Chorus, Posts and Encore: slide to one and let go.
async function holdFor(u, which) {
  await homeOf(u);
  const b = await bigButton(u);
  await u.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await u.page.mouse.down();
  await u.page.waitForSelector(`.fan.open .fan-i.${which}`, { timeout: 5000 });
  await u.page.waitForTimeout(400);
  const t = await u.page.locator(`.fan-i.${which} .fan-c`).boundingBox();
  await u.page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 6 });
  await u.page.mouse.up();
}
async function postsOf(u) {
  if (await u.page.$('#posts:not([hidden])')) return;
  await holdFor(u, 'posts');
  await u.page.waitForSelector('#posts:not([hidden])');
}
async function postsCheck(A, B, C, wantRoute = 'relay') {
  const { idB } = await befriend(A, B, wantRoute);
  if (C) {
    await homeOf(B);
    const t = Date.now();
    await onboard(C, await myLink(B));
    await friends(C, idB);
    log(`${C.name} and ${B.name} are friends after ${since(t)}; ${C.name} doesn't know ${A.name}`);
  }
  // Three taps: New post, write and add a photo, Post.
  await homeOf(A);
  const png = await photo(A);
  const text = `Live check: a post from ${A.name}, ${new Date().toISOString().slice(11, 19)}`;
  const t = Date.now();
  await A.page.click('[data-act="newpost"]');
  await A.page.waitForSelector('.sheet.compose');
  await A.page.fill('#pcText', text);
  await A.page.setInputFiles('#pcFile', { name: 'colours.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await A.page.waitForSelector('#pcPics .pc-pic', { timeout: 20000 });
  await A.page.click('#pcGo');
  await A.page.waitForSelector('.sheet.compose', { state: 'detached', timeout: 30000 });
  const id = await A.page.waitForFunction(x => [...document.querySelectorAll('#posts .post')].find(e => e.textContent.includes(x))?.dataset.post, text, { timeout: 15000 }).then(h => h.jsonValue());
  const card = `#posts .post[data-post="${id}"]`;
  log(`${A.name} posted with a ${(png.length / 1024).toFixed(0)} kB photo`);
  const photoIn = (u, ms) => u.page.waitForFunction(s => { const i = document.querySelector(`${s} .ppic img`); return i && i.complete && i.naturalWidth > 0; }, card, { timeout: ms });
  await postsOf(B);
  await B.page.waitForSelector(card, { timeout: 60000 });
  log(`${B.name} got the post ${since(t)} later`);
  await photoIn(B, 90000);
  log(`${B.name} got its photo ${since(t)} later`);
  let fan = B;
  if (C) {
    await postsOf(C);
    await C.page.waitForSelector(card, { timeout: 90000 });
    const meta = (await C.page.$eval(`${card} .pwho`, e => e.textContent)).replace(/\s+/g, ' ').trim();
    if (!meta.includes(`Friend of ${B.name}`)) throw new Error(`${C.name} sees "${meta}", not "Friend of ${B.name}"`);
    log(`${C.name}, a friend of a friend, got it ${since(t)} later: "${meta}"`);
    await photoIn(C, 120000);
    log(`${C.name} got its photo ${since(t)} later`);
    fan = C;
  }
  const t2 = Date.now();
  await fan.page.click(`${card} [data-plike]`);
  await fan.page.fill(`${card} .pcin`, 'Lovely colours!');
  await fan.page.press(`${card} .pcin`, 'Enter');
  await A.page.waitForFunction(s => { const x = document.querySelector(s)?.textContent || ''; return x.includes('Lovely colours!') && x.includes('Liked by'); }, card, { timeout: 90000 });
  log(`${fan.name}'s like and comment reached ${A.name} ${since(t2)} later`);
}

// Since version 15: the camera. A, on a phone, taps the big button, takes a
// photo, picks a filter and sends it to B with a few words; then, from their
// chat, holds the shutter for a short video and sends that too. Each sees
// whether the other is on a phone or a computer, and B's "happy birthday"
// sends balloons up A's screen.
async function chatWith(u, pid) {
  await homeOf(u);
  await u.page.click(`#dock .f[data-open="${pid}"]`);
  await u.page.waitForSelector('#feed:not([hidden])');
}
// Waits for the camera's picture; its brightness, 0 to 255.
async function camPicture(u) {
  await u.page.waitForSelector('.camera', { timeout: 5000 });
  for (const end = Date.now() + 25000; Date.now() < end; await wait(300)) {
    const msg = await u.page.$eval('.cam-msg:not([hidden])', e => e.innerText.replace(/\s+/g, ' ').trim()).catch(() => '');
    if (msg) throw new Error(`${u.name}'s camera says: ${msg}`);
    const lit = await u.page.evaluate(() => {
      const v = document.querySelector('.camera[data-mode="live"] .cam-view');
      if (!v || !v.width) return -1;
      const c = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
      const g = c.getContext('2d');
      g.drawImage(v, 0, 0, 32, 32);
      const d = g.getImageData(0, 0, 32, 32).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 3;
      return Math.round(s / 1024);
    }).catch(() => -1);
    if (lit > 5) return lit;
  }
  // What the camera was doing.
  const st = await u.page.evaluate(() => {
    const el = document.querySelector('.camera'), v = el?.querySelector('.cam-src');
    return el && {
      mode: el.dataset.mode || '(not set)', shutter: el.querySelector('.cam-shutter')?.disabled ? 'off' : 'on',
      video: v && { paused: v.paused, ready: v.readyState, size: `${v.videoWidth}×${v.videoHeight}`, tracks: (v.srcObject?.getTracks?.() || []).map(t => `${t.kind}:${t.readyState}`) },
    };
  }).catch(e => e.message);
  throw new Error(`${u.name}'s camera shows no picture: ${JSON.stringify(st)}`);
}
// The video in a <video>: its size and kind, and whether this browser plays it.
const CLIP = async sel => {
  const v = [...document.querySelectorAll(sel)].pop();
  if (!v?.src?.startsWith('blob:')) return { type: 'none', kb: 0, w: 0 };
  const b = await fetch(v.src).then(r => r.blob()).catch(() => null);
  await Promise.race([new Promise(r => (v.readyState >= 1 ? r() : v.addEventListener('loadedmetadata', r, { once: true }))), new Promise(r => setTimeout(r, 6000))]);
  return { type: b?.type || '?', kb: b ? Math.round(b.size / 1024) : 0, w: v.videoWidth, h: v.videoHeight, s: Number.isFinite(v.duration) ? +v.duration.toFixed(1) : null };
};
async function cameraCheck(A, B) {
  const { idA, idB } = await befriend(A, B, 'relay');
  const label = (u, pid) => u.page.$eval(`#dock .f[data-open="${pid}"]`, e => e.getAttribute('aria-label') || '').catch(() => '');
  await until(async () => /on their phone|phone on/.test(await label(B, idA)), 30000, `${B.name} seeing that ${A.name} is on a phone`);
  await until(async () => /on their computer|computer on/.test(await label(A, idB)), 30000, `${A.name} seeing that ${B.name} is on a computer`);
  log(`${B.name}'s friends bar: "${await label(B, idA)}"; ${A.name}'s: "${await label(A, idB)}"`);

  // A photo from the home screen, with a filter and a few words.
  await homeOf(A);
  await A.page.click('#home .hub.big');
  const lit = await camPicture(A);
  log(`${A.name}'s camera: brightness ${lit}, ${await A.page.$eval('.cam-view', c => `${c.width}×${c.height}`)}, ${await A.page.$$eval('.cam-chip', l => l.length)} filters`);
  await A.page.click('.cam-shutter');
  await A.page.waitForSelector('.camera[data-mode="photo"]', { timeout: 10000 });
  await A.page.click('.cam-chip:has-text("Golden")');
  const words = `From ${A.name}'s camera, ${new Date().toISOString().slice(11, 19)}`;
  await A.page.fill('.cam-cap', words);
  await A.page.click(`.cam-tg[data-to*="${idB}"]`);
  // Since version 22, Post is the biggest button, in the middle, with Send beside it.
  const go = await A.page.$eval('.cam-sendto', b => b.textContent.trim());
  if (!go.includes(`Send to ${B.name}`)) throw new Error(`the camera's Send button says "${go}"`);
  let t = Date.now();
  await A.page.click('.cam-sendto');
  await A.page.waitForSelector('.camera', { state: 'detached', timeout: 20000 });
  await chatWith(B, idA);
  await B.page.waitForFunction(x => (document.querySelector('#feed')?.textContent || '').includes(x)
    && [...document.querySelectorAll('#feed .msg.them .img img')].some(i => i.complete && i.naturalWidth > 0), words, { timeout: 90000 });
  log(`${A.name} → ${B.name}: the photo from the camera, Golden, with its words, arrived in ${since(t)}`);

  // A short video from their chat: hold the shutter.
  await chatWith(A, idB);
  await A.page.click('#camBtn');
  await camPicture(A);
  const box = await A.page.locator('.cam-shutter').boundingBox();
  await A.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await A.page.mouse.down();
  // Recording, or the camera saying why not.
  const rec = await A.page.waitForFunction(() => document.querySelector('.camera.rec') ? 'rec'
    : [...document.querySelectorAll('.toast')].map(t => t.innerText.replace(/\s+/g, ' ').trim()).find(x => /record/i.test(x)) || null,
  null, { timeout: 5000 }).then(h => h.jsonValue()).catch(() => null);
  if (rec !== 'rec') {
    await A.page.mouse.up();
    const can = await A.page.evaluate(() => ({
      captureStream: typeof HTMLCanvasElement.prototype.captureStream === 'function',
      MediaRecorder: typeof MediaRecorder === 'function',
      types: typeof MediaRecorder === 'function' ? ['video/mp4', 'video/webm'].filter(t => MediaRecorder.isTypeSupported(t)) : [],
    }));
    const wk = A.ctx.browser()?.browserType().name() === 'webkit';
    if (!wk || can.captureStream && can.MediaRecorder && can.types.length) {
      throw new Error(`${A.name} held the shutter and the camera didn't record: ${rec || 'nothing happened'}; this browser has ${JSON.stringify(can)}`);
    }
    // WebKit for Linux, as GitHub runs it, isn't an iPhone: not every one records.
    log(`${A.name}'s test browser (WebKit for Linux) can't record videos (${JSON.stringify(can)}), and the camera said so: "${rec || 'nothing'}". iPhones record from iOS 14.3. The video part is left out here.`);
    await A.page.click('.cam-b[data-c="close"]');
    await A.page.waitForSelector('.camera', { state: 'detached', timeout: 5000 });
  } else {
    await A.page.waitForTimeout(2500);
    await A.page.mouse.up();
    await A.page.waitForSelector('.camera[data-mode="video"]', { timeout: 15000 });
    const clip = await A.page.evaluate(CLIP, '.cam-clip');
    log(`${A.name} recorded ${clip.s ?? '?'} s: ${clip.type}, ${clip.w}×${clip.h}, ${clip.kb} kB`);
    if (!clip.w || !clip.kb) throw new Error(`${A.name}'s video doesn't play back: ${JSON.stringify(clip)}`);
    const pre = await A.page.$eval('.cam-tg[aria-pressed="true"]', b => b.textContent.trim()).catch(() => '');
    if (!pre.includes(B.name)) throw new Error(`from ${A.name}'s chat with ${B.name}, the camera has "${pre}" chosen`);
    t = Date.now();
    await A.page.click('.cam-sendto');
    await A.page.waitForSelector('.camera', { state: 'detached', timeout: 20000 });
    await A.page.waitForSelector('#feed:not([hidden]) .msg.me video.clip', { timeout: 20000 });
    await B.page.waitForSelector('#feed .msg.them video.clip', { timeout: 150000 });
    const got = await B.page.evaluate(CLIP, '#feed .msg.them video.clip');
    log(`${B.name} got the video ${since(t)} later: ${got.type}, ${got.kb} kB, ${got.w ? `plays at ${got.w}×${got.h}` : 'this test browser can’t play this kind (phones and Chrome can)'}`);
    if (Math.abs(got.kb - clip.kb) > 1) throw new Error(`the video arrived with ${got.kb} kB of ${clip.kb}`);
  }

  // Happy birthday: balloons on A's screen too.
  t = Date.now();
  await say(B, A, `Happy birthday ${A.name}! 🎉`);
  await A.page.waitForSelector('canvas.fx', { timeout: 8000 });
  log(`${A.name} sees the birthday balloons ${since(t)} after ${B.name} sent it`);
  await A.page.waitForFunction(() => !document.querySelector('canvas.fx'), null, { timeout: 20000 });
  const errs = A.notes.filter(n => n.startsWith('pageerror'));
  if (errs.length) throw new Error(`${A.name}'s page had errors: ${errs[0]}`);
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
// On a phone (version 13), what pid says plays through the louder chain, both
// through the server and over a direct connection: its level going in and
// coming out (dB, the louder half of 40 ms stretches).
async function louder(u, pid, ms) {
  return u.page.evaluate(async ([pid, ms]) => {
    const m = await import('./js/call.js'), ui = await import('./js/ui.js'), h = m.hearing();
    if (!h) return { none: true };
    const rx = m.call.relayed.get(pid), p = m.call.peers.get(pid), a = ui.audioCtx();
    const out = (window.__audios || []).find(e => e.srcObject && !e.paused && ![...m.call.peers.values()].some(q => q.stream === e.srcObject));
    const res = {
      phone: h.phone, chain: h.chain, louder: h.louder, leveller: h.leveller, speaker: h.speaker, sound: h.sound, element: h.out, via: rx ? 'server' : p?.up ? 'direct' : 'none',
      toDestination: rx ? rx.dest === a.destination : null, theirElementMuted: p?.audio ? p.audio.muted : null,
    };
    const input = rx ? rx.out : p?.src;
    if (!input || !out || a.state !== 'running') return res;
    const tap = node => { const an = a.createAnalyser(); an.fftSize = 2048; node.connect(an); return an; };
    let anIn, anOut;
    try { anIn = tap(input); anOut = tap(a.createMediaStreamSource(out.srcObject)); } catch (e) { return { ...res, tap: String(e?.message || e) }; }
    const buf = new Float32Array(2048), fr = { in: [], out: [] };
    const take = (an, to) => { an.getFloatTimeDomainData(buf); let sq = 0; for (const x of buf) sq += x * x; to.push(Math.sqrt(sq / buf.length)); };
    for (const end = Date.now() + ms; Date.now() < end;) { take(anIn, fr.in); take(anOut, fr.out); await new Promise(r => setTimeout(r, 40)); }
    const lvl = v => { const top = [...v].sort((x, y) => y - x).slice(0, Math.max(1, v.length >> 1)); return +(20 * Math.log10(Math.max(1e-6, Math.sqrt(top.reduce((t, x) => t + x * x, 0) / top.length)))).toFixed(1); };
    const r = { ...res, in: lvl(fr.in), out: lvl(fr.out) };
    if (!h.phone || r.out - r.in >= 1.5) return r;
    // No louder: which elements play, and whether a new leveller makes a steady tone louder here.
    r.why = {
      sameCtx: input.context === a,
      elements: (window.__audios || []).map(e => `${e === out ? '(measured) ' : ''}${e.srcObject ? 'stream' : e.src ? 'file' : 'nothing'}, ${e.paused ? 'paused' : 'playing'}${e.muted ? ', muted' : ''}${[...m.call.peers.values()].some(q => q.stream === e.srcObject) ? ', their stream' : ''}`),
    };
    try {
      const node = new AudioWorkletNode(a, 'harmonie-louder', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit', processorOptions: { on: true } });
      const osc = a.createOscillator(), g = a.createGain(), hush = a.createGain(), pf = { in: [], out: [] };
      g.gain.value = 0.05;
      hush.gain.value = 0;
      osc.connect(g); g.connect(node); node.connect(hush); hush.connect(a.destination);
      const pi = tap(g), po = tap(node);
      osc.start();
      await new Promise(r => setTimeout(r, 500));
      for (let i = 0; i < 25; i++) { take(pi, pf.in); take(po, pf.out); await new Promise(r => setTimeout(r, 40)); }
      osc.stop(); g.disconnect(); node.disconnect(); hush.disconnect();
      r.why.newLeveller = { in: lvl(pf.in), out: lvl(pf.out) };
    } catch (e) { r.why.newLeveller = String(e?.message || e); }
    return r;
  }, [pid, ms]);
}
function chainProblems(u, e, problems) {
  if (!e.phone) return;
  if (e.sound !== 'running') { log(`  NOTE ${u.name}: the sound output is ${e.sound} here, so the louder chain can't play`); return; }
  if (!e.chain || (e.via === 'server' && e.toDestination) || (e.via === 'direct' && !e.theirElementMuted)) problems.push(`${u.name}: a phone should hear the call through the louder chain (${JSON.stringify(e)})`);
  else if (e.in !== undefined && e.in <= -90) problems.push(`${u.name}: the call's sound doesn't reach the louder chain (${e.in} dB going in)`);
  else if (e.in > -50 && !(e.out - e.in >= 1.5)) problems.push(`${u.name}: the louder chain doesn't make the call louder (${e.in} → ${e.out} dB)`);
}

// A calls B with a direct connection allowed. On a phone, the other's voice
// plays through the louder chain, so the browser has to hand the direct
// connection's sound to it (Web Audio).
async function callDirect(A, B) {
  const { idA, idB } = await befriend(A, B);
  await directSoon(A, idB, B, idA);
  const routes = [await route(A, idB), await route(B, idA)];
  if (routes.some(r => r !== 'direct')) { log(`  NOTE no direct connection here (${routes.join(', ')}), so nothing to check`); return; }
  await A.page.click(`#dock .f[data-open="${idB}"]`);
  await B.page.click(`#dock .f[data-open="${idA}"]`);
  await A.page.click('#top [data-act="call"]');
  await B.page.waitForSelector('.callin', { timeout: 30000 });
  await B.page.click('.callin [data-x="yes"]');
  // Polled from here: waitForFunction doesn't wait for an async check (its Promise counts as true at once).
  const up = async (u, id) => { const t = Date.now(); while (Date.now() - t < 30000) { if (await u.page.evaluate(async id => (await import('./js/call.js')).streamOf(id) !== null, id)) return true; await u.page.waitForTimeout(500); } return false; };
  const ok = await Promise.all([up(A, idB), up(B, idA)]);
  if (!ok.every(Boolean)) {
    const shows = await B.page.evaluate(id => document.querySelector(`#stage [data-tile="${id}"] .name`)?.textContent || '', idA);
    log(`  NOTE the call didn't connect directly here (${B.name}'s tile for ${A.name} says "${shows}"), so nothing to check`);
    return;
  }
  log('the call is up, directly');
  await A.page.waitForTimeout(4000);
  const problems = [];
  for (const [u, id] of [[A, idB], [B, idA]]) {
    const e = await louder(u, id, 3000);
    log(`${u.name}'s louder chain: ${JSON.stringify(e)}`);
    chainProblems(u, e, problems);
  }
  await A.page.click('#stage [data-call="leave"]');
  await B.page.waitForFunction(() => document.querySelector('#stage').hidden, null, { timeout: 30000 });
  log('call ended on both sides');
  if (problems.length) throw new Error(problems.join('; '));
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
  // The Harmonie ringtone (version 13): eight seconds of the band, played into memory.
  const band = await B.page.evaluate(async () => {
    const ui = await import('./js/ui.js'), t = performance.now();
    try {
      const pcm = await Promise.race([ui.bandReady(), new Promise((_, no) => setTimeout(() => no(new Error('not ready after 15 s')), 15000))]);
      let sq = 0, pk = 0;
      for (const x of pcm.L) { sq += x * x; pk = Math.max(pk, Math.abs(x)); }
      return { seconds: +(pcm.L.length / pcm.sr).toFixed(2), rms: +Math.sqrt(sq / pcm.L.length).toFixed(3), peak: +pk.toFixed(3), waited: Math.round(performance.now() - t) };
    } catch (e) { return { error: String(e?.message || e) }; }
  });
  log(`  ${B.name}'s Harmonie ringtone: ${JSON.stringify(band)}`);
  if (band.error || !(band.seconds > 7.5) || !(band.rms > 0.02) || !(band.peak <= 1)) problems.push(`${B.name}'s Harmonie ringtone isn't right: ${JSON.stringify(band)}`);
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
  for (const [u, id] of [[A, idB], [B, idA]]) {
    const e = await louder(u, id, 3000);
    log(`${u.name}'s louder chain: ${JSON.stringify(e)}`);
    chainProblems(u, e, problems);
  }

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

/* ---------- waking a closed harmonie (v10) ---------- */

const RELAY = process.env.RELAY_URL || 'https://harmonie-push.pinkbingojam.workers.dev/';
const ORIGIN = new URL(LIVE).origin;
let relayStale = false; // the relay still lets in another address than harmonie's
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms, what) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(300)) if (await fn()) return;
  throw new Error(`${what}: nothing within ${ms / 1000} s`);
}

// The push relay on Cloudflare: it answers, takes requests from harmonie's
// pages only, sends to the browsers' push services only, and passes on what
// they answer.
async function relayCheck() {
  const ask = async (what, init = {}) => {
    const r = await fetch(RELAY, { ...init, headers: { Origin: ORIGIN, ...init.headers } });
    const text = (await r.text()).slice(0, 200).replace(/\s+/g, ' ').trim();
    const allow = r.headers.get('access-control-allow-origin');
    log(`${what}: ${r.status}${text ? ` "${text}"` : ''}${allow ? `, allows ${allow === ORIGIN ? allow : 'another address'}` : ''}`);
    return { status: r.status, text, allow, headers: r.headers.get('access-control-allow-headers') || '' };
  };
  const ready = await ask('GET');
  if (ready.status !== 200 || !/ready/.test(ready.text)) throw new Error('the relay isn’t ready');
  const pre = await ask('what a browser asks before sending (CORS preflight)', { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-push-to,x-push-auth,x-push-ttl,x-push-urgency,x-push-topic' } });
  if (pre.status === 204 && pre.allow && pre.allow !== ORIGIN) {
    relayStale = true;
    throw new Error(`the relay still only lets harmonie’s previous address send, not ${ORIGIN}: deploy push-relay/worker.js on Cloudflare again`);
  }
  if (pre.status !== 204 || pre.allow !== ORIGIN || !/X-Push-Topic/i.test(pre.headers)) throw new Error('the relay doesn’t let harmonie’s pages send');
  const other = await ask('a request from another site', { method: 'POST', headers: { Origin: 'https://example.com', 'X-Push-To': 'https://fcm.googleapis.com/fcm/send/x' } });
  if (other.status !== 403) throw new Error('the relay takes requests from other sites');
  const away = await ask('a request to send somewhere that isn’t a push service', { method: 'POST', headers: { 'X-Push-To': 'https://example.com/inbox', 'X-Push-Auth': 'vapid t=a.b.c, k=d' } });
  if (away.status !== 400) throw new Error('the relay sends to places that aren’t push services');
  // Signed as harmonie signs (RFC 8292), for an address Google's push service
  // doesn't have: its own answer should come back.
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  const k = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url');
  const part = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: 'https://fcm.googleapis.com', exp: Math.floor(Date.now() / 1000) + 3600, sub: LIVE })}`;
  const sig = crypto.sign('sha256', Buffer.from(jwt), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const fcm = await ask('a signed request for an address Google’s push service doesn’t have', { method: 'POST', headers: { 'X-Push-To': 'https://fcm.googleapis.com/fcm/send/harmonie-live-check-no-such-address', 'X-Push-Auth': `vapid t=${jwt}.${sig}, k=${k}`, 'X-Push-TTL': '0' } });
  if (fcm.status === 502 || /^(X-Push|Only harmonie|Too big|Use POST)/.test(fcm.text)) throw new Error('no answer from Google’s push service came back through the relay');
}

// A browser with a profile of its own, as people have. (Playwright's usual
// browsers are like private windows, which Chrome gives no push.) Google
// Chrome if it's installed, with notifications allowed for harmonie.
async function ownBrowser(name, opts, { stay = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `harmonie-${name}-`));
  const o = { ...opts, headless: !process.env.DISPLAY, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns'] };
  let ctx = null, kind = '';
  for (const channel of ['chrome', 'chromium']) {
    try {
      ctx = await chromium.launchPersistentContext(dir, { ...o, channel });
      kind = channel === 'chrome' ? 'Google Chrome' : 'Chromium';
      break;
    } catch (e) { log(`${name}: can’t start ${channel}: ${e.message.split('\n')[0]}`); }
  }
  if (!ctx) throw new Error(`${name}: no browser`);
  await ctx.grantPermissions(['notifications', 'microphone', 'camera', 'clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await ctx.addInitScript(WATCH);
  await ctx.addInitScript(STAY);
  // A blank tab, so Chrome keeps running when harmonie is closed, as on a phone.
  const blank = ctx.pages()[0] || await ctx.newPage();
  const cdp = await ctx.newCDPSession(blank);
  await cdp.send('ServiceWorker.enable').catch(() => {});
  const u = { name, ctx, page: await ctx.newPage(), notes: [], stay, cdp };
  wire(u, u.page);
  const ver = await cdp.send('Browser.getVersion').then(v => v.product.replace(/^[^/]*\//, ''), () => '?');
  log(`${name}: ${kind} ${ver}, ${o.headless ? 'headless' : 'on a virtual screen'}`);
  return u;
}

// The notifications harmonie's service worker has up on u's device. (Chrome
// stops the worker when it's idle: then it's started first.)
async function shown(u) {
  for (let i = 0; i < 4; i++) {
    const w = u.ctx.serviceWorkers().filter(s => s.url().startsWith(LIVE)).at(-1);
    const list = w && await Promise.race([
      w.evaluate(async () => (await self.registration.getNotifications()).map(n => ({ title: n.title, body: n.body, tag: n.tag, actions: n.actions.map(a => a.title) }))),
      wait(3000).then(() => null),
    ]).catch(() => null);
    if (list) return list;
    await u.cdp.send('ServiceWorker.startWorker', { scopeURL: LIVE }).catch(() => {});
    await wait(1000);
  }
  return null;
}
// When a push arrived but showed nothing: what harmonie's service worker can do.
async function pushDiag(u) {
  const out = [];
  try {
    const p = await u.ctx.newPage();
    await p.goto('chrome://serviceworker-internals', { timeout: 10000 });
    await p.waitForTimeout(800);
    const text = await p.evaluate(() => document.body.innerText);
    const i = text.indexOf('Scope: ' + LIVE);
    out.push(`serviceworker-internals: ${i < 0 ? `nothing for ${LIVE}: ${text.slice(0, 600)}` : text.slice(i, i + 1500)}`.replace(/\s+/g, ' '));
    await p.close();
  } catch (e) { out.push(`serviceworker-internals: ${e.message.split('\n')[0]}`); }
  const w = u.ctx.serviceWorkers().filter(s => s.url().startsWith(LIVE)).at(-1);
  if (w) {
    out.push(await Promise.race([
      w.evaluate(async () => {
        const t = Date.now();
        await self.registration.showNotification('probe', { body: 'probe', tag: 'probe' });
        return `showNotification from the service worker: done in ${Date.now() - t} ms, showing: ${(await self.registration.getNotifications()).map(n => n.tag).join(', ') || 'nothing'}; permission ${Notification.permission}`;
      }),
      wait(15000).then(() => 'showNotification from the service worker: still waiting after 15 s'),
    ]).catch(e => `showNotification from the service worker failed: ${e.message.split('\n')[0]}`));
    out.push(await Promise.race([
      w.evaluate(() => new Promise(res => {
        const r = indexedDB.open('harmonie-push', 1);
        r.onsuccess = () => { res(`its database opens (version ${r.result.version}, stores ${[...r.result.objectStoreNames].join(', ')})`); r.result.close(); };
        r.onerror = () => res(`its database: ${r.error}`);
        r.onblocked = () => res('its database: blocked');
      })),
      wait(10000).then(() => 'its database: still opening after 10 s'),
    ]).catch(e => `its database: ${e.message.split('\n')[0]}`));
  } else out.push(`no service worker for ${LIVE}: ${u.ctx.serviceWorkers().map(s => s.url()).join(', ') || 'none'}`);
  try {
    const regs = [];
    u.cdp.on('ServiceWorker.workerRegistrationUpdated', e => regs.push(...e.registrations));
    await u.cdp.send('ServiceWorker.disable').catch(() => {});
    await u.cdp.send('ServiceWorker.enable');
    await wait(800);
    const reg = regs.filter(r => r.scopeURL === LIVE && !r.isDeleted).at(-1);
    if (!reg) out.push(`DevTools knows no registration for ${LIVE}: ${regs.map(r => r.scopeURL).join(', ') || 'none'}`);
    else {
      await u.cdp.send('ServiceWorker.deliverPushMessage', { origin: ORIGIN, registrationId: reg.registrationId, data: JSON.stringify({ h: 1, t: 'test', s: Date.now() }) });
      const list = [];
      for (const end = Date.now() + 15000; Date.now() < end && !list.some(n => n.tag === 'test'); await wait(500)) list.splice(0, list.length, ...((await shown(u)) || []));
      out.push(`a push delivered by DevTools (not through Google): ${list.some(n => n.tag === 'test') ? 'shown' : `not shown within 15 s (showing: ${list.map(n => n.tag).join(', ') || 'nothing'})`}`);
    }
  } catch (e) { out.push(`a push delivered by DevTools: ${e.message.split('\n')[0]}`); }
  return out;
}
async function waitShown(u, test, ms, what) {
  let list = null;
  for (const end = Date.now() + ms; Date.now() < end; await wait(400)) {
    list = await shown(u);
    const n = (list || []).find(test);
    if (n) return n;
  }
  throw new Error(`${u.name}: ${what} wasn’t shown within ${ms / 1000} s (shown: ${JSON.stringify(list)})`);
}
const showing = n => `"${n.title}: ${n.body}"${n.actions.length ? ` with ${n.actions.join(' and ')}` : ''}`;

// Chrome's own connection to Google's push service, from chrome://gcm-internals,
// which records its logs while it's open. Pushes wait at Google until it's up.
async function gcm(u) {
  try {
    if (!u.gcmPage || u.gcmPage.isClosed()) {
      u.gcmPage = await u.ctx.newPage();
      await u.gcmPage.goto('chrome://gcm-internals', { timeout: 10000 });
    } else await u.gcmPage.click('text=Refresh', { timeout: 3000 }).catch(() => u.gcmPage.reload());
    await u.gcmPage.waitForTimeout(300);
    const text = await u.gcmPage.evaluate(() => document.body.innerText);
    const get = k => ((new RegExp(k + '[ \\t]*([^\\n]*)').exec(text) || [])[1] || '').trim();
    const part = (from, to) => {
      const i = text.indexOf('\n' + from + '\n'), j = text.indexOf('\n' + to + '\n', i + 1);
      return i < 0 ? '' : text.slice(i + from.length + 2, j < 0 ? undefined : j).split('\n').slice(1).join(' | ').replace(/\t/g, ' ');
    };
    return {
      connection: get('Connection State') || 'none', client: get('GCM Client State') || '?', checkin: get('Last Checkin') || 'none',
      connLog: part('Connection Log', 'Registration Log'), received: part('Receive Message Log', 'Message Decryption Failure Log'), failed: part('Message Decryption Failure Log', 'Send Message Log'),
      reg: part('Registration Log', 'Receive Message Log'), apps: get('Registered App Ids'),
    };
  } catch (e) { return { error: e.message.split('\n')[0] }; }
}
const gcmSays = g => g.error ? `can't tell (${g.error})` : `connection ${g.connection}, client ${g.client}, last checkin ${g.checkin}`;
const gcmLogs = g => g.error ? '' : `; connection log: ${g.connLog || 'empty'}; received: ${g.received || 'nothing'}${g.failed ? `; couldn't decrypt: ${g.failed}` : ''}`;

// What u's harmonie asked the relay, and what it answered.
function watchRelay(u) {
  u.relayed = [];
  u.relayedAt = [];
  u.page.on('response', r => {
    if (r.url().startsWith(RELAY) && r.request().method() === 'POST') { u.relayed.push(r.status()); u.relayedAt.push(Date.now()); }
  });
}
// The relay's answers since the i-th, with how long after t each came.
const answers = (u, i, t) => u.relayed.slice(i).map((s, j) => `${s} at ${((u.relayedAt[i + j] - t) / 1000).toFixed(1)} s`).join(', ') || 'none';
// The n-th push from u that went through. A friend's address that is brand new
// can be refused at first (Google: 410 for some seconds): harmonie tries again.
async function relayed(u, n, what, t = Date.now()) {
  const i = u.seen || 0; // since the last look
  const ok = () => u.relayed.filter(s => s === 201).length;
  await until(() => ok() >= n, 45000, `${u.name}'s push for ${what}`).catch(() => {
    throw new Error(`${u.name}'s push for ${what}: the relay answered ${answers(u, i, t)}`);
  });
  u.seen = u.relayed.length;
  if (u.relayed.slice(i).some(s => s !== 201)) log(`${u.name}'s push for ${what}: the relay answered ${answers(u, i, t)}`);
}

async function settingsTab(u, tab) {
  await u.page.evaluate(() => document.querySelector('#dock .self')?.click());
  await u.page.waitForSelector('.menu, .sheet.settings', { timeout: 5000 });
  if (await u.page.$('.menu')) await u.page.click('.menu :text("All settings")');
  await u.page.click(`.sheet.settings [data-tab="${tab}"]`);
}
// Signing in on a new device (version 11): A's harmonie shows a code, the new
// device types it, A says yes, and the account travels through the real
// introduction server. A's laptop signs out, and A's friend reaches the new device.
async function signInMove(A, B, N, big = 0) {
  const { idB } = await befriend(A, B);
  await say(B, A, `Hello ${A.name}`);
  // A big account (photos): more pieces than the server lets through at once.
  if (big) {
    await A.page.evaluate(async size => {
      const { db } = await import('./js/store.js');
      const b = new Uint8Array(size);
      for (let i = 0; i < size; i += 65536) crypto.getRandomValues(b.subarray(i, i + 65536));
      await db.put('files', { id: 'live-check-big', blob: new Blob([b], { type: 'image/jpeg' }), name: 'live-check.jpg', type: 'image/jpeg' });
    }, big);
    log(`${A.name}'s account now has a ${(big / 1e6).toFixed(1)} MB file`);
  }
  await settingsTab(A, 'privacy');
  await A.page.click('.sheet.settings [data-x="move"]');
  await movePassword(A);
  await A.page.waitForSelector('.sheet.move #mvStep:has-text("Waiting for your new device")', { timeout: 30000 });
  const code = (await A.page.textContent('.sheet.move #mvCode')).trim();
  await N.page.goto(START, { waitUntil: 'domcontentloaded' });
  await N.page.click('#helloSignIn', { timeout: 30000 });
  await N.page.fill('#siCode', code);
  await N.page.fill('#siPw', pwOf(N));
  await N.page.fill('#siPw2', pwOf(N));
  const t = Date.now();
  await N.page.click('#siGo');
  await A.page.click('.sheet.move [data-x="mvyes"]', { timeout: 40000 });
  log(`${A.name} was asked ${since(t)} after the code was typed`);
  const said = new Set();
  const watch = setInterval(() => N.page.textContent('#siStep').then(x => x && said.add(x.replace(/\d+%/, 'N%')), () => {}), 400);
  await N.page.waitForSelector('#shell:not([hidden])', { timeout: big ? 240000 : 60000 }).finally(() => clearInterval(watch));
  log(`the account reached the new device ${since(t)} after the code was typed; it said: ${[...said].join(' | ')}`);
  if (big) {
    const size = await N.page.evaluate(async () => (await (await import('./js/store.js')).db.get('files', 'live-check-big'))?.blob?.size);
    if (size !== big) throw new Error(`the big file arrived with ${size} bytes, not ${big}`);
    if (![...said].some(x => /through the server/.test(x))) throw new Error('the new device never said it came through the server');
  }
  await A.page.waitForSelector('#hello .lede:has-text("moved to your other device")', { timeout: 30000 });
  log(`${A.name}'s laptop signed out`);
  await friends(N, idB);
  await N.page.click(`#dock .f[data-open="${idB}"]`);
  await N.page.waitForFunction(x => (document.querySelector('#feed')?.textContent || '').includes(x), `Hello ${A.name}`, { timeout: 10000 });
  await say(N, B, `Hello ${B.name}, from my new device`);
}

// Text that doesn't fit its box (as layout-audit.js finds it): spilling out of
// a button, cut off without "…", or off the side of the screen.
function overflowing() {
  const out = [], W = innerWidth;
  const shown = el => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false; }
    return true;
  };
  const scrolls = el => { for (let e = el.parentElement; e; e = e.parentElement) { const cs = getComputedStyle(e); if (/(auto|scroll)/.test(cs.overflowX) && e.scrollWidth > e.clientWidth + 1) return true; } return false; };
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg, script, style, template')) continue;
    const own = [...el.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim());
    if (!own.length || !shown(el)) continue;
    const cs = getComputedStyle(el), r = el.getBoundingClientRect(), rg = document.createRange();
    rg.setStartBefore(own[0]);
    rg.setEndAfter(own[own.length - 1]);
    const t = rg.getBoundingClientRect(), what = (el.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50);
    if (cs.overflowX === 'visible' && (t.right > r.right + 1 || t.left < r.left - 1)) out.push(`"${what}" spills out of its box (${Math.round(t.width)} px in ${Math.round(r.width)})`);
    else if (cs.overflowX !== 'visible' && !/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 1 && !(cs.textOverflow === 'ellipsis' && !el.closest('button, .btn'))) out.push(`"${what}" is cut off`);
    if ((t.right > W + 1 || t.left < -1) && !scrolls(el) && cs.textOverflow !== 'ellipsis') out.push(`"${what}" goes off the screen`);
  }
  return out;
}
async function fits(u, screen, problems) {
  await u.page.waitForTimeout(400); // sheets slide in
  for (const p of await u.page.evaluate(overflowing)) problems.push(`${screen}: ${p}`);
}
async function iphoneScreens(browser, name, device) {
  const problems = [];
  const ctx = await browser.newContext({ ...device });
  // Safari on an iPhone has no notifications outside the Home Screen.
  await ctx.addInitScript(() => { try { delete window.Notification; } catch {} });
  const u = { name, ctx, page: await ctx.newPage(), notes: [] };
  wire(u, u.page);
  try {
    await screensOf(u, problems);
  } finally {
    await shot(u, 'iphone-screens');
    await ctx.close().catch(() => {});
  }
  log(`${name}: ${problems.length ? problems.length + ' problems' : 'all text fits'}`);
  for (const p of problems) log(`  ${p}`);
  if (problems.length) throw new Error(`text that doesn't fit, or a wrong screen, on ${name}'s ${device.viewport.width} px screen: ${problems[0]}`);
}
async function screensOf(u, problems) {
  await u.page.goto(START, { waitUntil: 'domcontentloaded' });
  await u.page.waitForSelector('#welcome .gate', { state: 'visible', timeout: 30000 });
  const gate = (await u.page.textContent('#welcome .gate')).replace(/\s+/g, ' ');
  if (!/First, add harmonie to your Home Screen/.test(gate)) problems.push(`the first screen says: ${gate.slice(0, 120)}`);
  await fits(u, 'Home Screen first', problems);
  await u.page.click('#welcome .gate [data-g="here"]');
  await fits(u, 'welcome', problems);
  await u.page.click('#helloSignIn');
  await fits(u, 'sign in', problems);
  await u.page.click('#siBack');
  await onboard(u, START);
  await fits(u, 'home', problems);
  for (const tab of ['profile', 'av', 'look', 'privacy']) { await settingsTab(u, tab); await fits(u, `settings › ${tab}`, problems); }
  await u.page.click('#pane-privacy [data-x="move"]');
  if (await u.page.waitForSelector('#mvPw', { timeout: 8000 }).catch(() => null)) await fits(u, 'move: your password', problems);
  await movePassword(u);
  await u.page.waitForSelector('.sheet.move #mvCode');
  await fits(u, 'move to another device', problems);
  await u.page.keyboard.press('Escape');
  await u.page.waitForTimeout(400);
  // Since version 15: the big button, held, splits into three.
  await homeOf(u);
  const b = await bigButton(u);
  await u.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await u.page.mouse.down();
  if (await u.page.waitForSelector('.fan.open .fan-i.posts', { timeout: 5000 }).catch(() => null)) {
    await fits(u, 'the big button, held', problems);
    const off = await u.page.$$eval('.fan-i', l => l.filter(e => { const r = e.getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight; }).map(e => e.textContent.trim()));
    if (off.length) problems.push(`the big button, held: ${off.join(', ')} off the screen`);
    const t = await u.page.locator('.fan-i.posts .fan-c').boundingBox();
    await u.page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 6 });
    await u.page.mouse.up();
    if (await u.page.waitForSelector('#posts:not([hidden])', { timeout: 5000 }).catch(() => null)) await fits(u, 'Posts, before any', problems);
    else problems.push('letting go on Posts doesn’t open Posts');
  } else {
    await u.page.mouse.up();
    problems.push('holding the big button doesn’t split it into three');
  }
  await homeOf(u);
  await u.page.click('#home .hver [data-act="news"]');
  await u.page.waitForSelector('.sheet.newsheet');
  await fits(u, 'what’s new', problems);
  await u.page.keyboard.press('Escape');
  await u.page.waitForTimeout(400);
  if (await u.page.evaluate(() => 'Notification' in window)) { log(`${u.name}: this WebKit keeps notifications, so the Home Screen nudge isn't shown`); return; }
  await u.page.click('.nudge [data-act="homescreen"]', { timeout: 10000 }).catch(() => problems.push('no "Show me how" for the Home Screen on the home screen'));
  if (await u.page.$('.sheet.homescreen')) await fits(u, 'the Home Screen guide', problems);
}

// The connection check, as people run it: its lines, and the report it copies.
async function connCheck(u) {
  await settingsTab(u, 'privacy');
  await u.page.click('.sheet.settings #connBox summary');
  await u.page.click('.sheet.settings [data-x="check"]');
  await u.page.waitForFunction(() => !document.querySelector('.sheet.conncheck li.wait'), null, { timeout: 60000 });
  const lines = await u.page.$$eval('.sheet.conncheck li', l => l.map(li => `${li.className}: ${li.innerText.replace(/\s+/g, ' ').trim()}`));
  await u.page.click('.sheet.conncheck [data-x="copy"]');
  await u.page.waitForSelector('.toast:has-text("Report copied")', { timeout: 5000 }).catch(() => {});
  const report = await u.page.evaluate(() => navigator.clipboard.readText()).catch(e => `(no report: ${e.message.split('\n')[0]})`);
  await u.page.keyboard.press('Escape');
  return { lines, report };
}

// Friends. Omar turns notifications on, tries Send a test, and closes harmonie.
// Nina writes, then calls and hangs up: Omar's Chrome gets each from Google's
// push service through the relay, and shows it. Nina closes harmonie too, and
// when Omar opens his, the message and the missed call are in the chat.
async function wakeByPush(A, B) {
  watchRelay(A);
  watchRelay(B);
  const { idA, idB } = await befriend(A, B);
  const dm = 'd:' + [idA, idB].sort().join('~');

  // Omar's Chrome gets a push address from Google.
  await gcm(B); // its logs start now
  await B.page.bringToFront();
  await B.page.click('#top [data-home]:visible', { timeout: 3000 }).catch(() => {});
  await B.page.click('.nudge [data-act="notifyon"]');
  let t = Date.now(), host = null;
  while (!host && Date.now() - t < 130000) { // harmonie waits a minute, then looks again 30 s later
    host = await B.page.evaluate(async () => {
      const s = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      return s ? new URL(s.endpoint).host : null;
    }).catch(() => null);
    if (!host) await wait(500);
  }
  const said = (await toasts(B)).join(' / ');
  if (!host) throw new Error(`${B.name}: no push address after 130 s${said ? ` (${said})` : ''}; Chrome: ${gcmSays(await gcm(B))}`);
  log(`${B.name}: notifications on, push address from ${host} after ${since(t)}${said ? ` (${said})` : ''}`);

  // His Chrome connects to Google's push service.
  t = Date.now();
  let g = await gcm(B);
  while (!g.error && g.connection !== 'CONNECTED' && Date.now() - t < 120000) { await wait(1000); g = await gcm(B); }
  log(`${B.name}'s Chrome and Google's push service: ${gcmSays(g)}, after ${since(t)}`);

  // Send a test, from Settings: from his page, through the relay and Google, to his Chrome.
  await settingsTab(B, 'av');
  await B.page.waitForSelector('#pushNote [data-x="pushtest"]', { timeout: 15000 });
  // Google refuses a brand-new address (410) for its first seconds: harmonie
  // says so, and tries again for about half a minute.
  const r0 = B.relayed.length, heard = new Set();
  t = Date.now();
  await B.page.click('#pushNote [data-x="pushtest"]');
  let failed = '';
  await until(async () => {
    for (const x of await toasts(B).catch(() => [])) heard.add(x);
    failed = [...heard].find(x => /didn’t go through/.test(x)) || '';
    return failed || B.relayed.slice(r0).includes(201);
  }, 60000, `${B.name}'s Send a test`).catch(e => { failed = e.message; });
  const early = B.relayed.slice(r0).filter(s => s !== 201).length;
  log(`${B.name}: Send a test: the relay answered ${answers(B, r0, t)}; harmonie said: ${[...heard].join(' / ') || 'nothing'}`);
  if (early && !failed && ![...heard].some(x => /still setting up this device/.test(x))) throw new Error(`${B.name}: refused at first, and harmonie didn't say it was trying again`);
  if (failed) {
    const sub = await B.page.evaluate(async () => {
      const s = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      if (!s) return 'none';
      const u = new URL(s.endpoint), tok = u.pathname.split('/').pop();
      const kept = (await (await import('./js/store.js')).db.get('kv', 'push').catch(() => null))?.sub?.e;
      return `${u.host}${u.pathname.slice(0, -tok.length)}… (${tok.length} characters, starts ${tok.slice(0, 6)}), ${s.expirationTime ? 'with an expiry' : 'with no expiry'}, ${kept === s.endpoint ? 'the one harmonie keeps' : kept ? 'NOT the one harmonie keeps' : 'harmonie keeps none'}`;
    }).catch(e => `can't tell: ${e.message.split('\n')[0]}`);
    const g = await gcm(B);
    log(`${B.name}: push address ${sub}; Chrome: ${gcmSays(g)}; registered apps: ${g.apps || 'none'}; registration log: ${g.reg || 'empty'}`);
    throw new Error(`${B.name}'s Send a test didn't go through (${failed}); the relay answered ${answers(B, r0, t)}`);
  }
  const nt = await waitShown(B, n => n.tag === 'test', 90000, 'the test notification').catch(async e => {
    const g = await gcm(B);
    for (const l of await pushDiag(B)) log(`  ${B.name}: ${l}`);
    throw new Error(`${e.message}; Chrome: ${gcmSays(g)}${gcmLogs(g)}`);
  });
  await B.page.bringToFront();
  log(`${B.name}: Send a test came back as ${showing(nt)} after ${since(t)}`);
  await B.page.keyboard.press('Escape');

  const cb = await connCheck(B);
  log(`${B.name}'s connection check:\n      ${cb.lines.join('\n      ')}`);
  if (!cb.lines.some(l => /^ok: Notifications when harmonie is closed: on\./.test(l))) throw new Error(`${B.name}'s connection check doesn't say notifications when closed are on`);
  const ca = await connCheck(A);
  const about = ca.report.split('\n').find(l => l.includes(`…${idB.slice(-5)} `)) || '';
  log(`${A.name}'s report on ${B.name}: ${about || ca.report}`);
  if (!/can wake them/.test(about)) throw new Error(`${A.name} can't wake ${B.name}`);

  // Omar closes harmonie.
  await wait(400);
  await B.page.close();
  t = Date.now();
  const gone = await A.page.waitForSelector(`#dock .f[data-open="${idB}"]:not(.on)`, { timeout: 30000 }).then(() => true, () => false);
  log(`${B.name} closed harmonie; ${A.name} sees him ${gone ? `offline after ${since(t)}` : 'online still, after 30 s'}`);

  // Nina writes.
  await A.page.click(`#dock .f[data-open="${idB}"]`);
  const text = `Are you there, ${B.name}? (sent while your harmonie was closed)`;
  t = Date.now();
  await A.page.fill('#text', text);
  await A.page.click('#sendBtn');
  await relayed(A, 1, 'the message', t);
  const nm = await waitShown(B, n => n.tag === dm && n.body.includes('Are you there'), 60000, 'the message');
  log(`${A.name} → ${B.name}: ${showing(nm)}, ${since(t)} after it was sent`);
  if (nm.title !== A.name) throw new Error(`the notification is titled "${nm.title}"`);

  // Nina calls, and hangs up after it has rung on his device.
  t = Date.now();
  await A.page.click('#top [data-act="call"]');
  await relayed(A, 2, 'the call', t);
  const nc = await waitShown(B, n => n.tag === 'call:' + dm, 60000, 'the call');
  log(`${A.name} calls ${B.name}: ${showing(nc)}, ${since(t)} after the call began`);
  if (!/Incoming voice call/.test(nc.body) || nc.actions.length !== 2) throw new Error(`the call notification: ${showing(nc)}`);
  await wait(2000);
  t = Date.now();
  await A.page.click('#stage [data-call="leave"]');
  await relayed(A, 3, 'the missed call', t);
  const nx = await waitShown(B, n => n.tag === dm && /Missed voice call/.test(n.body), 60000, 'the missed call');
  const left = (await shown(B) || []).filter(n => n.tag === 'call:' + dm).length;
  log(`${A.name} hung up: ${B.name}'s Chrome shows ${showing(nx)} ${since(t)} later${left ? `, and the call still (${left})` : ', and the call is gone'}`);
  if (left) throw new Error('the call notification stayed');

  // Nina closes harmonie; Omar opens his: it's all there.
  await wait(400);
  await A.page.close();
  B.page = await B.ctx.newPage();
  wire(B, B.page);
  await B.page.goto(LIVE, { waitUntil: 'domcontentloaded' });
  await B.page.waitForSelector('#auth:not([hidden])', { timeout: 30000 });
  await B.page.fill('#authPw', pwOf(B));
  await B.page.click('#authGo');
  await B.page.waitForSelector('#shell:not([hidden])', { timeout: 30000 });
  await traceStatus(B.page);
  await B.page.click(`#dock .f[data-open="${idA}"]`);
  t = Date.now();
  await B.page.waitForFunction(() => /Are you there/.test(document.querySelector('#feed')?.textContent || '') && /Missed voice call from/.test(document.querySelector('#feed')?.textContent || ''), null, { timeout: 30000 });
  log(`${B.name} opened harmonie with ${A.name} gone: the message and the missed call are in the chat`);
  await shot(B, 'after-push');
}

(async () => {
  // The version this branch was merged with: wait (a few minutes at most) for
  // GitHub Pages to serve it, so a slow deploy doesn't check the previous one.
  const verOf = html => (/harmonie-version" content="(\d+)"/.exec(html) || [])[1];
  const mine = f => process.env.LIVE_URL ? null : fs.readFileSync(path.join(__dirname, '../..', f), 'utf8');
  const want = process.env.LIVE_URL ? null : verOf(mine('index.html'));
  // A fix can come without a new version number: the app itself must match too,
  // as a browser gets it (every script, and the styles).
  const appFiles = process.env.LIVE_URL ? [] : ['app.css', ...fs.readdirSync(path.join(__dirname, '../../js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f)];
  const wantApp = !!appFiles.length;
  let res, html, sameApp, older = [];
  for (const t = Date.now(); ;) {
    res = await fetch(LIVE + 'index.html?' + Date.now(), { cache: 'no-store' });
    html = await res.text();
    older = [];
    for (const f of appFiles) {
      const same = await fetch(LIVE + f + '?' + Date.now(), { cache: 'no-store' }).then(r => r.text()).then(x => x === mine(f), () => false);
      if (!same) older.push(f);
    }
    sameApp = !older.length;
    if ((!want || verOf(html) === want) && sameApp || Date.now() - t > 300000) break;
    log(verOf(html) !== want ? `the live site still has version ${verOf(html)}; waiting for ${want}` : `the live site still has an older ${older.join(', ')}; waiting for this branch’s`);
    await new Promise(r => setTimeout(r, 15000));
  }
  log(`live site: HTTP ${res.status}, harmonie version ${verOf(html)}${wantApp ? sameApp ? `, the same ${appFiles.length} app files as this branch` : `, NOT the same ${older.join(', ')} as this branch` : ''}`);
  if (want && verOf(html) !== want) throw new Error(`the live site has version ${verOf(html)}, not ${want}`);
  if (!sameApp) throw new Error(`the live site’s ${older.join(', ')} isn’t this branch’s after 5 minutes`);

  const results = [];
  const chrome = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${testVoice()}`, '--disable-features=WebRtcHideLocalIpsWithMdns'] });
  // ONLY=<part of a title> runs just the matching checks (to try one out).
  const skip = title => process.env.ONLY && !title.includes(process.env.ONLY);
  async function run(title, make, fn) {
    if (skip(title)) return;
    log(`=== ${title}`);
    let users;
    try { users = await make(); } catch (e) {
      results.push(`FAIL ${title}: ${e.message.split('\n')[0]}`);
      log(`FAILED: ${e.message.split('\n')[0]}`);
      return;
    }
    const t = Date.now();
    try {
      await fn(...users);
      results.push(`PASS ${title} (${since(t)})`);
    } catch (e) {
      results.push(`FAIL ${title}: ${e.message.split('\n')[0]}`);
      log(`FAILED: ${e.message.split('\n')[0]}`);
    }
    for (const u of users) if (!u.page.isClosed()) await state(u); else for (const n of u.notes.slice(-40)) log(`  ${u.name}: ${n}`);
    for (const u of users) await u.ctx.close().catch(() => {});
  }
  async function step(title, fn) {
    if (skip(title)) return;
    log(`=== ${title}`);
    const t = Date.now();
    try {
      await fn();
      results.push(`PASS ${title} (${since(t)})`);
    } catch (e) {
      results.push(`FAIL ${title}: ${e.message.split('\n')[0]}`);
      log(`FAILED: ${e.message.split('\n')[0]}`);
    }
  }

  const desk = { viewport: { width: 1280, height: 820 } };
  const phone = { ...devices['iPhone 13'] };
  delete phone.defaultBrowserType;
  const android = { ...devices['Pixel 7'] };
  delete android.defaultBrowserType;

  const pushOnly = process.env.PUSH_ONLY === 'true';
  await step('the push relay on Cloudflare', relayCheck);
  if (relayStale && !process.env.ONLY) results.push('SKIP waking a closed harmonie by push: the relay doesn’t let this address send yet (see above)');
  else {
    await run('waking a closed harmonie by push (Chrome, Google’s push service, the relay)',
      async () => [await ownBrowser('Nina', desk), await ownBrowser('Omar', android, { stay: false })], wakeByPush);
  }
  if (!pushOnly) {
  await run('invite link, no direct connection possible (two phones on mobile data)',
    async () => [await user(chrome, 'Mila', desk), await user(chrome, 'Theo', phone)], (a, b) => inviteLink(a, b, 'relay'));
  await run('posts: a photo post to a friend and a friend of a friend, likes and comments back, no direct connection possible',
    async () => [await user(chrome, 'Zoe', android), await user(chrome, 'Ari', phone), await user(chrome, 'Bea', desk)], postsCheck);
  await run('camera: a photo with a filter and a short video from an Android phone to a computer, phone or computer, a birthday effect back, no direct connection possible',
    async () => [await user(chrome, 'Oli', android), await user(chrome, 'Pam', desk)], cameraCheck);
  await run('crossed friend requests, no direct connection possible',
    async () => [await user(chrome, 'Ana', android), await user(chrome, 'Ben', phone)], crossedRequests);
  await run('call with no direct connection possible (two computers)',
    async () => [await user(chrome, 'Ivy', desk), await user(chrome, 'Jon', desk)], callThroughServer);
  await run('signing in on a new device with a code, no direct connection possible, 2.5 MB account (phones on mobile data)',
    async () => [await user(chrome, 'Uma', desk), await user(chrome, 'Vic', phone), await user(chrome, 'Uma (new phone)', android)], (a, b, n) => signInMove(a, b, n, 2500000));
  await run('signing in on a new device with a code (direct connection allowed)',
    async () => [await user(chrome, 'Rae', desk, { block: false }), await user(chrome, 'Sol', phone, { block: false }), await user(chrome, 'Rae (new phone)', android, { block: false })], signInMove);
  await run('invite link, direct connection allowed',
    async () => [await user(chrome, 'Eve', desk, { block: false }), await user(chrome, 'Finn', phone, { block: false })], (a, b) => inviteLink(a, b, 'direct'));
  await run('call between a computer and an Android phone, direct connection allowed: the louder sound',
    async () => [await user(chrome, 'Pia', desk, { block: false }), await user(chrome, 'Quin', android, { block: false })], callDirect);

  // Safari's engine, as on an iPhone.
  let wk = null;
  try { wk = await webkit.launch(); } catch (e) { results.push(`SKIP WebKit: ${e.message.split('\n')[0]}`); }
  if (wk) {
    await run('invite link, iPhone engine (WebKit) and a computer, no direct connection possible',
      async () => [await user(chrome, 'Gus', desk), await user(wk, 'Hana', { ...devices['iPhone 13'] })], (a, b) => inviteLink(a, b, 'relay'));
    await run('posts: a photo post from the iPhone engine (WebKit) to a computer, no direct connection possible',
      async () => [await user(wk, 'Ida', { ...devices['iPhone 13'] }), await user(chrome, 'Jay', desk)], (a, b) => postsCheck(a, b, null));
    await run('camera: a photo with a filter and a short video from the iPhone engine (WebKit) to a computer, a birthday effect back, no direct connection possible',
      async () => [await user(wk, 'Rex', { ...devices['iPhone 13'] }, { grant: true }), await user(chrome, 'Sia', desk)], cameraCheck);
    await run('call between a computer and the iPhone engine (WebKit), no direct connection possible',
      async () => [await user(chrome, 'Kai', desk), await user(wk, 'Lou', { ...devices['iPhone 13'] }, { grant: true })], callThroughServer);
    await run('call between a computer and the iPhone engine (WebKit), direct connection allowed: the louder sound',
      async () => [await user(chrome, 'Mae', desk, { block: false }), await user(wk, 'Ned', { ...devices['iPhone 13'] }, { block: false, grant: true })], callDirect);
    for (const [who, dev] of [['Wes', 'iPhone SE'], ['Xan', 'iPhone 13']]) {
      await step(`text fits its boxes on an iPhone (WebKit, ${devices[dev].viewport.width} px)`, () => iphoneScreens(wk, who, { ...devices[dev] }));
    }
    await wk.close();
  }
  } // !pushOnly
  await chrome.close();

  log('=== results');
  for (const r of results) log(r);
  process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { log('CRASHED:', e.stack); process.exit(2); });
