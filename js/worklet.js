// Hands the microphone's sound to harmonie in pieces of about 40 ms, for calls
// that go through the server (media.js).
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(2048);
    this.n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) {
          this.port.postMessage(this.buf, [this.buf.buffer]);
          this.buf = new Float32Array(2048);
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('harmonie-capture', Capture);

// Makes a call louder on a phone's loudspeaker without making it choppy.
// A leveller raises a quiet voice slowly, up to `most` dB, and never turns a
// voice down; it only listens while someone talks (louder than the room
// between words), so pauses don't pump the room up. Then `lift` dB more, and a
// limiter that looks 5 ms ahead and smoothly turns down only the loudest
// moments, so nothing goes past `ceiling` dBFS. Off (the earpiece, a headset):
// the voice as it comes, kept from clipping.
class Louder extends AudioWorkletProcessor {
  constructor(o) {
    super();
    const sr = sampleRate;
    this.cfg = { on: true, target: -14, most: 14, lift: 3, ceiling: -0.5, up: 0.15, down: 2.5, release: 0.1, full: -6, offCeiling: -0.01, ...(o?.processorOptions || {}) };
    this.port.onmessage = e => { Object.assign(this.cfg, e.data); this.times(); };
    this.ms = 0;                                   // mean square over about 25 ms
    this.aMs = 1 - Math.exp(-1 / (0.025 * sr));
    this.room = null;                              // the level between words (dB)
    this.voice = null;                             // the voice's level (dB), from its first word
    this.boost = 0;                                // dB, gliding
    this.L = Math.max(2, Math.round(0.005 * sr));  // the limiter's look ahead, in samples
    this.delay = new Float32Array(this.L - 1);     // the voice, L - 1 samples late
    this.di = 0;
    this.need = new Float64Array(this.L);          // the gain each of the last L samples needs
    this.dq = new Int32Array(this.L + 1);          // the least of them: a queue of sample numbers
    this.dh = 0;
    this.dt = 0;
    this.mins = new Float64Array(this.L).fill(1);  // the last L leasts, to average
    this.sum = this.L;
    this.n = 0;
    this.g = 1;
    this.times();
  }
  times() {
    const q = 128 / sampleRate, c = this.cfg, k = t => 1 - Math.exp(-q / t);
    this.kUp = k(c.up);
    this.kDown = k(c.down);
    this.kRoomDown = k(0.1);
    this.kRoomUp = k(4);
    this.kGlide = k(0.05);
    this.kRel = 1 - Math.exp(-1 / (c.release * sampleRate));
  }
  process(inputs, outputs) {
    const x = inputs[0]?.[0], y = outputs[0]?.[0];
    if (!y) return true;
    const c = this.cfg, L = this.L, len = y.length;
    if (x) for (let i = 0; i < x.length; i++) this.ms += this.aMs * (x[i] * x[i] - this.ms);
    const now = 10 * Math.log10(this.ms + 1e-12);
    // The room's level between words: from the first sound, then falling fast and
    // rising slowly. Digital silence (a muted microphone) doesn't count.
    if (now > -80) this.room = this.room === null ? now : this.room + (now - this.room) * (now < this.room ? this.kRoomDown : this.kRoomUp);
    if (this.room !== null && now > this.room + 9 && now > -60) {
      if (this.voice === null) this.voice = now;
      else this.voice += (now - this.voice) * (now > this.voice ? this.kUp : this.kDown);
    }
    const want = c.on && this.voice !== null ? Math.min(c.most, Math.max(0, c.target - this.voice)) : 0;
    const from = this.boost;
    this.boost += (want - this.boost) * this.kGlide;
    // The extra lift fades out as a voice gets loud (shouting): it needs none.
    const lift = c.on && this.voice !== null ? c.lift * Math.min(1, Math.max(0, (c.full - this.voice) / 6)) : c.on ? c.lift : 0;
    const g0 = 10 ** ((from + lift) / 20), g1 = 10 ** ((this.boost + lift) / 20);
    const ceil = 10 ** ((c.on ? c.ceiling : c.offCeiling) / 20);
    for (let i = 0; i < len; i++) {
      const v = (x ? x[i] : 0) * (g0 + (g1 - g0) * (i / len));
      // The least gain the last L samples need, averaged over the last L of
      // those: it is down to each loud sample's need when that sample comes
      // out, L - 1 samples later, and it gets there smoothly.
      const n = this.n++, k = n % L, a = Math.abs(v), need = a > ceil ? ceil / a : 1;
      this.need[k] = need;
      while (this.dt > this.dh && this.need[this.dq[(this.dt - 1) % (L + 1)] % L] >= need) this.dt--;
      this.dq[this.dt++ % (L + 1)] = n;
      while (this.dq[this.dh % (L + 1)] <= n - L) this.dh++;
      const m = this.need[this.dq[this.dh % (L + 1)] % L];
      this.sum += m - this.mins[k];
      this.mins[k] = m;
      if (k === 0) { let t = 0; for (let j = 0; j < L; j++) t += this.mins[j]; this.sum = t; }
      this.g = Math.min(this.sum / L, this.g + (1 - this.g) * this.kRel);
      const out = this.delay[this.di] * this.g;
      this.delay[this.di] = v;
      if (++this.di === L - 1) this.di = 0;
      y[i] = out > 1 ? 1 : out < -1 ? -1 : out;
    }
    return true;
  }
}
registerProcessor('harmonie-louder', Louder);
