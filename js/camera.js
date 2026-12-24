// The camera: tap for a photo, hold for a video, swipe through filters, then
// send it to friends or post it, in a few taps. Everything happens on this
// device: the filters are drawn by its graphics chip (WebGL), and a video is
// recorded from what you see, filter and all.
//
// To add a filter: a line in FILTERS, with a name, a swatch for its button and
// the bit of shader that colours each point (q: where on the picture, 0 to 1
// from the top left; tex(q) is the camera there).

import { esc, icon, toast } from './ui.js';
import * as streak from './streak.js';

let A = null; // what the app lends the camera (see app.js)
export function init(hooks) { A = hooks; }

const MAX_SEC = 15, HOLD_MS = 260, LONG = 1600;
// The most widely playable first: iPhones, Android phones and computers all play H.264 in MP4.
const MIME = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,opus', 'video/mp4;codecs=avc1,mp4a', 'video/mp4;codecs=avc1,opus', 'video/mp4',
  'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];

/* ---------- the filters ---------- */

const FILTERS = [
  { id: 'none', name: 'Normal', sw: 'linear-gradient(135deg,#e9edf2,#9aa3ad)', css: 'none', glsl: 'return tex(q);' },
  { id: 'gold', name: 'Golden', sw: 'linear-gradient(135deg,#ffd27a,#e86a2a)', css: 'sepia(.22) saturate(1.3) contrast(1.05) brightness(1.04)',
    glsl: 'vec3 c = con(tex(q), 1.06) * vec3(1.09, 1.0, 0.84) + vec3(0.035, 0.015, 0.0); return sat(c, 1.12) * vig(q, 0.35);' },
  { id: 'ice', name: 'Ice', sw: 'linear-gradient(135deg,#d6f1ff,#3f7fd0)', css: 'saturate(.85) hue-rotate(-8deg) contrast(1.08) brightness(1.03)',
    glsl: 'vec3 c = con(tex(q), 1.08) * vec3(0.9, 1.0, 1.1) + vec3(0.0, 0.012, 0.045); return sat(c, 0.88);' },
  { id: 'noir', name: 'Noir', sw: 'linear-gradient(135deg,#fafafa,#111)', css: 'grayscale(1) contrast(1.35)',
    glsl: 'float l = smoothstep(0.06, 0.94, luma(tex(q))); return vec3(l) * vig(q, 0.55);' },
  { id: 'film', name: 'Film', sw: 'linear-gradient(135deg,#e7c99a,#6d4f33)', css: 'sepia(.45) contrast(.9) brightness(1.06) saturate(.85)', anim: 1,
    glsl: `vec3 c = sat(tex(q), 0.7);
      c = mix(c, vec3(luma(c)) * vec3(1.07, 0.98, 0.82), 0.35) * 0.86 + 0.08;
      c += (hash(floor(q * res) + fract(time) * 91.0) - 0.5) * 0.07;
      return c * vig(q, 0.6);` },
  { id: 'pop', name: 'Pop', sw: 'conic-gradient(#ff3b6b,#ffb800,#28d17c,#2fa8ff,#a35bff,#ff3b6b)', css: 'saturate(1.6) contrast(1.12)',
    glsl: 'return sat(con(tex(q), 1.12), 1.6);' },
  { id: 'dream', name: 'Dream', sw: 'linear-gradient(135deg,#ffd6f3,#a9a6ff)', css: 'saturate(.85) brightness(1.1) contrast(.92)',
    glsl: `vec3 c = tex(q), b = vec3(0.0);
      for (int i = 0; i < 8; i++) { float a = float(i) * 0.785398; b += tex(q + vec2(cos(a), sin(a)) * 7.0 / res); }
      b /= 8.0;
      c = c * 0.8 + b * b * 0.5 + vec3(0.05, 0.02, 0.08);
      return sat(c, 0.85);` },
  { id: 'love', name: 'Love', sw: 'radial-gradient(circle at 50% 40%,#ffd1df,#ff3d7f)',
    glsl: `vec3 c = sat(tex(q), 1.1) * vec3(1.05, 0.96, 1.0) + vec3(0.05, 0.0, 0.03);
      vec2 p = (q - vec2(0.5, 0.48)) * asp() * 2.25; p.y = -p.y + 0.1;
      float a = p.x * p.x + p.y * p.y - 1.0, h = a * a * a - p.x * p.x * p.y * p.y * p.y;
      float out_ = smoothstep(-0.04, 0.05, h);
      return mix(c, mix(c, vec3(1.0, 0.56, 0.74), 0.62) + 0.06, out_);` },
  { id: 'comic', name: 'Comic', sw: 'radial-gradient(circle,#111 22%,#ffe14d 24%)', anim: 0,
    glsl: `vec3 c = floor(sat(tex(q), 1.45) * 4.0 + 0.5) / 4.0;
      return mix(c * vec3(1.02, 1.0, 0.94), vec3(0.06), smoothstep(0.22, 0.42, edge(q)));` },
  { id: 'neon', name: 'Neon', sw: 'linear-gradient(135deg,#ff2fd0,#1a0b2e 55%,#2ff3ff)', anim: 1,
    glsl: `vec3 h = 0.5 + 0.5 * cos(6.2832 * (q.y * 0.6 + q.x * 0.3 + time * 0.15 + vec3(0.0, 0.33, 0.67)));
      return tex(q) * 0.12 + h * smoothstep(0.08, 0.5, edge(q)) * 1.7;` },
  { id: 'heat', name: 'Thermal', sw: 'linear-gradient(135deg,#2600a8,#ff2d55,#ffd400)',
    glsl: `float l = luma(tex(q));
      vec3 a = vec3(0.02, 0.0, 0.32), b = vec3(0.46, 0.0, 0.72), c = vec3(1.0, 0.12, 0.28), d = vec3(1.0, 0.74, 0.0), e = vec3(1.0, 1.0, 0.86);
      return l < 0.25 ? mix(a, b, l * 4.0) : l < 0.5 ? mix(b, c, (l - 0.25) * 4.0) : l < 0.75 ? mix(c, d, (l - 0.5) * 4.0) : mix(d, e, (l - 0.75) * 4.0);` },
  { id: 'pixel', name: 'Pixel', sw: 'conic-gradient(#3ddc97 25%,#2b2d42 0 50%,#3ddc97 0 75%,#2b2d42 0) 0 0/50% 50%',
    glsl: `vec2 n = vec2(56.0) * asp(), g = floor(q * n);
      vec3 c = floor(tex((g + 0.5) / n) * 5.0 + 0.5) / 5.0;
      vec2 f = fract(q * n);
      return c * (0.86 + 0.14 * step(0.1, min(f.x, f.y)));` },
  { id: 'mirror', name: 'Mirror', sw: 'linear-gradient(90deg,#4cc9f0 50%,#f15bb5 50%)',
    glsl: 'return tex(vec2(q.x < 0.5 ? q.x : 1.0 - q.x, q.y));' },
  { id: 'kaleido', name: 'Kaleido', sw: 'conic-gradient(#ff4d6d,#ffd23f,#3ddc97,#4cc9f0,#9b5de5,#ff4d6d,#ffd23f,#3ddc97,#4cc9f0,#9b5de5,#ff4d6d)', anim: 1,
    glsl: `vec2 s = asp(), p = (q - 0.5) * s;
      float r = length(p), k = 1.0472, a = mod(atan(p.y, p.x) + time * 0.15, k);
      a = abs(a - k * 0.5);
      return tex(vec2(cos(a), sin(a)) * r / s + 0.5);` },
  { id: 'bubble', name: 'Bubble', sw: 'radial-gradient(circle at 40% 35%,#fff,#7dd3fc 45%,#2563eb)',
    glsl: `vec2 s = asp(), p = (q - vec2(0.5, 0.45)) * s;
      float r = length(p), R = 0.46 * min(s.x, s.y) + 0.12;
      if (r < R) { float k = r / R; p *= mix(0.55, 1.0, k * k); }
      return tex(p / s + vec2(0.5, 0.45));` },
  { id: 'glitch', name: 'Glitch', sw: 'linear-gradient(90deg,#ff2d55 0 33%,#111 0 66%,#2ff3ff 0)', anim: 1,
    glsl: `float t = floor(time * 12.0), band = floor(q.y * 26.0);
      float jump = step(0.88, hash(vec2(band, t))) * (hash(vec2(t, band)) - 0.5) * 0.12;
      vec2 r = vec2(q.x + jump, q.y);
      float s = 0.006 + 0.012 * step(0.8, hash(vec2(t, 3.0)));
      vec3 c = vec3(tex(r + vec2(s, 0.0)).r, tex(r).g, tex(r - vec2(s, 0.0)).b);
      return c * (0.9 + 0.1 * sin(q.y * res.y * 1.4));` },
  { id: 'disco', name: 'Disco', sw: 'conic-gradient(#f72585,#7209b7,#3a0ca3,#4361ee,#4cc9f0,#f72585)', anim: 1,
    glsl: `vec3 c = tex(q);
      float l = luma(c);
      vec3 h = 0.5 + 0.5 * cos(6.2832 * (l * 1.4 + time * 0.35 + vec3(0.0, 0.33, 0.67)));
      return mix(c, h * (l * 1.15 + 0.2), 0.55);` },
];

