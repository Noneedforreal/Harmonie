// harmonie's other ringtones, written out note by note like harmonie's own
// (ringtone.js) and mixed on the same desk: Pixel, an 8-bit game tune; Sunny,
// amapiano with a log drum, a marimba and a whistle; Bounce, a club beat with
// voices and a "hey!"; Strum, a guitar and a whistle; Daydream, lo-fi; and Old
// phone, the bell of a desk phone. No audio files and no samples: all of it is
// waves and noise, played into a sound buffer, so it sounds the same everywhere.
//
// This is also the worker that plays any of them, harmonie's own included, away
// from the page: send it { tune, sr } and it sends back { sr, L, R }.
import {
  desk, rng, voice, glock, kick, clap, snare, hat, crash, bass808, riser,
  svf, hz, partial, fnoise, blep, render as harmonie,
} from './ringtone.js';

/* ---------- more instruments: each plays into a track, b ---------- */

// Marimba: a rosewood bar's modes (tuned to 1, 4 and 10 times the note), the
// low notes ringing longer, and the mallet's soft knock.
export function marimba(b, sr, i0, m, v, rand) {
  const f = hz(m), lo = Math.max(0.45, Math.min(1.6, Math.sqrt(440 / f)));
  partial(b, sr, i0, v, f, 0.42 * lo);
  partial(b, sr, i0, v * 0.22, f * 3.99, 0.075 * lo);
  partial(b, sr, i0, v * 0.07, f * 9.95, 0.022);
  fnoise(b, sr, i0, Math.round(0.012 * sr), t => v * 0.3 * Math.exp(-t / 0.0018), () => Math.min(3200, f * 3), 0.9, 'bp', rand);
}

// Electric piano: a sine bent by another at the same pitch, brightest as the
// key goes down, with a bell-like tine on top that dies away fast.
export function epiano(b, sr, i0, i1, m, v, rand) {
  const f = hz(m), rel = 0.08, n = Math.min(b.length, i1 + Math.round(rel * 6 * sr)) - i0;
  if (n <= 0) return;
  const w = 2 * Math.PI * f / sr, decay = 1.4 * Math.min(1.4, Math.max(0.5, Math.sqrt(262 / f)));
  const kI = Math.exp(-1 / (0.3 * sr)), kT = Math.exp(-1 / (0.04 * sr)), kA = Math.exp(-1 / (decay * sr)), kR = Math.exp(-1 / (rel * sr));
  let pc = rand() * 6.28, eI = 1, eT = 1, eA = 1, eR = 1;
  for (let k = 0; k < n; k++) {
    const i = i0 + k;
    pc += w;
    const body = Math.sin(pc + (0.35 + 1.1 * eI) * Math.sin(pc));
    const tine = eT > 1e-4 ? 0.22 * eT * Math.sin(pc + 1.4 * eT * Math.sin(14 * pc)) : 0;
    if (i >= i1) eR *= kR;
    b[i] += v * Math.min(1, k / (0.0015 * sr)) * (body * eA + tine) * eR;
    eI *= kI; eT *= kT; eA *= kA;
  }
}

// Flute, or a whistle: a sine with a little of its octave, a breath of noise
// around it, a puff as it starts, and vibrato once it's held. o.scoop: how many
// semitones below the note it slides up from; o.breath: how breathy.
export function flute(b, sr, i0, i1, m, v, rand, o = {}) {
  const f0 = hz(m), rel = o.rel ?? 0.07, att = o.att ?? 0.025, air = o.breath ?? 0.25, vd = o.vib ?? 0.18;
  const n = Math.min(b.length, i1 + Math.round(rel * 6 * sr)) - i0;
  if (n <= 0) return;
  const breath = svf().set(f0 * 2, 3, sr), kr = Math.exp(-1 / (rel * sr)), vp = rand() * 6.28;
  let ph = 0, er = 1, dph = 0, puff = 1;
  for (let k = 0; k < n; k++) {
    const t = k / sr, i = i0 + k;
    if ((k & 15) === 0) {
      const scoop = o.scoop ? -o.scoop * Math.exp(-t / 0.035) : 0;
      const vib = vd * Math.sin(2 * Math.PI * 5.3 * t + vp) * Math.min(1, Math.max(0, (t - 0.18) / 0.25));
      dph = 2 * Math.PI * f0 * 2 ** ((scoop + vib) / 12) / sr;
      puff = t < 0.25 ? Math.exp(-t / 0.018) : 0;
    }
    ph += dph;
    if (i >= i1) er *= kr;
    breath.run(rand() * 2 - 1);
    const env = Math.min(1, t / att) * er;
    b[i] += v * (env * (Math.sin(ph) + 0.1 * Math.sin(2 * ph) + air * breath.bp / 3) + 1.6 * air * puff * breath.bp / 3);
  }
}

