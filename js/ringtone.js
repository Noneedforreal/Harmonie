// harmonie's ringtone, played by a little band in a small room: marimba and
// glockenspiel on the tune, a kalimba answering it, a plucked bass, a soft pad,
// a shaker, claps and a kick. It is written out here note by note and played
// into a sound buffer, so it needs no audio file and sounds the same everywhere.
//
// The tune goes up and down the chords D, A, B minor, then G and A, three notes
// to a bar in a 3-3-2 rhythm: four bars at 120 beats a minute, eight seconds,
// made to go round and round.

export const SECONDS = 8;
const STEP = 0.125; // a sixteenth note, in seconds
const TAIL = 3;     // what still rings after the last bar: laid over the first
const FLOOR = 1e-4; // quieter than this is silence

const hz = m => 440 * 2 ** ((m - 69) / 12); // MIDI note number to Hz

// [sixteenth from the start, MIDI note]
const TUNE = [
  [0, 78], [3, 81], [6, 86],              // F#5 A5 D6
  [16, 88], [19, 85], [22, 81],           // E6 C#6 A5
  [32, 78], [35, 83], [38, 86],           // F#5 B5 D6
  [48, 86], [51, 83], [54, 79], [56, 81], // D6 B5 G5, A5
];
const KALIMBA = [
  [8, 69], [10, 74], [12, 78], [14, 74],  // A4 D5 F#5 D5
  [24, 69], [26, 73], [28, 76], [30, 73], // A4 C#5 E5 C#5
  [40, 71], [42, 74], [44, 78], [46, 74], // B4 D5 F#5 D5
  [56, 69], [58, 73], [60, 76], [62, 79], // A4 C#5 E5 G5, which leads back to F#5
];
// [sixteenth, MIDI note, sixteenths long]
const BASS = [
  [0, 50, 6], [6, 50, 6], [12, 62, 4],
  [16, 49, 6], [22, 49, 6], [28, 61, 4],
  [32, 47, 6], [38, 47, 6], [44, 59, 4],
  [48, 43, 6], [54, 55, 2], [56, 45, 4], [60, 57, 2], [62, 49, 2],
];
// [sixteenth, sixteenths long, notes]
const PAD = [[0, 16, [62, 66, 69]], [16, 16, [61, 64, 69]], [32, 16, [59, 62, 66]], [48, 8, [59, 62, 67]], [56, 8, [61, 64, 69]]];
const KICK = [0, 8, 16, 24, 32, 40, 48, 56];
const CLAP = [[4, 1], [12, 1], [20, 1], [28, 1], [36, 1], [44, 1], [52, 1], [60, 1], [62, 0.45]];

// The same "random" every time: small differences in timing and touch, and noise.
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A partial that rings and dies away, a·e^(-t/tau)·sin(2πft), into track b from
// sample i0. off: the sample where the note is let go; then it dies away within
// rel seconds.
function partial(b, sr, i0, a, f, tau, off = Infinity, rel = 0.03) {
  if (a < FLOOR || f <= 0 || f >= sr * 0.45) return;
  const w = 2 * Math.PI * f / sr, c = Math.cos(w), s = Math.sin(w);
  let d = Math.exp(-1 / (tau * sr)), cr = c * d, ci = s * d, re = a, im = 0, i = i0;
  let end = Math.min(b.length, i0 + Math.ceil(tau * sr * Math.log(a / FLOOR)));
  for (let pass = 0; pass < 2; pass++) {
    const stop = Math.min(end, off);
    for (; i < stop; i++) {
      b[i] += im;
      const t = re * cr - im * ci;
      im = re * ci + im * cr;
      re = t;
    }
    if (i >= end) return;
    // Let go: what is left dies away quickly.
    d = Math.exp(-1 / (rel * sr)); cr = c * d; ci = s * d;
    end = Math.min(b.length, i + Math.ceil(rel * sr * Math.log(Math.hypot(re, im) / FLOOR + 1)));
    off = Infinity;
  }
}

// Noise between lo and hi Hz into track b, shaped by env(seconds), for n samples.
function noise(b, sr, i0, n, env, lo, hi, rand) {
  const al = 1 - Math.exp(-2 * Math.PI * lo / sr), ah = 1 - Math.exp(-2 * Math.PI * hi / sr);
  let low = 0, high = 0;
  for (let k = 0; k < n && i0 + k < b.length; k++) {
    high += ah * (rand() * 2 - 1 - high); // below hi
    low += al * (high - low);             // and above lo
    b[i0 + k] += (high - low) * env(k / sr);
  }
}

