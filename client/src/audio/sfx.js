// ECLIPSE PROTOCOL — every one-shot sound, synthesised. Each recipe is layered:
// transient click + body + tail. `k` is a Kit (see kit.js); k.p is the pitch multiplier
// (side flavour x variant x drift), k.sol / k.umb pick the warm-brass or cold-glass version.
//
// Fields: bus, db (level of this sound on its bus), voices (max at once), gap (min seconds between
// retriggers), rev (reverb send 0..1), duck (dB the music dips), hold (duck hold seconds),
// max (longest allowed audible length in seconds, asserted by the self-test), sided, desc.

/** Scatter of tiny cube-debris ticks: the "voxel" signature used by explode / death / shieldbreak. */
function debris(k, t0, t1, count, g, lo = 700, hi = 3200) {
  for (let i = 0; i < count; i++) {
    const u = k.rnd(), t = t0 + (t1 - t0) * u * u;            // denser at the start
    const fall = 1 - 0.7 * ((t - t0) / (t1 - t0));
    if (k.rnd() < 0.5) k.noise({ color: 'white', type: 'bandpass', f: k.r(lo, hi), q: 5, t, a: 0.0005, d: k.r(0.015, 0.04), g: g * fall });
    else k.tone({ type: 'square', f: k.r(lo * 0.4, hi * 0.4), t, a: 0.0005, d: k.r(0.012, 0.03), g: g * 0.35 * fall, lp: 3000 });
  }
}