// A voice singing a vowel: a buzz shaped by the mouth's resonances (formants),
// gliding from vowel to vowel, a breath of air, a scoop up into the note and
// vibrato once it's held. A few voices a little apart make a small choir.
// o.vowels: [[seconds, vowel], ...]; o.ens: how many voices; o.spread: cents
// between them; o.shift: formants higher, for a younger or higher voice.
const VOW = {
  a: [[800, 80, 1], [1150, 90, 0.5], [2900, 120, 0.16], [3900, 130, 0.07]],
  E: [[600, 90, 1], [1800, 100, 0.4], [2550, 120, 0.2], [3600, 130, 0.08]],
  e: [[430, 70, 1], [1850, 100, 0.32], [2600, 120, 0.15], [3800, 130, 0.06]],
  i: [[300, 60, 1], [2250, 100, 0.2], [3000, 120, 0.12], [3800, 130, 0.05]],
  o: [[460, 70, 1], [800, 80, 0.36], [2830, 100, 0.08], [3800, 120, 0.035]],
  u: [[340, 50, 1], [700, 60, 0.22], [2500, 100, 0.05], [3500, 120, 0.02]],
};
function vowelAt(vs, t, shift) {
  let a = vs[0], z = vs[0], x = 0;
  for (let j = 1; j < vs.length; j++) {
    if (t >= vs[j][0] + 0.04) { a = z = vs[j]; x = 0; continue; }
    if (t > vs[j][0] - 0.04) { a = vs[j - 1]; z = vs[j]; x = (t - (vs[j][0] - 0.04)) / 0.08; }
    break;
  }
  const A = VOW[a[1]], Z = VOW[z[1]];
  return A.map((p, j) => [(p[0] + (Z[j][0] - p[0]) * x) * shift, p[1] + (Z[j][1] - p[1]) * x, p[2] + (Z[j][2] - p[2]) * x]);
}
export function sing(b, sr, i0, i1, m, v, rand, o = {}) {
  const vs = o.vowels || [[0, 'a']], ens = o.ens || 3, rel = o.rel ?? 0.16, att = o.att ?? 0.05, shift = o.shift || 1;
  const n = Math.min(b.length, i1 + Math.round(rel * 6 * sr)) - i0;
  if (n <= 0) return;
  const f0 = hz(m), g = v / Math.sqrt(ens), kr = Math.exp(-1 / (rel * sr)), tilt = 1 - Math.exp(-2 * Math.PI * 2200 / sr);
  for (let e = 0; e < ens; e++) {
    const fb = f0 * 2 ** ((ens === 1 ? 0 : (e - (ens - 1) / 2) * (o.spread ?? 9)) / 1200);
    const lag = e ? Math.round(rand() * 0.014 * sr) : 0, vr = 5 + rand() * 0.7, vp = rand() * 6.28;
    const flt = [svf(), svf(), svf(), svf()], air = svf(), gq = [0, 0, 0, 0];
    let ph = rand(), jit = 0, jt = 0, er = 1, lp = 0, dt = 0;
    const vd = o.vib ?? 0.32, set = t => {
      const F = vowelAt(vs, t, shift);
      for (let j = 0; j < 4; j++) { const q = F[j][0] / F[j][1]; flt[j].set(F[j][0], q, sr); gq[j] = F[j][2] / q; }
      air.set(F[1][0], 1.5, sr);
    };
    set(0);
    for (let k = 0; k + lag < n; k++) {
      const t = k / sr, i = i0 + lag + k;
      if ((k & 31) === 0) {
        if (vs.length > 1) set(t);
        jt = (rand() - 0.5) * 0.006;
      }
      jit += (jt - jit) * 0.002;
      if ((k & 15) === 0) {
        const scoop = o.scoop ? -o.scoop * Math.exp(-t / (o.scoopTau || 0.05)) : 0;
        const vib = vd ? vd * Math.sin(2 * Math.PI * vr * t + vp) * Math.min(1, Math.max(0, (t - 0.16) / 0.25)) : 0;
        dt = fb * 2 ** ((scoop + vib) / 12) / sr;
      }
      const dj = dt * (1 + jit);
      ph += dj;
      if (ph >= 1) ph -= 1;
      lp += tilt * (2 * ph - 1 - blep(ph, dj) - lp); // a softer buzz, like a throat's
      let y = 0;
      for (let j = 0; j < 4; j++) { flt[j].run(lp); y += gq[j] * flt[j].bp; }
      air.run(rand() * 2 - 1);
      if (i >= i1) er *= kr;
      b[i] += g * Math.min(1, t / att) * er * (2.2 * y + 0.03 * air.bp);
    }
  }
}
// "Hey!", shouted by a few people at once: a breath, then e gliding to i.
export function hey(b, sr, i0, m, v, rand) {
  for (let p = 0; p < 5; p++) {
    const j = i0 + Math.round(rand() * 0.018 * sr), mm = m + (p % 2 ? 5 : 0) + (rand() - 0.5) * 1.2;
    fnoise(b, sr, j, Math.round(0.06 * sr), t => v * 0.12 * Math.min(1, t / 0.008) * Math.exp(-t / 0.025), () => 1700, 1.4, 'bp', rand);
    sing(b, sr, j + Math.round(0.03 * sr), j + Math.round(0.19 * sr), mm, v / 2.2, rand,
      { vowels: [[0, 'E'], [0.1, 'i']], ens: 1, att: 0.01, rel: 0.04, scoop: 2, scoopTau: 0.04, vib: 0, shift: p % 2 ? 1.18 : 1 });
  }
}

// Log drum, as in amapiano: a hollow, woody thump on a note. It starts a
// little sharp and falls onto it (or slides from another note, o.from), with a
// knock on top, pushed a little into distortion so phones hear it.
export function logdrum(b, sr, i0, i1, m, v, rand, o = {}) {
  const f1 = hz(m), f0 = o.from ? hz(o.from) : f1;
  const n = Math.min(b.length, Math.max(i1, i0 + Math.round(0.12 * sr)) + Math.round(0.04 * sr)) - i0;
  if (n <= 0) return;
  const kr = Math.exp(-1 / (0.012 * sr)), d = Math.tanh(1.7);
  let ph = 0, er = 1;
  for (let k = 0; k < n; k++) {
    const t = k / sr, i = i0 + k;
    const f = (f1 + (f0 - f1) * Math.exp(-t / (o.glide || 0.05))) * (1 + 0.45 * Math.exp(-t / 0.009));
    ph += 2 * Math.PI * f / sr;
    if (i >= i1) er *= kr;
    const env = Math.min(1, t / 0.0015) * (0.6 * Math.exp(-t / 0.3) + 0.4 * Math.exp(-t / 0.05)) * er;
    const x = Math.sin(ph) + 0.32 * Math.sin(2 * ph + 0.6) + 0.18 * Math.sin(3 * ph + 1.1);
    b[i] += v * Math.tanh(1.7 * x * env) / d;
  }
  fnoise(b, sr, i0, Math.round(0.01 * sr), t => v * 0.35 * Math.exp(-t / 0.0025), () => 1300, 1.2, 'bp', rand);
}

