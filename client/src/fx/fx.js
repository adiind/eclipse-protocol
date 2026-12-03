// Combat effects. createFx(scene) -> Fx (see docs/units.md). Every particle is a pooled cube.
import * as THREE from 'three';
import { SIDES } from '/shared/data.js';
import { acquirePool, releasePool } from './pool.js';
import { createBillboard, createPixelCanvas } from './billboard.js';
import { drawText, textWidth } from './pixelfont.js';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const sc = (side) => SIDES[side] || SIDES.sol;
const TEXT = {
  damage: { color: '#ff5d4d', outline: '#2a0806', h: 0.6, scale: 2 },
  heal: { color: '#7dffae', outline: '#06250f', h: 0.6, scale: 2 },
  shield: { color: '#79f2ff', outline: '#04202a', h: 0.56, scale: 2 },
  info: { color: '#eef2ff', outline: '#10131f', h: 0.45, scale: 2 },
  big: { color: '#ffd84d', outline: '#3a1500', h: 0.95, scale: 3 },
};

export function createFx(scene) {
  const pool = acquirePool(scene);
  let disposed = false, now = 0;
  const jobs = [];            // projectiles
  const texts = [];           // floating texts
  const decals = [];
  const pending = new Set();
  const timers = [];
  const group = new THREE.Group(); group.name = 'fx'; scene.add(group);
  const wait = (sec) => new Promise((res) => { pending.add(res); timers.push({ t: now + sec, fn: () => { pending.delete(res); res(); } }); });
  const later = (sec, fn) => timers.push({ t: now + sec, fn });
  const V = (v) => ({ x: v.x, y: v.y, z: v.z });

  // ---- scorch decal
  const decalTex = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 16; const g = c.getContext('2d');
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) { const d = Math.hypot(x - 7.5, y - 7.5) / 8; const n = Math.random() * 0.5; if (d + n * 0.5 < 0.92) { const a = d < 0.55 ? 0.8 : 0.45; g.fillStyle = `rgba(10,6,4,${a})`; g.fillRect(x, y, 1, 1); } }
    const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; return t;
  })();
  const decalGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  // ---- helpers
  function glowCube(x, y, z, o) {
    const d = pool.reset(); d.x = x; d.y = y; d.z = z;
    if (o.col) pool.color(o.col, o.gain ?? 3, o.col2 || null, o.gain2 ?? 1);
    d.size = o.size ?? 0.1; if (o.sx) { d.sx = o.sx; d.sy = o.sy; d.sz = o.sz; }
    d.vx = o.vx || 0; d.vy = o.vy || 0; d.vz = o.vz || 0; d.gravity = o.g || 0; d.drag = o.drag || 0; d.life = o.life ?? 0.4; d.delay = o.delay || 0;
    d.attack = o.attack || 0; d.release = o.release ?? 1; d.overshoot = o.over || 0; d.grow = o.grow ?? 1; d.spin = o.spin || 0;
    if (o.aim) pool.aim(o.aim[0], o.aim[1], o.aim[2]);
    if (o.floor !== undefined) { d.floor = o.floor; d.bounce = 0.3; }
    pool.glow();
  }
  function solidCube(x, y, z, o) {
    const d = pool.reset(); d.x = x; d.y = y; d.z = z; d.size = o.size ?? 0.1; d.vx = o.vx || 0; d.vy = o.vy || 0; d.vz = o.vz || 0;
    d.gravity = o.g ?? 0; d.drag = o.drag || 0; d.life = o.life ?? 1; d.spin = o.spin || 0; d.grow = o.grow ?? 1; d.attack = o.attack || 0; d.release = o.release ?? 0.4; d.delay = o.delay || 0;
    d.r = o.r ?? 0.2; d.g = o.g2 ?? o.r ?? 0.2; d.b = o.b ?? o.r ?? 0.2; if (o.floor !== undefined) { d.floor = o.floor; d.bounce = 0.3; }
    pool.solid();
  }
  /** spherical burst of glow cubes */
  function burst(at, n, o) {
    for (let i = 0; i < n; i++) {
      const a = rnd(TAU), e = rnd(-0.3, 1), l = Math.sqrt(1 - e * e), sp = (o.speed || 4) * rnd(0.4, 1);
      glowCube(at.x, at.y, at.z, { col: o.col, col2: o.col2, gain: o.gain ?? 3, gain2: o.gain2, size: (o.size || 0.07) * rnd(0.6, 1.3), life: (o.life || 0.4) * rnd(0.7, 1.2),
        vx: Math.cos(a) * l * sp, vy: e * sp * (o.up ?? 1) + (o.lift || 0), vz: Math.sin(a) * l * sp, g: o.g ?? 6, drag: o.drag ?? 2, spin: o.spin || 0, release: o.release ?? 1 });
    }
  }
  function ring(at, r, n, o) {            // ring of cubes on a plane (y-up unless o.vertical)
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU + (o.rot || 0), cx = Math.cos(a), sz = Math.sin(a);
      glowCube(at.x + (o.fromR ? cx * o.fromR : 0), at.y + (o.dy || 0), at.z + (o.fromR ? sz * o.fromR : 0), { col: o.col, col2: o.col2, gain: o.gain ?? 3, size: o.size ?? 0.09, life: o.life ?? 0.5,
        vx: cx * r / (o.life ?? 0.5) * (o.out ?? 1), vz: sz * r / (o.life ?? 0.5) * (o.out ?? 1), vy: o.vy || 0, drag: o.drag || 0, delay: o.delay || 0, release: o.release ?? 0.6, attack: o.attack || 0 });
    }
  }
  function flash(at, size, col, gain = 5, life = 0.16) { glowCube(at.x, at.y, at.z, { col, gain, size, life, attack: 0.25, over: 0.4, release: 0.7, spin: 3, grow: 1.4 }); }
  const dirOf = (a, b) => { const v = new THREE.Vector3().subVectors(b, a); const l = v.length(); return { v, l, n: l ? v.clone().divideScalar(l) : new THREE.Vector3(0, 0, 1) }; };

  // ---- projectiles
  function projectile(from, to, o = {}) {
    if (disposed) return Promise.resolve();
    const S = sc(o.side), style = o.style || 'rail';
    const { v, l, n } = dirOf(from, to);
    let dur, charge = 0;
    if (style === 'deadeye') { charge = 0.3; dur = clamp(l / 90, 0.08, 0.2); }
    else if (style === 'arc') dur = clamp(l / 24, 0.22, 0.5);
    else if (style === 'turret') dur = clamp(l / 34, 0.18, 0.42);
    else dur = clamp(l / 48, 0.12, 0.3);
    const j = { from: from.clone(), to: to.clone(), n, l, style, S, t: -charge, dur, charge, last: from.clone(), res: null, seed: rnd(100), done: false };
    // muzzle flash
    const side = S;
    if (style !== 'deadeye') { flash(from, style === 'turret' ? 0.3 : 0.22, side.color, 6, 0.12); burst(from, 6, { col: side.colorLight, speed: 3, size: 0.05, life: 0.2 }); }
    return new Promise((res) => { j.res = res; pending.add(res); jobs.push(j); });
  }
  function stepJob(j, dt) {
    const S = j.S; const prev = j.t; j.t += dt;
    if (j.t < 0) {            // charge-up line: thin line grows toward the target, trembling
      const k = (j.t + j.charge) / j.charge;
      const len = j.l * (0.15 + 0.85 * k * k), cx = j.from.x + j.n.x * len * 0.5, cy = j.from.y + j.n.y * len * 0.5, cz = j.from.z + j.n.z * len * 0.5;
      glowCube(cx, cy, cz, { col: S.colorLight, col2: S.color, gain: 2 + k * 4, sx: 0.025 + 0.03 * k, sy: 0.025 + 0.03 * k, sz: len, life: dt * 1.6 + 0.01, aim: [j.n.x, j.n.y, j.n.z], release: 1 });
      for (let i = 0; i < 2; i++) glowCube(j.from.x + rnd(-0.12, 0.12) + j.n.x * 0.3, j.from.y + rnd(-0.12, 0.12), j.from.z + rnd(-0.12, 0.12) + j.n.z * 0.3, { col: S.color, gain: 4, size: 0.04 + k * 0.05, life: 0.16, vx: j.n.x * 3, vy: rnd(-0.5, 1), vz: j.n.z * 3 });
      if (j.t - dt < -j.charge + 1e-3) flash(j.from, 0.16, S.color, 4, 0.3);
      return;
    }
    const k = clamp(j.t / j.dur, 0, 1);
    const pos = new THREE.Vector3().copy(j.from).lerp(j.to, k);
    if (j.style === 'arc') {
      const w = Math.sin(k * Math.PI), t2 = now * 40 + j.seed;
      pos.x += Math.sin(t2 * 1.7) * 0.18 * w; pos.y += Math.sin(t2 * 2.3) * 0.18 * w + w * 0.25; pos.z += Math.cos(t2 * 1.3) * 0.18 * w;
    }
    const seg = new THREE.Vector3().subVectors(pos, j.last), sl = seg.length();
    const head = (j.style === 'deadeye' ? 0.22 : j.style === 'turret' ? 0.17 : j.style === 'arc' ? 0.13 : 0.1) * 1.4;
    const trail = j.style === 'deadeye' ? 0.5 : j.style === 'rail' ? 0.55 : 0.2;
    // head: elongated bright core + coloured shell
    glowCube(pos.x, pos.y, pos.z, { col: S.colorLight, col2: S.color, gain: 4.5, sx: head * 0.5, sy: head * 0.5, sz: head * (j.style === 'arc' ? 1 : 3.2), life: Math.max(dt * 1.7, 0.03), aim: [j.n.x, j.n.y, j.n.z], release: 1 });
    glowCube(pos.x, pos.y, pos.z, { col: S.color, gain: 4, sx: head * 1.3, sy: head * 1.3, sz: head * (j.style === 'arc' ? 1.3 : 4.4), life: Math.max(dt * 1.7, 0.03), aim: [j.n.x, j.n.y, j.n.z], release: 1 });
    // trail cubes along the travelled segment
    const steps = Math.max(1, Math.ceil(sl / 0.12));
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps;
      glowCube(j.last.x + seg.x * f + rnd(-0.03, 0.03), j.last.y + seg.y * f + rnd(-0.03, 0.03), j.last.z + seg.z * f + rnd(-0.03, 0.03),
        { col: S.color, col2: S.colorDeep, gain: 3, gain2: 1, size: head * rnd(0.35, 0.6), life: trail * rnd(0.5, 1), release: 1, vy: j.style === 'arc' ? rnd(-0.4, 0.4) : 0 });
    }
    j.last.copy(pos);
    if (k >= 1 && !j.done) {
      j.done = true; flash(j.to, head * 1.6, S.colorLight, 6, 0.12);
      const r = j.res; pending.delete(r); r();
    }
  }

  // ---- melee slash
  function slash(at, towards, o = {}) {
    if (disposed) return; const S = sc(o.side);
    const d = dirOf(at, towards || new THREE.Vector3(at.x, at.y, at.z + 1)); const n = d.n.clone().setY(0).normalize(); if (n.lengthSq() < 0.1) n.set(0, 0, 1);
    const side = new THREE.Vector3(-n.z, 0, n.x);
    const sweeps = o.cross ? 2 : 1;
    for (let s = 0; s < sweeps; s++) {
      const tilt = (s ? -1 : 1) * 0.7, N = 14;
      for (let i = 0; i < N; i++) {
        const f = i / (N - 1) * 2 - 1, a = f * 1.15;
        const px = at.x + side.x * Math.sin(a) * 0.95 * (1) + n.x * (Math.cos(a) * 0.45), pz = at.z + side.z * Math.sin(a) * 0.95 + n.z * (Math.cos(a) * 0.45);
        const py = at.y + f * 0.7 * tilt;
        glowCube(px, py, pz, { col: '#ffffff', col2: S.color, gain: 5, gain2: 2, size: 0.17 * (1 - Math.abs(f) * 0.55), life: 0.26, delay: (i / N) * 0.1 + s * 0.08, attack: 0.15, release: 0.7, vx: n.x * 1.2, vz: n.z * 1.2 });
      }
    }
    burst(at, 10, { col: S.colorLight, speed: 5, size: 0.06, life: 0.28 });
  }

  // ---- impacts
  function impact(at, o = {}) {
    if (disposed) return; const S = sc(o.side), kind = o.kind || 'hit';
    const p = { x: at.x, y: at.y, z: at.z };
    switch (kind) {
      case 'shield': {
        flash(p, 0.5, '#bff8ff', 4, 0.2); ring(p, 0.9, 16, { col: '#6ff0ff', gain: 4, size: 0.08, life: 0.3, out: 1, dy: 0 });
        burst(p, 10, { col: '#6ff0ff', speed: 3.5, size: 0.07, life: 0.35, g: 0 }); pool.hitStop(30); break; }
      case 'plate': {
        flash(p, 0.4, '#fff1c9', 6, 0.12); burst(p, 18, { col: '#ffd070', col2: '#ff6a1f', gain: 5, speed: 6, size: 0.05, life: 0.5, g: 14, drag: 1 });
        for (let i = 0; i < 4; i++) solidCube(p.x, p.y, p.z, { size: 0.07, vx: rnd(-2.5, 2.5), vy: rnd(2, 4), vz: rnd(-2.5, 2.5), g: 14, life: 0.9, spin: 10, r: 0.35, floor: p.y - 1.0 });
        pool.hitStop(55); break; }
      case 'glance': {
        flash(p, 0.28, '#e6e0ff', 4, 0.1); burst(p, 8, { col: '#cfc6ff', speed: 5, size: 0.04, life: 0.3, g: 3 }); break; }
      case 'thorn': {
        flash(p, 0.4, S.colorLight, 5, 0.14);
        for (let i = 0; i < 9; i++) { const a = rnd(TAU), e = rnd(-0.2, 1), l = Math.sqrt(1 - e * e); const dx = Math.cos(a) * l, dz = Math.sin(a) * l;
          glowCube(p.x + dx * 0.2, p.y + e * 0.2, p.z + dz * 0.2, { col: '#ff7a2a', col2: '#8b1a00', gain: 5, sx: 0.05, sy: 0.05, sz: rnd(0.3, 0.6), aim: [dx, e, dz], vx: dx * 4, vy: e * 4, vz: dz * 4, life: 0.35, drag: 5, release: 1 }); }
        burst(p, 8, { col: '#ff9a3a', speed: 3, size: 0.05, life: 0.5, g: 6 }); pool.hitStop(45); break; }
      case 'shieldbreak': {
        flash(p, 0.9, '#ffffff', 6, 0.25); ring(p, 1.8, 24, { col: '#6ff0ff', col2: '#1d4d6a', gain: 5, size: 0.12, life: 0.45, release: 0.8 });
        burst(p, 34, { col: '#9ff6ff', col2: '#1d6d8a', gain: 4, speed: 7, size: 0.09, life: 0.7, g: 9, spin: 8 }); pool.hitStop(85); break; }
      default: {
        flash(p, 0.42, '#ffffff', 6, 0.14); burst(p, 12, { col: S.colorLight, col2: S.color, gain: 5, speed: 6, size: 0.06, life: 0.45, g: 12, drag: 1 });
        ring(p, 0.5, 8, { col: S.color, gain: 3, size: 0.06, life: 0.2 }); pool.hitStop(45);
      }
    }
  }

  // ---- explosion
  function explosion(at, radiusCells = 1) {
    if (disposed) return Promise.resolve();
    const R = radiusCells * 2, p = { x: at.x, y: at.y, z: at.z }, fy = at.y - 0.2;
    flash(p, 1.5 + radiusCells * 0.4, '#fff4d0', 8, 0.2);
    for (let i = 0; i < 26 + radiusCells * 10; i++) {                  // fireball
      const a = rnd(TAU), e = rnd(-0.2, 1), l = Math.sqrt(1 - e * e), sp = rnd(1.5, 3.6 + R * 1.2);
      glowCube(p.x, p.y, p.z, { col: '#ffe08a', col2: '#c2310a', gain: 6, gain2: 1.2, size: rnd(0.16, 0.34), life: rnd(0.3, 0.6), attack: 0.1, release: 0.7, vx: Math.cos(a) * l * sp, vy: e * sp * 0.9 + 0.8, vz: Math.sin(a) * l * sp, drag: 3.5 });
    }
    ring({ x: p.x, y: fy + 0.1, z: p.z }, R * 1.05, 28, { col: '#ffb23e', col2: '#c2310a', gain: 5, size: 0.14, life: 0.45, release: 0.9 });
    for (let i = 0; i < 18; i++) solidCube(p.x, p.y, p.z, { size: rnd(0.07, 0.16), vx: rnd(-4, 4) * (0.5 + R * 0.3), vy: rnd(3, 8), vz: rnd(-4, 4) * (0.5 + R * 0.3), g: 18, life: rnd(1.1, 1.9), spin: 9, r: rnd(0.12, 0.3), g2: rnd(0.1, 0.22), b: 0.1, floor: fy });
    for (let i = 0; i < 14; i++) solidCube(p.x + rnd(-0.4, 0.4), p.y, p.z + rnd(-0.4, 0.4), { size: rnd(0.25, 0.4), vy: rnd(1.0, 2.2), vx: rnd(-0.7, 0.7), vz: rnd(-0.7, 0.7), grow: 2.6, life: rnd(1.2, 1.9), attack: 0.2, release: 0.5, r: 0.09, delay: rnd(0, 0.18) });
    // scorch
    const m = new THREE.Mesh(decalGeo, new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false, opacity: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }));
    m.position.set(p.x, fy + 0.03, p.z); m.scale.setScalar(R * 1.5 + 0.6); m.rotation.y = rnd(TAU); m.renderOrder = 2; group.add(m); decals.push({ m, t: 0 });
    if (decals.length > 14) { const o = decals.shift(); group.remove(o.m); o.m.material.dispose(); }
    pool.hitStop(70);
    return wait(0.14);
  }

  function heal(at) {
    if (disposed) return; const p = at;
    for (let i = 0; i < 18; i++) { const a = i / 18 * TAU * 2, r = 0.5; glowCube(p.x + Math.cos(a) * r, p.y - 0.8 + (i / 18) * 0.5, p.z + Math.sin(a) * r, { col: '#9dffc0', col2: '#2fd47a', gain: 4, size: 0.08, life: 0.9, delay: i * 0.025, vy: 1.4, attack: 0.15, release: 0.5, vx: -Math.sin(a) * 0.8, vz: Math.cos(a) * 0.8 }); }
    for (const [x, y, w, h] of [[0, 0, 0.1, 0.34], [0, 0, 0.34, 0.1]]) glowCube(p.x + x, p.y + 0.4, p.z, { col: '#e8fff0', gain: 5, sx: w, sy: h, sz: 0.1, life: 0.7, vy: 0.7, attack: 0.2, over: 0.6, release: 0.5 });
    ring({ x: p.x, y: p.y - 0.9, z: p.z }, 0.9, 14, { col: '#6dffa8', gain: 3, size: 0.07, life: 0.5 });
  }
  function buff(at, kind = 'guard', side) {
    if (disposed) return; const S = sc(side), p = at;
    if (kind === 'bulwark') {
      ring({ x: p.x, y: p.y - 0.85, z: p.z }, 2.0, 30, { col: S.color, col2: '#ffffff', gain: 4, size: 0.12, life: 0.6, release: 0.7 });
      for (let i = 0; i < 20; i++) { const a = i / 20 * TAU; glowCube(p.x + Math.cos(a) * 1.0, p.y - 0.8, p.z + Math.sin(a) * 1.0, { col: S.colorLight, gain: 4, sx: 0.07, sy: 0.7, sz: 0.07, life: 0.55, vy: 2.2, delay: 0.1, release: 0.6 }); }
      flash(p, 0.8, S.colorLight, 5, 0.2);
    } else if (kind === 'overcharge') {
      for (let i = 0; i < 24; i++) { const a = i / 24 * TAU * 2; glowCube(p.x + Math.cos(a) * 0.55, p.y - 0.9 + i * 0.07, p.z + Math.sin(a) * 0.55, { col: '#ffcf6a', col2: '#ff4a1a', gain: 5, size: 0.08, life: 0.7, delay: i * 0.02, vy: 1.2, vx: -Math.sin(a), vz: Math.cos(a), release: 0.6 }); }
      flash(p, 0.6, '#ffe39a', 5, 0.2);
    } else {
      ring({ x: p.x, y: p.y - 0.4, z: p.z }, 0.0, 16, { fromR: 1.1, col: '#79b8ff', gain: 4, size: 0.09, life: 0.35, out: -1, release: 0.6 });
      glowCube(p.x, p.y + 0.1, p.z + 0.2, { col: '#a9d0ff', gain: 5, sx: 0.4, sy: 0.4, sz: 0.06, life: 0.5, attack: 0.2, over: 0.5, release: 0.6, delay: 0.25 });
    }
  }
  function blink(at, side) {
    if (disposed) return; const S = sc(side), p = at;
    flash(p, 0.8, S.colorLight, 6, 0.22);
    for (let i = 0; i < 16; i++) { const a = rnd(TAU), r = rnd(0.1, 0.5); glowCube(p.x + Math.cos(a) * r, p.y - 0.9, p.z + Math.sin(a) * r, { col: S.color, col2: S.colorDeep, gain: 4, sx: 0.06, sy: rnd(0.3, 0.8), sz: 0.06, vy: rnd(3, 6), life: 0.4, release: 0.8 }); }
    ring({ x: p.x, y: p.y - 0.85, z: p.z }, 1.3, 16, { col: S.color, gain: 4, size: 0.09, life: 0.3 });
  }
  function portal(from, to) {
    if (disposed) return Promise.resolve();
    for (const [p, inn] of [[from, true], [to, false]]) {
      for (let i = 0; i < 26; i++) {
        const a = i / 26 * TAU * 1.5, r = 0.2 + (i / 26) * 1.0;
        const x = p.x + Math.cos(a) * (inn ? r : 1.2 - r + 0.2), z = p.z + Math.sin(a) * (inn ? r : 1.2 - r + 0.2);
        glowCube(x, p.y + 0.1 + i * 0.045, z, { col: '#e9d6ff', col2: '#6d28d9', gain: 5, size: 0.09, life: 0.5, delay: (inn ? i : 26 - i) * 0.012 + (inn ? 0 : 0.28), vx: (inn ? -1 : 1) * Math.cos(a) * 1.2, vz: (inn ? -1 : 1) * Math.sin(a) * 1.2, vy: inn ? 0.5 : -0.2, release: 0.7 });
      }
      flash({ x: p.x, y: p.y + 0.8, z: p.z }, 1.0, '#d8c2ff', 5, 0.3);
    }
    return wait(0.3);
  }
  function reconPing(at, radiusCells = 3, side) {
    if (disposed) return; const S = sc(side), R = radiusCells * 2 + 1;
    for (let k = 0; k < 2; k++) ring({ x: at.x, y: at.y + 0.06, z: at.z }, R, 48, { col: S.color, col2: S.colorDeep, gain: 4, size: 0.12, life: 0.9, delay: k * 0.22, release: 0.7, drag: 0 });
    for (let i = 0; i < 4; i++) { const a = i * TAU / 4 + 0.78; glowCube(at.x, at.y + 0.1, at.z, { col: S.colorLight, gain: 5, sx: 0.08, sy: 0.08, sz: 0.5, aim: [Math.cos(a), 0, Math.sin(a)], vx: Math.cos(a) * R / 0.9, vz: Math.sin(a) * R / 0.9, life: 0.9, release: 0.5 }); }
    flash({ x: at.x, y: at.y + 0.3, z: at.z }, 0.5, S.colorLight, 5, 0.25);
  }
  function capture(at, side) {
    if (disposed) return; const S = sc(side);
    for (let i = 0; i < 28; i++) { const a = i / 28 * TAU * 2.5, h = i / 28; glowCube(at.x + Math.cos(a) * 0.7, at.y + h * 0.4, at.z + Math.sin(a) * 0.7, { col: S.colorLight, col2: S.color, gain: 5, size: 0.1, life: 0.8, delay: i * 0.02, vy: 2.2, vx: -Math.sin(a) * 1, vz: Math.cos(a) * 1, release: 0.6 }); }
    ring({ x: at.x, y: at.y + 0.05, z: at.z }, 1.8, 24, { col: S.color, gain: 4, size: 0.1, life: 0.5 });
    flash({ x: at.x, y: at.y + 0.9, z: at.z }, 0.9, S.colorLight, 6, 0.3);
  }
  function deathBurst(at, side) {
    if (disposed) return; const S = sc(side);
    flash(at, 1.2, '#ffffff', 7, 0.25); burst(at, 30, { col: S.colorLight, col2: S.colorDeep, gain: 5, speed: 6, size: 0.09, life: 0.8, g: 6, spin: 6 });
    ring({ x: at.x, y: at.y - 0.8, z: at.z }, 2.2, 28, { col: S.color, gain: 4, size: 0.12, life: 0.5 });
    glowCube(at.x, at.y + 1.0, at.z, { col: S.color, col2: S.colorDeep, gain: 4, sx: 0.18, sy: 3.2, sz: 0.18, life: 0.6, attack: 0.1, release: 0.7 });
    pool.hitStop(90);
  }
  function dominion(at, side) {
    if (disposed) return; const S = sc(side);
    for (let k = 0; k < 3; k++) ring({ x: at.x, y: at.y + 0.08, z: at.z }, 6.5, 60, { col: S.color, col2: S.colorDeep, gain: 4, size: 0.16, life: 1.0, delay: k * 0.2, release: 0.6 });
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; glowCube(at.x + Math.cos(a) * 2.2, at.y, at.z + Math.sin(a) * 2.2, { col: S.colorLight, col2: S.color, gain: 5, sx: 0.12, sy: 1.8, sz: 0.12, vy: 2.6, life: 0.9, delay: 0.25, release: 0.7 }); }
    flash({ x: at.x, y: at.y + 0.6, z: at.z }, 1.6, S.colorLight, 6, 0.4);
  }

  // ---- floating combat text
  function floatText(at, text, o = {}) {
    if (disposed) return;
    const T = TEXT[o.kind] || TEXT.info; const str = String(text);
    const col = o.kind === 'info' && o.side ? sc(o.side).colorLight : T.color;
    const w = textWidth(str, { scale: 1 }) + 4, h = 11;
    const { ctx, texture } = createPixelCanvas(w, h, 6);
    drawText(ctx, str, 2, 2, { scale: 1, color: col, outline: T.outline });
    const bb = createBillboard({ texture, worldHeight: T.h, aspect: w / h, minPx: o.kind === 'big' ? 54 : 38, maxPx: o.kind === 'big' ? 130 : 96, anchor: 0.5, renderOrder: 950 });
    bb.mesh.position.set(at.x + rnd(-0.18, 0.18), at.y + 0.2, at.z + rnd(-0.18, 0.18)); group.add(bb.mesh);
    texts.push({ bb, t: 0, dur: o.kind === 'big' ? 1.5 : 1.15, y0: bb.mesh.position.y, rise: o.kind === 'big' ? 1.2 : 0.95, drift: rnd(-0.2, 0.2), tex: texture });
  }

  // ---- frame
  function update(dt, t) {
    if (disposed) return;
    dt = clamp(dt || 0, 0, 0.1); now += dt;
    for (let i = timers.length - 1; i >= 0; i--) if (timers[i].t <= now) { const f = timers[i].fn; timers.splice(i, 1); f(); }
    for (let i = jobs.length - 1; i >= 0; i--) { const j = jobs[i]; stepJob(j, dt); if (j.done) jobs.splice(i, 1); }
    for (let i = texts.length - 1; i >= 0; i--) {
      const x = texts[i]; x.t += dt; const k = x.t / x.dur;
      const pop = k < 0.12 ? 0.4 + 1.2 * (k / 0.12) : k < 0.22 ? 1.6 - 0.6 * ((k - 0.12) / 0.1) : 1;       // quick overshoot pop
      x.bb.setScale(pop);
      const e = 1 - (1 - Math.min(k, 1)) ** 3; x.bb.mesh.position.y = x.y0 + x.rise * e; x.bb.mesh.position.x += x.drift * dt * (1 - k);
      x.bb.setOpacity(k > 0.7 ? Math.max(0, 1 - (k - 0.7) / 0.3) : 1);
      if (k >= 1) { x.bb.dispose(); x.tex.dispose(); texts.splice(i, 1); }
    }
    for (let i = decals.length - 1; i >= 0; i--) {
      const d = decals[i]; d.t += dt; if (d.t > 9) { d.m.material.opacity = Math.max(0, 0.8 * (1 - (d.t - 9) / 3)); if (d.t > 12) { group.remove(d.m); d.m.material.dispose(); decals.splice(i, 1); } }
    }
    pool.tick(dt, t === undefined ? now : t);
  }
  function dispose() {
    if (disposed) return; disposed = true;
    for (const r of [...pending]) r(); pending.clear(); jobs.length = 0; timers.length = 0;
    for (const x of texts) { x.bb.dispose(); x.tex.dispose(); } texts.length = 0;
    for (const d of decals) { group.remove(d.m); d.m.material.dispose(); } decals.length = 0;
    decalTex.dispose(); decalGeo.dispose();
    scene.remove(group); releasePool(scene);
  }
  return { projectile, slash, impact, explosion, heal, buff, blink, portal, reconPing, capture, floatText, deathBurst, dominion, update, dispose, pool };
}
