// harmonie's ringtone: a big, bright beat made for harmonie. A kick and a clap
// that hit hard, a deep 808 bass, wide shiny chords that pump with the kick,
// the harmonie tune on a lead synth with bells, an 8-bit answer, and a fill
// that builds up and drops back into the start. All of it is written out here
// note by note and played into a sound buffer: no audio files, no samples, and
// it sounds the same everywhere.
//
// The tune goes up and down the chords D, A, B minor, then G and A, three notes
// to a bar in a 3-3-2 rhythm, and the kick bounces on the same 3-3-2: eight
// bars at 144 beats a minute, 13⅓ seconds, made to go round and round.

export const BPM = 144;
const STEP = 60 / BPM / 4; // a sixteenth note, in seconds
const BARS = 8;
export const SECONDS = BARS * 16 * STEP;
const TAIL = 2; // what still rings after the last bar: laid over the first
const FLOOR = 1e-4; // quieter than this is silence

export const hz = m => 440 * 2 ** ((m - 69) / 12); // MIDI note number to Hz

/* ---------- the score ---------- */

// The chords: the synths' notes, and the 808's.
const CHORDS = {
  D: [[62, 66, 69, 76], 38],
  A: [[61, 64, 69, 76], 33],
  Bm: [[62, 66, 71, 74], 35],
  G: [[62, 67, 71, 74], 31],
};
// Four bars, and in the fourth G, then A halfway.
const PROG = [['D'], ['A'], ['Bm'], ['G', 'A']];
// The harmonie tune: [sixteenth, MIDI note, sixteenths long].
const TUNE = [
  [0, 78, 3], [3, 81, 3], [6, 86, 4],                 // F#5 A5 D6
  [16, 88, 3], [19, 85, 3], [22, 81, 4],              // E6 C#6 A5
  [32, 78, 3], [35, 83, 3], [38, 86, 4],              // F#5 B5 D6
  [48, 86, 3], [51, 83, 3], [54, 79, 2], [56, 81, 6], // D6 B5 G5, A5
];
// The first time round a plucked synth answers it: [sixteenth, note].
const PLUCK = [
  [8, 69], [10, 74], [12, 78], [14, 74],
  [24, 69], [26, 73], [28, 76], [30, 73],
  [40, 71], [42, 74], [44, 78], [46, 74],
  [60, 76], [62, 79],
];
// The second time an 8-bit one does, in sixteenths...
const CHIP = [
  [8, 81], [9, 78], [10, 74], [11, 78], [12, 81], [13, 86], [14, 81], [15, 78],
  [24, 81], [25, 76], [26, 73], [27, 76], [28, 81], [29, 85], [30, 81], [31, 76],
  [40, 83], [41, 78], [42, 74], [43, 78], [44, 83], [45, 86], [46, 83], [47, 78],
  [56, 81], [57, 76], [58, 73], [59, 76],
];
// ...and powers up into the drop, in thirty-seconds.
const RISE = [64, 69, 73, 76, 81, 85, 88, 93].map((m, j) => [60 + j / 2, m]);

// How the synths sound (see voice()).
const SAW = { fc0: 9000, fc1: 3200, ftau: 0.35, q: 0.7, att: 0.006, sus: 0.85, dec: 0.5, rel: 0.08 };
const LEAD = { det: [-8, 0, 8], fc0: 9000, fc1: 1800, ftau: 0.14, q: 1, att: 0.002, sus: 0.5, dec: 0.3, rel: 0.06 };
const PLUCKY = { det: [-7, 7], fc0: 6500, fc1: 500, ftau: 0.07, q: 0.9, att: 0.001, sus: 0, dec: 0.3, rel: 0.05 };
const EIGHTBIT = { det: [0], pw: 0.25, fc0: 8000, fc1: 8000, ftau: 1, q: 0.6, att: 0.001, sus: 0.7, dec: 0.15, rel: 0.012, vib: 0.006 };