// Shaker: a short hiss, like a shake (a quick swell, then gone).
export function shaker(b, sr, i0, v, rand, len = 0.06) {
  fnoise(b, sr, i0, Math.round(len * 2.2 * sr), t => v * Math.min(1, t / 0.01) * Math.exp(-Math.max(0, t - 0.01) / (len * 0.4)), () => 6500, 0.8, 'hp', rand);
}
// Finger snap: a sharp, bright crack.
export function snap(b, sr, i0, v, rand) {
  fnoise(b, sr, i0, Math.round(0.07 * sr), t => v * Math.exp(-t / 0.011), () => 2300, 1.7, 'bp', rand);
  fnoise(b, sr, i0, Math.round(0.025 * sr), t => v * 0.5 * Math.exp(-t / 0.0035), () => 6500, 0.7, 'hp', rand);
}
// Rim, or a woodblock: a short knock with a pitch, f Hz.
export function rim(b, sr, i0, v, rand, f = 1650) {
  partial(b, sr, i0, v, f, 0.02);
  partial(b, sr, i0, v * 0.45, f * 1.52, 0.011);
  fnoise(b, sr, i0, Math.round(0.006 * sr), t => v * 0.5 * Math.exp(-t / 0.0015), () => 4200, 0.8, 'bp', rand);
}
// A soft, round kick for slower tunes: no click, a little warmth.
export function thump(b, sr, i0, v) {
  const n = Math.round(0.4 * sr), d = Math.tanh(1.4);
  let ph = 0;
  for (let k = 0; k < n && i0 + k < b.length; k++) {
    const t = k / sr;
    ph += 2 * Math.PI * (48 + 75 * Math.exp(-t / 0.035)) / sr;
    b[i0 + k] += v * Math.tanh(1.4 * Math.sin(ph) * Math.exp(-t / 0.18) * Math.min(1, t / 0.002)) / d;
  }
}
// A dusty snare: its body, and darker noise than a club's.
export function dusty(b, sr, i0, v, rand) {
  fnoise(b, sr, i0, Math.round(0.3 * sr), t => v * (0.7 * Math.exp(-t / 0.05) + 0.3 * Math.exp(-t / 0.14)), () => 3000, 0.6, 'lp', rand);
  fnoise(b, sr, i0, Math.round(0.05 * sr), t => v * 0.4 * Math.exp(-t / 0.012), () => 5000, 0.7, 'hp', rand);
  partial(b, sr, i0, v * 0.6, 185, 0.045);
}
// Vinyl: a soft hiss, and now and then a crackle.
export function crackle(b, sr, i0, n, v, rand) {
  const hiss = svf().set(5000, 0.6, sr), pop = svf().set(2500, 1.5, sr);
  let c = 0;
  for (let k = 0; k < n && i0 + k < b.length; k++) {
    hiss.run(rand() * 2 - 1);
    if (rand() < 14 / sr) c = (0.3 + 0.7 * rand()) * (rand() < 0.5 ? -1 : 1);
    else c *= 0.6;
    pop.run(c);
    b[i0 + k] += v * (0.05 * hiss.bp + pop.bp + 0.2 * c);
  }
}

// Sub bass: a sine warmed a little, sliding from o.from if given.
export function sub(b, sr, i0, i1, m, v, o = {}) {
  const f1 = hz(m), f0 = o.from ? hz(o.from) : f1, drive = o.drive || 1.8, d = Math.tanh(drive);
  const n = Math.min(b.length, i1 + Math.round(0.05 * sr)) - i0;
  if (n <= 0) return;
  const kr = Math.exp(-1 / (0.012 * sr)), ke = Math.exp(-1 / ((o.decay || 0.6) * sr));
  let ph = 0, er = 1, ee = 1;
  for (let k = 0; k < n; k++) {
    const t = k / sr, i = i0 + k;
    ph += 2 * Math.PI * (f1 + (f0 - f1) * Math.exp(-t / (o.glide || 0.06))) / sr;
    if (i >= i1) er *= kr;
    ee *= ke;
    b[i] += v * Math.tanh(drive * Math.sin(ph) * Math.min(1, t / 0.003) * (0.55 + 0.45 * ee) * er) / d;
  }
}

// A guitar string (Karplus-Strong): a burst of noise goes round a loop one
// period of the note long, a little darker each time round, so it rings like a
// plucked string and fades; low strings ring longer. A finger damps it at i1.
// bright: 0 to 1, how hard and near the bridge it's picked.
export function pluck(b, sr, i0, i1, m, v, rand, bright = 0.5) {
  const f = hz(m), P = sr / f - 0.5, L = Math.max(2, Math.floor(P - 0.1)), D = P - L, C = (1 - D) / (1 + D);
  const n = Math.min(b.length, i1 + Math.round(0.06 * sr)) - i0;
  if (n <= 0) return;
  const t60 = 3.2 * Math.min(1.6, Math.sqrt(110 / f)) + 0.6, rho = 10 ** (-3 / (f * t60));
  const line = new Float32Array(L), a = 0.15 + 0.75 * bright;
  let lp = 0, mean = 0;
  for (let k = 0; k < L; k++) { lp += a * (rand() * 2 - 1 - lp); line[k] = lp; mean += lp / L; }
  for (let k = 0; k < L; k++) line[k] -= mean;
  const kd = Math.exp(-1 / (0.02 * sr));
  let j = 0, prev = 0, apx = 0, apy = 0, ed = 1;
  for (let k = 0; k < n; k++) {
    const x = line[j], avg = rho * 0.5 * (x + prev), y = C * avg + apx - C * apy;
    prev = x; apx = avg; apy = y;
    line[j] = y;
    if (++j === L) j = 0;
    if (i0 + k >= i1) ed *= kd;
    b[i0 + k] += v * x * ed;
  }
}

