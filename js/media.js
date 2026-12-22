// Calls through the server. When two devices can't reach each other directly,
// a call's sound and picture go the way messages then go: through the
// introduction server, sealed end to end (net.js seals them). The public server
// passes on about ten messages a second per connection, so a packet goes out
// every 200 ms or so with everything since the one before:
//  - sound at 16 kHz, mono: Opus where both browsers have it (WebCodecs), else
//    IMA ADPCM, 4 bits a sample, which any browser can decode;
//  - while the camera is on, a small JPEG picture, about five a second.
// Late sound is no use, so nothing waits: what can't go now is dropped, and the
// other side plays what comes after a short buffer.

import { audioCtx } from './ui.js';
import { join } from './relay.js';

export const RATE = 16000;
const OPUS = { codec: 'opus', sampleRate: RATE, numberOfChannels: 1 };
const FRAME = RATE / 50; // Opus frames of 20 ms

// Whether this browser can encode and decode Opus. Some say they can and then
// put out nothing, so both are tried once for real; and if either fails later
// in a call, this browser stops using it (the other side then sends ADPCM).
const broken = { enc: false, dec: false };
let opusCan = null;
export async function opus() {
  const can = await (opusCan ||= tryOpus());
  return { enc: can.enc && !broken.enc, dec: can.dec && !broken.dec };
}
async function tryOpus() {
  const said = async (C, c) => { try { return !!C && !!(await C.isConfigSupported(c))?.supported; } catch { return false; } };
  const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(false), ms))]);
  const [enc, dec] = await Promise.all([said(window.AudioEncoder, { ...OPUS, bitrate: 24000 }), said(window.AudioDecoder, OPUS)]);
  const [encodes, decodes] = await Promise.all([enc && within(tryEncode(), 3000), dec && within(tryDecode(), 3000)]);
  return { enc: !!encodes, dec: !!decodes };
}
// 20 ms of a tone, as Chrome's Opus encoder makes it (16 kHz, mono).
const TEST_PACKET = 'SJwbn3Wc/ElKL8YCmrVKhsJrVYlmRnG9SW5ZWXKiJ/B9CY0KvFi0svFRbXmkUEo5PEPTHhTHyA==';
async function tryDecode() {
  let n = 0, d = null;
  try {
    d = new AudioDecoder({ output: ad => { try { const f = firstChannel(ad); if (f.length && f.every(Number.isFinite)) n++; } catch {} ad.close(); }, error: () => {} });
    d.configure(OPUS);
    d.decode(new EncodedAudioChunk({ type: 'key', timestamp: 0, data: Uint8Array.from(atob(TEST_PACKET), c => c.charCodeAt(0)) }));
    await d.flush();
    return n > 0;
  } catch { return false; } finally { try { d?.close(); } catch {} }
}
async function tryEncode() {
  let n = 0, e = null;
  try {
    e = new AudioEncoder({ output: ch => { if (ch.byteLength > 0) n++; }, error: () => {} });
    e.configure({ ...OPUS, bitrate: 24000 });
    for (let k = 0; k < 3; k++) {
      const f = new Float32Array(FRAME);
      for (let i = 0; i < FRAME; i++) f[i] = 0.2 * Math.sin((k * FRAME + i) / 6);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: FRAME, numberOfChannels: 1, timestamp: k * 20000, data: f });
      e.encode(ad);
      ad.close();
    }
    await e.flush();
    return n > 0;
  } catch { return false; } finally { try { e?.close(); } catch {} }
}

/* ---------- sound as numbers ---------- */

// Samples waiting to be sent.
class Pcm {
  constructor() { this.a = new Float32Array(RATE); this.n = 0; }
  add(v) {
    if (this.n === this.a.length) { const b = new Float32Array(this.a.length * 2); b.set(this.a); this.a = b; }
    this.a[this.n++] = v;
  }
  take(k = this.n) {
    const out = this.a.slice(0, k);
    this.a.copyWithin(0, k, this.n);
    this.n -= k;
    return out;
  }
  clear() { this.n = 0; }
}