// Plays it all into two channels of `sr` samples a second: SECONDS long,
// ready to loop, peaking just below full scale.
export function render(sr = 44100) {
  const n = Math.ceil((SECONDS + TAIL) * sr), N = Math.round(SECONDS * sr);
  const d = desk(sr, n), rand = rng(2026), r = rng(12);
  const at = s => Math.round(s * STEP * sr);
  const vel = (v, j = 0.05) => v * (1 + (r() - 0.5) * 2 * j);
  const both = (list, fn) => { for (const p of [0, 64]) for (const [s, ...x] of list) fn(p + s, ...x); };

  // The drums, bar by bar. The fourth bar turns round with a few extra hits;
  // the last builds up, and stops dead just before the drop.
  const kicks = [], claps = [], hats = [], roll = [];
  for (let bar = 0; bar < BARS; bar++) {
    const s = bar * 16, last = bar === BARS - 1, turn = bar % 4 === 3 && !last, more = bar >= 4;
    for (const k of last ? [0, 3, 6, 8, 10] : turn ? [0, 3, 6, 10, 13] : [0, 3, 6, 10]) kicks.push([s + k, k ? 0.85 : 1]);
    claps.push([s + 4, 1]);
    if (!last) claps.push([s + 12, 1]);
    if (turn) claps.push([s + 15, 0.45]);
    for (let k = 0; k < (last ? 12 : 16); k++) {
      if ((bar % 4 === 1 && k >= 14) || (turn && k >= 12)) break;
      if (k === 14 && bar % 2 === 0) hats.push([s + k, 0.55, true]);
      else hats.push([s + k, k % 4 === 2 ? 0.85 : k % 4 === 0 ? 0.5 : more ? 0.3 : 0.18, false]);
    }
    if (bar % 4 === 1) for (let j = 0; j < 4; j++) hats.push([s + 14 + j / 2, 0.35 + 0.15 * j, false]);
    if (turn) for (let j = 0; j < 6; j++) hats.push([s + 12 + j * 2 / 3, 0.35 + 0.1 * j, false]);
    if (last) for (let j = 0; j < 12; j++) roll.push([s + (j < 4 ? 8 + j : 10 + j / 2), 0.35 + 0.65 * j / 11, 180 + 150 * j / 11]);
  }
  d.pump(kicks.map(([s]) => at(s)));
  d.track(0, 0, b => { for (const [s, v] of kicks) kick(b, sr, at(s), vel(0.42 * v, 0.03), rand); });
  d.track(0, 0.05, b => boom(b, sr, 0, 0.4, rand));
  d.track(-0.05, 0.35, b => { for (const [s, v] of claps) clap(b, sr, at(s), vel(1.8 * v), rand); });
  d.track(0.05, 0.3, b => { for (const [s, v, f] of roll) snare(b, sr, at(s), 1.2 * v, f, rand); });
  d.track(0.3, 0.04, b => { for (const [s, v, open] of hats) hat(b, sr, at(s), vel(0.4 * v, 0.15), open, rand); });
  for (const pan of [-0.4, 0.4]) d.track(pan, 0.2, b => { crash(b, sr, 0, 0.5, rand); crash(b, sr, at(64), 0.3, rand); });
  d.track(0, 0.25, b => { swell(b, sr, at(56), at(8), 0.35, rand); riser(b, sr, at(112), at(16), 0.5, rand); });

  // The 808 under each chord: on the kick's 3-3-2, with a hop up an octave in
  // the A bars, and a slide up into the drop.
  const line = [], chords = [];
  for (let bar = 0; bar < BARS; bar++) {
    const s = bar * 16, [c1, c2] = PROG[bar % 4], r1 = CHORDS[c1][1], last = bar === BARS - 1;
    if (!c2) {
      line.push([s, 6, r1], [s + 6, 4, r1], bar % 4 === 1 ? [s + 10, 6, r1 + 12, r1, 0.03] : [s + 10, 6, r1]);
      if (bar < 4) chords.push([s, s + 16, c1]);
    } else {
      const r2 = CHORDS[c2][1];
      line.push([s, 6, r1], [s + 6, 2, r1], ...(last ? [[s + 8, 4, r2], [s + 12, 4, r2 + 12, r2, 0.15]] : [[s + 8, 8, r2]]));
      if (bar < 4) chords.push([s, s + 8, c1], [s + 8, s + 16, c2]);
    }
  }
  d.track(0, 0, b => bass808(b, sr, line.map(([s, len, m, from, glide]) => [at(s), at(s + len), m, from, glide]), 0.22));
  // The chords on supersaws, three a little out of tune on each side: the first
  // four bars, then the same again, cut short just before the drop.
  const P = at(64), cut = at(124), stop = Math.round(0.012 * sr);
  for (const [pan, det] of [[-0.7, [-22, -6, 13]], [0.7, [-13, 6, 22]]]) {
    d.track(pan, 0.2, b => {
      for (const [s0, s1, c] of chords) for (const m of CHORDS[c][0]) voice(b, sr, at(s0), at(s1), m, 0.145, { ...SAW, det }, rand);
      for (let i = 0; i < P; i++) b[P + i] += b[i];
      for (let i = cut; i < n; i++) b[i] *= Math.exp(-(i - cut) / stop);
    }, { pump: 0.7 });
  }
  // The tune, with bells an octave up; the plucked answer, then the 8-bit one.
  d.track(0, 0.2, b => both(TUNE, (s, m, len) => voice(b, sr, at(s), at(s + (s === 120 ? 4 : len)), m, vel(0.55, 0.04), LEAD, rand)), { echo: 0.3 });
  d.track(0.2, 0.4, b => both(TUNE, (s, m) => glock(b, sr, at(s), m + 12, vel(0.095))), { echo: 0.3 });
  d.track(-0.3, 0.3, b => { for (const [s, m] of PLUCK) voice(b, sr, at(s), at(s + 2), m, vel(0.36), PLUCKY, rand); }, { echo: 0.4, pump: 0.3 });
  d.track(0.3, 0.15, b => {
    for (const [s, m] of CHIP) voice(b, sr, at(64 + s), at(64 + s + 0.85), m, vel(0.14), EIGHTBIT, rand);
    for (const [s, m] of RISE) voice(b, sr, at(64 + s), at(64 + s + 0.45), m, 0.12, EIGHTBIT, rand);
    for (const [s, m, len] of TUNE) voice(b, sr, at(64 + s), at(64 + s + Math.min(len, 2.5)), m, vel(0.06), EIGHTBIT, rand);
  }, { echo: 0.25 });

  return d.mix(N, { delay: at(3) });
}

