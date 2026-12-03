// ECLIPSE PROTOCOL — audio facade. createAudio() is the public API (see docs/CONTRACT.md section 7).
// buildEngine() is the same wiring on any BaseAudioContext, used by client/dev/audio.html to render sounds offline.
//
//   voices -> [pan] -> voiceGain -> bus (sfx | ui | amb | music) -> master -> compressor -> destination
//                                        \-> reverb send -> convolver -> master

import { Kit, makeNoise, makeImpulse, mulberry32, dB, clamp, mtof } from './kit.js';
import { SFX, STINGERS } from './sfx.js';
import { createMusic, MUSIC, DEFAULT_KEY, degMidi } from './music.js';

export { SFX, STINGERS, MUSIC };
const BUS_DB = { sfx: 0, ui: -2, amb: 0, music: -6 };

/** Filtered-noise beds, one per arena: { color, type, f, q, g, lfo:[hz, depthHz], drone:[hz, g] } layers. */
const AMBIENCE = {
  coliseum:    [{ color: 'pink', type: 'bandpass', f: 380, q: 0.6, g: 0.22, lfo: [0.07, 150] }, { color: 'white', type: 'highpass', f: 5000, q: 0.5, g: 0.02, lfo: [0.11, 800] }],
  foundry:     [{ color: 'brown', type: 'lowpass', f: 190, q: 0.8, g: 0.5, lfo: [0.05, 50] }, { color: 'pink', type: 'bandpass', f: 1400, q: 2, g: 0.05, lfo: [0.2, 500] }, { drone: [55, 0.08] }],
  observatory: [{ color: 'white', type: 'highpass', f: 6500, q: 0.4, g: 0.025, lfo: [0.04, 1000] }, { color: 'pink', type: 'lowpass', f: 300, q: 0.5, g: 0.12, lfo: [0.06, 80] }, { drone: [110, 0.03] }],
  sanctum:     [{ color: 'pink', type: 'lowpass', f: 520, q: 0.6, g: 0.2, lfo: [0.06, 160] }, { drone: [73.4, 0.07] }, { drone: [110.2, 0.035] }],
};

let shared = null; // noise + impulse buffers are context-independent; build once per sample rate
function sharedBuffers(ctx) {
  if (!shared || shared.sr !== ctx.sampleRate) {
    const rnd = mulberry32(0xEC11);
    shared = { sr: ctx.sampleRate, noise: makeNoise(ctx, rnd, 3), impulse: makeImpulse(ctx, rnd) };
  }
  return shared;
}