export const SFX = {
  // ------------------------------------------------------------------ movement and weapons
  step: { bus: 'sfx', db: -15, voices: 4, gap: 0.03, rev: 0.03, max: 0.15, sided: true,
    desc: 'Footstep: soft floor thump plus a boot tick',
    fn(k) {
      const t = k.t, p = k.p;
      k.noise({ color: 'brown', type: 'lowpass', f: [k.pick(420, 760, 560) * p, 150], q: 0.7, t, a: 0.002, d: 0.06 * k.j(0.2), g: 0.9 });
      k.tone({ f: [k.pick(115, 170, 140) * p, 55], t, a: 0.001, d: 0.055, g: 0.6 });
      if (k.umb) k.tone({ f: [5200 * p, 3600], t: t + 0.004, a: 0.0005, d: 0.022, g: 0.16 });
      else k.noise({ type: 'bandpass', f: k.pick(1900, 4000, 2900) * p, q: 2.5, t: t + 0.003, a: 0.0005, d: 0.02, g: k.sol ? 0.4 : 0.28 });
    } },

  melee: { bus: 'sfx', db: -8, voices: 3, gap: 0.04, rev: 0.12, max: 0.65, sided: true,
    desc: 'Blade or maul swing: air whoosh, metal ring, body thud',
    fn(k) {
      const t = k.t, p = k.p, hit = t + 0.055 * k.j(0.15);
      k.noise({ type: 'bandpass', f: [500 * p, 2600 * p, 700 * p], q: 1.6, t, a: 0.035, d: 0.11, g: 0.5 });
      if (k.umb) k.fm({ f: 1240 * p, ratio: 2.76, idx: [3, 0.05], t: hit, a: 0.001, d: 0.2, g: 0.3, dest: k.wet });
      else k.fm({ type: k.sol ? 'sawtooth' : 'triangle', f: k.pick(480, 0, 700) * p, ratio: 1.5, idx: [4, 0.1], t: hit, a: 0.001, d: 0.16, g: 0.28, lp: [4200, 900] });
      k.click(hit, 0.6, 3000);
      k.tone({ f: [150 * p, 48], t: hit, a: 0.002, d: 0.13, g: 0.9 });
      k.noise({ color: 'pink', type: 'lowpass', f: [1500, 300], t: hit, a: 0.001, d: 0.08, g: 0.5 });
    } },

  rail: { bus: 'sfx', db: -9, voices: 3, gap: 0.04, rev: 0.16, max: 0.5, sided: true,
    desc: 'Marksman rail shot: crack, falling energy zap, punch',
    fn(k) {
      const t = k.t, p = k.p;
      k.click(t, 0.8, 2800, 0.02);
      if (k.umb) {
        k.fm({ f: [2600 * p, 300 * p], ratio: 2.01, idx: [6, 0.4], t, a: 0.001, d: 0.2, g: 0.38 });
        k.tone({ f: [5200 * p, 1400 * p], t, a: 0.001, d: 0.09, g: 0.12, dest: k.wet });
      } else {
        const lp = [k.pick(3600, 0, 5000), 500];
        k.tone({ type: 'sawtooth', f: [k.pick(1400, 0, 1900) * p, 170 * p], det: -14, t, a: 0.001, d: 0.19, g: 0.3, lp, lq: 2 });
        k.tone({ type: k.sol ? 'sawtooth' : 'square', f: [k.pick(1400, 0, 1900) * p * 1.006, 171 * p], det: 14, t, a: 0.001, d: 0.19, g: 0.26, lp, lq: 2 });
      }
      k.tone({ f: [230 * p, 58], t, a: 0.002, d: 0.12, g: 0.7 });
      k.noise({ color: 'pink', type: 'bandpass', f: [1300 * p, 380], q: 1.2, t: t + 0.01, a: 0.004, d: 0.24, g: 0.2, dest: k.wet });
    } },

  arc: { bus: 'sfx', db: -11, voices: 3, gap: 0.04, rev: 0.12, max: 0.45, sided: true,
    desc: 'Mender arc bolt: stuttering electric zap with crackle',
    fn(k) {
      const t = k.t, p = k.p, steps = 9 + k.ri(0, 3), dt = 0.016 * k.j(0.15);
      for (let i = 0; i < steps; i++) {
        const f = k.r(k.pick(380, 950, 600), k.pick(1500, 3800, 2500)) * p, g = 0.3 * (1 - i / (steps + 2));
        k.tone({ type: k.umb ? 'square' : 'sawtooth', f: [f, f * k.r(0.6, 1.3)], t: t + i * dt, a: 0.001, d: dt * 1.4, g, lp: k.pick(2600, 7000, 4500) });
        if (k.rnd() < 0.6) k.click(t + i * dt + dt * 0.5, 0.22 * (1 - i / steps), k.pick(3500, 6000, 4500), 0.006);
      }
      k.tone({ f: [320 * p, 110], t, a: 0.002, d: 0.09, g: 0.5 });
      k.noise({ type: 'bandpass', f: [2400 * p, 900], q: 2, t: t + 0.02, a: 0.01, d: 0.2, g: 0.1, dest: k.wet });
    } },

  deadeye: { bus: 'sfx', db: -5.5, voices: 2, gap: 0.08, rev: 0.3, duck: 4, hold: 0.35, max: 1.4, sided: true,
    desc: 'Charged Deadeye shot: heavy crack, long falling beam, sub boom, tail',
    fn(k) {
      const t = k.t, p = k.p;
      k.click(t, 0.9, 2000, 0.04);
      k.tone({ f: [115 * p, 34], t, a: 0.003, d: 0.5, g: 0.95 });
      if (k.umb) {
        k.fm({ f: [3300 * p, 150 * p], ratio: 1.414, idx: [9, 0.6], t, a: 0.001, d: 0.42, g: 0.34 });
        for (let i = 0; i < 3; i++) k.tone({ f: k.r(3000, 6500), t: t + 0.03 + i * 0.05, a: 0.001, d: 0.2, g: 0.06, dest: k.wet });
      } else {
        const f0 = k.pick(2100, 0, 2700) * p;
        k.tone({ type: 'sawtooth', f: [f0, 105 * p], det: -18, t, a: 0.001, d: 0.42, g: 0.3, lp: [6000, 320], lq: 3 });
        k.tone({ type: 'sawtooth', f: [f0 * 1.01, 106 * p], det: 18, t, a: 0.001, d: 0.42, g: 0.28, lp: [6000, 320], lq: 3 });
        if (k.sol) k.tone({ type: 'square', f: [196 * p, 174 * p], t, a: 0.004, d: 0.22, g: 0.14, lp: 1400 });
      }
      k.noise({ color: 'pink', type: 'bandpass', f: [950 * p, 240], q: 0.9, t: t + 0.02, a: 0.01, d: 0.7, g: 0.3, dest: k.wet });
      k.noise({ color: 'brown', type: 'lowpass', f: [700, 120], t, a: 0.003, d: 0.4, g: 0.6 });
    } },

  turret: { bus: 'sfx', db: -11, voices: 3, gap: 0.05, rev: 0.1, max: 0.35, sided: true,
    desc: 'Sentry turret shot: mechanical thunk and a square-wave pulse',
    fn(k) {
      const t = k.t, p = k.p;
      k.noise({ color: 'brown', type: 'lowpass', f: 520, t, a: 0.001, d: 0.06, g: 0.9 });
      k.tone({ f: [185 * p, 78], t, a: 0.001, d: 0.07, g: 0.7 });
      if (k.umb) k.fm({ type: 'square', f: [1150 * p, 560 * p], ratio: 2, idx: [1.5, 0.1], t, a: 0.001, d: 0.1, g: 0.2, lp: 5000 });
      else k.tone({ type: k.sol ? 'sawtooth' : 'square', f: [k.pick(640, 0, 880) * p, k.pick(320, 0, 440) * p], t, a: 0.001, d: 0.1, g: 0.24, lp: k.pick(1800, 0, 2800) });
      k.click(t, 0.5, 2500);
      k.noise({ type: 'bandpass', f: 2400 * p, q: 4, t: t + 0.07, a: 0.0005, d: 0.015, g: 0.18 });
      k.noise({ type: 'bandpass', f: 1900 * p, q: 4, t: t + 0.1, a: 0.0005, d: 0.015, g: 0.12 });
    } },

  // ------------------------------------------------------------------ impacts and armor reactions
  hit: { bus: 'sfx', db: -8.5, voices: 4, gap: 0.03, rev: 0.08, max: 0.4, sided: true,
    desc: 'Damage lands: click, crunchy noise burst, low body punch',
    fn(k) {
      const t = k.t, p = k.p, lp = [1500, 2100, 1200, 1800][k.v % 4];
      k.click(t, 0.6, 4000);
      k.noise({ color: 'pink', type: 'lowpass', f: [lp * p, 280], t, a: 0.001, d: 0.12 * k.j(0.15), g: 0.9 });
      k.tone({ f: [165 * p, 52], t, a: 0.002, d: 0.14, g: 0.9 });
      if (k.sol) k.tone({ type: 'sawtooth', f: [220 * p, 108 * p], t, a: 0.002, d: 0.09, g: 0.2, lp: 1200 });
      if (k.umb) k.tone({ f: [1900 * p, 1500 * p], t, a: 0.001, d: 0.07, g: 0.11 });
    } },

  shield: { bus: 'sfx', db: -11, voices: 3, gap: 0.04, rev: 0.2, max: 0.6, sided: true,
    desc: 'Aegis shield soaks a hit: glassy energy "bwomp" with a beating shimmer',
    fn(k) {
      const t = k.t, p = k.p, f = k.pick(330, 470, 400) * p;
      k.click(t, 0.3, 5000, 0.005);
      k.fm({ type: k.sol ? 'triangle' : 'sine', f: [f, f * 0.64], ratio: 1.5, idx: [2, 0.05], t, a: 0.004, d: 0.3, g: 0.6 });
      k.tone({ f: 2100 * p, t, a: 0.004, d: 0.3, g: k.pick(0.07, 0.14, 0.1), dest: k.wet });
      k.tone({ f: 2100 * p + 23, t, a: 0.004, d: 0.3, g: k.pick(0.07, 0.14, 0.1), dest: k.wet });
      k.noise({ type: 'bandpass', f: [3200 * p, 1800], q: 6, t, a: 0.003, d: 0.2, g: 0.2 });
    } },

  plate: { bus: 'sfx', db: -10.5, voices: 3, gap: 0.04, rev: 0.14, max: 0.45, sided: true,
    desc: 'Bastion plate turns a blow: bright metal clank and spark',
    fn(k) {
      const t = k.t, p = k.p * k.pick(0.92, 1.05, 1);
      k.click(t, 0.7, 3500);
      k.fm({ f: 760 * p, ratio: 1.41, idx: [5, 0.05], t, a: 0.001, d: 0.18, g: 0.4 });
      k.fm({ f: 1830 * p, ratio: 2.76, idx: [3, 0.05], t, a: 0.001, d: 0.1, g: 0.2, dest: k.wet });
      k.noise({ type: 'bandpass', f: 2700 * p, q: 3, t, a: 0.001, d: 0.05, g: 0.4 });
      k.tone({ f: [135 * p, 68], t, a: 0.002, d: 0.08, g: 0.6 });
    } },

  glance: { bus: 'sfx', db: -11, voices: 3, gap: 0.04, rev: 0.2, max: 0.6, sided: true,
    desc: 'Phase Weave glancing blow: airy up-swish that slips past',
    fn(k) {
      const t = k.t, p = k.p;
      k.noise({ type: 'bandpass', f: [1100 * p, 5200 * p], q: 3, t, a: 0.03, d: 0.16, g: 0.5 });
      k.tone({ f: [850 * p, 2700 * p], vib: [34, 60], t, a: 0.02, d: 0.14, g: 0.13, dest: k.wet });
      k.noise({ color: 'pink', type: 'lowpass', f: 900, t: t + 0.02, a: 0.004, d: 0.06, g: 0.3 });
      k.click(t + 0.11, 0.18, 6000, 0.005);
    } },

  thorn: { bus: 'sfx', db: -10.5, voices: 3, gap: 0.04, rev: 0.12, max: 0.5, sided: true,
    desc: 'Thornmail bites back: three fast metal stabs over a low growl',
    fn(k) {
      const t = k.t, p = k.p;
      for (let i = 0; i < 3; i++) {
        const f = (2500 - i * 380) * p;
        k.fm({ f: [f, f * 0.5], ratio: 3.01, idx: [4, 0.2], t: t + i * 0.034 * k.j(0.1), a: 0.0008, d: 0.06, g: 0.3 - i * 0.05 });
      }
      k.click(t, 0.5, 2500, 0.02);
      k.tone({ type: 'sawtooth', f: [145 * p, 88 * p], t, a: 0.004, d: 0.2, g: 0.35, lp: [1100, 400], lq: 2 });
    } },

  shieldbreak: { bus: 'sfx', db: -8.5, voices: 2, gap: 0.08, rev: 0.28, duck: 3, hold: 0.25, max: 1.1, sided: true,
    desc: 'Aegis shield collapses: glass crash, falling shards, power-down',
    fn(k) {
      const t = k.t, p = k.p;
      k.noise({ type: 'highpass', f: 2200, q: 0.7, t, a: 0.001, d: 0.28, g: 0.55 });
      k.noise({ type: 'bandpass', f: [6500, 3000], q: 2, t, a: 0.001, d: 0.2, g: 0.3 });
      const n = 7 + k.ri(0, 3);
      for (let i = 0; i < n; i++) {
        const f = k.r(1800, 6500) * p;
        k.tone({ f: [f, f * k.r(0.85, 1)], t: t + k.r(0, 0.26), a: 0.001, d: k.r(0.08, 0.26), g: k.r(0.08, 0.17), dest: k.wet });
      }
      k.fm({ f: [1200 * p, 190 * p], ratio: 1.5, idx: [2, 0.2], t, a: 0.002, d: 0.3, g: 0.25 });
      k.tone({ f: [200 * p, 44], t, a: 0.002, d: 0.26, g: 0.8 });
      debris(k, t + 0.1, t + 0.5, 5, 0.14, 2500, 7000);
    } },

  // ------------------------------------------------------------------ big events
  explode: { bus: 'sfx', db: -4.5, voices: 3, gap: 0.06, rev: 0.32, duck: 8, hold: 0.45, max: 1.6,
    desc: 'Canister explosion: crack, sub boom, long rumble, voxel debris clatter',
    fn(k) {
      const t = k.t, p = k.p;
      k.click(t, 1, 1500, 0.035);
      k.tone({ f: [95 * p, 27], t, a: 0.004, d: 0.85, g: 1 });
      k.tone({ type: 'triangle', f: [190 * p, 50], t, a: 0.003, d: 0.3, g: 0.5 });
      k.noise({ color: 'brown', type: 'lowpass', f: [950 * p, 85], t, a: 0.004, hold: 0.05, d: 1.0, g: 0.9 });
      k.noise({ color: 'pink', type: 'bandpass', f: [520 * p, 140], q: 0.8, t, a: 0.003, d: 0.5, g: 0.6 });
      k.noise({ type: 'bandpass', f: [2600, 700], q: 0.8, t, a: 0.002, d: 0.22, g: 0.4, dest: k.wet });
      debris(k, t + 0.14, t + 0.9, 7 + k.ri(0, 3), 0.2);
    } },

  hazard: { bus: 'sfx', db: -6.5, voices: 2, gap: 0.2, rev: 0.3, duck: 6, hold: 0.5, max: 1.6,
    desc: 'Hazard cells erupt (flame / slag / cryo / spore, by arena)',
    fn(k, x) {
      const t = k.t, p = k.p, arena = x.arena;
      k.tone({ f: [72 * p, 34], t, a: 0.01, d: 0.9, g: 0.8 });
      k.noise({ color: 'brown', type: 'lowpass', f: [420, 110], t, a: 0.01, hold: 0.1, d: 0.9, g: 0.6 });
      if (arena === 'foundry') {
        k.noise({ color: 'pink', type: 'lowpass', f: [2600, 300], t, a: 0.02, hold: 0.15, d: 0.7, g: 0.6 });
        k.noise({ type: 'highpass', f: 3000, t, a: 0.02, d: 0.5, g: 0.22, dest: k.wet });
        for (let i = 0; i < 6; i++) { const f = k.r(180, 480); k.tone({ f: [f, f * 1.7], t: t + k.r(0.05, 0.7), a: 0.004, d: 0.09, g: 0.22 }); }
      } else if (arena === 'observatory') {
        k.noise({ type: 'bandpass', f: [2800, 5600, 3600], q: 1.2, t, a: 0.03, hold: 0.25, d: 0.6, g: 0.5 });
        for (let i = 0; i < 7; i++) k.tone({ f: k.r(3000, 7000), t: t + k.r(0.05, 0.8), a: 0.001, d: k.r(0.1, 0.3), g: 0.07, dest: k.wet });
      } else if (arena === 'sanctum') {
        k.noise({ color: 'pink', type: 'bandpass', f: [380, 900, 450], q: 1, t, a: 0.05, hold: 0.1, d: 0.6, g: 0.7 });
        for (let i = 0; i < 7; i++) { const f = k.r(600, 1700); k.tone({ f: [f, f * 1.5], t: t + 0.05 + i * 0.07 * k.j(0.3), a: 0.003, d: 0.1, g: 0.14, dest: k.wet }); }
      } else {
        k.noise({ color: 'pink', type: 'bandpass', f: [650, 1900, 480], q: 0.8, t, a: 0.06, hold: 0.2, d: 0.7, g: 0.75 });
        for (let i = 0; i < 9; i++) k.click(t + k.r(0.05, 0.9), k.r(0.1, 0.3), k.r(1500, 4500), 0.01);
      }
    } },

  ring: { bus: 'sfx', db: -8, voices: 1, gap: 0.5, rev: 0.3, duck: 5, hold: 0.9, max: 2.2,
    desc: 'Collapse ring closes in: sinking drone, burning hiss, two warning tones',
    fn(k) {
      const t = k.t, p = k.p;
      for (const det of [-12, 12]) k.tone({ type: 'sawtooth', f: [55 * p, 41 * p], det, t, a: 0.1, hold: 0.5, d: 0.8, g: 0.4, lp: [520, 190], lq: 2 });
      k.tone({ f: [62 * p, 30], t, a: 0.01, d: 0.6, g: 0.7 });
      k.noise({ type: 'bandpass', f: [3200, 1100], q: 1, t, a: 0.2, hold: 0.4, d: 0.7, g: 0.2, dest: k.wet });
      for (const [dt, f] of [[0.1, 466], [0.45, 440]]) k.tone({ type: 'triangle', f: f * p, t: t + dt, a: 0.01, d: 0.3, g: 0.16, dest: k.wet });
    } },

  death: { bus: 'sfx', db: -7, voices: 3, gap: 0.06, rev: 0.25, duck: 4, hold: 0.4, max: 1.3, sided: true,
    desc: 'Unit shatters: falling tone, crash, cube clatter, low thud',
    fn(k) {
      const t = k.t, p = k.p;
      if (k.umb) k.fm({ f: [540 * p, 85 * p], ratio: 1.5, idx: [3, 0.3], t, a: 0.003, d: 0.45, g: 0.35 });
      else k.tone({ type: 'sawtooth', f: [k.pick(330, 0, 420) * p, 70 * p], t, a: 0.003, d: 0.45, g: 0.32, lp: [k.pick(2200, 0, 3200), 300], lq: 2 });
      k.noise({ color: 'pink', type: 'bandpass', f: [1500 * p, 500], q: 0.7, t, a: 0.002, d: 0.25, g: 0.5 });
      k.click(t, 0.6, 3000, 0.015);
      k.tone({ f: [130 * p, 40], t, a: 0.003, d: 0.32, g: 0.9 });
      debris(k, t + 0.07, t + 0.65, 8 + k.ri(0, 3), 0.22, k.pick(600, 1200, 800), k.pick(2600, 5200, 3600));
    } },

  // ------------------------------------------------------------------ abilities and buffs
  heal: { bus: 'sfx', db: -12.5, voices: 2, gap: 0.08, rev: 0.35, max: 1.2, sided: true,
    desc: 'Mend / shrine heal lands: rising four-note chime with soft swell',
    fn(k) {
      const t = k.t, base = k.pick(392, 523.3, 440) * [1, 1.122, 0.891, 1][k.v % 4], notes = [1, 1.26, 1.5, 2];
      notes.forEach((m, i) => {
        const tt = t + i * 0.07 * k.j(0.08);
        if (k.umb) k.fm({ f: base * m, ratio: 3.5, idx: [1.2, 0.02], t: tt, a: 0.003, d: 0.36, g: 0.2, dest: k.wet });
        else k.tone({ type: 'triangle', f: base * m, t: tt, a: 0.004, d: 0.36, g: 0.26, dest: k.wet });
      });
      k.tone({ f: base / 2, t, a: 0.15, d: 0.5, g: 0.22 });
      k.noise({ type: 'bandpass', f: 5200, q: 4, t, a: 0.2, d: 0.4, g: 0.06, dest: k.wet });
    } },

  blink: { bus: 'sfx', db: -10.5, voices: 3, gap: 0.05, rev: 0.25, max: 0.7, sided: true,
    desc: 'Blink Strike / vanish: fast up-zip, air suck, arrival pop',
    fn(k) {
      const t = k.t, p = k.p, pop = t + 0.1;
      k.fm({ f: [300 * p, 3300 * p], ratio: k.pick(1.5, 2.4, 2), idx: [1.5, 0.1], t, a: 0.01, d: 0.085, g: 0.3 });
      k.noise({ type: 'bandpass', f: [700 * p, 4200 * p], q: 2.5, t, a: 0.08, d: 0.04, g: 0.4 });
      k.tone({ f: [920 * p, 190], t: pop, a: 0.001, d: 0.07, g: 0.7 });
      k.click(pop, 0.5, 3500);
      for (let i = 0; i < 2; i++) k.tone({ f: k.r(2400, 5000) * p, t: pop + 0.02 + i * 0.045, a: 0.001, d: 0.16, g: k.pick(0.05, 0.11, 0.07), dest: k.wet });
    } },

  bulwark: { bus: 'sfx', db: -9.5, voices: 2, gap: 0.1, rev: 0.25, duck: 2, hold: 0.3, max: 1.3, sided: true,
    desc: 'Vanguard Bulwark: low brass swell, heavy lock clank, rising shimmer',
    fn(k) {
      const t = k.t, f = k.pick(73.4, 98, 82.4) * [1, 1, 1.122, 0.891][k.v % 4], type = k.umb ? 'triangle' : 'sawtooth';
      for (const det of [-9, 9]) k.tone({ type, f, det, t, a: 0.08, hold: 0.15, d: 0.5, g: k.umb ? 0.5 : 0.36, lp: [300, k.pick(1300, 2600, 1700), 480], lq: 1.5 });
      k.tone({ type, f: f * 1.5, t, a: 0.1, hold: 0.1, d: 0.45, g: 0.16, lp: 1600 });
      k.fm({ f: 420 * k.p, ratio: 1.41, idx: [4, 0.05], t: t + 0.09, a: 0.001, d: 0.2, g: 0.3 });
      k.click(t + 0.09, 0.4, 2500);
      k.tone({ f: [92, 44], t: t + 0.09, a: 0.003, d: 0.3, g: 0.7 });
      k.noise({ type: 'bandpass', f: [2000, 5200], q: 3, t, a: 0.25, d: 0.3, g: 0.08, dest: k.wet });
    } },

  guard: { bus: 'sfx', db: -12, voices: 3, gap: 0.05, rev: 0.1, max: 0.4, sided: true,
    desc: 'Guard stance: two mechanical clicks and a short braced tone',
    fn(k) {
      const t = k.t, p = k.p;
      k.noise({ type: 'bandpass', f: 1800 * p, q: 4, t, a: 0.0005, d: 0.02, g: 0.6 });
      k.noise({ type: 'bandpass', f: 2600 * p, q: 4, t: t + 0.05 * k.j(0.1), a: 0.0005, d: 0.02, g: 0.5 });
      k.tone({ type: 'triangle', f: [k.pick(196, 294, 247) * p, k.pick(185, 277, 233) * p], t: t + 0.05, a: 0.003, d: 0.16, g: 0.4, lp: k.pick(900, 2400, 1500) });
      k.tone({ f: [112 * p, 68], t: t + 0.05, a: 0.002, d: 0.08, g: 0.6 });
    } },

  // ------------------------------------------------------------------ arena objects
  portal: { bus: 'sfx', db: -10.5, voices: 2, gap: 0.15, rev: 0.38, max: 1.6,
    desc: 'Rift Gate travel: warbling up-down sweep, swirling air, exit pop',
    fn(k) {
      const t = k.t, p = k.p;
      k.tone({ f: [220 * p, 880 * p, 330 * p], vib: [14, 40], t, a: 0.15, hold: 0.3, d: 0.4, g: 0.26, dest: k.wet });
      k.tone({ type: 'triangle', f: [331 * p, 1322 * p, 495 * p], vib: [11, 50], t, a: 0.15, hold: 0.3, d: 0.4, g: 0.14, dest: k.wet });
      k.noise({ color: 'pink', type: 'bandpass', f: [400, 3000, 600], q: 4, t, a: 0.2, hold: 0.2, d: 0.45, g: 0.5 });
      k.tone({ f: 60, t, a: 0.1, d: 0.6, g: 0.4 });
      k.tone({ f: [800 * p, 180], t: t + 0.55, a: 0.001, d: 0.08, g: 0.5 });
      k.click(t + 0.55, 0.3, 3500);
    } },

  capture: { bus: 'sfx', db: -11, voices: 2, gap: 0.15, rev: 0.2, max: 1.2, sided: true,
    desc: 'Turret captured: ratchet clicks, three rising notes, lock thud',
    fn(k) {
      const t = k.t, base = k.pick(330, 440, 392);
      for (let i = 0; i < 4; i++) k.noise({ type: 'bandpass', f: (2000 + i * 180) * k.p, q: 5, t: t + i * 0.04, a: 0.0005, d: 0.015, g: 0.4 });
      [1, 1.5, 2].forEach((m, i) => {
        const tt = t + 0.17 + i * 0.09;
        if (k.umb) k.fm({ f: base * m, ratio: 3, idx: [1.5, 0.03], t: tt, a: 0.002, d: 0.26, g: 0.24, dest: k.wet });
        else k.tone({ type: k.sol ? 'sawtooth' : 'triangle', f: base * m, t: tt, a: 0.006, d: 0.26, g: k.sol ? 0.2 : 0.28, lp: [2600, 700], dest: k.wet });
      });
      k.tone({ f: [120, 55], t: t + 0.36, a: 0.002, d: 0.14, g: 0.6 });
    } },

  core: { bus: 'sfx', db: -10.5, voices: 2, gap: 0.15, rev: 0.22, max: 1.3, sided: true,
    desc: 'Overcharge Core: rising power-up sweep, crackle, discharge zap',
    fn(k) {
      const t = k.t, p = k.p, zap = t + 0.5;
      const r = k.tone({ type: k.umb ? 'square' : 'sawtooth', f: [110 * p, 880 * p], t, a: 0.3, hold: 0.18, d: 0.06, g: 0.26, lp: [500, k.pick(2800, 6000, 4000)], lq: 3 });
      const lfo = k.ctx.createOscillator(), lg = k.ctx.createGain();           // tremolo that speeds up
      lfo.frequency.setValueAtTime(12, t); lfo.frequency.linearRampToValueAtTime(34, zap);
      lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(0.12, t + 0.3); lg.gain.linearRampToValueAtTime(0, zap + 0.02);
      lfo.connect(lg); lg.connect(r.amp.gain); lfo.start(t); lfo.stop(r.stop); k._track(lfo, r.stop);
      for (let i = 0; i < 12; i++) k.click(t + k.r(0.05, 0.5), k.r(0.08, 0.25), k.r(3500, 7000), 0.006);
      k.fm({ f: [1800 * p, 600 * p], ratio: 2, idx: [3, 0.2], t: zap, a: 0.001, d: 0.16, g: 0.3, dest: k.wet });
      k.tone({ f: [125, 48], t: zap, a: 0.002, d: 0.16, g: 0.7 });
      k.click(zap, 0.5, 3000);
    } },

  shrine: { bus: 'sfx', db: -11.5, voices: 2, gap: 0.15, rev: 0.42, max: 1.8, sided: true,
    desc: 'Mending Shrine used: soft bell with an upper echo and warm swell',
    fn(k) {
      const t = k.t, f = k.pick(587.3, 784, 659.3) * [1, 1.122, 0.891, 1][k.v % 4];
      k.fm({ f, ratio: 3.5, idx: [k.pick(1.2, 2.4, 1.8), 0.02], t, a: 0.002, d: 1.0, g: 0.34, dest: k.wet });
      k.fm({ f: f * 1.5, ratio: 3.5, idx: [1.2, 0.02], t: t + 0.12 * k.j(0.1), a: 0.002, d: 0.7, g: 0.16, dest: k.wet });
      k.tone({ type: 'triangle', f: f / 2, t, a: 0.2, d: 0.8, g: 0.16 });
      k.noise({ type: 'bandpass', f: 6000, q: 4, t, a: 0.1, d: 0.5, g: 0.04, dest: k.wet });
    } },

  push: { bus: 'sfx', db: -9.5, voices: 3, gap: 0.05, rev: 0.1, max: 0.5, sided: true,
    desc: 'Vanguard shove: heavy thud, floor scrape, armor rattle',
    fn(k) {
      const t = k.t, p = k.p;
      k.click(t, 0.5, 2500);
      k.tone({ f: [172 * p, 52], t, a: 0.002, d: 0.14, g: 0.9 });
      k.noise({ color: 'pink', type: 'bandpass', f: [950 * p, 300], q: 1.2, t: t + 0.02, a: 0.02, d: 0.2, g: 0.5 });
      for (let i = 0; i < 2; i++) k.fm({ f: k.r(500, 900) * p, ratio: 1.41, idx: [3, 0.1], t: t + 0.06 + i * 0.05 * k.j(0.3), a: 0.001, d: 0.05, g: 0.12 });
    } },

  recon: { bus: 'sfx', db: -12, voices: 2, gap: 0.2, rev: 0.42, max: 1.7, sided: true,
    desc: 'Recon scan: sonar ping with two fading echoes',
    fn(k) {
      const t = k.t, f = k.pick(987.8, 1568, 1318.5);
      [[0, 1], [0.22, 0.4], [0.44, 0.17]].forEach(([dt, g]) => {
        if (k.sol) k.tone({ type: 'triangle', f: [f, f * 0.98], t: t + dt, a: 0.003, d: 0.45, g: 0.36 * g, dest: k.wet });
        else k.tone({ f: [f, f * 0.98], t: t + dt, a: 0.003, d: 0.45, g: 0.32 * g, dest: k.wet });
      });
      k.noise({ type: 'bandpass', f: [600, 2400], q: 2, t, a: 0.25, d: 0.2, g: 0.08 });
    } },

  // ------------------------------------------------------------------ interface
  order: { bus: 'ui', db: -9, voices: 3, gap: 0.04, rev: 0, max: 0.2, sided: true,
    desc: 'A commander tool call arrived: two-note confirm blip',
    fn(k) {
      const t = k.t, f = k.pick(660, 880, 784) * [1, 1.122, 0.891, 1.189][k.v % 4];
      k.tone({ type: k.sol ? 'triangle' : 'sine', f, t, a: 0.002, d: 0.05, g: 0.3 });
      k.tone({ type: k.sol ? 'triangle' : 'sine', f: f * k.pick(1.335, 1.5, 1.335), t: t + 0.05, a: 0.002, d: 0.07, g: 0.3 });
    } },

  think_tick: { bus: 'ui', db: -17, voices: 3, gap: 0.03, rev: 0, max: 0.1, sided: true,
    desc: 'Thinking text streaming in: tiny soft tick',
    fn(k) {
      k.tone({ f: k.pick(1500, 2100, 1800) * k.j(0.15), t: k.t, a: 0.001, d: 0.02, g: 0.3 });
      k.click(k.t, 0.12, 5000, 0.004);
    } },

  ui_click: { bus: 'ui', db: -8, voices: 3, gap: 0.03, rev: 0, max: 0.12,
    desc: 'Button press: crisp click with a short falling blip',
    fn(k) {
      k.click(k.t, 0.5, 3000, 0.006);
      k.tone({ f: [1250 * k.p, 700 * k.p], t: k.t, a: 0.001, d: 0.035, g: 0.4 });
    } },

  ui_hover: { bus: 'ui', db: -15, voices: 2, gap: 0.03, rev: 0, max: 0.1,
    desc: 'Pointer over a control: faint high blip',
    fn(k) { k.tone({ f: 2400 * k.p, t: k.t, a: 0.002, d: 0.03, g: 0.3 }); } },
};