// An old game console's sounds: a triangle in 16 steps for the bass, noise
// that holds each random step for 1/rate of a second and dies away, and a
// kick that's a triangle falling fast in pitch.
export function tri(b, sr, i0, i1, m, v) {
  const f = hz(m), n = Math.min(b.length, i1) - i0;
  let ph = 0;
  for (let k = 0; k < n; k++) {
    ph += f / sr;
    if (ph >= 1) ph -= 1;
    const x = Math.round((ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph) * 7.5) / 7.5;
    b[i0 + k] += v * x * Math.min(1, k / (0.001 * sr), (n - k) / (0.002 * sr));
  }
}
export function chipNoise(b, sr, i0, n, v, rate, tau, rand) {
  let x = 0, c = 1;
  for (let k = 0; k < n && i0 + k < b.length; k++) {
    c += rate / sr;
    if (c >= 1) { c -= Math.floor(c); x = rand() < 0.5 ? -1 : 1; }
    b[i0 + k] += v * x * Math.exp(-k / (tau * sr));
  }
}
export function chipKick(b, sr, i0, v) {
  let ph = 0;
  for (let k = 0; k < Math.round(0.11 * sr) && i0 + k < b.length; k++) {
    const t = k / sr;
    ph += (55 + 300 * Math.exp(-t / 0.018)) / sr;
    const p = ph % 1, x = Math.round((p < 0.5 ? 4 * p - 1 : 3 - 4 * p) * 7.5) / 7.5;
    b[i0 + k] += v * x * Math.exp(-t / 0.05);
  }
}

// A desk phone's bell: two steel gongs, and a clapper between them striking
// each in turn. Each gong rings with a handful of its own modes, struck again
// while they still ring. hits: [sample, which gong].
export function bells(b, sr, hits, v, rand, pitch = [1020, 1180]) {
  const MODES = [[1, 1, 0.8], [2.33, 0.5, 0.4], [3.98, 0.3, 0.25], [6.07, 0.18, 0.15], [8.54, 0.1, 0.09]];
  for (const g of [0, 1]) {
    const mine = hits.filter(h => h[1] === g).map(h => [h[0], 0.75 + 0.5 * rand()]);
    if (!mine.length) continue;
    for (const [ratio, amp, tau] of MODES) {
      const f = pitch[g] * ratio * (1 + (rand() - 0.5) * 0.004);
      if (f > sr * 0.45) continue;
      const w = 2 * Math.PI * f / sr, rr = Math.exp(-1 / (tau * sr)), c1 = 2 * rr * Math.cos(w), c2 = -rr * rr, s = Math.sin(w);
      const end = Math.min(b.length, mine[mine.length - 1][0] + Math.round(tau * 7 * sr));
      let y1 = 0, y2 = 0, h = 0;
      for (let i = mine[0][0]; i < end; i++) {
        let x = 0;
        while (h < mine.length && mine[h][0] <= i) x += amp * mine[h++][1];
        const y = x * s + c1 * y1 + c2 * y2;
        y2 = y1; y1 = y;
        b[i] += v * y;
      }
    }
  }
  // The clapper's tick on each strike.
  for (const [i] of hits) fnoise(b, sr, i, Math.round(0.003 * sr), t => v * 0.15 * Math.exp(-t / 0.0007), () => 5000, 0.7, 'hp', rand);
}

/* ---------- the tunes ---------- */

// A tune's clock: its tempo, and how many bars of sixteen sixteenths go round.
// at(s): sixteenth s, in samples. tail: what may ring on past the end.
function clock(sr, bpm, bars, tail = 2.5) {
  const step = 60 / bpm / 4, N = Math.round(bars * 16 * step * sr);
  return { N, n: N + Math.round(tail * sr), at: s => Math.round(s * step * sr) };
}
// Small differences in touch, the same every time.
const touch = seed => { const r = rng(seed); return (v, j = 0.05) => v * (1 + (r() - 0.5) * 2 * j); };
// A whistle: almost a pure tone, sliding a little up into each note.
const WHISTLE = { breath: 0.08, att: 0.02, scoop: 0.7, vib: 0.25, rel: 0.05 };