/* ---------- the mixing desk ---------- */

// Each instrument plays into track b, and from there into the left and right
// channels (pan: -1 left to 1 right), the room (reverb, how much: send), the
// echo, and, for some, down a little on every kick (pump), which makes the
// whole thing breathe with the beat. n samples, at sr a second.
export function desk(sr, n) {
  const L = new Float32Array(n), R = new Float32Array(n), room = new Float32Array(n), echo = new Float32Array(n);
  const b = new Float32Array(n), duck = new Float32Array(n).fill(1);
  return {
    // The kick's hits, in samples: how far down the pumping tracks go there.
    pump(hits, depth = 1) {
      const m = Math.round(0.35 * sr), a = Math.round(0.004 * sr);
      for (const i0 of hits) for (let k = 0; k < m && i0 + k < n; k++) {
        const g = 1 - depth * (k < a ? k / a : Math.exp(-(k - a) / (0.07 * sr)));
        if (g < duck[i0 + k]) duck[i0 + k] = g;
      }
    },
    track(pan, send, play, o = {}) {
      b.fill(0);
      play(b);
      const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4), es = o.echo || 0, p = o.pump || 0;
      for (let i = 0; i < n; i++) {
        let x = b[i];
        if (x === 0) continue;
        if (p) x *= 1 - p * (1 - duck[i]);
        L[i] += x * gl; R[i] += x * gr; room[i] += x * send; echo[i] += x * es;
      }
    },
    // Everything together: len samples, what rings past them laid over the
    // start (so it goes round without a seam), no rumble, and loud without
    // clipping. delay: the echo's, in samples.
    mix(len, { delay = 0, feedback = 0.32, wet = 0.22, drive = 2.3 } = {}) {
      if (delay) pingpong(echo, L, R, sr, delay, feedback, wet);
      // The room, at half the sample rate (there's nothing up high in it anyway).
      const h = n >> 1, half = new Float32Array(h), rl = new Float32Array(h + 1), rr = new Float32Array(h + 1);
      for (let i = 0; i < h; i++) half[i] = (room[2 * i] + room[2 * i + 1]) / 2;
      reverb(half, rl, sr / 2, 0, 0.9);
      reverb(half, rr, sr / 2, 23, 0.9);
      for (let i = 0; i < n; i++) {
        const j = i >> 1, g = 1 - 0.35 * (1 - duck[i]), u = i & 1 ? 0.5 : 0;
        L[i] += (rl[j] + (rl[j + 1] - rl[j]) * u) * g;
        R[i] += (rr[j] + (rr[j + 1] - rr[j]) * u) * g;
      }
      return finish(L, R, len, sr, drive);
    },
  };
}