/* ---------- drawing them ---------- */

const VERT = 'attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
const HEAD = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v;
uniform sampler2D t;
uniform vec4 crop;
uniform float mirror, time;
uniform vec2 res;
vec3 tex(vec2 q) { q = clamp(q, 0.0, 1.0); return texture2D(t, crop.xy + vec2(mirror > 0.5 ? 1.0 - q.x : q.x, q.y) * crop.zw).rgb; }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
vec3 sat(vec3 c, float s) { return mix(vec3(luma(c)), c, s); }
vec3 con(vec3 c, float k) { return (c - 0.5) * k + 0.5; }
float vig(vec2 q, float k) { vec2 d = q - 0.5; return 1.0 - k * dot(d, d) * 1.6; }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec2 asp() { return res / min(res.x, res.y); }
float edge(vec2 q) {
  vec2 d = 1.5 / res;
  float a = luma(tex(q - d)), b = luma(tex(q + vec2(0.0, -d.y))), c = luma(tex(q + vec2(d.x, -d.y)));
  float l = luma(tex(q + vec2(-d.x, 0.0))), r = luma(tex(q + vec2(d.x, 0.0)));
  float e = luma(tex(q + vec2(-d.x, d.y))), f = luma(tex(q + vec2(0.0, d.y))), g = luma(tex(q + d));
  return length(vec2(c + 2.0 * r + g - a - 2.0 * l - e, e + 2.0 * f + g - a - 2.0 * b - c));
}
vec3 fx(vec2 q) {
`;
const MAIN = '\n}\nvoid main(){vec2 q=vec2(v.x,1.0-v.y);gl_FragColor=vec4(clamp(fx(q),0.0,1.0),1.0);}';

function glPainter(canvas) {
  const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, alpha: false, antialias: false, premultipliedAlpha: false });
  if (!gl) return null;
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const tx = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tx);
  for (const [k, val] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, val);
  const progs = new Map(), bad = new Set();
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
    return s;
  };
  const prog = f => {
    let p = progs.get(f.id);
    if (p) return p;
    const pr = gl.createProgram();
    gl.attachShader(pr, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(pr, shader(gl.FRAGMENT_SHADER, HEAD + f.glsl + MAIN));
    gl.bindAttribLocation(pr, 0, 'p');
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) || 'link');
    p = { pr, u: Object.fromEntries(['t', 'crop', 'mirror', 'time', 'res'].map(n => [n, gl.getUniformLocation(pr, n)])) };
    progs.set(f.id, p);
    return p;
  };
  return {
    gl: true,
    ok: f => !bad.has(f.id),
    upload(src) { gl.bindTexture(gl.TEXTURE_2D, tx); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); },
    draw(f, crop, mirror, time) {
      let p;
      try { p = prog(f); } catch (e) { console.warn('filter', f.id, e); bad.add(f.id); p = prog(FILTERS[0]); }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.useProgram(p.pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.uniform1i(p.u.t, 0);
      gl.uniform4f(p.u.crop, crop[0], crop[1], crop[2], crop[3]);
      gl.uniform1f(p.u.mirror, mirror ? 1 : 0);
      gl.uniform1f(p.u.time, time);
      gl.uniform2f(p.u.res, canvas.width, canvas.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}

// Without WebGL: the browser's own picture filters, for the filters that have one.
function flatPainter(canvas) {
  const g = canvas.getContext('2d');
  if (!g) return null;
  const css = 'filter' in g;
  let src = null;
  return {
    gl: false,
    ok: f => f.id === 'none' || (css && !!f.css),
    upload(s) { src = s; },
    draw(f, crop, mirror) {
      if (!src) return;
      const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
      g.save();
      if (css) g.filter = f.css || 'none';
      if (mirror) { g.translate(canvas.width, 0); g.scale(-1, 1); }
      g.drawImage(src, crop[0] * sw, crop[1] * sh, crop[2] * sw, crop[3] * sh, 0, 0, canvas.width, canvas.height);
      g.restore();
    },
  };
}

// The middle part of a picture sw × sh that has this shape (width / height),
// as [x, y, width, height] from 0 to 1.
function fit(sw, sh, shape) {
  const s = sw / sh;
  if (s > shape) { const w = shape / s; return [(1 - w) / 2, 0, w, 1]; }
  const h = s / shape;
  return [0, (1 - h) / 2, 1, h];
}

/* ---------- the camera screen ---------- */

let C = null; // the open camera

// o.to: a conversation id to send to, 'post' to post, or nothing (you choose).
export async function open(o = {}) {
  if (C) return;
  const busy = A.busy();
  if (busy) { toast(busy); return; }
  const el = document.createElement('div');
  el.className = 'camera';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', 'Camera');
  el.innerHTML = `
    <div class="cam-stage">
      <video class="cam-src" playsinline muted autoplay aria-hidden="true"></video>
      <canvas class="cam-view"></canvas>
      <video class="cam-clip" playsinline loop hidden></video>
      <div class="cam-flash" hidden></div>
      <div class="cam-msg" hidden></div>
      <div class="cam-name" aria-live="polite"></div>
    </div>
    <div class="cam-top">
      <button type="button" class="cam-b" data-c="close" aria-label="Close the camera">${icon('x')}</button>
      <span class="cam-time" hidden><i></i><span>0:00</span></span>
      <span class="grow"></span>
      <button type="button" class="cam-b" data-c="sound" aria-label="Turn the sound off" hidden>${icon('speaker')}</button>
      <button type="button" class="cam-b" data-c="save" aria-label="Save to this device" hidden>${icon('download')}</button>
      <button type="button" class="cam-b" data-c="flash" aria-pressed="false" aria-label="Flash" hidden>${icon('bolt')}</button>
    </div>
    <div class="cam-low">
      <div class="cam-fx" role="radiogroup" aria-label="Filters"></div>
      <div class="cam-row">
        <button type="button" class="cam-b" data-c="gallery" aria-label="Choose a photo or video from this device">${icon('image')}</button>
        <button type="button" class="cam-shutter" aria-label="Take a photo. Hold to record a video."><svg viewBox="0 0 80 80" aria-hidden="true"><circle class="trk" cx="40" cy="40" r="37"/><circle class="arc" cx="40" cy="40" r="37" pathLength="100"/></svg></button>
        <button type="button" class="cam-b" data-c="flip" aria-label="Switch camera" hidden>${icon('flip')}</button>
      </div>
      <p class="cam-hint">Tap for a photo · hold for a video</p>
      <form class="cam-send" hidden autocomplete="off">
        <p class="cam-over" role="status" hidden></p>
        <input class="cam-cap" maxlength="2000" placeholder="Add a caption…" aria-label="Caption" enterkeyhint="done">
        <div class="cam-to" role="group" aria-label="Send to friends"></div>
        <div class="cam-rpick" hidden>
          <p class="cam-rline" id="camRLine"></p>
          <div class="reach" role="radiogroup" aria-label="How far your post goes" aria-describedby="camRLine">${Array.from({ length: A.reach.max }, (_, i) => i + 1).map(n => `<button type="button" role="radio" data-v="${n}" aria-label="${n} ${n === 1 ? 'step' : 'steps'}: ${esc(A.reach.name(n))}">${n}</button>`).join('')}</div>
        </div>
        <div class="cam-acts">
          <button type="button" class="cam-side cam-reach" data-c="reach" aria-expanded="false"><span class="cam-si"></span><span class="cam-sl"></span></button>
          <button type="submit" class="cam-post"><span class="cam-pt">${icon('posts')}<b>Post</b></span><small hidden></small></button>
          <button type="button" class="cam-side cam-sendto" data-c="sendto" aria-disabled="true"><span class="cam-si">${icon('send')}</span><span class="cam-sl">Send</span></button>
        </div>
      </form>
    </div>
    <input type="file" class="cam-file" accept="image/*,video/*" hidden>`;
  const q = s => el.querySelector(s);
  const view = q('.cam-view');
  const painter = glPainter(view) || flatPainter(view);
  C = {
    el, q, view, painter, back: document.activeElement,
    filters: FILTERS.filter(f => painter?.ok(f)), fi: 0, facing: 'user', flash: false,
    mode: 'live', stream: null, video: q('.cam-src'), crop: [0, 0, 1, 1], mirror: true,
    from: o.to || '', to: new Set(o.to && o.to !== 'post' ? [o.to] : []), stay: !!o.stay, shot: null, clip: null, raf: 0,
  };
  // Safari only plays a video it thinks someone can see: so the camera's own
  // video is in the page, full size, under the picture drawn from it.
  C.video.muted = true;
  C.video.playsInline = true;
  document.body.append(el);
  document.documentElement.classList.add('camopen');
  chips();
  targets();
  bind();
  q('.cam-shutter').focus();
  if (!painter) return problem('This browser can’t show the camera here. You can still choose a photo or video.');
  await start();
}

export const isOpen = () => !!C;

export function close() {
  if (!C) return;
  const c = C;
  C = null;
  cancelAnimationFrame(c.raf);
  if (c.rec) { c.rec.cancel = true; try { c.rec.r.stop(); } catch {} }
  stopStream(c);
  if (c.clip) URL.revokeObjectURL(c.clip.url);
  c.el.remove();
  document.documentElement.classList.remove('camopen');
  removeEventListener('keydown', onKey, true);
  document.removeEventListener('visibilitychange', onVis);
  removeEventListener('resize', onResize);
  c.back?.focus?.();
}

function stopStream(c = C) {
  for (const t of c?.stream?.getTracks() || []) t.stop();
  if (c) { c.stream = null; c.video.srcObject = null; }
}

async function start() {
  const c = C;
  c.q('.cam-msg').hidden = true;
  const video = { facingMode: c.facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
  if (c.devId) { delete video.facingMode; video.deviceId = { exact: c.devId }; }
  else if (!coarse() && A.camId()) { delete video.facingMode; video.deviceId = A.camId(); }
  let s = null, err = null;
  for (const audio of [{ echoCancellation: true, noiseSuppression: true }, false]) {
    try { s = await navigator.mediaDevices.getUserMedia({ video, audio }); break; } catch (e) { err = e; if (e?.name === 'NotFoundError' && audio) continue; if (e?.name !== 'NotAllowedError' && e?.name !== 'NotReadableError') break; }
  }
  if (C !== c) { for (const t of s?.getTracks() || []) t.stop(); return; }
  if (!s) return problem(A.why(err));
  c.stream = s;
  const vt = s.getVideoTracks()[0], set = vt?.getSettings?.() || {};
  c.mirror = set.facingMode ? set.facingMode === 'user' : !coarse();
  c.torch = !!vt?.getCapabilities?.().torch;
  c.video.srcObject = s;
  await Promise.race([c.video.play().catch(() => {}), new Promise(r => setTimeout(r, 3000))]);
  if (C !== c) return;
  navigator.mediaDevices.enumerateDevices?.().then(list => {
    if (C !== c) return;
    c.cams = list.filter(d => d.kind === 'videoinput');
    c.q('[data-c="flip"]').hidden = c.cams.length < 2 && !coarse();
  }).catch(() => {});
  live();
}

function problem(text) {
  const m = C.q('.cam-msg');
  m.hidden = false;
  m.innerHTML = `${icon('camera')}<p>${esc(text)}</p><button type="button" class="btn primary" data-c="gallery">${icon('image')}Choose a photo or video</button>`;
  C.q('.cam-shutter').disabled = true;
}

// The shape the picture takes: the screen's, so what you see is what you get.
function shape() {
  const s = C.q('.cam-stage'), w = s.clientWidth || innerWidth, h = s.clientHeight || innerHeight;
  return Math.min(16 / 9, Math.max(9 / 20, w / h));
}

function sizeFor(sw, sh, crop, max) {
  let w = Math.round(sw * crop[2]), h = Math.round(sh * crop[3]);
  const k = Math.min(1, max / Math.max(w, h));
  w = Math.max(2, Math.round(w * k / 2) * 2); h = Math.max(2, Math.round(h * k / 2) * 2);
  return [w, h];
}

function live() {
  const c = C;
  c.mode = 'live';
  sync();
  const tick = t => {
    if (C !== c || c.mode !== 'live') return;
    c.raf = requestAnimationFrame(tick);
    const v = c.video;
    if (v.paused && c.stream && t - (c.kick || 0) > 1000) { c.kick = t; v.play().catch(() => {}); }
    if (v.readyState < 2 || !v.videoWidth) return;
    if (!c.rec && (c.vw !== v.videoWidth || c.vh !== v.videoHeight || c.shape !== shape())) {
      c.vw = v.videoWidth; c.vh = v.videoHeight; c.shape = shape();
      c.crop = fit(c.vw, c.vh, c.shape);
      [c.view.width, c.view.height] = sizeFor(c.vw, c.vh, c.crop, LONG);
    }
    c.painter.upload(v);
    c.painter.draw(c.filters[c.fi], c.crop, c.mirror, t / 1000);
  };
  cancelAnimationFrame(c.raf);
  c.raf = requestAnimationFrame(tick);
}

// A still: the photo just taken, or one from this device. The filter can still change.
function still() {
  const c = C, s = c.shot;
  c.view.width = s.w; c.view.height = s.h;
  c.painter.upload(s.src);
  c.painter.draw(c.filters[c.fi], s.crop, s.mirror, 0.5);
}

/* ---------- taking pictures ---------- */

async function photo() {
  const c = C, v = c.video;
  if (c.mode !== 'live' || !v.videoWidth) return;
  if (c.flash) await flashOn(true);
  if (C !== c) return;
  const src = document.createElement('canvas');
  src.width = v.videoWidth; src.height = v.videoHeight;
  src.getContext('2d').drawImage(v, 0, 0);
  if (c.flash) flashOn(false);
  c.shot = { src, crop: c.crop, mirror: c.mirror, w: c.view.width, h: c.view.height, ai: '' };
  A.sound?.('shutter');
  review('photo');
}

// Front camera: the screen lights up white. Back camera: its light, where the browser allows.
async function flashOn(on) {
  const c = C;
  if (c.mirror) {
    const f = c.q('.cam-flash');
    f.hidden = !on;
    if (on) await new Promise(r => setTimeout(r, 280));
    return;
  }
  try { await c.stream?.getVideoTracks()[0]?.applyConstraints({ advanced: [{ torch: on }] }); } catch {}
  if (on) await new Promise(r => setTimeout(r, 350));
}

function startVideo() {
  const c = C;
  if (c.mode !== 'live' || c.rec) return;
  const vs = c.view.captureStream?.(30);
  if (!vs || !window.MediaRecorder) { toast('This browser can’t record videos. Tap for a photo.'); return; }
  const type = MIME.find(m => MediaRecorder.isTypeSupported?.(m)) || '';
  let r;
  try {
    r = new MediaRecorder(new MediaStream([...vs.getVideoTracks(), ...(c.stream?.getAudioTracks() || [])]),
      { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 2_500_000, audioBitsPerSecond: 96_000 });
  } catch { for (const t of vs.getTracks()) t.stop(); toast('This browser can’t record videos. Tap for a photo.'); return; }
  const rec = c.rec = { r, parts: [], t0: performance.now(), cancel: false, w: c.view.width, h: c.view.height };
  r.ondataavailable = e => { if (e.data?.size) rec.parts.push(e.data); };
  r.onstop = () => {
    for (const t of vs.getTracks()) t.stop();
    if (c.flash && !c.mirror) flashOn(false);
    clearInterval(rec.tick);
    clearTimeout(rec.max);
    if (rec.cancel || C !== c) return;
    c.rec = null;
    sync();
    const dur = (performance.now() - rec.t0) / 1000;
    const blob = new Blob(rec.parts, { type: (r.mimeType || type || 'video/webm').split(';')[0] });
    if (dur < 0.6 || !blob.size) { live(); return photo(); }
    clipReady(blob, rec.w, rec.h, dur);
  };
  if (c.flash && !c.mirror) flashOn(true);
  r.start(1000);
  rec.max = setTimeout(stopVideo, MAX_SEC * 1000);
  const time = c.q('.cam-time span');
  rec.tick = setInterval(() => { time.textContent = `0:${String(Math.floor((performance.now() - rec.t0) / 1000)).padStart(2, '0')}`; }, 250);
  time.textContent = '0:00';
  sync();
}

function stopVideo() {
  const r = C?.rec?.r;
  if (r && r.state !== 'inactive') { try { r.requestData?.(); } catch {} r.stop(); }
}

function clipReady(blob, w, h, dur, from = '') {
  const c = C;
  if (c.clip) URL.revokeObjectURL(c.clip.url);
  c.clip = { blob, url: URL.createObjectURL(blob), w, h, dur, type: (blob.type || 'video/webm').split(';')[0], from };
  review('video');
}

function review(kind) {
  const c = C;
  cancelAnimationFrame(c.raf);
  c.mode = kind;
  if (kind === 'photo') still();
  const clip = c.q('.cam-clip');
  if (kind === 'video') {
    clip.src = c.clip.url;
    clip.muted = false;
    clip.play().catch(() => { clip.muted = true; clip.play().catch(() => {}); sync(); });
  } else { clip.pause(); clip.removeAttribute('src'); clip.load(); }
  stopStream(c);
  sync();
  setTimeout(() => C === c && c.q('.cam-post')?.focus({ preventScroll: true }), 50);
}

// Back to the camera, for another go.
async function retake() {
  const c = C;
  c.shot = null;
  if (c.clip) { URL.revokeObjectURL(c.clip.url); c.clip = null; }
  const clip = c.q('.cam-clip');
  clip.pause(); clip.removeAttribute('src'); clip.load();
  c.mode = 'live';
  reachOpen(false);
  sync();
  if (c.painter && !c.q('.cam-shutter').disabled) await start();
  else if (c.painter) { c.q('.cam-shutter').disabled = false; await start(); }
}

// A photo or video from this device.
async function pick(file) {
  const c = C;
  if (!file || !C) return;
  const type = (file.type || '').split(';')[0];
  if (/^video\//.test(type)) {
    if (file.size > A.maxFile) { toast(`That video is over ${Math.round(A.maxFile / 1048576)} MB`); return; }
    const meta = await new Promise(res => {
      const v = document.createElement('video'), url = URL.createObjectURL(file);
      v.preload = 'metadata'; v.muted = true; v.src = url;
      v.onloadedmetadata = () => { res({ w: v.videoWidth, h: v.videoHeight, dur: Number.isFinite(v.duration) ? v.duration : 0 }); URL.revokeObjectURL(url); };
      v.onerror = () => { res(null); URL.revokeObjectURL(url); };
    });
    if (C !== c) return;
    if (!meta) { toast('That video can’t be played here'); return; }
    stopStream(c);
    cancelAnimationFrame(c.raf);
    return clipReady(file, meta.w, meta.h, meta.dur, 'device');
  }
  if (!/^image\//.test(type)) { toast('Choose a photo or a video'); return; }
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {
    try { bmp = await createImageBitmap(file); } catch { toast('That picture couldn’t be opened'); return; }
  }
  const ai = await A.aiMark(file).catch(() => '');
  if (C !== c) return;
  const k = Math.min(1, LONG / Math.max(bmp.width, bmp.height));
  const src = document.createElement('canvas');
  src.width = Math.max(2, Math.round(bmp.width * k)); src.height = Math.max(2, Math.round(bmp.height * k));
  src.getContext('2d').drawImage(bmp, 0, 0, src.width, src.height);
  bmp.close?.();
  stopStream(c);
  c.shot = { src, crop: [0, 0, 1, 1], mirror: false, w: src.width, h: src.height, ai };
  review('photo');
}

/* ---------- filters ---------- */

function chips() {
  const c = C;
  c.q('.cam-fx').innerHTML = c.filters.map((f, i) => `<button type="button" role="radio" class="cam-chip" data-f="${i}" aria-checked="${i === c.fi}"><i style="background:${f.sw}"></i><span>${esc(f.name)}</span></button>`).join('');
}

function setFilter(i, say = true) {
  const c = C, n = c.filters.length;
  c.fi = ((i % n) + n) % n;
  for (const b of c.el.querySelectorAll('.cam-chip')) b.setAttribute('aria-checked', String(+b.dataset.f === c.fi));
  const b = c.el.querySelector(`.cam-chip[data-f="${c.fi}"]`);
  b?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  if (say) {
    const name = c.q('.cam-name');
    name.textContent = c.filters[c.fi].name;
    name.classList.remove('show');
    void name.offsetWidth;
    name.classList.add('show');
  }
  if (c.mode === 'photo') still();
}

/* ---------- who gets it ---------- */

// After the photo or video: friends to send it to (tap to choose), then three
// buttons: how far a post goes (tap to see and change it), Post (the biggest,
// in the middle: posts it, and sends it to the friends chosen), and Send (only
// to the friends chosen).
function targets() {
  const c = C, list = A.targets();
  c.list = list;
  c.q('.cam-to').innerHTML = list.map(t => `<button type="button" class="cam-tg" data-to="${esc(t.id)}" aria-pressed="${c.to.has(t.id)}">${t.av}<span class="nm">${esc(t.name)}</span><span class="ck">${icon('check')}</span></button>`).join('')
    || `<span class="cam-none">Add friends to send them photos</span>`;
}

// "Ben", or "3" for more than one.
function toWho() {
  const c = C, n = c.to.size;
  return n === 1 ? (c.list.find(t => t.id === [...c.to][0])?.name || '').split(' ')[0] || '1' : String(n);
}

// How far a post goes: on the button, and in the chooser above it.
function reachPaint() {
  const c = C, R = A.reach, n = R.get(), steps = `${n} ${n === 1 ? 'step' : 'steps'}`;
  const b = c.q('.cam-reach');
  b.querySelector('.cam-si').innerHTML = icon(R.icon(n));
  b.querySelector('.cam-sl').textContent = steps;
  b.setAttribute('aria-label', `How far your post goes: ${steps}, ${R.name(n)}`);
  c.q('.cam-rline').textContent = R.line(n);
  for (const r of c.q('.cam-rpick').querySelectorAll('[data-v]')) {
    const v = +r.dataset.v;
    r.setAttribute('aria-checked', String(v === n));
    r.tabIndex = v === n ? 0 : -1;
    r.classList.toggle('in', v < n); // the steps it reaches on the way
  }
}
// Opens or closes the chooser (by itself: the other way from now).
function reachOpen(open) {
  const c = C;
  if (open === undefined) open = c.q('.cam-rpick').hidden;
  c.q('.cam-rpick').hidden = !open;
  c.q('.cam-reach').setAttribute('aria-expanded', String(open));
  c.q('.cam-reach').classList.toggle('on', open);
  if (open) reachPaint();
}

function sync() {
  const c = C;
  if (!c) return;
  const live = c.mode === 'live', rec = !!c.rec, video = c.mode === 'video';
  c.el.dataset.mode = c.mode;
  c.el.classList.toggle('rec', rec);
  c.view.hidden = video;
  c.q('.cam-clip').hidden = !video;
  c.q('.cam-fx').hidden = video || rec;
  c.q('.cam-row').hidden = !live;
  c.q('.cam-hint').hidden = !live || rec;
  c.q('.cam-send').hidden = live;
  c.q('.cam-time').hidden = !rec;
  c.q('[data-c="save"]').hidden = live;
  const snd = c.q('[data-c="sound"]'), clip = c.q('.cam-clip');
  snd.hidden = !video;
  snd.innerHTML = icon(clip.muted ? 'speakerOff' : 'speaker');
  snd.setAttribute('aria-label', clip.muted ? 'Turn the sound on' : 'Turn the sound off');
  const fl = c.q('[data-c="flash"]');
  fl.hidden = !live || rec || !c.stream || (!c.mirror && !c.torch);
  fl.setAttribute('aria-pressed', String(c.flash));
  fl.setAttribute('aria-label', c.flash ? 'Flash on' : 'Flash off');
  c.q('[data-c="close"]').setAttribute('aria-label', live ? 'Close the camera' : 'Discard and take another');
  c.q('[data-c="close"]').innerHTML = icon(live ? 'x' : 'back');
  const sh = c.q('.cam-shutter');
  sh.classList.toggle('rec', rec);
  sh.setAttribute('aria-label', rec ? 'Stop recording' : 'Take a photo. Hold to record a video.');
  for (const b of c.el.querySelectorAll('.cam-tg')) b.setAttribute('aria-pressed', String(c.to.has(b.dataset.to)));
  // A post's caption keeps to the streak's limits (js/streak.js). Going over: a
  // friendly pop-up, once each time (unless it's going to friends: then Send still can).
  const o = streak.over(c.q('.cam-cap').value), ov = c.q('.cam-over'), n = c.to.size;
  ov.hidden = !o.any;
  ov.textContent = o.any ? `Remove ${streak.extra(o)} from the caption to post${n ? ', or just send it' : ''}.` : '';
  if (!n && o.oe && !c.oe) streak.limitPop('emojis');
  else if (!n && o.ow && !c.ow) streak.limitPop('words');
  c.oe = !!o.oe; c.ow = !!o.ow;
  const post = c.q('.cam-post'), also = post.querySelector('small'), sendto = c.q('.cam-sendto');
  post.disabled = c.busy || o.any;
  also.hidden = !n;
  also.textContent = n ? `and send to ${toWho()}` : '';
  post.setAttribute('aria-label', n ? `Post, and send to ${toWho()}` : 'Post');
  sendto.classList.toggle('on', n > 0);
  sendto.setAttribute('aria-disabled', String(!n || !!c.busy));
  sendto.querySelector('.cam-sl').textContent = n ? `Send to ${toWho()}` : 'Send';
  reachPaint();
}

/* ---------- sending ---------- */

async function result() {
  const c = C;
  if (c.mode === 'video') return { kind: 'video', ...c.clip };
  still();
  const blob = await new Promise(r => c.view.toBlob(r, 'image/jpeg', 0.9));
  if (!blob) throw new Error('photo');
  return { kind: 'photo', blob, type: 'image/jpeg', w: c.view.width, h: c.view.height, dur: 0 };
}

const stamp = () => new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
const ext = t => ({ 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' }[t] || 'bin');

// posting: Post (and send to the friends chosen); or Send (only to them).
async function send(posting) {
  const c = C;
  if (c.busy) return;
  if (!posting && !c.to.size) { // Send, with nobody chosen yet
    const row = c.q('.cam-to');
    row.classList.remove('nudge');
    void row.offsetWidth;
    row.classList.add('nudge');
    toast(c.list.length ? 'Tap the friends to send it to' : 'Add friends to send them photos');
    return;
  }
  c.busy = true;
  reachOpen(false);
  const label = posting ? c.q('.cam-post b') : c.q('.cam-sendto .cam-sl');
  sync();
  label.textContent = posting ? 'Posting…' : 'Sending…';
  try {
    const m = await result();
    if (m.kind === 'video' && m.blob.size > A.maxFile) { toast(`That video is over ${Math.round(A.maxFile / 1048576)} MB`); return; }
    if (posting && m.blob.size > A.maxPost(m.type)) { toast(`Videos in posts can be up to ${Math.round(A.maxPost(m.type) / 1048576)} MB`); return; }
    const text = c.q('.cam-cap').value.trim();
    if (posting && streak.over(text).any) return;
    const file = new File([m.blob], `harmonie-${m.kind}-${stamp()}.${ext(m.type)}`, { type: m.type });
    const to = [...c.to], from = c.from, ai = m.kind === 'photo' ? c.shot?.ai || '' : '';
    // Each chat it goes to uses the words with it, and the photo or the
    // video's seconds (js/streak.js). Short of words: posting it too gives more.
    const need = to.length * A.cost(text, m);
    if (need && !A.canSend(need, posting)) {
      A.noWords(need, posting ? null : () => { if (C === c) send(true); });
      return;
    }
    close();
    for (const id of to) await A.send(id, file, text, m);
    const postId = posting ? await A.post(m, text, ai) : '';
    A.done({ to, postId, from, stay: c.stay });
  } catch (e) {
    console.warn(e);
    toast('That didn’t work. Try again.');
  } finally {
    if (C === c) { c.busy = false; c.q('.cam-post b').textContent = 'Post'; sync(); }
  }
}

async function save() {
  const c = C;
  try {
    const m = await result();
    const file = new File([m.blob], `harmonie-${m.kind}-${stamp()}.${ext(m.type)}`, { type: m.type });
    if (coarse() && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e?.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    if (C === c) toast('Saved');
  } catch { toast('Couldn’t save it'); }
}

/* ---------- hands and keys ---------- */

const coarse = () => matchMedia('(pointer: coarse)').matches;

function bind() {
  const c = C, el = c.el, sh = c.q('.cam-shutter');
  let press = 0, handled = false, keyHeld = false;
  // A tap lets any browser start a video it held back.
  el.addEventListener('pointerdown', () => { if (c.video.paused && c.stream) c.video.play().catch(() => {}); }, true);
  const down = () => {
    if (c.mode !== 'live' || c.rec || sh.disabled) return;
    clearTimeout(press);
    press = setTimeout(() => { press = 0; startVideo(); }, HOLD_MS);
  };
  const up = cancel => {
    if (press) { clearTimeout(press); press = 0; if (!cancel) photo(); }
    else if (c.rec) stopVideo();
  };
  sh.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    e.preventDefault();
    try { sh.setPointerCapture(e.pointerId); } catch {}
    handled = true;
    down();
  });
  sh.addEventListener('pointerup', () => up(false));
  sh.addEventListener('pointercancel', () => up(true));
  sh.addEventListener('contextmenu', e => e.preventDefault());
  sh.addEventListener('click', e => {
    e.preventDefault();
    if (handled) { handled = false; return; }
    if (c.rec) stopVideo(); else photo(); // a screen reader's tap
  });
  sh.addEventListener('keydown', e => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (e.repeat || keyHeld) return;
    keyHeld = true;
    handled = true;
    down();
  });
  sh.addEventListener('keyup', e => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    keyHeld = false;
    up(false);
    setTimeout(() => { handled = false; }, 0);
  });

  el.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b || C !== c) return;
    if (b.dataset.f !== undefined) return setFilter(+b.dataset.f);
    if (b.dataset.to) {
      if (c.to.has(b.dataset.to)) c.to.delete(b.dataset.to);
      else c.to.add(b.dataset.to);
      return sync();
    }
    if (b.dataset.v) { A.reach.set(+b.dataset.v); return reachPaint(); }
    switch (b.dataset.c) {
      case 'close': return c.mode === 'live' ? close() : retake();
      case 'gallery': return c.q('.cam-file').click();
      case 'flip': return flip();
      case 'flash': c.flash = !c.flash; return sync();
      case 'save': return save();
      case 'sound': { const v = c.q('.cam-clip'); v.muted = !v.muted; if (!v.muted) v.play().catch(() => {}); return sync(); }
      case 'reach': return reachOpen();
      case 'sendto': return send(false);
    }
  });
  c.q('.cam-send').addEventListener('submit', e => { e.preventDefault(); send(true); });
  // The arrow keys go along the steps, as in any group of radio buttons.
  c.q('.cam-rpick').addEventListener('keydown', e => {
    const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, Home: -A.reach.max, End: A.reach.max }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    A.reach.set(Math.max(1, Math.min(A.reach.max, A.reach.get() + d)));
    reachPaint();
    c.q(`.cam-rpick [data-v="${A.reach.get()}"]`).focus();
  });
  c.q('.cam-cap').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
  c.q('.cam-cap').addEventListener('input', () => C === c && sync());
  c.q('.cam-file').addEventListener('change', e => { const f = e.target.files?.[0]; e.target.value = ''; pick(f); });

  // Swipe across the picture for the next filter.
  const stage = c.q('.cam-stage');
  let sx = 0, sy = 0, sid = null;
  stage.addEventListener('pointerdown', e => { sid = e.pointerId; sx = e.clientX; sy = e.clientY; });
  stage.addEventListener('pointerup', e => {
    if (e.pointerId !== sid) return;
    sid = null;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (c.mode !== 'video' && !c.rec && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) setFilter(c.fi + (dx < 0 ? 1 : -1));
  });
  stage.addEventListener('dblclick', () => { if (c.mode === 'live') flip(); });

  addEventListener('keydown', onKey, true);
  document.addEventListener('visibilitychange', onVis);
  addEventListener('resize', onResize);
}

function onKey(e) {
  const c = C;
  if (!c) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return !c.q('.cam-rpick').hidden ? reachOpen(false) : c.mode === 'live' ? close() : retake(); }
  if (e.target.closest?.('input, textarea')) return;
  if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && c.mode !== 'video' && !c.rec && !e.target.closest?.('.cam-to, .cam-rpick')) {
    e.preventDefault();
    setFilter(c.fi + (e.key === 'ArrowRight' ? 1 : -1));
  }
  // Keep the keyboard inside the camera.
  if (e.key === 'Tab') {
    const f = [...c.el.querySelectorAll('button:not([hidden]):not([disabled]), input:not([type=file])')].filter(x => x.offsetParent);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement), n = e.shiftKey ? i - 1 : i + 1;
    if (n < 0 || n >= f.length || i < 0) { e.preventDefault(); f[n < 0 ? f.length - 1 : 0].focus(); }
  }
}

// Leaving harmonie lets go of the camera; coming back takes it again.
function onVis() {
  const c = C;
  if (!c) return;
  if (document.hidden) {
    if (c.rec) stopVideo();
    if (c.mode === 'live') { cancelAnimationFrame(c.raf); stopStream(c); }
  } else if (c.mode === 'live' && !c.stream && !c.q('.cam-shutter').disabled) start();
}

function onResize() {
  if (C?.mode === 'photo' && C.shot && C.shot.crop[2] < 1 && !C.busy) still();
}

async function flip() {
  const c = C;
  if (c.mode !== 'live' || c.rec) return;
  const vt = c.stream?.getVideoTracks()[0], set = vt?.getSettings?.() || {};
  if (set.facingMode || coarse()) { c.facing = c.facing === 'user' ? 'environment' : 'user'; c.devId = ''; }
  else if (c.cams?.length > 1) {
    const i = c.cams.findIndex(d => d.deviceId === set.deviceId);
    c.devId = c.cams[(i + 1) % c.cams.length].deviceId;
  }
  c.flash = false;
  stopStream(c);
  await start();
}