// Pixel: an 8-bit game tune at 150 beats a minute, in C. Two square waves (the
// tune, and arpeggios so fast they're heard as chords), a stepped triangle for
// the bass and noise for the drums, as old game consoles had. The bass walks
// down C, B, A, G, F, E, D, and G turns it round.
function pixel(sr) {
  const { N, n, at } = clock(sr, 150, 8), d = desk(sr, n), rand = rng(150), vel = touch(151);
  const BASS = [48, 47, 45, 43, 41, 40, 38, 43];
  const ARP = [[72, 76, 79], [71, 74, 79], [69, 72, 76], [71, 76, 79], [69, 72, 77], [72, 76, 79], [69, 72, 74, 77], [71, 74, 79]];
  // The tune: [sixteenth, MIDI note, sixteenths long].
  const TUNE = [
    [0, 76, 2], [2, 79, 2], [4, 84, 3], [7, 83, 1], [8, 84, 2], [10, 88, 2], [12, 86, 4],
    [16, 79, 2], [18, 83, 2], [20, 86, 3], [23, 84, 1], [24, 83, 2], [26, 79, 2], [28, 81, 2], [30, 83, 2],
    [32, 84, 3], [35, 81, 3], [38, 76, 2], [40, 81, 2], [42, 84, 2], [44, 88, 4],
    [48, 83, 3], [51, 79, 3], [54, 76, 2], [56, 79, 2], [58, 83, 2], [60, 86, 2], [62, 88, 2],
    [64, 81, 2], [66, 84, 2], [68, 89, 3], [71, 88, 1], [72, 89, 2], [74, 93, 2], [76, 91, 4],
    [80, 91, 2], [82, 88, 2], [84, 84, 3], [87, 86, 1], [88, 88, 2], [90, 84, 2], [92, 79, 4],
    [96, 77, 2], [98, 81, 2], [100, 84, 2], [102, 86, 2], [104, 89, 3], [107, 88, 1], [108, 86, 2], [110, 84, 2],
    [112, 83, 3], [115, 86, 3], [118, 91, 2], [120, 89, 1], [121, 88, 1], [122, 86, 1], [123, 84, 1], [124, 83, 1], [125, 81, 1], [126, 79, 2],
  ];
  const SQ = { det: [0], pw: 0.25, fc0: 10000, fc1: 10000, ftau: 1, q: 0.6, att: 0.001, sus: 0.8, dec: 0.25, rel: 0.015, vib: 0.008 };
  const THIN = { ...SQ, pw: 0.125, sus: 0.5, dec: 0.06, vib: 0 };

  const kicks = [], snares = [], hats = [];
  for (let bar = 0; bar < 8; bar++) {
    const s = bar * 16, fill = bar === 3 || bar === 7;
    for (const k of bar % 2 ? [0, 6, 8, 11] : [0, 6, 8]) kicks.push(s + k);
    snares.push([s + 4, 1]);
    if (!fill) snares.push([s + 12, 1]);
    else for (let k = 12; k < 16; k++) snares.push([s + k, 0.55 + 0.15 * (k - 12)]);
    for (let k = 0; k < 16; k += 2) if (!fill || k < 12) hats.push([s + k, k % 4 ? 1 : 0.55]);
  }
  d.pump(kicks.map(at), 0.5);
  d.track(0, 0.03, b => { for (const s of kicks) chipKick(b, sr, at(s), vel(0.6, 0.03)); });
  d.track(0, 0.08, b => {
    for (const [s, v] of snares) {
      chipNoise(b, sr, at(s), Math.round(0.2 * sr), vel(0.3 * v), 9000, 0.07, rand);
      tri(b, sr, at(s), at(s) + Math.round(0.04 * sr), 55, 0.3 * v);
    }
  });
  d.track(0.25, 0.02, b => { for (const [s, v] of hats) chipNoise(b, sr, at(s), Math.round(0.06 * sr), vel(0.2 * v, 0.1), 40000, 0.012, rand); });
  d.track(-0.2, 0.1, b => chipNoise(b, sr, 0, Math.round(1.6 * sr), 0.15, 30000, 0.45, rand));
  // The bass: low and high in eighths, and the last bar climbs back to C.
  d.track(0, 0, b => {
    for (let bar = 0; bar < 8; bar++) for (let e = 0; e < 8; e++) {
      const root = bar === 7 ? [43, 43, 43, 43, 45, 45, 47, 47][e] : BASS[bar], s = bar * 16 + e * 2;
      tri(b, sr, at(s), at(s + 1.8), root + (e % 2 ? 12 : 0), 0.3);
    }
  });
  // The tune, and in the second half the same an octave down.
  d.track(0, 0.12, b => { for (const [s, m, len] of TUNE) voice(b, sr, at(s), at(s + len - 0.15), m, vel(0.26), SQ, rand); }, { echo: 0.3 });
  d.track(-0.35, 0.1, b => { for (const [s, m, len] of TUNE) if (s >= 64) voice(b, sr, at(s), at(s + len - 0.15), m - 12, vel(0.12), THIN, rand); });
  // The arpeggios, in thirty-seconds, quieter in the first two bars.
  d.track(0.4, 0.15, b => {
    for (let bar = 0; bar < 8; bar++) for (let j = 0; j < (bar === 7 ? 16 : 32); j++) {
      const ch = ARP[bar], s = bar * 16 + j / 2;
      voice(b, sr, at(s), at(s + 0.45), ch[j % ch.length], (bar < 2 ? 0.08 : 0.12) * (j % 4 ? 0.8 : 1), THIN, rand);
    }
  }, { echo: 0.15, pump: 0.3 });
  return d.mix(N, { delay: at(3), feedback: 0.28, wet: 0.18, drive: 2.1 });
}

// Sunny: amapiano at 114 beats a minute, in D. A log drum (the deep, woody bass
// that slides), shakers, rims and a soft kick, jazzy chords on an electric
// piano, the tune on a marimba, and a whistle joining in the second time round.
// Gmaj7, F#m7, Em7, then A7sus4 to A7: the tune steps down with the chords.
function sunny(sr) {
  const { N, n, at } = clock(sr, 114, 8), d = desk(sr, n), rand = rng(114), vel = touch(115);
  const sw = s => s + (s % 2 === 1 ? 0.16 : 0); // the off-sixteenths a little late
  const ROOT = [43, 42, 40, 45];
  const CH = [[55, 59, 62, 66], [54, 57, 61, 64], [52, 55, 59, 62], [55, 57, 62, 64]], A7 = [55, 57, 61, 64];
  const HOOK = [
    [0, 86, 2], [2, 83, 1], [3, 86, 2], [5, 83, 1], [6, 81, 2], [8, 83, 4], [13, 81, 1], [14, 83, 2],
    [16, 85, 2], [18, 81, 1], [19, 85, 2], [21, 81, 1], [22, 78, 2], [24, 81, 4], [29, 78, 1], [30, 81, 2],
    [32, 83, 2], [34, 79, 1], [35, 83, 2], [37, 79, 1], [38, 76, 2], [40, 79, 2], [42, 81, 2], [44, 83, 2], [46, 86, 2],
  ];
  const TUNE = [
    ...HOOK, [48, 88, 3], [51, 86, 3], [54, 88, 2], [56, 85, 4], [60, 81, 2],
    ...HOOK.map(([s, m, l]) => [s + 64, m, l]), [112, 88, 3], [115, 86, 3], [118, 88, 2], [120, 90, 2], [122, 88, 2], [124, 85, 2], [126, 81, 2],
  ];
  const kicks = [];
  for (let bar = 0; bar < 8; bar++) for (const k of [0, 4, 8, 12]) kicks.push([bar * 16 + k, k % 8 ? 0.6 : 1]);
  d.pump(kicks.map(([s]) => at(s)), 0.35);
  d.track(0, 0.02, b => { for (const [s, v] of kicks) thump(b, sr, at(s), vel(0.32 * v, 0.03)); });
  d.track(0.3, 0.06, b => { for (let s = 0; s < 128; s++) shaker(b, sr, at(sw(s)), vel([0.5, 0.28, 0.85, 0.32][s % 4] * 0.4, 0.12), rand, s % 4 === 2 ? 0.07 : 0.045); });
  d.track(-0.25, 0.15, b => {
    for (let bar = 0; bar < 8; bar++) for (const [k, v] of [[4, 1], [12, 1], [7, 0.4], [10, 0.35], ...(bar % 2 ? [[15, 0.4]] : [])]) rim(b, sr, at(bar * 16 + sw(k)), vel(0.5 * v, 0.1), rand, 1700);
  });
  d.track(0.15, 0.25, b => { for (let bar = 4; bar < 8; bar++) for (const k of [4, 12]) snap(b, sr, at(bar * 16 + k), vel(0.8), rand); });
  // The log drum: [sixteenth, semitones above the root, sixteenths long, sliding down from].
  const LOG = [[0, 0, 3], [3, 0, 2], [6, 12, 3, 19], [10, 0, 2], [12, 7, 2], [14, 12, 2]];
  d.track(0, 0.05, b => {
    for (let bar = 0; bar < 8; bar++) for (const [k, iv, len, from] of LOG) {
      const r0 = ROOT[bar % 4], s = bar * 16 + sw(k);
      logdrum(b, sr, at(s), at(s + len), r0 + iv, vel(0.5), rand, from ? { from: r0 + from, glide: 0.06 } : {});
    }
  });
  // The chords, a little rolled, and in the fourth bar A7sus4 then A7.
  d.track(-0.2, 0.25, b => {
    for (let bar = 0; bar < 8; bar++) {
      const s = bar * 16, ch = CH[bar % 4], hits = bar % 4 === 3 ? [[0, 6, ch], [8, 8, A7]] : [[0, 5, ch], [6, 3, ch], [10, 6, ch]];
      for (const [k, len, c] of hits) c.forEach((m, j) => epiano(b, sr, at(s + sw(k)) + Math.round(j * 0.006 * sr), at(s + k + len), m, vel(0.12), rand));
    }
  }, { pump: 0.35 });
  d.track(0.1, 0.2, b => { for (const [s, m] of TUNE) marimba(b, sr, at(s), m, vel(0.42), rand); }, { echo: 0.2 });
  d.track(0.25, 0.3, b => { for (const [s, m, len] of TUNE) if (s >= 64) flute(b, sr, at(s), at(s + len) - Math.round(0.02 * sr), m, vel(0.2), rand, WHISTLE); }, { echo: 0.25 });
  return d.mix(N, { delay: at(3), feedback: 0.3, wet: 0.16, drive: 2.4 });
}

