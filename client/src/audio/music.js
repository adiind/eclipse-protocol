// ECLIPSE PROTOCOL — adaptive generative music.
// A 16th-note sequencer on the AudioContext clock (lookahead scheduling: tick() is called every ~50 ms
// and schedules every step that starts before the horizon). Four layers share one timeline and fade
// with intensity (vertical layering): pad (always) -> bass -> arp -> percussion.

import { mtof, clamp, smooth } from './kit.js';

const SCALES = {
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11], aeolian: [0, 2, 3, 5, 7, 8, 10],
};

/** Per-arena key, tempo and instrument set. root is a MIDI note (octave 2). progs = chord roots as scale degrees. */
export const MUSIC = {
  coliseum:    { root: 38, scale: 'dorian',   bpm: 84,  progs: [[0, 3, 6, 4], [0, 6, 3, 4], [0, 2, 3, 0]], pad: 'warm',  arp: 'pluck',   kit: 'frame', bass: [0, 6, 8, 14],            kick: [0, 6, 8] },
  foundry:     { root: 40, scale: 'phrygian', bpm: 100, progs: [[0, 1, 0, 5], [0, 5, 1, 0], [0, 3, 1, 0]], pad: 'dark',  arp: 'pulse',   kit: 'metal', bass: [0, 2, 4, 6, 8, 10, 12, 14], kick: [0, 4, 8, 12] },
  observatory: { root: 45, scale: 'lydian',   bpm: 76,  progs: [[0, 1, 4, 0], [0, 4, 1, 5], [0, 5, 1, 4]], pad: 'glass', arp: 'bell',    kit: 'ice',   bass: [0, 8, 12],               kick: [0, 8, 11] },
  sanctum:     { root: 36, scale: 'aeolian',  bpm: 72,  progs: [[0, 5, 2, 6], [0, 3, 5, 6], [0, 6, 5, 3]], pad: 'soft',  arp: 'kalimba', kit: 'wood',  bass: [0, 6, 8, 14],            kick: [0, 7, 8] },
};
export const DEFAULT_KEY = MUSIC.coliseum;

/** scale degree (can exceed 7) -> MIDI note, counted up from `base`. */
export function degMidi(cfg, deg, base) {
  const sc = SCALES[cfg.scale], o = Math.floor(deg / 7), i = ((deg % 7) + 7) % 7;
  return base + 12 * o + sc[i];
}

const CHORD_TONES = [0, 2, 4, 7, 9, 11];       // arp picks from these degrees above the chord root (two octaves of the triad)