// An echo that bounces from one side to the other, each time a little darker.
function pingpong(x, L, R, sr, D, fb, wet) {
  const n = x.length, yl = new Float32Array(n), yr = new Float32Array(n), a = 1 - Math.exp(-2 * Math.PI * 4500 / sr);
  let zl = 0, zr = 0;
  for (let i = D; i < n; i++) {
    zl += a * (x[i - D] + fb * yr[i - D] - zl);
    zr += a * (yl[i - D] - zr);
    yl[i] = zl; yr[i] = zr;
    L[i] += wet * zl; R[i] += wet * zr;
  }
}

// The room: a Freeverb-style reverb (eight combs, four all-passes) per ear.
function reverb(room, out, sr, spread, wet) {
  const k = sr / 44100;
  const cb = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map(t => new Float32Array(Math.round((t + spread) * k)));
  const ab = [556, 441, 341, 225].map(t => new Float32Array(Math.round((t + spread) * k)));
  const ci = new Int32Array(8), cf = new Float64Array(8), ai = new Int32Array(4);
  for (let n = 0; n < room.length; n++) {
    const x = room[n] * 0.015;
    let y = 0;
    for (let j = 0; j < 8; j++) {
      const b = cb[j], v = b[ci[j]];
      cf[j] = v * 0.75 + cf[j] * 0.25; // a little damping of the highs
      b[ci[j]] = x + cf[j] * 0.84;
      if (++ci[j] === b.length) ci[j] = 0;
      y += v;
    }
    for (let j = 0; j < 4; j++) {
      const b = ab[j], v = b[ai[j]];
      b[ai[j]] = y + v * 0.5;
      if (++ai[j] === b.length) ai[j] = 0;
      y = v - y;
    }
    out[n] += y * wet;
  }
}

function finish(L, R, N, sr, drive) {
  // What rings past the end belongs at the start, where the next round begins.
  const outL = L.slice(0, N), outR = R.slice(0, N);
  for (let i = N; i < L.length; i++) { outL[i % N] += L[i]; outR[i % N] += R[i]; }
  // No rumble below 45 Hz, which a phone or a laptop can't play anyway: two
  // high passes, each run twice round the loop so the seam stays smooth.
  const a = 1 / (1 + 2 * Math.PI * 45 / sr);
  for (const ch of [outL, outR, outL, outR]) {
    let y = 0, x0 = ch[N - 1];
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < N; i++) {
        const x = ch[i];
        y = a * (y + x - x0);
        x0 = x;
        if (pass) ch[i] = y;
      }
    }
  }
  // Louder without clipping: a gentle curve over the peaks (tanh, near enough).
  let peak = 0;
  for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(outL[i]), Math.abs(outR[i]));
  const g = drive / (peak || 1), curve = x => x * (27 + x * x) / (27 + 9 * x * x), top = 0.89 / curve(drive);
  for (let i = 0; i < N; i++) { outL[i] = curve(g * outL[i]) * top; outR[i] = curve(g * outR[i]) * top; }
  return { sr, L: outL, R: outR };
}