// Bounce: a club beat at 140 beats a minute, in A minor. The kick bounces (on
// the beat, then three, three and two), a sub bass on every kick, claps, open
// hats, short chords that pump, the tune sung in short "ah"s and "oh"s with a
// pluck on top, and a "hey!" from a few voices. Am, F, C, G.
function bounce(sr) {
  const { N, n, at } = clock(sr, 140, 8), d = desk(sr, n), rand = rng(140), vel = touch(141);
  const ROOT = [45, 41, 36, 43];
  const CH = [[57, 60, 64, 69], [57, 60, 65, 69], [55, 60, 64, 67], [55, 59, 62, 67]];
  const HOOK = [
    [0, 76, 1], [1, 76, 1], [2, 81, 2], [4, 79, 1], [6, 81, 2], [8, 84, 1], [9, 84, 1], [10, 83, 2], [12, 81, 3], [15, 79, 1],
    [16, 77, 1], [17, 77, 1], [18, 81, 2], [20, 79, 1], [22, 81, 2], [24, 84, 2], [26, 81, 2], [28, 77, 3],
    [32, 79, 1], [33, 79, 1], [34, 84, 2], [36, 83, 1], [38, 84, 2], [40, 88, 1], [41, 88, 1], [42, 86, 2], [44, 84, 3], [47, 83, 1],
    [48, 83, 1], [49, 83, 1], [50, 86, 2], [52, 83, 1], [54, 79, 2], [56, 81, 2], [58, 83, 2],
  ];
  const TUNE = [...HOOK, ...HOOK.map(([s, m, l]) => [s + 64, m, l])];
  const kicks = [], claps = [], hats = [], roll = [];
  for (let bar = 0; bar < 8; bar++) {
    const s = bar * 16, last = bar === 7;
    for (const k of last ? [0, 4, 8] : [0, 4, 8, 11, 14]) kicks.push(s + k);
    claps.push(s + 4);
    if (!last) claps.push(s + 12);
    for (const k of [2, 6, 10, 14]) if (!last || k < 8) hats.push([s + k, true]);
    if (bar >= 4 && !last) for (let k = 1; k < 16; k += 2) hats.push([s + k, false]);
    if (last) for (let j = 0; j < 8; j++) roll.push([s + 8 + j, 0.4 + 0.6 * j / 7]);
  }
  d.pump(kicks.map(at));
  d.track(0, 0, b => { for (const s of kicks) kick(b, sr, at(s), vel(0.4, 0.03), rand); });
  d.track(-0.05, 0.3, b => { for (const s of claps) clap(b, sr, at(s), vel(1.15), rand); });
  d.track(0.3, 0.05, b => { for (const [s, open] of hats) hat(b, sr, at(s), vel(open ? 0.32 : 0.14, 0.12), open, rand); });
  d.track(0.05, 0.3, b => { for (const [s, v] of roll) snare(b, sr, at(s), v, 200 + 120 * v, rand); });
  d.track(0, 0.25, b => { crash(b, sr, 0, 0.45, rand); riser(b, sr, at(112), at(16), 0.45, rand); });
  // The sub: a note on every kick, on the chord's root.
  d.track(0, 0, b => bass808(b, sr, kicks.map((s, j) => [at(s), at(Math.min(kicks[j + 1] ?? 128, s + 4)) - Math.round(0.01 * sr), ROOT[Math.floor(s / 16) % 4]]), 0.18));
  // Short chords on the off-beats, pumping with the kick.
  const STAB = { fc0: 7000, fc1: 1200, ftau: 0.08, q: 0.9, att: 0.002, sus: 0.3, dec: 0.12, rel: 0.03 };
  for (const [pan, det] of [[-0.6, [-18, -5, 9]], [0.6, [-9, 5, 18]]]) {
    d.track(pan, 0.2, b => {
      for (let bar = 0; bar < 8; bar++) for (const k of [2, 6, 10, 14]) {
        if (bar === 7 && k > 8) continue;
        for (const m of CH[bar % 4]) voice(b, sr, at(bar * 16 + k), at(bar * 16 + k + 1.2), m, 0.11, { ...STAB, det }, rand);
      }
    }, { pump: 0.5 });
  }
  // The tune: sung an octave down in "ah"s and "oh"s, with a pluck, and in the
  // second half bells an octave up.
  d.track(-0.15, 0.3, b => {
    TUNE.forEach(([s, m, len], j) => sing(b, sr, at(s), at(s + len) - Math.round(0.03 * sr), m - 12, vel(0.5), rand,
      { vowels: [[0, j % 3 === 2 ? 'o' : 'a']], ens: 3, spread: 12, att: 0.008, rel: 0.035, scoop: 0.8, scoopTau: 0.03, vib: 0, shift: 1.15 }));
  }, { echo: 0.3 });
  const PL = { det: [-6, 6], fc0: 7500, fc1: 700, ftau: 0.06, q: 1, att: 0.001, sus: 0, dec: 0.25, rel: 0.05 };
  d.track(0.2, 0.25, b => { for (const [s, m, len] of TUNE) voice(b, sr, at(s), at(s + len), m, vel(s >= 64 ? 0.48 : 0.36), PL, rand); }, { echo: 0.35 });
  d.track(0.4, 0.3, b => { for (const [s, m] of TUNE) if (s >= 64) glock(b, sr, at(s), m + 12, vel(0.07)); }, { echo: 0.3 });
  d.track(0, 0.3, b => { for (const s of [60, 124]) hey(b, sr, at(s), 62, 0.85, rand); }, { echo: 0.2 });
  return d.mix(N, { delay: at(3), drive: 2.6 });
}