export const SFX_NAMES = Object.keys(SFX);

// ---------------------------------------------------------------------- stingers
// Short musical phrases in the current arena's key. x.note(degree, octave) gives a frequency in that key.
function brass(k, f, t, d, g, bright = 1800) {
  for (const det of [-8, 8]) k.tone({ type: 'sawtooth', f, det, t, a: 0.02, hold: d * 0.5, d: d * 0.5, g: g * 0.5, lp: [500, bright, 700], lq: 1, dest: k.wet });
}
function bell(k, f, t, d, g) { k.fm({ f, ratio: 3.5, idx: [1.6, 0.02], t, a: 0.002, d, g, dest: k.wet }); }

export const STINGERS = {
  round: { db: -9.5, rev: 0.3, duck: 3, hold: 0.5, max: 1.6, desc: 'New round: two rising notes over a soft low hit',
    fn(k, x) {
      const t = k.t;
      k.tone({ f: [88, 44], t, a: 0.003, d: 0.3, g: 0.6 });
      brass(k, x.note(4, 1), t, 0.2, 0.3); bell(k, x.note(4, 2), t, 0.4, 0.16);
      brass(k, x.note(7, 1), t + 0.16, 0.42, 0.34); bell(k, x.note(7, 2), t + 0.16, 0.7, 0.2);
    } },
  firstblood: { db: -7.5, rev: 0.35, duck: 6, hold: 1.1, max: 2.6, desc: 'First kill: low impact, then three falling brass notes',
    fn(k, x) {
      const t = k.t;
      k.tone({ f: [80, 30], t, a: 0.004, d: 0.8, g: 0.9 });
      k.noise({ color: 'brown', type: 'lowpass', f: [700, 100], t, a: 0.004, d: 0.6, g: 0.7 });
      k.click(t, 0.5, 2000, 0.03);
      [[7, 0.12], [5, 0.4], [4, 0.68]].forEach(([deg, dt], i) => { brass(k, x.note(deg, 1), t + dt, i === 2 ? 0.9 : 0.3, 0.38, 2200); brass(k, x.note(deg, 0), t + dt, i === 2 ? 0.9 : 0.3, 0.22, 1200); });
    } },
  dominion: { db: -9, rev: 0.35, duck: 5, hold: 0.9, max: 2.2, desc: 'Dominion point scored: three rising bells with a brass bed',
    fn(k, x) {
      const t = k.t;
      [[0, 0], [2, 0.14], [4, 0.28], [7, 0.44]].forEach(([deg, dt], i) => { bell(k, x.note(deg, 2), t + dt, i === 3 ? 1.1 : 0.5, 0.2); });
      brass(k, x.note(0, 1), t, 0.9, 0.24); brass(k, x.note(4, 1), t + 0.28, 0.8, 0.22);
      k.noise({ type: 'bandpass', f: [3000, 6500], q: 3, t, a: 0.4, d: 0.5, g: 0.05, dest: k.wet });
      k.tone({ f: [70, 40], t, a: 0.004, d: 0.4, g: 0.5 });
    } },
  victory: { db: -7.5, rev: 0.4, duck: 10, hold: 3.2, max: 5, desc: 'Match won: rising fanfare into a held bright chord',
    fn(k, x) {
      const t = k.t, run = [[0, 0], [2, 0.16], [4, 0.32], [7, 0.48], [9, 0.72]];
      run.forEach(([deg, dt]) => { brass(k, x.note(deg, 1), t + dt, 0.26, 0.3, 2600); bell(k, x.note(deg, 2), t + dt, 0.5, 0.14); });
      const hold = t + 1.0;
      for (const deg of [0, 4, 7, 9]) brass(k, x.note(deg, 1), hold, 2.4, 0.2, 2400);
      brass(k, x.note(0, 0), hold, 2.4, 0.26, 900);
      for (const [deg, dt] of [[7, 0], [9, 0.2], [11, 0.4], [14, 0.6]]) bell(k, x.note(deg, 2), hold + dt, 1.6, 0.12);
      k.tone({ f: [90, 38], t, a: 0.004, d: 0.5, g: 0.6 }); k.tone({ f: [90, 38], t: hold, a: 0.004, d: 0.8, g: 0.7 });
      k.noise({ type: 'highpass', f: 5000, t: hold, a: 0.01, d: 1.4, g: 0.07, dest: k.wet });
    } },
  draw: { db: -8.5, rev: 0.4, duck: 8, hold: 2.4, max: 4.5, desc: 'Match drawn: unresolved suspended chord that sinks away',
    fn(k, x) {
      const t = k.t;
      for (const deg of [0, 3, 4]) { brass(k, x.note(deg, 1), t, 2.2, 0.22, 1300); }
      brass(k, x.note(0, 0), t, 2.2, 0.26, 700);
      [[8, 0.1], [7, 0.6], [4, 1.1]].forEach(([deg, dt]) => bell(k, x.note(deg, 2), t + dt, 1.2, 0.14));
      k.tone({ f: [75, 36], t, a: 0.006, d: 0.9, g: 0.6 });
    } },
};

export const STINGER_NAMES = Object.keys(STINGERS);
