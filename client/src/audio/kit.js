// ECLIPSE PROTOCOL — audio synthesis primitives (WebAudio only, no files).
// A Kit is a tiny per-voice toolbox: every sound in sfx.js / music.js / ambience.js is built from
// tone() (oscillator + envelope), fm() (tone with a frequency modulator) and noise() (filtered noise burst).

export const dB = (db) => Math.pow(10, db / 20);
export const toDb = (x) => 20 * Math.log10(Math.max(x, 1e-9));
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Small seeded PRNG so the offline self-test is repeatable. */
export function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** White / pink / brown noise loops (seamless: the tail is cross-faded into the head). */
export function makeNoise(ctx, rnd, seconds = 4) {
  const sr = ctx.sampleRate, n = Math.floor(sr * seconds), x = 2048, total = n + x;
  const gen = { white: new Float32Array(total), pink: new Float32Array(total), brown: new Float32Array(total) };
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, br = 0;
  for (let i = 0; i < total; i++) {
    const w = rnd() * 2 - 1;
    gen.white[i] = w;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856; b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
    gen.pink[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
    br = (br + 0.02 * w) / 1.02;
    gen.brown[i] = br * 3.5;
  }
  const out = {};
  for (const key of Object.keys(gen)) {
    const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0), g = gen[key];
    for (let i = 0; i < n; i++) d[i] = i < x ? g[i] * (i / x) + g[n + i] * (1 - i / x) : g[i];
    out[key] = buf;
  }
  return out;
}

/** Stereo reverb impulse made from decaying noise that gets darker over time. */
export function makeImpulse(ctx, rnd, seconds = 1.7, decay = 3.2) {
  const sr = ctx.sampleRate, n = Math.floor(sr * seconds), buf = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const a = 0.55 - 0.45 * t;                         // one-pole low-pass coefficient: bright early, dark late
      lp += a * ((rnd() * 2 - 1) - lp);
      const early = i < sr * 0.012 ? i / (sr * 0.012) : 1; // 12 ms fade-in so the dry transient stays crisp
      d[i] = lp * early * Math.pow(1 - t, 1.5) * Math.exp(-decay * t);
    }
  }
  return buf;
}

export class Kit {
  /**
   * @param {BaseAudioContext} ctx
   * @param {{white:AudioBuffer,pink:AudioBuffer,brown:AudioBuffer}} noise
   * @param {() => number} rnd
   * @param {number} t      start time on the context clock
   * @param {AudioNode} out dry destination
   * @param {AudioNode} [wet] destination that also feeds the reverb harder (falls back to out)
   * @param {string} [side] 'sol' | 'umb' | undefined
   * @param {number} [variant] 0..3
   */
  constructor(ctx, noise, rnd, t, out, wet, side, variant = 0) {
    this.ctx = ctx; this.nz = noise; this.rnd = rnd; this.t = t; this.out = out; this.wet = wet || out;
    this.side = side; this.sol = side === 'sol'; this.umb = side === 'umb'; this.v = variant | 0;
    this.end = t; this.last = null;
    /** pitch multiplier: side flavour x variant x a little random drift */
    this.p = (this.sol ? 0.9 : this.umb ? 1.12 : 1) * [1, 0.94, 1.06, 0.97][this.v % 4] * this.j(0.025);
    this.srcs = [];
  }
  /** jitter: 1 +- a */
  j(a) { return 1 + (this.rnd() * 2 - 1) * a; }
  r(a, b) { return a + this.rnd() * (b - a); }
  ri(a, b) { return Math.floor(this.r(a, b + 1)); }
  pick(sol, umb, neutral) { return this.sol ? sol : this.umb ? umb : (neutral === undefined ? (sol + umb) / 2 : neutral); }