// From the device's rate down to 16 kHz: each new sample is the average of the
// ones it stands for, which also keeps out what 16 kHz can't carry.
class Down {
  constructor(from) { this.r = from / RATE; this.pos = 0; this.acc = 0; this.n = 0; this.last = 0; }
  run(x, out) {
    for (let i = 0; i < x.length; i++) {
      this.acc += x[i];
      this.n++;
      this.pos++;
      while (this.pos >= this.r) {
        this.pos -= this.r;
        if (this.n) { this.last = this.acc / this.n; this.acc = 0; this.n = 0; }
        out.add(this.last);
      }
    }
  }
}

// To the playing device's rate, in a straight line between samples.
function resample(x, from, to) {
  const n = Math.max(1, Math.round(x.length * to / from)), y = new Float32Array(n), r = from / to, end = x.length - 1;
  for (let i = 0; i < n; i++) {
    const p = i * r, j = Math.min(Math.floor(p), end), f = p - j;
    y[i] = x[j] + (x[Math.min(j + 1, end)] - x[j]) * f;
  }
  return y;
}

/* ---------- IMA ADPCM: 4 bits a sample ----------
   Each packet stands alone: it starts with its first sample and step index,
   so a lost packet costs only its own sound. */

const STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97,
  107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963,
  1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484,
  7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const MOVE = [-1, -1, -1, -1, 2, 4, 6, 8];
const clamp16 = v => v > 32767 ? 32767 : v < -32768 ? -32768 : v;

export function adpcmEncode(x, st = { idx: 0 }) {
  const n = x.length, out = new Uint8Array(4 + ((n + 1) >> 1));
  let pred = n ? clamp16(Math.round(x[0] * 32767)) : 0, idx = st.idx;
  out[0] = pred & 255;
  out[1] = (pred >> 8) & 255;
  out[2] = idx;
  for (let i = 0; i < n; i++) {
    let diff = clamp16(Math.round(x[i] * 32767)) - pred, code = 0;
    if (diff < 0) { code = 8; diff = -diff; }
    let step = STEP[idx], delta = step >> 3;
    if (diff >= step) { code |= 4; diff -= step; delta += step; }
    step >>= 1;
    if (diff >= step) { code |= 2; diff -= step; delta += step; }
    step >>= 1;
    if (diff >= step) { code |= 1; delta += step; }
    pred = clamp16(code & 8 ? pred - delta : pred + delta);
    idx = Math.min(88, Math.max(0, idx + MOVE[code & 7]));
    out[4 + (i >> 1)] |= i & 1 ? code << 4 : code;
  }
  st.idx = idx;
  return out;
}

export function adpcmDecode(b) {
  if (b.length < 5) return new Float32Array(0);
  const n = (b.length - 4) * 2, y = new Float32Array(n);
  let pred = ((b[0] | (b[1] << 8)) << 16) >> 16, idx = Math.min(88, b[2]);
  for (let i = 0; i < n; i++) {
    const code = (b[4 + (i >> 1)] >> (i & 1 ? 4 : 0)) & 15;
    const step = STEP[idx];
    let delta = step >> 3;
    if (code & 4) delta += step;
    if (code & 2) delta += step >> 1;
    if (code & 1) delta += step >> 2;
    pred = clamp16(code & 8 ? pred - delta : pred + delta);
    idx = Math.min(88, Math.max(0, idx + MOVE[code & 7]));
    y[i] = pred / 32768;
  }
  return y;
}

/* ---------- your side: microphone and camera ---------- */

let worklet = null; // the audio context harmonie's worklets are loaded into
export function loadWorklet(ctx) {
  if (worklet?.ctx !== ctx) worklet = { ctx, ready: ctx.audioWorklet.addModule(new URL('./worklet.js', import.meta.url).href) };
  return worklet.ready;
}

