// Message effects. Some words fill the screen for a few seconds: "happy
// birthday" sends balloons up, "congratulations" fires confetti, and so on.
// Emoji sent on their own come alive in the chat. Everything here is drawn on
// this device from the message's words: nothing extra travels.
//
// To add an effect: a line in PHRASES (the words, as a pattern) and a function
// of the same name in EFFECTS (what it draws, with add() and spawn()).

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let H = { on: () => true, sounds: () => false };
export function setup(hooks) { H = { ...H, ...hooks }; }

/* ---------- which words do what ---------- */

// Checked in this order: the first that matches wins.
const PHRASES = [
  ['emily', /\bemily\s+is\s+the\s+best\b/],
  ['birthday', /\b(happy|joyeux|bon|feliz)\s+(birthday|b-?day|anniversaire|anniv|cumpleaños|cumple)\b|\bhbd\b/],
  ['newyear', /\b(happy\s+new\s+year|bonne\s+ann[ée]e|feliz\s+a[ñn]o\s+nuevo)\b/],
  ['christmas', /\b(merry\s+(christmas|xmas)|happy\s+holidays|joyeux\s+no[ëe]l|feliz\s+navidad)\b/],
  ['confetti', /\b(congrats|congratulations|congratz|f[ée]licitations|felicidades|felicitaciones|well\s+done|bravo)\b/],
  ['love', /\b(i\s+love\s+(you|u)|love\s+(you|u)|luv\s+(you|u)|ily|je\s+t'aime|te\s+quiero|te\s+amo)\b/],
  ['goodnight', /\b(good\s?night|nighty?\s+night|sweet\s+dreams|bonne\s+nuit|buenas\s+noches)\b/],
];
const norm = t => String(t || '').toLowerCase().normalize('NFC').replace(/[’‘`]/g, "'");

// The effect a message's words call for, or ''.
export function effectOf(text) {
  const t = norm(text);
  if (!t || t.length > 2000) return '';
  for (const [name, re] of PHRASES) if (re.test(t)) return name;
  return '';
}
// The secret: this message is a sign.
export const secret = text => effectOf(text) === 'emily';

// How an emoji sent on its own moves.
const MOVES = [
  ['beat', /❤|🧡|💛|💚|💙|💜|🖤|🤍|🤎|💖|💗|💓|💕|💞|💘|💝|❣|♥/u],
  ['love', /😍|🥰|😘|😻/u],
  ['laugh', /😂|🤣|😆|😹|😅|😁/u],
  ['wave', /👋/u],
  ['flame', /🔥/u],
  ['party', /🎉|🥳|🎊|🎂|🎈|🍾|🎁/u],
  ['bump', /👍|👏|💪|🙌|👊|✊|🤝|✌|🫶/u],
  ['sad', /😢|😭|🥺|😿|😞|😔/u],
  ['shock', /😮|😱|🤯|😲|😳|🙀/u],
  ['spin', /⭐|🌟|✨|💫/u],
  ['cool', /😎/u],
  ['think', /🤔|🧐/u],
  ['float', /👻|💀|🦋|🕊|☁/u],
];
export function moveOf(text) {
  for (const [k, re] of MOVES) if (re.test(text || '')) return k;
  return 'pop';
}

/* ---------- when to play ---------- */

const played = new Set(); // message ids whose effect has played
const live = new Map(); // message id -> an animation in the chat that's still going

// m: a message. how: 'sent' (by you, now), 'got' (arrived while you look),
// 'opened' (unread when you opened the chat), 'again' (asked to replay).
export function message(m, big, how) {
  if (!H.on() || !m || m.del || (how !== 'again' && played.has(m.id))) return false;
  const name = m.file ? '' : effectOf(m.text);
  if (!name && !big) return false;
  played.add(m.id);
  if (name === 'emily') mark(m.id, 'neon');
  else if (big) mark(m.id, moveOf(m.text));
  if (name) play(name);
  return true;
}
// Opening a chat: the newest unread effect plays, and the last unread emoji move.
export function opened(list, isBig) {
  if (!H.on()) return;
  const fresh = list.filter(m => !played.has(m.id) && !m.del);
  const eff = [...fresh].reverse().find(m => effectOf(m.text) && !m.file);
  const bigs = fresh.filter(m => isBig(m)).slice(-3);
  for (const m of fresh) played.add(m.id);
  setTimeout(() => {
    if (eff) { if (effectOf(eff.text) === 'emily') mark(eff.id, 'neon'); play(effectOf(eff.text)); }
    bigs.forEach((m, i) => setTimeout(() => mark(m.id, moveOf(m.text)), i * 250));
    H.repaint?.();
  }, 350);
}

/* ---------- emoji that move, and the sign that lights up ---------- */

const KEYS = {
  beat: [[{ transform: 'scale(1)' }, { transform: 'scale(1.3)', offset: 0.14 }, { transform: 'scale(1)', offset: 0.3 }, { transform: 'scale(1.22)', offset: 0.44 }, { transform: 'scale(1)', offset: 0.64 }, { transform: 'scale(1)' }], { duration: 1100, iterations: 2 }],
  love: [[{ transform: 'scale(1) rotate(0)' }, { transform: 'scale(1.25) rotate(-8deg)', offset: 0.25 }, { transform: 'scale(1.1) rotate(6deg)', offset: 0.5 }, { transform: 'scale(1.2) rotate(-4deg)', offset: 0.75 }, { transform: 'scale(1) rotate(0)' }], { duration: 1500 }],
  laugh: [[{ transform: 'rotate(0) translateY(0)' }, { transform: 'rotate(-16deg) translateY(-8px)', offset: 0.12 }, { transform: 'rotate(14deg) translateY(0)', offset: 0.25 }, { transform: 'rotate(-14deg) translateY(-8px)', offset: 0.38 }, { transform: 'rotate(12deg) translateY(0)', offset: 0.5 }, { transform: 'rotate(-10deg) translateY(-5px)', offset: 0.62 }, { transform: 'rotate(8deg)', offset: 0.75 }, { transform: 'rotate(0) translateY(0)' }], { duration: 1500 }],
  wave: [[{ transform: 'rotate(0)' }, { transform: 'rotate(-22deg)', offset: 0.15 }, { transform: 'rotate(20deg)', offset: 0.32 }, { transform: 'rotate(-18deg)', offset: 0.5 }, { transform: 'rotate(16deg)', offset: 0.68 }, { transform: 'rotate(-8deg)', offset: 0.84 }, { transform: 'rotate(0)' }], { duration: 1600, origin: '70% 85%' }],
  flame: [[{ transform: 'scale(1, 1)', filter: 'brightness(1)' }, { transform: 'scale(1.08, 1.2) translateY(-5%)', filter: 'brightness(1.3)', offset: 0.3 }, { transform: 'scale(.95, 1)', filter: 'brightness(1)', offset: 0.6 }, { transform: 'scale(1.05, 1.12) translateY(-3%)', filter: 'brightness(1.2)', offset: 0.8 }, { transform: 'scale(1, 1)', filter: 'brightness(1)' }], { duration: 550, iterations: 4, origin: '50% 90%' }],
  party: [[{ transform: 'scale(.3) rotate(-30deg)', opacity: 0.3 }, { transform: 'scale(1.35) rotate(12deg)', opacity: 1, offset: 0.35 }, { transform: 'scale(.92) rotate(-6deg)', offset: 0.6 }, { transform: 'scale(1.06) rotate(3deg)', offset: 0.8 }, { transform: 'scale(1) rotate(0)' }], { duration: 900 }],
  bump: [[{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(-22%) scale(1.18)', offset: 0.22 }, { transform: 'translateY(0) scale(.94, 1.04)', offset: 0.42 }, { transform: 'translateY(-10%) scale(1.06)', offset: 0.62 }, { transform: 'translateY(0) scale(1)' }], { duration: 1000 }],
  sad: [[{ transform: 'translateY(0) rotate(0)' }, { transform: 'translateY(8%) rotate(-7deg)', offset: 0.3 }, { transform: 'translateY(5%) rotate(6deg)', offset: 0.6 }, { transform: 'translateY(0) rotate(0)' }], { duration: 1800 }],
  shock: [[{ transform: 'scale(1)' }, { transform: 'scale(1.5)', offset: 0.18 }, { transform: 'scale(1.35) rotate(-5deg)', offset: 0.36 }, { transform: 'scale(1.35) rotate(5deg)', offset: 0.5 }, { transform: 'scale(1.3) rotate(-3deg)', offset: 0.64 }, { transform: 'scale(1) rotate(0)' }], { duration: 1300 }],
  spin: [[{ transform: 'rotate(0) scale(1)' }, { transform: 'rotate(360deg) scale(1.35)', offset: 0.5 }, { transform: 'rotate(720deg) scale(1)' }], { duration: 1500, easing: 'cubic-bezier(.3,.1,.3,1)' }],
  cool: [[{ transform: 'translateX(-40%) rotate(-18deg)', opacity: 0 }, { transform: 'translateX(8%) rotate(6deg)', opacity: 1, offset: 0.45 }, { transform: 'translateX(0) rotate(0)', offset: 0.7 }, { transform: 'rotate(-6deg)', offset: 0.85 }, { transform: 'rotate(0)' }], { duration: 1100 }],
  think: [[{ transform: 'rotate(0)' }, { transform: 'rotate(-14deg)', offset: 0.25 }, { transform: 'rotate(-10deg) translateY(-4%)', offset: 0.6 }, { transform: 'rotate(0)' }], { duration: 2200, origin: '50% 100%' }],
  float: [[{ transform: 'translateY(0) rotate(0)' }, { transform: 'translateY(-18%) rotate(-6deg)', offset: 0.5 }, { transform: 'translateY(0) rotate(0)' }], { duration: 1600, iterations: 2 }],
  pop: [[{ transform: 'scale(.3)', opacity: 0.2 }, { transform: 'scale(1.28)', opacity: 1, offset: 0.4 }, { transform: 'scale(.92)', offset: 0.65 }, { transform: 'scale(1)' }], { duration: 750 }],
  neon: [[{ opacity: 0.12 }, { opacity: 1, offset: 0.08 }, { opacity: 0.25, offset: 0.13 }, { opacity: 1, offset: 0.2 }, { opacity: 0.45, offset: 0.26 }, { opacity: 1, offset: 0.34 }, { opacity: 1 }], { duration: 1500, easing: 'steps(1)' }],
};
const BURST = { party: 'confetti', love: 'hearts', spin: 'stars', beat: 'hearts' };

function mark(id, kind) {
  const k = KEYS[kind] ? kind : 'pop';
  const [frames, o] = KEYS[k];
  live.set(id, { k, start: performance.now(), total: o.duration * (o.iterations || 1) + 100 });
  H.repaint?.();
}

// After the chat is drawn again: the elements are new, so the animations
// carry on from where they were.
export function after(root) {
  if (!live.size || !root) return;
  const t = performance.now();
  for (const [id, a] of live) {
    const gone = t - a.start;
    if (gone > a.total) { live.delete(id); continue; }
    const bub = root.querySelector(`.msg[data-id="${id}"] .bub`);
    const el = bub?.querySelector('.txt');
    if (!el || el.dataset.fx === String(a.start)) continue;
    el.dataset.fx = a.start;
    const [frames, o] = KEYS[a.k];
    if (calm() && a.k !== 'neon') continue;
    if (o.origin) el.style.transformOrigin = o.origin;
    const an = el.animate(frames, { duration: o.duration, iterations: o.iterations || 1, easing: o.easing || 'ease-in-out' });
    an.currentTime = gone;
    if (gone < 120 && BURST[a.k]) setTimeout(() => burstAt(bub, BURST[a.k]), 80);
  }
}

/* ---------- the screen effects ---------- */

let cvs = null, g = null, W = 0, Hh = 0, dpr = 1, raf = 0, prev = 0, clock = 0;
let parts = [], born = [];
const spawns = [];

function ensure() {
  if (cvs?.isConnected) return;
  cvs = document.createElement('canvas');
  cvs.className = 'fx';
  cvs.setAttribute('aria-hidden', 'true');
  document.body.append(cvs);
  g = cvs.getContext('2d');
  size();
}
function size() {
  if (!cvs) return;
  dpr = Math.min(2, devicePixelRatio || 1);
  W = innerWidth; Hh = innerHeight;
  cvs.width = Math.round(W * dpr); cvs.height = Math.round(Hh * dpr);
}
addEventListener('resize', size);

const add = p => { born.push({ age: 0, life: 6, x: 0, y: 0, vx: 0, vy: 0, r: 0, vr: 0, s: 10, ph: rnd(0, TAU), ...p }); };
// n things, one every `every` seconds, starting `wait` seconds from now.
const spawn = (n, every, fn, wait = 0) => spawns.push({ n, every, fn, next: clock + wait });

function start() {
  ensure();
  if (raf) return;
  prev = performance.now();
  raf = requestAnimationFrame(frame);
}
function frame(t) {
  const dt = Math.min(0.05, (t - prev) / 1000);
  prev = t;
  clock += dt;
  for (let i = spawns.length - 1; i >= 0; i--) {
    const s = spawns[i];
    while (s.n > 0 && s.next <= clock) { s.fn(); s.n--; s.next += s.every; }
    if (s.n <= 0) spawns.splice(i, 1);
  }
  parts.push(...born);
  born = [];
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, Hh);
  let n = 0;
  for (const p of parts) {
    p.age += dt;
    if (p.age >= p.life || (p.up && p.y < -p.s * 2.2) || (p.down && p.y > Hh + p.s * 2)) { p.end?.(p); continue; }
    step(p, dt);
    draw(p);
    parts[n++] = p;
  }
  parts.length = n;
  if (parts.length || born.length || spawns.length) raf = requestAnimationFrame(frame);
  else { raf = 0; g.clearRect(0, 0, W, Hh); cvs.remove(); cvs = null; }
}

function step(p, dt) {
  p.vx += (p.ax || 0) * dt;
  p.vy += (p.ay || 0) * dt;
  if (p.drag) { const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; }
  p.x += p.vx * dt + (p.sway ? Math.cos(p.age * (p.swf || 1.5) + p.ph) * p.sway * dt : 0);
  p.y += p.vy * dt;
  p.r += p.vr * dt;
  if (p.tick) p.tick(p);
}

// Fades in and out at the ends of its life (or stays: fade false).
const alpha = p => (p.fade === false ? 1 : Math.max(0, Math.min(1, p.age / (p.fin || 0.2), (p.life - p.age) / (p.fout || 0.6))));

function draw(p) {
  const a = alpha(p);
  if (a <= 0) return;
  g.save();
  g.globalAlpha = a;
  switch (p.kind) {
    case 'veil': {
      const k = Math.sin(Math.PI * Math.min(1, p.age / p.life));
      g.globalAlpha = Math.min(1, k * 1.6) * p.dark;
      const grd = g.createLinearGradient(0, 0, 0, Hh);
      grd.addColorStop(0, p.top); grd.addColorStop(1, p.bottom);
      g.fillStyle = grd;
      g.fillRect(0, 0, W, Hh);
      break;
    }
    case 'balloon': drawBalloon(p); break;
    case 'conf': {
      g.translate(p.x, p.y);
      g.rotate(p.r);
      g.scale(1, Math.cos(p.age * p.flip + p.ph));
      g.fillStyle = p.color;
      if (p.round) { g.beginPath(); g.arc(0, 0, p.s * 0.4, 0, TAU); g.fill(); } else g.fillRect(-p.s / 2, -p.s * 0.28, p.s, p.s * 0.56);
      break;
    }
    case 'heart': {
      g.translate(p.x, p.y);
      g.rotate(p.r + Math.sin(p.age * 2 + p.ph) * 0.15);
      const k = 1 + 0.07 * Math.sin(p.age * 9 + p.ph);
      g.scale(k, k);
      heart(p.s);
      g.fillStyle = p.color;
      g.fill();
      g.fillStyle = 'rgba(255,255,255,.35)';
      g.beginPath(); g.ellipse(-p.s * 0.22, -p.s * 0.2, p.s * 0.09, p.s * 0.06, -0.6, 0, TAU); g.fill();
      break;
    }
    case 'spark': {
      g.globalCompositeOperation = 'lighter';
      const k = 1 - p.age / p.life;
      g.strokeStyle = p.color;
      g.lineWidth = p.s * k;
      g.lineCap = 'round';
      g.beginPath(); g.moveTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045); g.lineTo(p.x, p.y); g.stroke();
      break;
    }
    case 'rocket': {
      g.globalCompositeOperation = 'lighter';
      g.strokeStyle = p.color;
      g.lineWidth = 2.6;
      g.lineCap = 'round';
      g.beginPath(); g.moveTo(p.x - p.vx * 0.06, p.y - p.vy * 0.06); g.lineTo(p.x, p.y); g.stroke();
      break;
    }
    case 'flake': {
      g.translate(p.x, p.y);
      if (p.big) {
        g.rotate(p.r);
        g.strokeStyle = 'rgba(120,160,210,.55)'; g.lineWidth = 3.4; g.lineCap = 'round';
        flake(p.s); g.stroke();
        g.strokeStyle = '#fff'; g.lineWidth = 1.6;
        flake(p.s); g.stroke();
      } else {
        g.fillStyle = 'rgba(110,150,200,.45)';
        g.beginPath(); g.arc(0, 0, p.s + 1, 0, TAU); g.fill();
        g.fillStyle = '#fff';
        g.beginPath(); g.arc(0, 0, p.s, 0, TAU); g.fill();
      }
      break;
    }
    case 'star': {
      g.globalAlpha = a * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(p.age * p.tw + p.ph)));
      g.translate(p.x, p.y);
      g.rotate(p.r);
      sparkle(p.s);
      g.fillStyle = p.color;
      g.fill();
      break;
    }
    case 'moon': {
      g.translate(p.x, p.y);
      g.beginPath(); g.arc(0, 0, p.s, 0, TAU); g.clip();
      g.beginPath(); g.arc(0, 0, p.s, 0, TAU); g.arc(p.s * 0.45, -p.s * 0.25, p.s * 0.92, 0, TAU, true);
      g.fillStyle = '#ffe9a8';
      g.shadowColor = 'rgba(255,230,150,.9)'; g.shadowBlur = 22;
      g.fill();
      break;
    }
    case 'emoji': {
      g.translate(p.x, p.y);
      g.rotate(p.r);
      g.drawImage(glyph(p.e), -p.s / 2, -p.s / 2, p.s, p.s);
      break;
    }
  }
  g.restore();
}

function drawBalloon(p) {
  const s = p.s;
  g.translate(p.x, p.y);
  g.rotate(Math.sin(p.age * 1.6 + p.ph) * 0.12);
  g.strokeStyle = 'rgba(70,72,82,.5)';
  g.lineWidth = 1.3;
  g.beginPath();
  g.moveTo(0, s * 0.56);
  const w = Math.sin(p.age * 3 + p.ph) * s * 0.12;
  g.bezierCurveTo(w + s * 0.14, s * 0.85, -w - s * 0.14, s * 1.15, w * 0.5, s * 1.5);
  g.stroke();
  g.fillStyle = p.color;
  g.beginPath(); g.moveTo(-s * 0.075, s * 0.585); g.lineTo(s * 0.075, s * 0.585); g.lineTo(0, s * 0.5); g.closePath(); g.fill();
  const grd = g.createRadialGradient(-s * 0.16, -s * 0.2, s * 0.04, 0, 0, s * 0.62);
  grd.addColorStop(0, p.light);
  grd.addColorStop(1, p.color);
  g.fillStyle = grd;
  g.beginPath(); g.ellipse(0, 0, s * 0.42, s * 0.52, 0, 0, TAU); g.fill();
  g.fillStyle = 'rgba(255,255,255,.5)';
  g.beginPath(); g.ellipse(-s * 0.17, -s * 0.24, s * 0.065, s * 0.13, -0.45, 0, TAU); g.fill();
}

function heart(s) {
  g.beginPath();
  g.moveTo(0, s * 0.32);
  g.bezierCurveTo(-s * 0.1, s * 0.24, -s * 0.52, -0.02 * s, -s * 0.5, -s * 0.2);
  g.bezierCurveTo(-s * 0.48, -s * 0.46, -s * 0.16, -s * 0.54, 0, -s * 0.3);
  g.bezierCurveTo(s * 0.16, -s * 0.54, s * 0.48, -s * 0.46, s * 0.5, -s * 0.2);
  g.bezierCurveTo(s * 0.52, -0.02 * s, s * 0.1, s * 0.24, 0, s * 0.32);
  g.closePath();
}
function sparkle(s) {
  g.beginPath();
  g.moveTo(0, -s);
  g.quadraticCurveTo(s * 0.18, -s * 0.18, s, 0);
  g.quadraticCurveTo(s * 0.18, s * 0.18, 0, s);
  g.quadraticCurveTo(-s * 0.18, s * 0.18, -s, 0);
  g.quadraticCurveTo(-s * 0.18, -s * 0.18, 0, -s);
  g.closePath();
}
function flake(s) {
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6, c = Math.cos(a), d = Math.sin(a);
    g.moveTo(0, 0); g.lineTo(c * s, d * s);
    const bx = c * s * 0.6, by = d * s * 0.6, a1 = a + 0.6, a2 = a - 0.6;
    g.moveTo(bx, by); g.lineTo(bx + Math.cos(a1) * s * 0.28, by + Math.sin(a1) * s * 0.28);
    g.moveTo(bx, by); g.lineTo(bx + Math.cos(a2) * s * 0.28, by + Math.sin(a2) * s * 0.28);
  }
}

const glyphs = new Map();
function glyph(e) {
  let c = glyphs.get(e);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = 96;
  const x = c.getContext('2d');
  x.font = '76px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(e, 48, 54);
  glyphs.set(e, c);
  return c;
}

const BALLOONS = ['#ff4d6d', '#ff8c42', '#ffc93c', '#3ddc97', '#1fd1b2', '#4cc9f0', '#4361ee', '#9b5de5', '#f15bb5'];
const CONF = ['#ff4d6d', '#ff9f1c', '#ffd23f', '#3ddc97', '#1fd1b2', '#4cc9f0', '#4361ee', '#9b5de5', '#f15bb5', '#ffffff'];
const lighter = hex => {
  const n = parseInt(hex.slice(1), 16), m = c => Math.round(c + (255 - c) * 0.55);
  return `rgb(${m(n >> 16)},${m((n >> 8) & 255)},${m(n & 255)})`;
};

// Confetti from both bottom corners, up and in, then fluttering down.
function cannons(n, colors = CONF, wait = 0) {
  spawn(n, 0.004, () => {
    const left = Math.random() < 0.5, a = rnd(-1.38, -0.92), v = Hh * rnd(1.25, 2.05);
    add({ kind: 'conf', x: left ? -6 : W + 6, y: Hh * 0.92, vx: (left ? 1 : -1) * Math.cos(a) * v, vy: Math.sin(a) * v,
      ay: Hh * 1.05, drag: 1.7, r: rnd(0, TAU), vr: rnd(-9, 9), flip: rnd(6, 14), s: rnd(7, 12), round: Math.random() < 0.18,
      color: pick(colors), life: rnd(3.2, 4.4), fout: 0.8, down: true });
  }, wait);
}

const EFFECTS = {
  birthday() {
    cannons(70);
    spawn(26, 0.085, () => {
      const c = pick(BALLOONS);
      add({ kind: 'balloon', x: rnd(0.04, 0.96) * W, y: Hh + rnd(50, 140), vy: -Hh * rnd(0.3, 0.42), s: rnd(48, 76), color: c, light: lighter(c),
        sway: rnd(14, 32), swf: rnd(1.1, 2), life: 9, fade: false, up: true });
    }, 0.15);
    spawn(8, 0.25, () => add({ kind: 'emoji', e: pick(['🎂', '🎁', '🎉', '🥳', '🎂']), x: rnd(0.08, 0.92) * W, y: Hh + 40, vy: -Hh * rnd(0.34, 0.44),
      s: rnd(34, 50), sway: 22, swf: 1.5, vr: rnd(-0.5, 0.5), life: 9, fade: false, up: true }), 0.5);
  },
  // Not for words: Posts plays it for a day of your streak. Sparks fly from
  // the middle, and embers rise from the bottom.
  streak() {
    const x = W / 2, y = Hh * 0.4, FIRE = ['#ff4d1f', '#ff8a3d', '#ffb347', '#ffd23f', '#fff1c1'];
    for (let i = 0; i < 48; i++) {
      const a = rnd(0, TAU), v = Hh * rnd(0.08, 0.3);
      add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - Hh * 0.06, ay: Hh * 0.16, drag: 1.4, s: rnd(2, 3.6), color: pick(FIRE), life: rnd(0.8, 1.5), fin: 0.01, fout: 0.6 });
    }
    spawn(34, 0.05, () => add({ kind: 'spark', x: rnd(0.06, 0.94) * W, y: Hh + 8, vx: rnd(-16, 16), vy: -Hh * rnd(0.2, 0.36), drag: 0.15, s: rnd(2.2, 4.4),
      color: pick(FIRE), life: rnd(1.6, 2.6), fin: 0.1, fout: 0.9 }), 0.1);
  },
  confetti() {
    cannons(150);
    spawn(60, 0.02, () => add({ kind: 'conf', x: rnd(0, W), y: -12, vx: rnd(-40, 40), vy: Hh * rnd(0.12, 0.3), ay: Hh * 0.18, drag: 0.6,
      r: rnd(0, TAU), vr: rnd(-7, 7), flip: rnd(5, 12), s: rnd(7, 12), color: pick(CONF), life: 5, down: true }), 0.5);
  },
  love() {
    spawn(30, 0.075, () => add({ kind: 'heart', x: rnd(0.05, 0.95) * W, y: Hh + 30, vy: -Hh * rnd(0.26, 0.42), s: rnd(22, 50),
      color: pick(['#ff2e63', '#ff5c8a', '#ff8fab', '#e5383b', '#f72585', '#ff4d6d']), sway: rnd(18, 40), swf: rnd(1.2, 2.2), r: rnd(-0.3, 0.3), life: 7, up: true, fout: 1 }));
  },
  newyear() {
    add({ kind: 'veil', top: 'rgb(8,10,32)', bottom: 'rgb(30,20,60)', dark: 0.62, life: 5.6, fade: false });
    spawn(9, 0.42, () => {
      const hue = rnd(0, 360);
      add({ kind: 'rocket', x: rnd(0.15, 0.85) * W, y: Hh + 10, vx: rnd(-40, 40), vy: -Hh * rnd(1.05, 1.32), ay: Hh * 0.95, color: `hsl(${hue},100%,70%)`, life: 2.2, fade: false,
        tick: p => { if (p.vy > -Hh * 0.12) { p.life = 0; boom(p.x, p.y, hue); } } });
    }, 0.2);
  },
  christmas() {
    // A wintry sky, so white snow shows on a white screen too.
    add({ kind: 'veil', top: 'rgb(36,70,120)', bottom: 'rgb(120,160,210)', dark: 0.42, life: 6, fade: false });
    spawn(130, 0.026, () => add({ kind: 'flake', x: rnd(-0.05, 1.05) * W, y: -10, vy: Hh * rnd(0.2, 0.34), sway: rnd(12, 30), swf: rnd(0.8, 1.8),
      s: rnd(2.5, 6), life: 5.6, down: true, fout: 1 }));
    spawn(14, 0.22, () => add({ kind: 'flake', big: true, x: rnd(0.05, 0.95) * W, y: -24, vy: Hh * rnd(0.2, 0.3), sway: 20, swf: 1, vr: rnd(-1, 1),
      s: rnd(11, 19), life: 5.6, down: true, fout: 1 }), 0.2);
  },
  goodnight() {
    add({ kind: 'veil', top: 'rgb(10,14,40)', bottom: 'rgb(36,30,80)', dark: 0.55, life: 4.6, fade: false });
    add({ kind: 'moon', x: W * 0.78, y: Hh * 0.2, vy: -8, s: Math.min(W, Hh) * 0.08, life: 4.4, fin: 0.8, fout: 1.2 });
    spawn(46, 0.03, () => add({ kind: 'star', x: rnd(0.03, 0.97) * W, y: rnd(0.04, 0.75) * Hh, s: rnd(3, 9), tw: rnd(3, 7), r: rnd(0, 0.6),
      color: pick(['#fff6c8', '#ffffff', '#ffe08a']), life: rnd(2.6, 4), fin: 0.5, fout: 1 }), 0.15);
  },
  emily() {
    yeah();
    cannons(110, ['#ff4fd8', '#ffd23f', '#ffffff', '#b388ff', '#ff8fab']);
    spawn(26, 0.05, () => add({ kind: 'star', x: rnd(0.08, 0.92) * W, y: rnd(0.1, 0.7) * Hh, s: rnd(6, 16), tw: rnd(4, 8), r: rnd(0, 0.8),
      color: pick(['#ffd23f', '#ff4fd8', '#ffffff']), life: rnd(1.4, 2.4), fin: 0.15, fout: 0.8 }), 0.1);
  },
};

function boom(x, y, hue) {
  const n = 70, ring = Math.random() < 0.5;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd(-0.05, 0.05), v = Hh * (ring ? rnd(0.3, 0.34) : rnd(0.08, 0.38));
    add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: Hh * 0.22, drag: 1.3, s: rnd(2, 3.4),
      color: `hsl(${(hue + rnd(-25, 25) + 360) % 360},100%,${rnd(60, 78)}%)`, life: rnd(1.1, 1.8), fin: 0.01, fout: 0.7 });
  }
  if (Math.random() < 0.6) for (let i = 0; i < 18; i++) {
    const a = rnd(0, TAU), v = Hh * rnd(0.04, 0.12);
    add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: Hh * 0.1, drag: 1, s: 2, color: '#fff8e0', life: rnd(1.4, 2), fin: 0.01 });
  }
}

// A few bits around an emoji in the chat.
function burstAt(el, kind) {
  if (!el?.isConnected || calm()) return;
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  start();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  for (let i = 0; i < (kind === 'confetti' ? 22 : 9); i++) {
    const a = rnd(0, TAU), v = rnd(90, 220);
    if (kind === 'confetti') add({ kind: 'conf', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, ay: 420, drag: 1.6, r: rnd(0, TAU), vr: rnd(-9, 9), flip: rnd(6, 12), s: rnd(5, 8), color: pick(CONF), life: 1.6, fout: 0.6 });
    else if (kind === 'hearts') add({ kind: 'heart', x: x + rnd(-14, 14), y, vx: rnd(-30, 30), vy: -rnd(70, 140), s: rnd(10, 18), color: pick(['#ff2e63', '#ff5c8a', '#ff8fab']), sway: 14, life: 1.6, fout: 0.7 });
    else add({ kind: 'star', x: x + rnd(-30, 30), y: y + rnd(-30, 30), s: rnd(4, 8), tw: 8, color: pick(['#ffd23f', '#ffffff']), life: 1.1, fin: 0.1, fout: 0.5 });
  }
}

// The screen effect for a word, now. Reduced motion: a calm version.
export function play(name) {
  if (!EFFECTS[name] || document.hidden) return;
  if (calm()) return quiet(name);
  start();
  EFFECTS[name]();
}
function quiet(name) {
  if (name === 'emily') return yeah(true);
  const e = { birthday: '🎈', newyear: '🎆', christmas: '❄️', confetti: '🎉', love: '💖', goodnight: '🌙', streak: '🔥' }[name];
  if (!e) return;
  const el = document.createElement('div');
  el.className = 'fx-calm';
  el.textContent = e;
  document.body.append(el);
  setTimeout(() => el.remove(), 1800);
}

/* ---------- the secret ---------- */

function yeah(still) {
  const el = document.createElement('div');
  el.className = 'fx-yeah' + (still ? ' still' : '');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<span>YEAH!</span>';
  document.body.append(el);
  setTimeout(() => el.remove(), 2300);
  // Out loud too, when harmonie's sounds are on and the browser allows it.
  try {
    if (H.sounds() && 'speechSynthesis' in window && navigator.userActivation?.hasBeenActive !== false) {
      const u = new SpeechSynthesisUtterance('Yeah!');
      u.pitch = 1.35; u.rate = 1.05;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    }
  } catch {}
}