/* ---------- the instruments: each plays into a track, b ---------- */

// The same "random" every time: small differences in touch, and noise.
export function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A partial that rings and dies away, a·e^(-t/tau)·sin(2πft), from sample i0.
function partial(b, sr, i0, a, f, tau) {
  if (a < FLOOR || f <= 0 || f >= sr * 0.45) return;
  const w = 2 * Math.PI * f / sr, d = Math.exp(-1 / (tau * sr)), cr = Math.cos(w) * d, ci = Math.sin(w) * d;
  const end = Math.min(b.length, i0 + Math.ceil(tau * sr * Math.log(a / FLOOR)));
  let re = a, im = 0;
  for (let i = i0; i < end; i++) {
    b[i] += im;
    const t = re * cr - im * ci;
    im = re * ci + im * cr;
    re = t;
  }
}

// A state-variable filter (Andrew Simper's), its cutoff free to move while it
// plays: run(x) gives the low pass, and leaves the band and high pass in bp, hp.
export function svf() {
  let s1 = 0, s2 = 0, a1 = 0, a2 = 0, a3 = 0, k = 1;
  const f = {
    bp: 0, hp: 0,
    set(fc, q, sr) {
      const g = Math.tan(Math.PI * Math.min(fc, sr * 0.45) / sr);
      k = 1 / q; a1 = 1 / (1 + g * (g + k)); a2 = g * a1; a3 = g * a2;
      return f;
    },
    run(x) {
      const v3 = x - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
      s1 = 2 * v1 - s1; s2 = 2 * v2 - s2;
      f.bp = v1; f.hp = x - k * v1 - v2;
      return v2;
    },
  };
  return f;
}

// Noise through that filter, n samples from i0: its cutoff fc(t) and its level
// env(t), t in seconds. type: 'lp', 'bp' or 'hp'.
function fnoise(b, sr, i0, n, env, fc, q, type, rand) {
  const flt = svf();
  for (let k = 0; k < n && i0 + k < b.length; k++) {
    const t = k / sr;
    if ((k & 31) === 0) flt.set(fc(t), q, sr);
    const lp = flt.run(rand() * 2 - 1);
    b[i0 + k] += (type === 'lp' ? lp : type === 'bp' ? flt.bp : flt.hp) * env(t);
  }
}