export class Capture {
  constructor() {
    Object.assign(this, { pcm: new Pcm(), idx: 0, muted: false, useOpus: false, chunks: [], enc: null, t: 0, track: null, node: null, dead: false });
  }
  async start(track) {
    const ctx = this.ctx = audioCtx();
    this.down = new Down(ctx.sampleRate);
    // A capture node only runs when something listens: a silent one does.
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    this.sink.connect(ctx.destination);
    try {
      if (!ctx.audioWorklet || !window.AudioWorkletNode) throw new Error('no audio worklet');
      await loadWorklet(ctx);
      if (this.dead) return;
      this.node = new AudioWorkletNode(ctx, 'harmonie-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
      this.node.port.onmessage = e => this.feed(e.data);
    } catch {
      if (this.dead) return;
      this.node = ctx.createScriptProcessor(2048, 1, 1);
      this.node.onaudioprocess = e => this.feed(e.inputBuffer.getChannelData(0));
    }
    this.node.connect(this.sink);
    this.use(track);
  }
  // Another microphone (or the same one) from now on.
  use(track) {
    if (this.dead || !this.node || track === this.track) return;
    try { this.src?.disconnect(); } catch {}
    this.track = track;
    this.src = null;
    if (!track) return;
    try { this.src = this.ctx.createMediaStreamSource(new MediaStream([track])); this.src.connect(this.node); } catch { this.src = null; }
  }
  feed(x) {
    if (this.muted || this.dead) return;
    this.down.run(x, this.pcm);
    if (this.pcm.n > RATE * 3) this.pcm.take(this.pcm.n - RATE); // nobody took it: keep the last second
    if (this.useOpus) this.encode();
  }
  encode() {
    if (!this.enc) {
      try {
        this.enc = new AudioEncoder({
          output: ch => { const b = new Uint8Array(ch.byteLength); ch.copyTo(b); this.chunks.push(b); },
          error: () => this.failed(),
        });
        this.enc.configure({ ...OPUS, bitrate: 24000 });
      } catch { this.failed(); return; }
    }
    while (this.enc && this.pcm.n >= FRAME) {
      try {
        const ad = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: FRAME, numberOfChannels: 1, timestamp: this.t, data: this.pcm.take(FRAME) });
        this.t += 20000;
        this.enc.encode(ad);
        ad.close();
      } catch { this.failed(); }
    }
  }
  failed() { broken.enc = true; this.codec(false); }
  codec(opus) {
    opus = opus && !broken.enc;
    if (opus === this.useOpus) return;
    this.useOpus = opus;
    if (!opus) { try { this.enc?.close(); } catch {} this.enc = null; this.chunks = []; }
  }
  mute(m) {
    if (m && !this.muted) { this.pcm.clear(); this.chunks = []; }
    this.muted = m;
  }
  // The sound since the last time, ready to send, or null.
  take() {
    if (this.muted) return null;
    if (this.useOpus) {
      if (!this.chunks.length) return null;
      const l = this.chunks.map(b => b.length), d = join(this.chunks);
      this.chunks = [];
      return { c: 'o', l, d };
    }
    const n = this.pcm.n & ~1;
    return n ? { c: 'd', d: adpcmEncode(this.pcm.take(n), this) } : null;
  }
  stop() {
    this.dead = true;
    for (const x of [this.src, this.node, this.sink]) { try { x?.disconnect(); } catch {} }
    if (this.node?.port) this.node.port.onmessage = null;
    try { this.enc?.close(); } catch {}
    this.enc = null;
  }
}