// Strum: a guitar and a whistle at 112 beats a minute, in G. G, D, Em, C, then
// G, D, C, D. The guitar strums down, down-up, up-down-up; a soft kick, claps
// and a shaker keep it bouncing, and bells join the whistle the second time.
function strum(sr) {
  const { N, n, at } = clock(sr, 112, 8), d = desk(sr, n), rand = rng(112), vel = touch(113);
  const SHAPES = { G: [43, 47, 50, 55, 59, 67], D: [50, 57, 62, 66], Em: [40, 47, 52, 55, 59, 64], C: [48, 52, 55, 60, 64] };
  const PROG = ['G', 'D', 'Em', 'C', 'G', 'D', 'C', 'D'], ROOT = { G: 43, D: 38, Em: 40, C: 36 };
  // [sixteenth, down (1) or up (-1), how hard]
  const STRUMS = [[0, 1, 1], [4, 1, 0.75], [6, -1, 0.55], [10, -1, 0.6], [12, 1, 0.7], [14, -1, 0.55]];
  const TUNE = [
    [0, 74, 2], [2, 79, 3], [5, 81, 1], [6, 83, 4], [10, 81, 2], [12, 79, 4],
    [16, 78, 2], [18, 81, 3], [21, 83, 1], [22, 81, 4], [26, 78, 2], [28, 74, 4],
    [32, 76, 2], [34, 79, 3], [37, 81, 1], [38, 83, 4], [42, 86, 2], [44, 83, 4],
    [48, 84, 3], [51, 83, 1], [52, 81, 2], [54, 79, 2], [56, 76, 6],
    [64, 74, 2], [66, 79, 3], [69, 81, 1], [70, 83, 4], [74, 81, 2], [76, 79, 4],
    [80, 78, 2], [82, 81, 3], [85, 86, 1], [86, 88, 4], [90, 86, 2], [92, 81, 4],
    [96, 79, 2], [98, 84, 3], [101, 86, 1], [102, 88, 4], [106, 86, 2], [108, 84, 4],
    [112, 81, 3], [115, 83, 1], [116, 81, 2], [118, 78, 2], [120, 76, 2], [122, 78, 2], [124, 81, 4],
  ];
  const kicks = [];
  for (let bar = 0; bar < 8; bar++) for (const k of bar % 2 ? [0, 8, 10] : [0, 8]) kicks.push(bar * 16 + k);
  d.pump(kicks.map(at), 0.4);
  d.track(0, 0.02, b => { for (const s of kicks) thump(b, sr, at(s), vel(0.38)); });
  d.track(0.1, 0.2, b => { for (let bar = 0; bar < 8; bar++) for (const k of [4, 12]) clap(b, sr, at(bar * 16 + k), vel(0.9), rand); });
  d.track(0.35, 0.05, b => { for (let s = 0; s < 128; s += 2) shaker(b, sr, at(s), vel(s % 4 ? 0.32 : 0.2, 0.1), rand, s % 4 ? 0.07 : 0.05); });
  // The guitar: each strum's strings ring until the next strum.
  d.track(-0.25, 0.18, b => {
    const hits = [];
    for (let bar = 0; bar < 8; bar++) for (const [k, dir, v] of STRUMS) hits.push([bar * 16 + k, SHAPES[PROG[bar]], dir, v]);
    hits.forEach(([s, notes, dir, v], j) => {
      const next = at(hits[j + 1]?.[0] ?? 128), list = dir > 0 ? notes : notes.slice(-4).reverse();
      list.forEach((m, k) => pluck(b, sr, at(s) + Math.round(k * (dir > 0 ? 0.011 : 0.008) * sr), next, m, vel(0.58 * v * (dir > 0 ? 1 : 0.8)), rand, dir > 0 ? 0.55 : 0.75));
    });
    // Its body: a little more warmth around 190 Hz.
    const body = svf().set(190, 1.3, sr);
    for (let i = 0; i < b.length; i++) { body.run(b[i]); b[i] += 0.6 * body.bp; }
  }, { pump: 0.15 });
  // The bass: the root, again, the fifth and the octave.
  const LINE = [[0, 0, 5], [6, 0, 2], [8, 0, 4], [12, 7, 2], [14, 12, 2]];
  d.track(0, 0.02, b => {
    for (let bar = 0; bar < 8; bar++) for (const [k, iv, len] of LINE) {
      sub(b, sr, at(bar * 16 + k), at(bar * 16 + k + len) - Math.round(0.02 * sr), ROOT[PROG[bar]] + iv, vel(0.18), { decay: 0.25, drive: 2.2 });
    }
  });
  d.track(0.15, 0.3, b => { for (const [s, m, len] of TUNE) flute(b, sr, at(s), at(s + len) - Math.round(0.03 * sr), m, vel(0.2), rand, WHISTLE); }, { echo: 0.22 });
  d.track(0.35, 0.35, b => { for (const [s, m] of TUNE) if (s >= 64) glock(b, sr, at(s), m + 12, vel(0.06)); }, { echo: 0.3 });
  return d.mix(N, { delay: at(3), feedback: 0.25, wet: 0.15, drive: 2.5 });
}