// Takes the corners off a jump in a wave, so it doesn't alias (PolyBLEP).
function blep(t, dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

// A synth voice from sample i0, let go at i1: saw waves a little out of tune
// with each other (o.det, in cents), or pulse waves (o.pw), through a low pass
// that starts open and closes (o.fc0 to o.fc1 Hz in about o.ftau seconds).
// Its level: up in o.att seconds, down to o.sus in about o.dec, and gone
// o.rel after it's let go. o.vib: a little vibrato once it has been held.
export function voice(b, sr, i0, i1, m, v, o, rand) {
  const det = o.det || [0], nv = det.length, rel = o.rel || 0.04, n = Math.min(b.length, i1 + Math.round(rel * 7 * sr)) - i0;
  if (n <= 0) return;
  const f = hz(m), dt = det.map(c => f * 2 ** (c / 1200) / sr), ph = det.map(() => rand());
  const g = v / Math.sqrt(nv), pw = o.pw || 0, vib = o.vib || 0, att = o.att || 0.002, sus = o.sus ?? 1, kq = 1 / (o.q || 0.7);
  const kd = Math.exp(-1 / ((o.dec || 1) * sr)), kr = Math.exp(-1 / (rel * sr));
  let ed = 1, er = 1, s1 = 0, s2 = 0, a1 = 0, a2 = 0, a3 = 0; // the low pass (as in svf())
  for (let k = 0; k < n; k++) {
    const t = k / sr, i = i0 + k;
    if ((k & 15) === 0) {
      const c = Math.tan(Math.PI * Math.min(o.fc1 + (o.fc0 - o.fc1) * Math.exp(-t / o.ftau), sr * 0.45) / sr);
      a1 = 1 / (1 + c * (c + kq)); a2 = c * a1; a3 = c * a2;
    }
    const w = vib ? 1 + vib * Math.sin(2 * Math.PI * 5.5 * t) * Math.min(1, Math.max(0, t - 0.08) / 0.15) : 1;
    let x = 0;
    for (let j = 0; j < nv; j++) {
      const dj = dt[j] * w;
      let p = ph[j] + dj;
      if (p >= 1) p -= 1;
      ph[j] = p;
      x += 2 * p - 1 - blep(p, dj);
      if (pw) { let p2 = p + pw; if (p2 >= 1) p2 -= 1; x -= 2 * p2 - 1 - blep(p2, dj); }
    }
    const v3 = x - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1; s2 = 2 * v2 - s2;
    ed *= kd;
    if (i >= i1) er *= kr;
    b[i] += g * Math.min(1, t / att) * (sus + (1 - sus) * ed) * er * v2;
  }
}

// Glockenspiel: a steel bar's modes, which ring long.
export function glock(b, sr, i, m, v) {
  const f = hz(m);
  partial(b, sr, i, v, f, 1.1);
  partial(b, sr, i, v * 0.3, f * 2.756, 0.35);
  partial(b, sr, i, v * 0.12, f * 5.404, 0.12);
  partial(b, sr, i, v * 0.05, f * 8.933, 0.05);
}

// Kick: a thump that drops fast in pitch, pushed a little into distortion for
// punch, and the beater's click, so that small speakers hear it too.
export function kick(b, sr, i0, v, rand) {
  const n = Math.round(0.34 * sr), d = Math.tanh(1.8), w = 2 * Math.PI / sr;
  const k1 = Math.exp(-1 / (0.032 * sr)), k2 = Math.exp(-1 / (0.004 * sr)), k3 = Math.exp(-1 / (0.16 * sr));
  let ph = 0, e1 = 1, e2 = 1, e3 = 1;
  for (let k = 0; k < n && i0 + k < b.length; k++) {
    ph += w * (52 + 150 * e1 + 280 * e2);
    b[i0 + k] += v * Math.tanh(1.8 * Math.sin(ph) * e3 * Math.min(1, k / (0.001 * sr))) / d;
    e1 *= k1; e2 *= k2; e3 *= k3;
  }
  fnoise(b, sr, i0, Math.round(0.012 * sr), t => v * 0.8 * Math.exp(-t / 0.002), () => 3500, 0.7, 'bp', rand);
}

// 808: a deep sine with a little punch at the start, driven into a warm
// distortion so that its overtones carry on a phone's speaker. notes:
// [start sample, end sample, MIDI note, and to slide: from note, seconds].
export function bass808(b, sr, notes, v) {
  const d = Math.tanh(4);
  for (const [i0, i1, m, from, glide] of notes) {
    const f1 = hz(m), f0 = from ? hz(from) : f1, n = Math.min(b.length, i1 + Math.round(0.05 * sr)) - i0, w = 2 * Math.PI / sr;
    const kg = Math.exp(-1 / ((glide || 1) * sr)), kp = Math.exp(-1 / (0.01 * sr)), ke = Math.exp(-1 / (0.3 * sr));
    let ph = 0, eg = 1, ep = 1, ee = 1, er = 1;
    for (let k = 0; k < n; k++) {
      const t = k / sr;
      ph += w * (f1 + (f0 - f1) * eg) * (1 + 0.25 * ep);
      eg *= kg; ep *= kp; ee *= ke;
      if (i0 + k >= i1) er *= kp;
      const x = Math.sin(ph) * Math.min(1, t / 0.004) * (0.6 + 0.4 * ee) * er;
      b[i0 + k] += v * Math.tanh(4 * x + 0.5 * x * x) / d;
    }
  }
}

// Clap: a few hands at once (quick bursts of noise), with a snare's body and
// rattle under it, and a short tail.
export function clap(b, sr, i0, v, rand) {
  fnoise(b, sr, i0, Math.round(0.32 * sr), t => v * (t < 0.03 ? Math.exp(-(t % 0.01) / 0.0028) : Math.exp(-(t - 0.03) / 0.11)), () => 1500, 0.9, 'bp', rand);
  fnoise(b, sr, i0, Math.round(0.22 * sr), t => v * 0.3 * Math.exp(-t / 0.075), () => 6000, 0.7, 'hp', rand);
  body(b, sr, i0, v * 0.5, 175, 0.045);
}
// Snare, short, for a roll: its body at f Hz.
export function snare(b, sr, i0, v, f, rand) {
  fnoise(b, sr, i0, Math.round(0.1 * sr), t => v * Math.exp(-t / 0.035), () => 2200, 0.8, 'bp', rand);
  fnoise(b, sr, i0, Math.round(0.08 * sr), t => v * 0.4 * Math.exp(-t / 0.025), () => 6000, 0.7, 'hp', rand);
  body(b, sr, i0, v * 0.6, f, 0.03);
}
function body(b, sr, i0, v, f, tau) {
  let ph = 0;
  for (let k = 0; k < Math.round(tau * 5 * sr) && i0 + k < b.length; k++) {
    const t = k / sr;
    ph += 2 * Math.PI * f * (1 + 0.35 * Math.exp(-t / 0.02)) / sr;
    b[i0 + k] += v * Math.sin(ph) * Math.exp(-t / tau);
  }
}
// Hi-hat: bright noise, short (closed) or ringing (open).
export function hat(b, sr, i0, v, open, rand) {
  const tau = open ? 0.12 : 0.024;
  fnoise(b, sr, i0, Math.round(tau * 6 * sr), t => v * Math.min(1, t / 0.0006) * Math.exp(-t / tau), () => 8500, 0.75, 'hp', rand);
}
// Crash cymbal.
export function crash(b, sr, i0, v, rand) {
  fnoise(b, sr, i0, Math.round(2.6 * sr), t => v * (0.6 * Math.exp(-t / 0.05) + 0.4 * Math.exp(-t / 0.75)), t => 5200 - 1500 * Math.exp(-t / 0.3), 0.6, 'hp', rand);
}
// The drop's boom: a low thud that sinks, and a rush of air.
export function boom(b, sr, i0, v, rand) {
  const d = Math.tanh(2);
  let ph = 0;
  for (let k = 0; k < Math.round(1.6 * sr) && i0 + k < b.length; k++) {
    const t = k / sr;
    ph += 2 * Math.PI * (44 + 60 * Math.exp(-t / 0.12)) / sr;
    b[i0 + k] += v * Math.tanh(2 * Math.sin(ph) * Math.exp(-t / 0.5) * Math.min(1, t / 0.002)) / d;
  }
  fnoise(b, sr, i0, Math.round(0.6 * sr), t => v * 0.5 * Math.exp(-t / 0.09), () => 700, 0.7, 'lp', rand);
}
// A riser: noise that sweeps up and gets louder, n samples, into the drop.
export function riser(b, sr, i0, n, v, rand) {
  fnoise(b, sr, i0, n, t => v * (t * sr / n) ** 2 * Math.min(1, (n / sr - t) / 0.003), t => 300 * 30 ** (t * sr / n), 2.5, 'bp', rand);
}
// A cymbal played backwards: it swells, n samples, into the next bar.
export function swell(b, sr, i0, n, v, rand) {
  fnoise(b, sr, i0, n, t => v * (t * sr / n) ** 3, () => 5000, 0.7, 'hp', rand);
}

// In a worker: play it there, away from the page, and hand it back.
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = e => {
    const r = render(+e.data || 44100);
    self.postMessage(r, [r.L.buffer, r.R.buffer]);
  };
}