// Pictures from the camera (or the shared screen), as small JPEGs that fit
// in what's left of a packet.
export class Grabber {
  constructor() {
    this.v = Grabber.video();
    this.c = document.createElement('canvas');
    this.g = this.c.getContext('2d');
    this.q = 0.6;
    this.scale = 1;
    this.track = null;
    this.stuck = 0;
    this.stats = { made: 0, waited: 0, from: '', renewed: 0 };
  }
  static video() {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    // In the page (some phones don't play a video that isn't), but not in sight.
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none;z-index:-1';
    document.body.append(v);
    return v;
  }
  // A video that got the camera as it was starting can stay stuck with no
  // picture (seen in Safari's engine), while a new one shows it at once.
  renew() {
    const old = this.v;
    this.v = Grabber.video();
    this.stuck = 0;
    this.stats.renewed++;
    if (this.track) { this.v.srcObject = new MediaStream([this.track]); this.v.play().catch(() => {}); }
    old.srcObject = null;
    old.remove();
  }
  // Safari won't play a video nobody can see, so the pictures come from the
  // call's own "You" tile where it shows this camera, and from the hidden
  // video only when it doesn't.
  source() {
    for (const v of document.querySelectorAll('video')) {
      if (v === this.v || v.paused || v.readyState < 2 || !v.videoWidth) continue;
      if ((v.srcObject?.getVideoTracks?.() || []).includes(this.track)) return v;
    }
    return this.v;
  }
  use(track) {
    if (track === this.track) return;
    this.track = track;
    this.stuck = 0;
    this.v.srcObject = track ? new MediaStream([track]) : null;
    if (track) this.v.play().catch(() => {});
  }
  async grab(room, wide) {
    if (!this.track || this.track.readyState !== 'live') return null;
    const v = this.source();
    this.stats.from = v === this.v ? 'hidden' : 'tile';
    if (v.readyState < 2 || !v.videoWidth) {
      this.stats.waited++;
      if (v.paused) v.play().catch(() => {});
      // No picture after about two seconds (pictures are asked for 5 times a
      // second): a new video. After three, every ten seconds.
      if (v === this.v && ++this.stuck >= (this.stats.renewed < 3 ? 10 : 50)) this.renew();
      return null;
    }
    this.stuck = 0;
    const max = (wide ? 480 : 320) * this.scale, s = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.max(16, Math.round(v.videoWidth * s)), h = Math.max(16, Math.round(v.videoHeight * s));
    if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; }
    this.g.drawImage(v, 0, 0, w, h);
    const b = await new Promise(r => { try { this.c.toBlob(r, 'image/jpeg', this.q); } catch { r(null); } });
    if (!b) return null;
    const d = new Uint8Array(await b.arrayBuffer());
    // Too big: lower the quality first, then the size. Small: go back up.
    if (d.length > room) {
      if (this.q > 0.35) this.q -= 0.1; else this.scale = Math.max(0.5, this.scale - 0.15);
      return null;
    }
    if (d.length < room * 0.6) { if (this.scale < 1) this.scale = Math.min(1, this.scale + 0.05); else if (this.q < 0.7) this.q += 0.05; }
    this.stats.made++;
    return { w, h, d };
  }
  stop() { this.use(null); this.v.remove(); }
}

/* ---------- their side: sound and picture ---------- */

// Decoded sound as numbers from -1 to 1, first channel only, in whatever form
// the browser's decoder gives it: 8, 16 or 32-bit, or floats, one channel after
// the other (planar) or mixed (interleaved), mono or stereo.
function firstChannel(ad) {
  const n = ad.numberOfFrames, fm = ad.format || '';
  const f = new Float32Array(n);
  if (!n) return f;
  const T = /^s16/.test(fm) ? Int16Array : /^s32/.test(fm) ? Int32Array : /^u8/.test(fm) ? Uint8Array : /^f32/.test(fm) ? Float32Array : null;
  if (!T) { ad.copyTo(f, { planeIndex: 0, format: 'f32-planar' }); return f; }
  const raw = new T(ad.allocationSize({ planeIndex: 0 }) / T.BYTES_PER_ELEMENT);
  ad.copyTo(raw, { planeIndex: 0 });
  const step = Math.max(1, Math.round(raw.length / n)); // the number of channels when interleaved
  const k = T === Int16Array ? 1 / 32768 : T === Int32Array ? 1 / 2147483648 : 1;
  for (let i = 0; i < n; i++) f[i] = T === Uint8Array ? (raw[i * step] - 128) / 128 : raw[i * step] * k;
  return f;
}

async function decodeJpeg(d) {
  const blob = new Blob([d], { type: 'image/jpeg' });
  if (window.createImageBitmap) return createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  try { const im = new Image(); im.src = url; await im.decode(); return im; } finally { URL.revokeObjectURL(url); }
}