export function buildEngine(ctx, { seed = Date.now() } = {}) {
  const rnd = mulberry32(seed), sb = sharedBuffers(ctx);
  const master = ctx.createGain(), comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -10; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.002; comp.release.value = 0.15;
  const trim = ctx.createGain(); trim.gain.value = 0.9;
  master.connect(comp); comp.connect(trim); trim.connect(ctx.destination);
  const reverb = ctx.createConvolver(); reverb.buffer = sb.impulse;
  const reverbIn = ctx.createGain(); reverbIn.gain.value = 0.7; reverbIn.connect(reverb);
  const rOut = ctx.createGain(); rOut.gain.value = 0.8; reverb.connect(rOut); rOut.connect(master);

  const mk = (db) => { const g = ctx.createGain(); g.gain.value = dB(db); g.connect(master); return g; };
  const bus = { sfx: mk(BUS_DB.sfx), ui: mk(BUS_DB.ui), amb: mk(BUS_DB.amb) };
  const musicBus = mk(BUS_DB.music);
  bus.music = ctx.createGain(); bus.music.connect(musicBus);   // duck node: sfx dip the music through this

  const E = { ctx, rnd, bus, reverbIn, kitTo: (t, dest) => new Kit(ctx, sb.noise, rnd, t, dest, dest) };
  const music = createMusic(E);
  const voices = new Map(), counter = new Map();
  let arenaId = null, ambNodes = [], ambOut = null;

  const key = () => music.key || DEFAULT_KEY;
  const noteFn = () => { const c = key(); return (deg, oct = 1) => mtof(degMidi(c, deg, c.root + 12 * oct)); };

  function duck(t, db, hold) {
    if (!db) return;
    const p = bus.music.gain;
    p.cancelScheduledValues(t); p.setTargetAtTime(dB(-db), t, 0.02); p.setTargetAtTime(1, t + 0.02 + (hold || 0.3), 0.35);
  }

  /** Build one voice (a Kit wired to its own gain/pan/reverb send). Returns { k, vg, end }. */
  function voice(def, t, o = {}) {
    const vg = ctx.createGain(); vg.gain.value = dB(def.db) * clamp(o.gain ?? 1, 0, 2);
    let head = vg;
    if (ctx.createStereoPanner && o.pan) { const p = ctx.createStereoPanner(); p.pan.value = clamp(o.pan, -1, 1); vg.connect(p); head = p; }
    head.connect(bus[def.bus || 'sfx'] || bus.sfx);
    const send = ctx.createGain(); send.gain.value = def.rev || 0; vg.connect(send); send.connect(reverbIn);
    const wet = ctx.createGain(); wet.gain.value = 1; wet.connect(vg);
    const wsend = ctx.createGain(); wsend.gain.value = clamp((def.rev || 0) * 1.6, 0, 1); wet.connect(wsend); wsend.connect(reverbIn);
    return { vg, wet, nodes: [vg, send, wet, wsend, head] };
  }
  function finish(v, k) {
    const end = k.end + 0.05;
    const done = () => { for (const n of v.nodes) { try { n.disconnect(); } catch { /* gone */ } } };
    if (k.last) k.last.onended = () => setTimeout(done, 3000); // leave the reverb send's tail alone for a moment
    return end;
  }

  function playSfx(name, t, o = {}, limit = true) {
    const def = SFX[name]; if (!def) return null;
    const now = ctx.currentTime; t = Math.max(t ?? now, now);
    let st = voices.get(name); if (!st) voices.set(name, st = { list: [], last: -9 });
    if (limit) {
      st.list = st.list.filter((x) => x.end > now);
      if (t - st.last < (def.gap || 0)) return null;
      while (st.list.length >= (def.voices || 3)) { const old = st.list.shift(); old.vg.gain.cancelScheduledValues(now); old.vg.gain.setTargetAtTime(0, now, 0.012); }
    }
    const n = (counter.get(name) || 0) + 1; counter.set(name, n);
    const v = voice(def, t, o), k = new Kit(ctx, sb.noise, rnd, t, v.nodes[0], v.wet, o.side === 'sol' || o.side === 'umb' ? o.side : undefined, n);
    def.fn(k, { arena: arenaId, note: noteFn() });
    const end = finish(v, k);
    st.last = t; st.list.push({ end, vg: v.vg });
    duck(t, def.duck, def.hold);
    return { end, k };
  }
  function playStinger(name, t) {
    const def = STINGERS[name]; if (!def) return null;
    t = Math.max(t ?? ctx.currentTime, ctx.currentTime);
    const v = voice({ ...def, bus: 'sfx' }, t), k = new Kit(ctx, sb.noise, rnd, t, v.nodes[0], v.wet, undefined, 0);
    def.fn(k, { arena: arenaId, note: noteFn() });
    duck(t, def.duck, def.hold);
    return { end: finish(v, k), k };
  }

  function setAmbience(id) {
    const now = ctx.currentTime, old = ambNodes, oldOut = ambOut;
    if (oldOut) { oldOut.gain.cancelScheduledValues(now); oldOut.gain.setTargetAtTime(0, now, 0.6); setTimeout(() => { for (const n of old) { try { n.stop?.(); n.disconnect(); } catch { /* gone */ } } try { oldOut.disconnect(); } catch { /* gone */ } }, 4000); }
    ambNodes = []; ambOut = null;
    const layers = AMBIENCE[id]; if (!layers) return;
    const out = ctx.createGain(); out.gain.value = 0; out.connect(bus.amb); out.gain.setTargetAtTime(0.5, now, 1.2); ambOut = out;
    for (const L of layers) {
      if (L.drone) {
        const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = L.drone[0]; g.gain.value = L.drone[1];
        o.connect(g); g.connect(out); o.start(); ambNodes.push(o, g); continue;
      }
      const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = sb.noise[L.color]; s.loop = true; f.type = L.type; f.frequency.value = L.f; f.Q.value = L.q; g.gain.value = L.g;
      s.connect(f); f.connect(g); g.connect(out); s.start(0, rnd() * 2); ambNodes.push(s, f, g);
      if (L.lfo) {
        const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = L.lfo[0]; lg.gain.value = L.lfo[1];
        l.connect(lg); lg.connect(f.frequency); l.start(); ambNodes.push(l, lg);
      }
    }
  }

  return {
    ctx, master, bus, music, playSfx, playStinger, setAmbience,
    setArena(id) { arenaId = MUSIC[id] ? id : null; music.setArena(arenaId); setAmbience(arenaId); },
    get arena() { return arenaId; },
    set arenaForTest(id) { arenaId = id; },
    setMuted(m) { const n = ctx.currentTime; master.gain.cancelScheduledValues(n); master.gain.setTargetAtTime(m ? 0 : 1, n, 0.03); },
    dispose() { try { music.stop(); } catch { /* ok */ } for (const n of ambNodes) { try { n.stop?.(); } catch { /* ok */ } } try { master.disconnect(); } catch { /* ok */ } },
  };
}

export function createAudio() {
  let ctx = null, eng = null, timer = 0, dead = false;
  let muted = false, arena = null, intensity = 0.2;
  const safe = (fn) => { try { return fn(); } catch { return undefined; } };

  function tick() { safe(() => { if (eng && ctx.state === 'running') eng.music.tick(ctx.currentTime + 0.3); }); }

  return {
    unlock() {
      safe(() => {
        if (dead) return;
        if (!ctx) {
          const AC = globalThis.AudioContext || globalThis.webkitAudioContext; if (!AC) return;
          ctx = new AC({ latencyHint: 'interactive' });
          eng = buildEngine(ctx);
          eng.setMuted(muted); eng.music.setIntensity(intensity); if (arena) eng.setArena(arena);
          timer = setInterval(tick, 50);
        }
        if (ctx.state !== 'running') { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
      });
    },
    setMuted(m) { muted = !!m; safe(() => eng && eng.setMuted(muted)); },
    setArena(id) { arena = id; safe(() => eng && eng.setArena(id)); },
    setIntensity(v) { intensity = clamp(Number(v) || 0, 0, 1); safe(() => eng && eng.music.setIntensity(intensity)); },
    play(name, o) { safe(() => { if (eng && !dead && ctx.state === 'running') eng.playSfx(String(name), ctx.currentTime + 0.005, o || {}); }); },
    stinger(name) { safe(() => { if (eng && !dead && ctx.state === 'running') eng.playStinger(String(name), ctx.currentTime + 0.005); }); },
    dispose() {
      safe(() => {
        dead = true; clearInterval(timer);
        if (eng) eng.dispose();
        if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {});
        eng = null;
      });
    },
  };
}