// Daydream: lo-fi at 84 beats a minute, in C, swung. Dm9, G13, Cmaj9 and A7♭9
// on an electric piano, a round bass that steps to each next chord, a soft kick
// and a dusty snare, a flute with the tune, and the crackle of an old record.
function daydream(sr) {
  const { N, n, at } = clock(sr, 84, 4, 3), d = desk(sr, n), rand = rng(84), vel = touch(85);
  const sw = s => s + (s % 4 === 2 ? 0.55 : 0); // the off-beat eighths late
  const CH = [[53, 57, 60, 64], [53, 59, 64, 69], [52, 55, 59, 62], [55, 58, 61, 64]], ROOT = [38, 43, 36, 45];
  const TUNE = [
    [2, 69, 2], [4, 72, 2], [6, 76, 6], [12, 74, 2], [14, 72, 2],
    [16, 71, 4], [22, 67, 2], [24, 69, 2], [26, 71, 2], [28, 74, 4],
    [32, 76, 6], [38, 74, 2], [40, 71, 4], [44, 67, 4],
    [48, 76, 3], [51, 73, 3], [54, 70, 2], [56, 69, 4], [60, 67, 2], [62, 65, 2],
  ];
  const kicks = [], snares = [], hats = [];
  for (let bar = 0; bar < 4; bar++) {
    const s = bar * 16;
    for (const k of bar % 2 ? [0, 7, 10] : [0, 10]) kicks.push(s + k);
    snares.push([s + 4, 1], [s + 12, 1]);
    if (bar % 2) snares.push([s + 15, 0.3]);
    for (let k = 0; k < 16; k += 2) hats.push([s + sw(k), k % 4 ? 0.6 : 1]);
  }
  d.pump(kicks.map(at), 0.3);
  d.track(0, 0.04, b => { for (const s of kicks) thump(b, sr, at(s), vel(0.42, 0.04)); });
  d.track(0.05, 0.2, b => { for (const [s, v] of snares) dusty(b, sr, at(s), vel(0.7 * v), rand); });
  d.track(0.3, 0.05, b => { for (const [s, v] of hats) hat(b, sr, at(s), vel(0.2 * v, 0.15), false, rand); });
  d.track(0, 0, b => crackle(b, sr, 0, n, 0.5, rand));
  d.track(0, 0, b => {
    for (let bar = 0; bar < 4; bar++) {
      const s = bar * 16, r0 = ROOT[bar], next = ROOT[(bar + 1) % 4];
      for (const [k, m, len] of [[0, r0, 7], [8, r0, 4], [14, next + (next > r0 ? -1 : 1), 2]]) {
        sub(b, sr, at(s + sw(k)), at(s + k + len) - Math.round(0.03 * sr), m, vel(0.19), { decay: 0.5, drive: 1.6 });
      }
    }
  });
  d.track(-0.15, 0.35, b => {
    for (let bar = 0; bar < 4; bar++) for (const [k, len] of [[0, 6], [6, 10]]) {
      CH[bar].forEach((m, j) => epiano(b, sr, at(bar * 16 + sw(k)) + Math.round(j * 0.012 * sr), at(bar * 16 + k + len), m, vel(k ? 0.12 : 0.15), rand));
    }
  }, { pump: 0.25, echo: 0.1 });
  d.track(0.2, 0.45, b => { for (const [s, m, len] of TUNE) flute(b, sr, at(sw(s)), at(s + len) - Math.round(0.04 * sr), m + 12, vel(0.2), rand, { breath: 0.3, att: 0.05, vib: 0.15 }); }, { echo: 0.3 });
  return d.mix(N, { delay: at(3), feedback: 0.35, wet: 0.2, drive: 2.0 });
}

// Old phone: the bell of a desk phone from long ago, the clapper striking its
// two gongs in turn twenty times a second: two rings, a pause, and again.
function oldphone(sr) {
  const N = Math.round(6 * sr), d = desk(sr, N + Math.round(2 * sr)), rand = rng(1952), hits = [];
  for (const t0 of [0, 3]) for (const a of [0, 0.6]) for (let k = 0; k < 16; k++) hits.push([Math.round((t0 + a + k * 0.025 + (rand() - 0.5) * 0.002) * sr), k % 2]);
  hits.sort((x, y) => x[0] - y[0]);
  d.track(0, 0.12, b => bells(b, sr, hits, 0.1, rand));
  return d.mix(N, { drive: 1.6 });
}

// Each plays itself into { sr, L, R }: ready to go round, just below full scale.
export const TUNES = { harmonie, pixel, sunny, bounce, strum, daydream, oldphone };

// In a worker: play the one asked for there, away from the page, and hand it back.
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = e => {
    const { tune, sr } = e.data && typeof e.data === 'object' ? e.data : { sr: e.data };
    const r = (Object.hasOwn(TUNES, tune) ? TUNES[tune] : harmonie)(+sr || 44100);
    self.postMessage(r, [r.L.buffer, r.R.buffer]);
  };
}