export class Player {
  constructor() {
    const ctx = this.ctx = audioCtx();
    this.out = ctx.createGain();
    this.out.connect(this.dest = ctx.destination);
    this.an = ctx.createAnalyser();
    this.an.fftSize = 512;
    this.out.connect(this.an);
    Object.assign(this, { next: 0, at: 0, picAt: 0, picQ: 0, dec: null, ts: 0, dead: false, shown: false, pic: false, opIn: 0, opOut: 0 });
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'rv';
    this.g = this.canvas.getContext('2d');
    this.stats = { packets: 0, sound: 0, pictures: 0, skipped: 0 };
  }
  live() { return Date.now() - this.at < 3000; }
  picture() { return Date.now() - this.picAt < 3000; }
  // Where the sound goes: straight out, or into the louder chain of a phone call (call.js).
  to(node) {
    node ||= this.ctx.destination;
    if (node === this.dest || this.dead) return;
    try { this.out.disconnect(this.dest); } catch {}
    try { this.out.connect(node); this.dest = node; } catch { this.out.connect(this.dest = this.ctx.destination); }
  }
  push(pkt) {
    if (this.dead) return;
    this.at = Date.now();
    this.stats.packets++;
    const a = pkt.a;
    if (a?.d instanceof ArrayBuffer) {
      const d = new Uint8Array(a.d);
      if (a.c === 'd') this.play(adpcmDecode(d), RATE);
      else if (a.c === 'o' && Array.isArray(a.l)) this.opus(d, a.l);
    }
    if (pkt.p?.d instanceof ArrayBuffer && Number.isSafeInteger(pkt.q)) this.show(new Uint8Array(pkt.p.d), pkt.q);
  }
  opus(d, lens) {
    if (broken.dec) return;
    // Two seconds of Opus in and nothing out: this browser's decoder doesn't work.
    if (this.opIn >= 100 && !this.opOut) { this.undecodable(); return; }
    if (!this.dec) {
      try {
        this.dec = new AudioDecoder({ output: ad => this.decoded(ad), error: () => this.undecodable() });
        this.dec.configure(OPUS);
      } catch { this.undecodable(); return; }
    }
    let o = 0;
    for (const l of lens) {
      if (!Number.isInteger(l) || l <= 0 || o + l > d.length) break;
      try { this.dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: this.ts, data: d.subarray(o, o + l) })); } catch { this.undecodable(); return; }
      this.ts += 20000;
      this.opIn++;
      o += l;
    }
  }
  undecodable() {
    broken.dec = true;
    try { this.dec?.close(); } catch {}
    this.dec = null;
  }
  decoded(ad) {
    try {
      this.stats.out ||= `${ad.format} ${ad.sampleRate} Hz ${ad.numberOfChannels} ch`;
      const f = firstChannel(ad);
      // Only sound that plays counts as working (see opus()).
      if (f.length) { this.opOut++; this.play(f, ad.sampleRate); }
    } catch (e) { this.stats.err = String(e?.name || e).slice(0, 40); } finally { ad.close(); }
  }
  // Pieces play back to back, starting a quarter of a second behind, which
  // covers packets that come a little late. Far behind: skip to catch up.
  play(x, rate) {
    const ctx = this.ctx;
    if (this.dead || !x.length) return;
    if (ctx.state !== 'running') { this.stats.skipped++; ctx.resume?.().catch(() => {}); return; }
    const y = rate === ctx.sampleRate ? x : resample(x, rate, ctx.sampleRate);
    const buf = ctx.createBuffer(1, y.length, ctx.sampleRate);
    buf.getChannelData(0).set(y);
    const now = ctx.currentTime;
    if (this.next < now + 0.03) this.next = now + 0.25;
    else if (this.next > now + 1) { this.stats.skipped++; return; }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.out);
    src.start(this.next);
    this.next += buf.duration;
    this.stats.sound++;
  }
  async show(d, q) {
    if (q <= this.picQ || d.length > 65536) return;
    let img;
    try { img = await decodeJpeg(d); } catch { return; }
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (this.dead || q <= this.picQ || !w || !h || w > 1280 || h > 1280) { img.close?.(); return; }
    this.picQ = q;
    const turned = this.canvas.width / this.canvas.height !== w / h;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.g.drawImage(img, 0, 0);
    img.close?.();
    this.picAt = Date.now();
    this.stats.pictures++;
    // A new shape (the first picture, or their phone turned): the call lays out again.
    if (turned) this.canvas.dispatchEvent(new Event('shape'));
  }
  close() {
    this.dead = true;
    try { this.out.disconnect(); } catch {}
    try { this.dec?.close(); } catch {}
    this.dec = null;
    this.canvas.remove();
  }
}