/* ---------- the instruments: each plays into its own track ---------- */

// Marimba: the bar's first three modes (tuned 1 : 4 : 10), and the mallet's knock.
function marimba(b, sr, i, m, v, rand) {
  const f = hz(m), t = 0.6 * Math.sqrt(523 / f);
  partial(b, sr, i, v, f, t);
  partial(b, sr, i, v * 0.22, f * 3.98, t * 0.18);
  partial(b, sr, i, v * 0.06, f * 9.9, t * 0.06);
  noise(b, sr, i, Math.round(0.008 * sr), x => v * 0.12 * Math.exp(-x / 0.0015), f, 4 * f, rand);
}
// Glockenspiel: a steel bar's modes, which ring long.
function glock(b, sr, i, m, v) {
  const f = hz(m);
  partial(b, sr, i, v, f, 1.1);
  partial(b, sr, i, v * 0.3, f * 2.756, 0.35);
  partial(b, sr, i, v * 0.12, f * 5.404, 0.12);
  partial(b, sr, i, v * 0.05, f * 8.933, 0.05);
}
// Kalimba: a plucked tine, its bright overtone, and a little click.
function kalimba(b, sr, i, m, v, rand) {
  const f = hz(m);
  partial(b, sr, i, v, f, 0.85);
  partial(b, sr, i, v * 0.12, f * 2, 0.25);
  partial(b, sr, i, v * 0.22, f * 5.93, 0.06);
  noise(b, sr, i, Math.round(0.004 * sr), x => v * 0.08 * Math.exp(-x / 0.0008), 2000, 9000, rand);
}
// Plucked bass: a string's harmonics, the higher ones fading first, damped when let go.
function bass(b, sr, i, len, m, v) {
  const f = hz(m);
  for (let k = 1; k <= 10 && k * f < 3000; k++) partial(b, sr, i, v / k ** 1.15, k * f, 0.55 / k ** 0.65, i + len, 0.035);
}
// Pad: a soft voice that swells in and fades out (two of these, a little apart in
// pitch, one on each side). Nothing in it is above 1500 Hz, so it is worked out
// at a quarter of the samples and filled in between.
function pad(b, sr, i0, i1, m, v, cents, rand) {
  const D = 4, att = Math.round(0.2 * sr), rel = 0.3 * sr, n = Math.min(b.length, i1 + Math.round(3.5 * rel)) - i0;
  const f = hz(m) * 2 ** (cents / 1200), tone = new Float32Array(Math.ceil(n / D) + 2);
  for (let h = 1; h * f < 1500; h++) {
    const w = 2 * Math.PI * h * f * D / sr, c = Math.cos(w), s = Math.sin(w), a = v / h ** 1.6, ph = rand() * 2 * Math.PI;
    let re = a * Math.cos(ph), im = a * Math.sin(ph);
    for (let k = 0; k < tone.length; k++) {
      tone[k] += im;
      const t = re * c - im * s;
      im = re * s + im * c;
      re = t;
    }
  }
  const fall = Math.exp(-1 / rel);
  let e = 1;
  for (let k = 0; k < n; k++) {
    const i = i0 + k, x = k / att, p = k / D, j = p | 0;
    if (i >= i1) e *= fall;
    b[i] += (tone[j] + (tone[j + 1] - tone[j]) * (p - j)) * e * (x < 1 ? x * x * (3 - 2 * x) : 1);
  }
}
// Kick: a quick drop in pitch, and a short thump.
function kick(b, sr, i0, v) {
  const n = Math.round(0.4 * sr);
  let ph = 0;
  for (let k = 0; k < n && i0 + k < b.length; k++) {
    const t = k / sr;
    ph += 2 * Math.PI * (48 + 92 * Math.exp(-t / 0.03)) / sr;
    b[i0 + k] += v * Math.sin(ph) * Math.exp(-t / 0.13) * Math.min(1, t / 0.002);
  }
}
// Clap: a few quick bursts of noise, then a short tail.
const clap = (b, sr, i, v, rand) => noise(b, sr, i, Math.round(0.25 * sr), t =>
  v * (t < 0.025 ? Math.exp(-(t % 0.009) / 0.003) : Math.exp(-(t - 0.025) / 0.07)), 900, 2600, rand);