  _track(src, end) {
    this.srcs.push(src);
    if (end > this.end) { this.end = end; this.last = src; }
  }
  _glide(param, f, t, T) {
    if (!Array.isArray(f)) { param.setValueAtTime(Math.max(1, f), t); return; }
    param.setValueAtTime(Math.max(1, f[0]), t);
    const n = f.length - 1;
    for (let i = 1; i <= n; i++) param.exponentialRampToValueAtTime(Math.max(1, f[i]), t + (T * i) / n);
  }
  /** Percussive envelope: 0 -> peak in `a`, optional hold, then exponential decay over `d` (-60 dB). */
  env(param, t, peak, a, d, hold = 0) {
    peak = Math.max(1e-5, peak);
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + a);
    if (hold > 0) param.setValueAtTime(peak, t + a + hold);
    param.exponentialRampToValueAtTime(peak * 0.001, t + a + hold + d);
    param.linearRampToValueAtTime(0, t + a + hold + d + 0.01);
  }

  /**
   * Oscillator with a percussive envelope.
   * o: { type, f | [f0, f1, ...], t, a, d, hold, g, glide, det, lp | [lp0, lp1], lq, vib:[hz, depthHz], dest }
   */
  tone(o) {
    const c = this.ctx, t = o.t ?? this.t, a = o.a ?? 0.002, d = o.d ?? 0.2, h = o.hold ?? 0, g = o.g ?? 0.5;
    const T = a + h + d, stop = t + T + 0.03;
    const osc = c.createOscillator(), amp = c.createGain();
    osc.type = o.type || 'sine';
    this._glide(osc.frequency, o.f, t, o.glide ?? T);
    if (o.det) osc.detune.value = o.det;
    amp.gain.value = 0;
    let node = osc;
    if (o.lp) {
      const fl = c.createBiquadFilter();
      fl.type = 'lowpass'; fl.Q.value = o.lq ?? 0.7;
      this._glide(fl.frequency, o.lp, t, T);
      osc.connect(fl); node = fl;
    }
    node.connect(amp); amp.connect(o.dest || this.out);
    this.env(amp.gain, t, g, a, d, h);
    if (o.vib) {
      const lfo = c.createOscillator(), lg = c.createGain();
      lfo.frequency.value = o.vib[0]; lg.gain.value = o.vib[1];
      lfo.connect(lg); lg.connect(osc.frequency);
      lfo.start(t); lfo.stop(stop); this._track(lfo, stop);
    }
    osc.start(t); osc.stop(stop); this._track(osc, stop);
    return { osc, amp, T, t, stop };
  }

  /** tone() plus a frequency modulator. o adds: { ratio, idx:[start, end], idxT, mtype } */
  fm(o) {
    const r = this.tone(o), c = this.ctx;
    const f = Array.isArray(o.f) ? o.f : [o.f], ratio = o.ratio ?? 2, idx = o.idx ?? [3, 0.01];
    const mod = c.createOscillator(), mg = c.createGain();
    mod.type = o.mtype || 'sine';
    this._glide(mod.frequency, f.map((x) => x * ratio), r.t, o.glide ?? r.T);
    const hz = f[0] * ratio;
    mg.gain.setValueAtTime(Math.max(0.001, idx[0] * hz), r.t);
    mg.gain.exponentialRampToValueAtTime(Math.max(0.001, idx[1] * hz), r.t + (o.idxT ?? r.T));
    mod.connect(mg); mg.connect(r.osc.frequency);
    mod.start(r.t); mod.stop(r.stop); this._track(mod, r.stop);
    return r;
  }

  /**
   * Filtered noise burst.
   * o: { color:'white'|'pink'|'brown', type, f | [f0, f1, ...], q, t, a, d, hold, g, glide, rate, dest }
   */
  noise(o) {
    const c = this.ctx, t = o.t ?? this.t, a = o.a ?? 0.001, d = o.d ?? 0.1, h = o.hold ?? 0, g = o.g ?? 0.5;
    const T = a + h + d, stop = t + T + 0.03;
    const src = c.createBufferSource(), buf = this.nz[o.color || 'white'];
    src.buffer = buf; src.loop = true;
    if (o.rate) src.playbackRate.value = o.rate;
    const fl = c.createBiquadFilter(), amp = c.createGain();
    fl.type = o.type || 'bandpass'; fl.Q.value = o.q ?? 1;
    this._glide(fl.frequency, o.f ?? 1000, t, o.glide ?? T);
    amp.gain.value = 0;
    src.connect(fl); fl.connect(amp); amp.connect(o.dest || this.out);
    this.env(amp.gain, t, g, a, d, h);
    src.start(t, this.rnd() * (buf.duration - 0.2)); src.stop(stop); this._track(src, stop);
    return { src, fl, amp, T, t, stop };
  }

  /** 1-10 ms transient: the "click" layer that gives a sound its front edge. */
  click(t, g = 0.5, f = 3500, d = 0.008) {
    return this.noise({ color: 'white', type: 'highpass', f, q: 0.7, t, a: 0.0005, d, g });
  }
}