export function createMusic(E) {
  const ctx = E.ctx, rnd = E.rnd;
  const out = ctx.createGain(); out.gain.value = 0; out.connect(E.bus.music);          // arena fade in / out
  const send = ctx.createGain(); send.gain.value = 0.3; send.connect(E.reverbIn);
  const layer = {};
  for (const name of ['pad', 'bass', 'arp', 'perc']) { const g = ctx.createGain(); g.gain.value = 0; g.connect(out); layer[name] = g; }
  const padFilter = ctx.createBiquadFilter(); padFilter.type = 'lowpass'; padFilter.Q.value = 0.5; padFilter.frequency.value = 700;
  padFilter.connect(layer.pad);
  layer.pad.connect(send); layer.arp.connect(send);
  const percSend = ctx.createGain(); percSend.gain.value = 0.25; layer.perc.connect(percSend); percSend.connect(send);
  const arpPan = [-0.35, 0.35].map((p) => {
    if (!ctx.createStereoPanner) return layer.arp;
    const n = ctx.createStereoPanner(); n.pan.value = p; n.connect(layer.arp); return n;
  });

  let cfg = null, pending = null, step = 0, next = 0, stepDur = 0.2, intensity = 0.2;
  let prog = [0, 0, 0, 0], pattern = [], arpRest = false, padEnd = 0, arpFlip = 0;

  const PAD_CUT = { warm: [520, 1500], dark: [380, 1150], glass: [900, 3000], soft: [600, 1700] };

  function applyIntensity(t, tc = 0.5) {
    const i = intensity;
    const set = (param, v) => { param.cancelScheduledValues(t); param.setTargetAtTime(v, t, tc); };
    set(layer.pad.gain, 0.6 + 0.4 * i);
    set(layer.bass.gain, smooth(0.12, 0.4, i));
    set(layer.arp.gain, smooth(0.35, 0.6, i) * 0.9);
    set(layer.perc.gain, smooth(0.55, 0.8, i));
    const cut = PAD_CUT[cfg ? cfg.pad : 'warm'];
    set(padFilter.frequency, cut[0] + (cut[1] - cut[0]) * i);
  }

  function newPattern() {
    const p = []; let idx = Math.floor(rnd() * 3);
    for (let i = 0; i < 16; i++) {
      idx = clamp(idx + [-2, -1, 1, 1, 2][Math.floor(rnd() * 5)], 0, CHORD_TONES.length - 1);
      p.push(i === 0 || rnd() > 0.32 ? idx : null);
    }
    return p;
  }
  function newSection() {
    if (rnd() < 0.6 || !prog.length) prog = cfg.progs[Math.floor(rnd() * cfg.progs.length)];
    if (rnd() < 0.6 || !pattern.length) pattern = newPattern();
    arpRest = rnd() < 0.2;
  }

  // ------------------------------------------------------------ voices
  function padVoice(f, t, dur) {
    const g = ctx.createGain(); g.gain.value = 0; g.connect(padFilter);
    const atk = 1.2, rel = 2.2, lvl = 0.085;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(lvl, t + atk);
    g.gain.setValueAtTime(lvl, t + Math.max(atk, dur)); g.gain.linearRampToValueAtTime(0, t + Math.max(atk, dur) + rel);
    const spec = { warm: [['sawtooth', 1, -6, 0.6], ['triangle', 1, 6, 1]], dark: [['sawtooth', 1, -5, 0.6], ['square', 0.5, 4, 0.35]],
      glass: [['sine', 1, -4, 1], ['triangle', 2, 5, 0.3]], soft: [['triangle', 1, -5, 0.9], ['sine', 1, 6, 0.8]] }[cfg.pad];
    const stop = t + Math.max(atk, dur) + rel + 0.05;
    for (const [type, mul, det, amp] of spec) {
      const o = ctx.createOscillator(), a = ctx.createGain();
      o.type = type; o.frequency.value = f * mul; o.detune.value = det; a.gain.value = amp;
      o.connect(a); a.connect(g); o.start(t); o.stop(stop);
      o.onended = () => { try { a.disconnect(); g.disconnect(); } catch { /* already gone */ } };
    }
  }
  function padChord(chord, t, dur) {
    const top = cfg.root + 12 + 19;
    const degs = [chord, chord + 2, chord + 4, rnd() < 0.5 ? chord + 6 : chord + 8];
    for (const d of degs) { let m = degMidi(cfg, d, cfg.root + 12); while (m > top) m -= 12; padVoice(mtof(m), t, dur); }
    padEnd = t + dur;
  }
  function bassNote(k, m, len, vel) {
    const f = mtof(m);
    k.tone({ f, a: 0.012, hold: len * 0.55, d: len * 0.5, g: 0.5 * vel });
    k.tone({ type: 'triangle', f, a: 0.012, hold: len * 0.5, d: len * 0.45, g: 0.22 * vel, lp: 520 });
  }
  function arpNote(k, f, vel) {
    const dest = arpPan[arpFlip++ & 1];
    switch (cfg.arp) {
      case 'pulse': k.tone({ type: 'square', f, a: 0.003, d: 0.2, g: 0.1 * vel, lp: [2200, 320], lq: 4, dest }); break;
      case 'bell': k.fm({ f: f * 2, ratio: 3.5, idx: [1.4, 0.02], a: 0.002, d: 0.9, g: 0.11 * vel, dest }); break;
      case 'kalimba': k.fm({ f, ratio: 5.4, idx: [1, 0.01], idxT: 0.06, a: 0.002, d: 0.5, g: 0.16 * vel, dest }); break;
      default: k.tone({ type: 'triangle', f, a: 0.003, d: 0.42, g: 0.17 * vel, lp: [3200, 650], dest });
    }
  }
  function kick(k, vel) {
    const [f0, f1, d] = { frame: [95, 58, 0.26], metal: [135, 40, 0.18], ice: [100, 50, 0.2], wood: [90, 55, 0.22] }[cfg.kit];
    k.tone({ f: [f0, f1], a: 0.002, d, g: 0.5 * vel });
    if (cfg.kit === 'metal') k.click(k.t, 0.12 * vel, 2500, 0.006);
  }
  function hat(k, vel) {
    switch (cfg.kit) {
      case 'metal': k.fm({ f: 6100, ratio: 1.41, idx: [2, 0.2], a: 0.0008, d: 0.03, g: 0.05 * vel }); break;
      case 'ice': k.tone({ f: 7200, a: 0.0008, d: 0.025, g: 0.05 * vel }); break;
      default: k.noise({ type: 'bandpass', f: cfg.kit === 'wood' ? 4200 : 5600, q: 1.5, a: 0.004, d: 0.045, g: 0.09 * vel });
    }
  }
  function snare(k, vel) {
    switch (cfg.kit) {
      case 'metal': k.noise({ type: 'bandpass', f: 2400, q: 1.5, a: 0.001, d: 0.09, g: 0.14 * vel }); k.fm({ f: 520, ratio: 1.41, idx: [3, 0.1], a: 0.001, d: 0.07, g: 0.06 * vel }); break;
      case 'ice': k.tone({ f: 1750, a: 0.0008, d: 0.03, g: 0.1 * vel }); k.click(k.t, 0.08 * vel, 5000, 0.005); break;
      case 'wood': k.tone({ f: [840, 800], a: 0.0008, d: 0.05, g: 0.14 * vel }); break;
      default: k.tone({ f: [185, 110], a: 0.002, d: 0.18, g: 0.3 * vel }); k.noise({ color: 'pink', type: 'bandpass', f: 900, q: 1, a: 0.002, d: 0.08, g: 0.1 * vel });
    }
  }

  // ------------------------------------------------------------ one sequencer step
  function scheduleStep(s, t) {
    if (s % 128 === 0) newSection();
    const bar = Math.floor(s / 16), sb = s % 16, chord = prog[Math.floor(bar / 2) % 4], i = intensity;
    const hum = () => 0.88 + rnd() * 0.24;
    if (s % 32 === 0 || padEnd < t) padChord(chord, t, (32 - (s % 32)) * stepDur);

    if (smooth(0.12, 0.4, i) > 0.02) {
      const k = E.kitTo(t, layer.bass), rootM = degMidi(cfg, chord, cfg.root);
      const m = rootM > cfg.root + 9 ? rootM - 12 : rootM;
      if (i < 0.5) { if (sb === 0) bassNote(k, m, stepDur * 12, 1); }
      else if (cfg.bass.includes(sb)) {
        const last = sb === cfg.bass[cfg.bass.length - 1];
        bassNote(k, last && rnd() < 0.5 ? m + 7 : m, stepDur * (cfg.bass.length > 6 ? 1.6 : 3), hum() * (sb === 0 ? 1 : 0.8));
      }
    }
    if (smooth(0.35, 0.6, i) > 0.02 && !(arpRest && bar % 8 < 2)) {
      const slot = Math.floor((s % 32) / 2), p = pattern[slot];
      const freq = (idx, up) => { let m = degMidi(cfg, chord + CHORD_TONES[idx], cfg.root + 24) + (up ? 12 : 0); while (m > cfg.root + 24 + 26) m -= 12; return mtof(m); };
      if (s % 2 === 0) { if (p != null) arpNote(E.kitTo(t, layer.arp), freq(p, false), hum() * (sb % 8 === 0 ? 1 : 0.8)); }
      else if (i > 0.8 && p != null && rnd() < 0.25) arpNote(E.kitTo(t, layer.arp), freq(p, true), 0.4);
    }
    if (smooth(0.55, 0.8, i) > 0.02) {
      const k = E.kitTo(t, layer.perc);
      if ((i > 0.75 ? cfg.kick : [0, 8]).includes(sb)) kick(k, hum() * (sb === 0 ? 1 : 0.85));
      if (sb % 4 === 2) hat(k, hum());
      else if (i > 0.85 && sb % 2 === 1) hat(k, 0.4 * hum());
      if (i > 0.68 && (sb === 4 || sb === 12)) snare(k, hum());
      else if (bar % 8 === 7 && sb >= 13 && rnd() < 0.5) snare(k, 0.5);
    }
  }

  return {
    get key() { return cfg || DEFAULT_KEY; },
    get arena() { return cfg ? cfg.id : null; },
    setArena(id, when = ctx.currentTime) {
      const c = MUSIC[id] ? { ...MUSIC[id], id } : null;
      out.gain.cancelScheduledValues(when); out.gain.setTargetAtTime(0, when, 0.3);
      pending = { cfg: c, at: when + (cfg ? 1.3 : 0.25) };
    },
    setIntensity(v, when = ctx.currentTime) { intensity = clamp(Number(v) || 0, 0, 1); applyIntensity(when); },
    /** Schedule every step that starts before `horizon` (seconds on the context clock). */
    tick(horizon) {
      const now = ctx.currentTime;
      if (pending && horizon >= pending.at) {
        cfg = pending.cfg; const at = Math.max(pending.at, now); pending = null;
        step = 0; next = at; padEnd = 0; prog = []; pattern = [];
        if (cfg) { stepDur = 60 / cfg.bpm / 4; applyIntensity(at, 0.05); out.gain.cancelScheduledValues(at); out.gain.setTargetAtTime(1, at, 0.6); }
      }
      if (!cfg) return;
      if (next < now - 0.05) { const skip = Math.ceil((now - next) / stepDur); step += skip; next += skip * stepDur; }   // tab was asleep
      while (next < horizon) { scheduleStep(step, next); step++; next += stepDur; }
    },
    stop(when = ctx.currentTime) { cfg = null; pending = null; out.gain.cancelScheduledValues(when); out.gain.setTargetAtTime(0, when, 0.1); },
  };
}