// Shaker: a hiss that comes and goes.
const shaker = (b, sr, i, v, rand) => noise(b, sr, i, Math.round(0.12 * sr), t =>
  v * Math.min(1, t / 0.006) * Math.exp(-t / 0.035), 5000, 12000, rand);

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

// Plays the band into two channels of `sr` samples a second: SECONDS long,
// ready to loop, peaking just below full scale.
export function render(sr = 44100) {
  const n = Math.ceil((SECONDS + TAIL) * sr), N = Math.round(SECONDS * sr);
  const L = new Float32Array(n), R = new Float32Array(n), room = new Float32Array(n), b = new Float32Array(n);
  const rand = rng(2026), r = rng(12);
  const at = (step, j = 0.004) => Math.max(0, Math.round((step * STEP + (r() - 0.5) * 2 * j) * sr));
  const touch = (v, j = 0.08) => v * (1 + (r() - 0.5) * 2 * j);
  // One instrument at a time into track b, then into the mix: pan from -1
  // (left) to 1 (right), and how much of it goes into the room.
  const track = (pan, send, play) => {
    b.fill(0);
    play();
    const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
    for (let i = 0; i < n; i++) { const x = b[i]; L[i] += x * gl; R[i] += x * gr; room[i] += x * send; }
  };
  // The tune is played three times over, an octave apart: the same timing and
  // touch for each, so they sound as one. The first note of a bar a little louder.
  const hits = TUNE.map(([s]) => [at(s), touch(s % 16 === 0 ? 1 : 0.86)]);
  const layer = (fn, shift, v0) => () => TUNE.forEach(([, m], j) => fn(hits[j][0], m + shift, v0 * hits[j][1]));

  track(0.05, 0.22, layer((i, m, v) => marimba(b, sr, i, m, v, rand), 0, 0.5));
  track(-0.05, 0.15, layer((i, m, v) => marimba(b, sr, i, m, v, rand), -12, 0.2));
  track(0.25, 0.35, layer((i, m, v) => glock(b, sr, i, m, v), 12, 0.1));
  track(-0.3, 0.3, () => { for (const [s, m] of KALIMBA) kalimba(b, sr, at(s), m, touch(s % 4 === 0 ? 0.22 : 0.18), rand); });
  track(0, 0.03, () => { for (const [s, m, len] of BASS) bass(b, sr, at(s, 0.002), Math.round(len * STEP * sr * 0.9), m, touch(0.22, 0.05)); });
  for (const [cents, pan] of [[-5, -0.45], [5, 0.45]]) {
    track(pan, 0.5, () => { for (const [s, len, notes] of PAD) for (const m of notes) pad(b, sr, Math.round(s * STEP * sr), Math.round((s + len) * STEP * sr), m, 0.028, cents, rand); });
  }
  track(0, 0, () => { for (const s of KICK) kick(b, sr, at(s, 0.001), touch(s % 16 === 0 ? 0.36 : 0.28, 0.04) * 0.7071); });
  track(-0.1, 0.3, () => { for (const [s, v] of CLAP) clap(b, sr, at(s, 0.003), touch(0.6 * v), rand); });
  track(0.3, 0.1, () => { for (let s = 0; s < 64; s++) shaker(b, sr, at(s, 0.006), touch(s % 4 === 2 ? 0.2 : s % 2 ? 0.09 : 0.12, 0.2), rand); });
  reverb(room, L, sr, 0, 0.9);
  reverb(room, R, sr, 23, 0.9);

  // What rings past the end belongs at the start, where the next round begins.
  const outL = L.slice(0, N), outR = R.slice(0, N);
  for (let i = N; i < n; i++) { outL[i - N] += L[i]; outR[i - N] += R[i]; }
  // No rumble below 40 Hz: filtered twice round the loop so the seam stays smooth.
  const a = 1 / (1 + 2 * Math.PI * 40 / sr);
  for (const ch of [outL, outR]) {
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
  const g = 1.6 / (peak || 1), curve = x => x * (27 + x * x) / (27 + 9 * x * x), top = 0.89 / curve(1.6);
  for (let i = 0; i < N; i++) { outL[i] = curve(g * outL[i]) * top; outR[i] = curve(g * outR[i]) * top; }
  return { sr, L: outL, R: outR };
}

// In a worker: play the band there, away from the page, and hand it back.
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = e => {
    const r = render(+e.data || 44100);
    self.postMessage(r, [r.L.buffer, r.R.buffer]);
  };
}
