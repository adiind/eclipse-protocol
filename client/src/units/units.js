// Eclipse Protocol fighters: createUnit(spec) -> Unit. See docs/units.md.
import * as THREE from 'three';
import { SIDES, CLASSES, ARMORS } from '/shared/data.js';
import { VS, VoxPart, makeVoxMaterial, mat, hash3 } from './voxel.js';
import { buildLook } from './parts.js';
import { createNameplate } from './nameplate.js';
import { acquirePool, releasePool } from '../fx/pool.js';

const HEAD_SCALE = 1.32;           // cartoon proportions: big head
const cache = new Map();           // look key -> { spec, geoms }
const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const sstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
/** piecewise eased keyframes: kf(t, [[t0,v0],[t1,v1],...]) */
function kf(t, k) {
  if (t <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) if (t <= k[i][0]) { const a = k[i - 1], b = k[i]; return lerp(a[1], b[1], sstep(a[0], b[0], t)); }
  return k[k.length - 1][1];
}

function getLook(side, cls, armor) {
  const key = `${side}|${cls}|${armor}`;
  let c = cache.get(key);
  if (!c) {
    const spec = buildLook(side, cls, armor);
    const byName = {};
    for (const p of spec.parts) { p.geom = p.vox.toGeometry(p.pivot); byName[p.name] = p; }
    c = { spec, byName, tris: spec.parts.reduce((s, p) => s + p.geom.userData.tris, 0) };
    cache.set(key, c);
  }
  return c;
}
export function lookStats(side, cls, armor) { const c = getLook(side, cls, armor); return { tris: c.tris, parts: c.spec.parts.length }; }

// resting arm pose per class [armX, armZ, foreX]
const REST = {
  vanguard: { R: [-0.1, -0.14, -0.55], L: [-0.25, 0.1, -1.0] },
  marksman: { R: [-0.75, -0.2, -0.95], L: [-0.95, -0.45, -1.15] },
  striker: { R: [-0.45, -0.35, -0.75], L: [-0.45, 0.35, -0.75] },
  mender: { R: [-0.25, -0.18, -0.7], L: [-0.3, 0.22, -0.55] },
};

// ------------------------------------------------------------------ energy shell (aegis bubble / bulwark dome)
let shellGeoCache = {};
function shellGeometry(rx, ry, rz, cell, key, halfOnly) {
  if (shellGeoCache[key]) return shellGeoCache[key];
  const vp = new VoxPart('shell'); const m = mat('#ffffff', { n: 0, edge: 0 });
  const n = (v) => Math.ceil(v / cell) + 1;
  for (let ix = -n(rx); ix <= n(rx); ix++) for (let iy = -n(ry); iy <= n(ry); iy++) for (let iz = -n(rz); iz <= n(rz); iz++) {
    const x = (ix + 0.5) * cell, y = (iy + 0.5) * cell, z = (iz + 0.5) * cell;
    if (halfOnly && y < 0) continue;
    const d = (x / rx) ** 2 + (y / ry) ** 2 + (z / rz) ** 2;
    const inner = ((Math.max(rx, rz) - cell * 0.95) / Math.max(rx, rz)) ** 2;
    if (d <= 1 && d >= inner) vp.set(ix, iy, iz, m);
  }
  const g = vp.toGeometry([0, 0, 0]); g.scale(cell / VS, cell / VS, cell / VS);
  shellGeoCache[key] = g; return g;
}
function makeShellMaterial(color, cell) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uHit: { value: new THREE.Vector3() }, uFlash: { value: 0 }, uInteg: { value: 1 }, uAlpha: { value: 1 }, uCell: { value: cell } },
    vertexShader: `varying vec3 vP; varying vec3 vN; void main(){ vP = position; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uColor; uniform vec3 uHit; uniform float uFlash; uniform float uInteg; uniform float uAlpha; uniform float uCell;
      varying vec3 vP; varying vec3 vN;
      float h(vec3 c){ return fract(sin(dot(c, vec3(12.9898,78.233,37.719))) * 43758.5453); }
      void main(){
        vec3 q = floor((vP - vN * 0.02) / uCell);
        if (h(q) > uInteg) discard;
        float line = mod(q.x + q.z + floor(q.y * 0.5), 3.0) < 0.5 ? 1.0 : 0.0;
        float d = distance(vP, uHit);
        float f = uFlash * exp(-d * 2.6);
        float a = (0.05 + line * 0.42 + f * 1.0) * uAlpha;
        gl_FragColor = vec4(uColor * (0.6 + f * 3.0 + line * 0.5), a * 0.9);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.FrontSide, toneMapped: true,
  });
}

// ------------------------------------------------------------------ the unit
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion();

export function createUnit(spec) {
  const { id, side, cls, armor, name } = spec;
  const S = SIDES[side] || SIDES.sol, ARM = ARMORS[armor] || ARMORS.bastion;
  const look = getLook(side, cls, armor);
  const L = look.spec, D = L.dims;

  const object3D = new THREE.Group(); object3D.name = `unit-${id}`;
  const body = new THREE.Group(); object3D.add(body);               // squash / lean / bob
  const matBody = makeVoxMaterial({ transparent: armor === 'phase', opacity: armor === 'phase' ? 0.55 : 1 });
  const matWpn = makeVoxMaterial({ metalness: 0.25 });
  const nodes = { root: body };
  const meshes = [];
  const pivotOf = { root: [0, 0, 0] };
  const rest = {};
  const clothNodes = [];
  const wpnNodes = [];
  for (const p of L.parts) {
    const key = p.name === 'pelvis' ? 'hips' : p.name;
    const g = new THREE.Group(); g.name = key;
    const par = p.parent === 'root' ? 'root' : p.parent;
    const pp = pivotOf[par] || [0, 0, 0];
    g.position.set((p.pivot[0] - pp[0]) * VS, (p.pivot[1] - pp[1]) * VS, (p.pivot[2] - pp[2]) * VS);
    if (p.rot) g.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
    const isW = key.startsWith('wpn') || key === 'shield';
    const mesh = new THREE.Mesh(look.byName[p.name].geom, isW ? matWpn : matBody);
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; g.add(mesh);
    (nodes[par] || body).add(g);
    nodes[key] = g; pivotOf[key] = p.pivot; meshes.push(mesh);
    rest[key] = [g.rotation.x, g.rotation.y, g.rotation.z];
    if (p.cloth) clothNodes.push({ node: g, key, c: p.cloth, ribbon: !!p.ribbon });
    if (isW) wpnNodes.push(g);
  }
  nodes.head.scale.setScalar(HEAD_SCALE);
  const R = REST[cls] || REST.vanguard;
  const setRest = (k, x, y, z) => { rest[k] = [x, y, z]; };
  setRest('armR', R.R[0], 0, R.R[1]); setRest('foreR', R.R[2], 0, 0);
  setRest('armL', R.L[0], 0, R.L[1]); setRest('foreL', R.L[2], 0, 0);
  if (cls === 'marksman') { rest.armR[1] = 0.25; rest.armL[1] = 0.1; }
  const headTop = (D.h0 + 8) * VS + (HEAD_SCALE - 1) * 8 * VS;
  const totalH = headTop + 0.16;
  const FIG = clamp(2.3 / (headTop + 0.1), 1, 1.5); object3D.scale.setScalar(FIG);
  const KX = armor === 'bastion' ? 1.12 : 1;

  // ---- nameplate
  const plate = createNameplate({ id, side, cls, name });
  // each fighter's plate floats at its own height, so plates of fighters standing together do not sit exactly on top of each other
  const plateLift = (((Number(String(id).slice(1)) || 1) - 1) * 2 + (side === 'umb' ? 1 : 0)) * 0.16;
  plate.mesh.position.set(0, totalH + 0.3 + plateLift, 0); object3D.add(plate.mesh);

  // ---- ground ring (active unit)
  let ring = null, ringOn = 0;
  {
    const vp = new VoxPart('ring'); const m = mat(S.color, { n: 0, edge: 0, e: 1 });
    for (let x = -16; x <= 15; x++) for (let z = -16; z <= 15; z++) { const d = Math.hypot(x + 0.5, z + 0.5); if (d <= 14.6 && d >= 12.6) vp.set(x, 0, z, m, 1 + (((x + z) & 3) === 0 ? 0.4 : 0)); }
    const g = vp.toGeometry([0, 0, 0]);
    const rm = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: true, transparent: true, opacity: 1 }); rm.color.setScalar(2.4);
    ring = new THREE.Mesh(g, rm); ring.position.y = 0.025; ring.visible = false; ring.frustumCulled = false; ring.userData.ownGeo = true;
    object3D.add(ring);
  }

  // ---- shells
  const hitLocal = new THREE.Vector3(0, 1, 0.6);
  let shell = null, shellScale = 0, shellTarget = 0, shellFlash = 0, shellInteg = 1;
  if (armor === 'aegis') {
    const cell = 0.13;
    shell = new THREE.Mesh(shellGeometry(0.62, 1.02, 0.62, cell, 'aegis'), makeShellMaterial(side === 'sol' ? '#ffd27a' : '#5eeaff', cell));
    shell.position.y = 0.98; shell.visible = false; shell.renderOrder = 5; object3D.add(shell);
  }
  const domeCell = 0.17;
  let dome = null, domeScale = 0, domeTarget = 0, domeFlash = 0;
  const domeMat = makeShellMaterial(side === 'sol' ? '#ffb23e' : '#8b5cf6', domeCell);
  dome = new THREE.Mesh(shellGeometry(2.1, 2.0, 2.1, domeCell, 'dome', true), domeMat);
  dome.position.y = 0.0; dome.visible = false; dome.renderOrder = 4; object3D.add(dome);

  // ---- guard marker (floating shield glyph) & orbs
  const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(S.color).multiplyScalar(2.2), toneMapped: true });
  const guard = new THREE.Group();
  { const bx = (w, h, x, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.05), glowMat); m.position.set(x, y, 0); guard.add(m); };
    bx(0.34, 0.1, 0, 0.18); bx(0.26, 0.1, 0, 0.06); bx(0.18, 0.1, 0, -0.06); bx(0.1, 0.1, 0, -0.18); bx(0.07, 0.34, -0.19, 0.12); bx(0.07, 0.34, 0.19, 0.12); }
  guard.visible = false; object3D.add(guard);
  const orbs = [];
  if (L.orbs) {
    const vp = new VoxPart('orb'); vp.box(-2, -2, -2, 1, 1, 1, mat(S.emissive, { e: 2.6, n: 0.02, edge: 0 })); vp.box(-1, -1, -1, 0, 0, 0, mat(S.colorLight, { e: 3.5, n: 0, edge: 0 }));
    const og = vp.toGeometry([0, 0, 0]);
    for (let i = 0; i < 3; i++) { const m = new THREE.Mesh(og, new THREE.MeshBasicMaterial({ vertexColors: true })); m.frustumCulled = false; body.add(m); orbs.push(m); }
  }

  // ---- state
  const st = { hp: 100, maxHp: 100, shield: 0, maxShield: 0, cooldown: 0, buffs: { guard: false, bulwark: false, overcharge: 0 }, alive: true };
  let disposed = false, time = 0, yaw = 0, tgtYaw = 0, pos = new THREE.Vector3(), speedBlend = 0, phase = 0, curSpeed = 0;
  let action = null, walkJob = null, hurtT = 9, hurtDir = new THREE.Vector2(), hurtAmp = 0, flash = 0, flashCol = new THREE.Color(1, 1, 1);
  let vanishState = 0, vanishT = 0, vanishDir = 0, thornBoost = 0, flicker = 0, spikeFlare = 0, shoveJob = null, deadT = -1, marker = null, markerT = 0;
  let smokeT = 0, ghostT = 0, activeOn = false, castGlow = 0, orbSpeed = 1, fxScene = null, pool = null;
  const timers = [], pending = new Set();
  const ghosts = [];
  const resolveAll = () => { for (const r of [...pending]) r(); pending.clear(); };
  const later = (sec, fn) => timers.push({ t: time + sec, fn });
  const promiseAt = (sec) => new Promise((res) => { pending.add(res); timers.push({ t: time + sec, fn: () => { pending.delete(res); res(); } }); });
  const getPool = () => {
    if (pool && !pool.disposed) return pool;
    let r = object3D; while (r.parent) r = r.parent;
    if (r.isScene) { fxScene = r; pool = acquirePool(r); }
    return pool;
  };

  // ---- actions (procedural clips) -----------------------------------------------------------
  // each: { dur, hit, fn(p, A, u) } ; A = pose accumulator (added on top of rest)
  const isMelee = CLASSES[cls].attack.kind === 'melee';
  function clipFor(kind) {
    const speedy = kind === 'overwatch' ? 0.62 : 1;
    if (kind === 'bulwark') return { dur: 1.1, hit: 0.62, fn: (p, A) => {
      const lift = kf(p, [[0, 0], [0.4, 1], [0.58, 1], [0.7, 0.2], [1.1, 0]]);
      const slam = kf(p, [[0, 0], [0.45, 0], [0.62, 1], [0.8, 0.6], [1.1, 0]]);
      A.armL[0] += -1.0 * lift; A.armR[0] += -1.9 * lift + 1.3 * slam; A.foreR[0] += -0.2 * lift;
      A.torso[0] += -0.18 * lift + 0.38 * slam; A.root.y += -0.08 * slam; A.sy = 1 + 0.05 * lift - 0.1 * slam; A.sxz = 1 - 0.03 * lift + 0.06 * slam; A.glow = slam;
    } };
    if (kind === 'blink') return { dur: 0.7, hit: 0.42, fn: (p, A) => {
      const c = kf(p, [[0, 0], [0.34, 1], [0.42, 0], [0.7, 0]]);
      const j = kf(p, [[0, 0], [0.34, 0], [0.45, 1], [0.7, 0.2]]);
      A.thighL[0] += -0.9 * c; A.thighR[0] += -0.9 * c; A.shinL[0] += 1.4 * c; A.shinR[0] += 1.4 * c; A.torso[0] += 0.5 * c - 0.3 * j;
      A.armL[0] += 0.8 * c - 1.6 * j; A.armR[0] += 0.8 * c - 1.6 * j; A.root.y += -0.22 * c + 0.2 * j; A.sy = 1 - 0.14 * c + 0.18 * j; A.sxz = 1 + 0.07 * c - 0.08 * j; A.glow = c + j;
    } };
    if (kind === 'mend') return { dur: 1.1, hit: 0.6, fn: (p, A) => {
      const up = kf(p, [[0, 0], [0.45, 1], [0.8, 1], [1.1, 0]]), pulse = kf(p, [[0, 0], [0.55, 0], [0.62, 1], [1.0, 0]]);
      A.armR[0] += -1.7 * up; A.foreR[0] += -0.2 * up; A.armL[0] += -1.5 * up; A.armL[2] += 0.5 * up; A.foreL[0] += -0.5 * up;
      A.torso[0] += -0.14 * up + 0.12 * pulse; A.head[0] += -0.25 * up; A.root.y += 0.05 * up; A.sy = 1 + 0.04 * pulse; A.glow = up + pulse; A.orb = up * 3;
    } };
    if (kind === 'deadeye') return { dur: 1.35, hit: 0.95, fn: (p, A) => {
      const aim = kf(p, [[0, 0], [0.3, 1], [0.95, 1], [1.35, 0]]), kick = kf(p, [[0, 0], [0.95, 0], [1.0, 1], [1.2, 0.2], [1.35, 0]]);
      const crouch = kf(p, [[0, 0], [0.3, 1], [1.0, 1], [1.35, 0]]);
      A.armR[0] += -0.45 * aim; A.armL[0] += -0.2 * aim; A.foreR[0] += 0.35 * aim; A.torso[0] += 0.3 * aim - 0.38 * kick; A.head[0] += -0.2 * aim;
      A.thighL[0] += -0.8 * crouch; A.thighR[0] += 0.3 * crouch; A.shinL[0] += 1.2 * crouch; A.shinR[0] += 0.5 * crouch; A.root.y += -0.26 * crouch;
      A.root.z += -0.22 * kick; A.sy = 1 - 0.03 * aim; A.glow = aim + kick * 2;
    } };
    if (kind === 'ranged' || kind === 'overwatch') {
      if (cls === 'mender') return { dur: 0.8 * speedy, hit: 0.38 * speedy, fn: (p, A) => {
        p /= speedy; const w = kf(p, [[0, 0], [0.2, 1], [0.38, 0.1], [0.5, 0.25], [0.8, 0]]), k = kf(p, [[0, 0], [0.37, 0], [0.4, 1], [0.7, 0]]);
        A.armR[0] += -1.0 * w + 0.4 * k; A.foreR[0] += -0.5 * w; A.torso[0] += -0.22 * (kf(p, [[0, 0], [0.2, 1], [0.37, 0]])) + 0.22 * k; A.sy = 1 + 0.03 * k; A.glow = w;
      } };
      return { dur: 0.75 * speedy, hit: 0.34 * speedy, fn: (p, A) => {
        p /= speedy; const aim = kf(p, [[0, 0], [0.2, 1], [0.7, 1], [0.8, 0]]), kick = kf(p, [[0, 0], [0.33, 0], [0.36, 1], [0.55, 0], [0.8, 0]]);
        A.armR[0] += -0.35 * aim + 0.3 * kick; A.armL[0] += -0.2 * aim; A.torso[0] += 0.05 * aim - 0.2 * kick; A.head[0] += -0.1 * aim;
        A.root.z += -0.1 * kick; A.sy = 1 - 0.03 * kick; A.glow = kick;
      } };
    }
    // melee
    if (cls === 'striker') return { dur: 0.75 * speedy, hit: 0.3 * speedy, fn: (p, A) => {
      p /= speedy;
      const w = kf(p, [[0, 0], [0.18, 1], [0.3, 0], [0.55, 0]]), a2 = kf(p, [[0, 0], [0.2, 0], [0.38, 1], [0.58, 0.1]]);
      const lunge = kf(p, [[0, 0], [0.2, 0], [0.3, 1], [0.7, 0]]);
      A.armR[0] += -1.0 * (1 - w) * kf(p, [[0, 0], [0.12, 0.2], [0.3, 1], [0.6, 0.3]]) + 0.9 * w; A.armR[2] += 0.9 * kf(p, [[0, 0], [0.3, 1], [0.6, 0]]) - 0.5 * w;
      A.foreR[0] += -0.3 * kf(p, [[0.1, 0], [0.3, 1], [0.6, 0]]);
      A.armL[0] += -1.0 * a2 + 0.5 * w; A.armL[2] += -0.9 * a2 + 0.4 * w;
      A.torso[1] += 0.55 * w - 0.8 * kf(p, [[0.15, 0], [0.3, 1], [0.6, 0.2]]) + 0.7 * a2; A.torso[0] += 0.4 * lunge;
      A.root.z += 0.42 * lunge; A.sy = 1 + 0.05 * (1 - w) * lunge - 0.04 * w; A.sxz = 1 - 0.02 * lunge; A.glow = lunge;
      A.thighL[0] += -0.6 * lunge; A.thighR[0] += 0.4 * lunge; A.shinR[0] += 0.7 * lunge;
    } };
    return { dur: 0.85 * speedy, hit: 0.4 * speedy, fn: (p, A) => {
      p /= speedy;
      const raise = kf(p, [[0, 0], [0.3, 1], [0.38, 1], [0.44, 0], [0.8, 0]]), slam = kf(p, [[0, 0], [0.34, 0], [0.42, 1], [0.7, 0.55], [0.85, 0]]);
      A.armR[0] += -2.45 * raise + -0.4 * slam; A.foreR[0] += -0.1 * raise - 0.4 * slam; A.armL[0] += -0.6 * raise + 0.4 * slam;
      A.torso[0] += -0.32 * raise + 0.62 * slam; A.head[0] += 0.14 * slam; A.root.z += 0.34 * slam; A.root.y += -0.12 * slam;
      A.sy = 1 + 0.07 * raise - 0.12 * slam; A.sxz = 1 - 0.04 * raise + 0.07 * slam; A.glow = slam;
      A.thighL[0] += -0.7 * slam; A.thighR[0] += 0.35 * slam; A.shinL[0] += 0.5 * slam;
    } };
  }
  const newA = () => ({ root: { x: 0, y: 0, z: 0 }, sy: 1, sxz: 1, glow: 0, orb: 0, hips: [0, 0, 0], torso: [0, 0, 0], head: [0, 0, 0], armL: [0, 0, 0], armR: [0, 0, 0], foreL: [0, 0, 0], foreR: [0, 0, 0], thighL: [0, 0, 0], thighR: [0, 0, 0], shinL: [0, 0, 0], shinR: [0, 0, 0] });
  const finishAction = () => { if (action) { for (const r of action.res) { pending.delete(r); r(); } action = null; } };
  function startAction(kind, targetPos) {
    finishAction();
    const clip = clipFor(kind);
    action = { kind, clip, t: 0, res: [], hitDone: false, target: targetPos ? targetPos.clone() : null };
    if (targetPos) tgtYaw = Math.atan2(targetPos.x - pos.x, targetPos.z - pos.z);
    return new Promise((res) => { action.res.push(res); pending.add(res); action.hitFn = () => { pending.delete(res); res(); const i = action.res.indexOf(res); if (i >= 0) action.res.splice(i, 1); }; });
  }

  // ---- debris / sparks via the shared cube pool
  function shatter() {
    const pl = getPool(); if (!pl) return;
    object3D.updateMatrixWorld(true);
    const centre = new THREE.Vector3(); object3D.localToWorld(centre.set(0, 0.9, 0));
    let n = 0;
    for (const p of L.parts) {
      const key = p.name === 'pelvis' ? 'hips' : p.name; const nd = nodes[key];
      const vox = p.vox.voxels(); const stride = Math.max(1, Math.floor(vox.length / 38));
      for (let i = (hash3(n, 3, 3) * stride) | 0; i < vox.length; i += stride) {
        const v = vox[i]; _v.set((v.x + 0.5 - p.pivot[0]) * VS, (v.y + 0.5 - p.pivot[1]) * VS, (v.z + 0.5 - p.pivot[2]) * VS);
        nd.localToWorld(_v);
        const d = pl.reset(); d.x = _v.x; d.y = _v.y; d.z = _v.z;
        _v2.copy(_v).sub(centre); const l = _v2.length() || 1;
        const sp = 2.2 + Math.random() * 3.6; d.vx = _v2.x / l * sp + (Math.random() - 0.5); d.vy = 2.5 + Math.random() * 4.2; d.vz = _v2.z / l * sp + (Math.random() - 0.5);
        d.size = VS * (1.5 + Math.random() * 1.2); d.spin = 6 + Math.random() * 8; d.gravity = 16; d.floor = pos.y; d.bounce = 0.3; d.drag = 0.4;
        d.life = 2.6 + Math.random() * 1.4; d.release = 0.3; d.r = Math.min(v.r, 1.5) * (v.e ? 2.2 : 1); d.g = Math.min(v.g, 1.5) * (v.e ? 2.2 : 1); d.b = Math.min(v.b, 1.5) * (v.e ? 2.2 : 1);
        if (v.e > 0) pl.glow(); else pl.solid();
        n++;
      }
    }
    // flash ring
    for (let i = 0; i < 18; i++) { const a = i / 18 * TAU; const d = pl.reset(); pl.color(S.emissive, 3); d.x = centre.x; d.y = centre.y; d.z = centre.z; d.vx = Math.cos(a) * 5; d.vz = Math.sin(a) * 5; d.vy = 0.5; d.drag = 5; d.size = 0.12; d.life = 0.3; d.release = 1; pl.glow(); }
  }
  function sparkBurst(at, col, n, speed, gain = 3) {
    const pl = getPool(); if (!pl) return;
    for (let i = 0; i < n; i++) {
      const d = pl.reset(); pl.color(col, gain); d.x = at.x; d.y = at.y; d.z = at.z; const a = Math.random() * TAU, e = Math.random() * 1.2 + 0.2;
      d.vx = Math.cos(a) * speed * (0.4 + Math.random()); d.vz = Math.sin(a) * speed * (0.4 + Math.random()); d.vy = e * speed; d.gravity = 12; d.drag = 1.5; d.size = 0.05 + Math.random() * 0.05; d.life = 0.35 + Math.random() * 0.3; pl.glow();
    }
  }
  function bolt(a, b, col) {                // a quick streak of cubes (reflect bolt)
    const pl = getPool(); if (!pl) return; const n = 14;
    for (let i = 0; i < n; i++) { const t = i / (n - 1); const d = pl.reset(); pl.color(col, 4); d.x = lerp(a.x, b.x, t); d.y = lerp(a.y, b.y, t); d.z = lerp(a.z, b.z, t); d.size = 0.11 - t * 0.04; d.delay = t * 0.12; d.life = 0.16; d.release = 1; d.vy = (Math.random() - 0.5) * 0.8; pl.glow(); }
  }

  // ---- the frame update ----------------------------------------------------------------------
  const A0 = newA();
  function snapshotGhost() {
    object3D.updateMatrixWorld(true);
    let g = ghosts.find((x) => !x.live);
    if (!g) {
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(S.emissive).multiplyScalar(1.6), transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending });
      const grp = new THREE.Group(); const ms = meshes.map((me) => { const x = new THREE.Mesh(me.geometry, m); x.matrixAutoUpdate = false; x.frustumCulled = false; grp.add(x); return x; });
      g = { grp, ms, m, live: false, t: 0 }; ghosts.push(g);
    }
    meshes.forEach((me, i) => { g.ms[i].matrix.copy(me.matrixWorld); g.ms[i].visible = me.visible; });
    g.live = true; g.t = 0; g.m.opacity = 0.45;
    const sc = fxScene || (() => { let r = object3D; while (r.parent) r = r.parent; return r; })();
    if (g.grp.parent !== sc) sc.add(g.grp);
  }

  function update(dt, t) {
    if (disposed) return;
    dt = clamp(dt || 0, 0, 0.1); time += dt;
    const pl = getPool(); if (pl && t !== undefined) pl.tick(dt, t);
    for (let i = timers.length - 1; i >= 0; i--) if (timers[i].t <= time) { const f = timers[i].fn; timers.splice(i, 1); f(); }
    plate.update(dt);

    // locomotion: walk job
    let moved = 0;
    if (walkJob) {
      const j = walkJob; j.t += dt;
      const a = j.pts[j.i], b = j.pts[j.i + 1];
      let k = clamp(j.t / j.ms, 0, 1);
      const e = k;
      _v.copy(a).lerp(b, e); const before = pos.clone(); pos.copy(_v); object3D.position.copy(pos); moved = pos.distanceTo(before);
      tgtYaw = Math.atan2(b.x - a.x, b.z - a.z);
      if (k >= 1) { j.i++; j.t = 0; if (j.i >= j.pts.length - 1) { const r = j.res; walkJob = null; pending.delete(r); r(); } }
    }
    if (shoveJob) {
      const j = shoveJob; j.t += dt; const k = clamp(j.t / j.dur, 0, 1), ez = 1 - (1 - k) * (1 - k);
      const before = pos.clone(); pos.lerpVectors(j.a, j.b, ez); pos.y += Math.sin(k * Math.PI) * 0.35; object3D.position.copy(pos); moved = 0;
      j.lean = Math.sin(k * Math.PI) * 0.5;
      if (k >= 1) { pos.copy(j.b); object3D.position.copy(pos); const r = j.res; shoveJob = null; pending.delete(r); r(); sparkBurst(pos.clone().setY(pos.y + 0.05), '#ffe9b0', 8, 2.5, 2); }
    }
    const spd = dt > 0 ? moved / dt : 0;
    curSpeed = lerp(curSpeed, spd, clamp(dt * 12, 0, 1));
    speedBlend = lerp(speedBlend, clamp(curSpeed / 3.0, 0, 1), clamp(dt * 14, 0, 1));
    phase += moved / 1.9 * TAU;

    // facing
    let dy = tgtYaw - yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); yaw += dy * clamp(dt * 16, 0, 1); object3D.rotation.y = yaw;

    // ---- compose pose
    const A = newA();
    // idle breathing
    const br = Math.sin(time * 2.1 + id.length), br2 = Math.sin(time * 1.3 + 1);
    A.sy += br * 0.008; A.torso[0] += br * 0.012; A.head[0] += br2 * 0.02; A.armL[2] += br * 0.015; A.armR[2] -= br * 0.015;
    // walk / run cycle
    if (speedBlend > 0.02) {
      const sb = speedBlend, s = Math.sin(phase), c = Math.cos(phase), amp = 0.75 * sb;
      A.thighL[0] += -s * amp; A.thighR[0] += s * amp;
      A.shinL[0] += (0.5 + 0.5 * Math.sin(phase - 1.5)) * amp * 1.5; A.shinR[0] += (0.5 - 0.5 * Math.sin(phase + 1.5 + Math.PI)) * amp * 1.5;
      const arm = cls === 'marksman' ? 0.15 : isMelee && cls === 'vanguard' ? 0.25 : 0.55;
      A.armL[0] += s * amp * arm; A.armR[0] += -s * amp * arm * (cls === 'striker' ? 1.4 : 0.5);
      A.torso[0] += 0.14 * sb; A.torso[1] += -s * 0.16 * sb; A.hips[1] += s * 0.1 * sb; A.root.y += Math.abs(c) * 0.07 * sb; A.torso[2] += c * 0.03 * sb;
      A.sy += (Math.abs(c) - 0.5) * 0.03 * sb;
    }
    if (cls === 'striker') { A.torso[0] += 0.14; A.head[0] -= 0.1; }
    // guard stance
    const g = st.buffs && st.buffs.guard;
    A.guard = lerp(A.guard || 0, g ? 1 : 0, 1);
    if (g) {
      A.thighL[0] += -0.45; A.thighR[0] += -0.2; A.shinL[0] += 0.8; A.shinR[0] += 0.5; A.root.y += -0.12; A.torso[0] += 0.2;
      A.armL[0] += -0.55; A.armR[0] += -0.45; A.armL[2] += -0.2; A.armR[2] += 0.2; A.foreL[0] += -0.3; A.foreR[0] += -0.3;
    }
    // action
    A0.glow = 0;
    if (action) {
      const a = action; a.t += dt;
      a.clip.fn(a.t, A, null);
      if (!a.hitDone && a.t >= a.clip.hit) { a.hitDone = true; castGlow = 1; a.hitFn(); }
      if (a.t >= a.clip.dur) { finishAction(); }
    }
    // hurt flinch (direction aware)
    hurtT += dt;
    if (hurtT < 0.6) {
      const k = Math.exp(-hurtT * 9) * Math.cos(hurtT * 26) * hurtAmp;
      A.torso[0] += -hurtDir.y * 0.5 * k; A.torso[2] += hurtDir.x * 0.4 * k; A.head[0] += -hurtDir.y * 0.45 * k; A.head[2] += hurtDir.x * 0.3 * k;
      A.root.z += -hurtDir.y * 0.12 * k; A.root.x += -hurtDir.x * 0.1 * k;
      const sq = Math.exp(-hurtT * 14) * hurtAmp; A.sy += -0.08 * sq; A.sxz += 0.05 * sq;
      A.armL[0] += 0.4 * k; A.armR[0] += 0.4 * k;
    }
    if (shoveJob) { A.torso[0] += -shoveJob.lean * 0.8; A.armL[0] += -0.8 * shoveJob.lean; A.armR[0] += -0.8 * shoveJob.lean; }
    // vanish / appear
    let vsy = 1, vsxz = 1;
    if (vanishDir !== 0) {
      vanishT += dt; const k = clamp(vanishT / (vanishDir > 0 ? 0.22 : 0.28), 0, 1);
      if (vanishDir > 0) { const e = k * k; vsy = 1 + e * 0.7; vsxz = 1 - e; if (k >= 1) { vanishDir = 0; vanishState = 1; body.visible = false; plate.setVisible(false); const r = vanishJob; vanishJob = null; if (r) { pending.delete(r); r(); } } }
      else { const e = 1 - (1 - k) * (1 - k); vsy = lerp(1.6, 1, e); vsxz = lerp(0.1, 1, e); if (k >= 1) { vanishDir = 0; vanishState = 0; const r = vanishJob; vanishJob = null; if (r) { pending.delete(r); r(); } } }
    }

    // ---- apply
    body.position.set(A.root.x, A.root.y, A.root.z);
    const sy = A.sy * vsy, sxz = A.sxz * vsxz; body.scale.set(sxz * KX, sy, sxz * KX);
    const ap = (key, a) => { const r = rest[key]; if (nodes[key]) nodes[key].rotation.set(r[0] + a[0], r[1] + a[1], r[2] + a[2]); };
    for (const k of ['hips', 'torso', 'head', 'armL', 'armR', 'foreL', 'foreR', 'thighL', 'thighR', 'shinL', 'shinR']) ap(k, A[k]);
    // hold weapons: forearms carry them; keep wrist constant
    // cloth secondary motion
    const sb = speedBlend, lift = clamp(A.root.y * 4, -1, 1);
    for (const cn of clothNodes) {
      const c = cn.c, ph = time * (cn.ribbon ? 3 : 2.2) + (c.lag || 0) * 0.9, fl = Math.sin(ph) * 0.07 * (c.amp || 1);
      if (c.trail) cn.node.rotation.set(-0.45 + sb * 0.8 * (0.6 + 0.2 * (c.lag || 0)) + fl, Math.sin(ph * 0.8) * 0.12 * (c.amp || 1), 0);
      else cn.node.rotation.set((c.front ? 0.06 : 0.1) + sb * (c.chain ? 0.32 : 0.5) * (c.amp || 1) + fl + (c.chain ? 0.1 : 0), Math.sin(ph * 0.7) * 0.05 * (c.amp || 1), 0);
      if (action && c.front === false) cn.node.rotation.x += 0.1;
    }
    // orbs
    if (orbs.length) {
      orbSpeed = lerp(orbSpeed, 1 + A.orb, clamp(dt * 6, 0, 1));
      orbs.forEach((o, i) => { const a = time * 1.4 * orbSpeed + i * TAU / 3, r = 0.5 + A.orb * 0.08; o.position.set(Math.cos(a) * r, 1.15 + Math.sin(time * 2 + i * 2) * 0.1 + i * 0.1, Math.sin(a) * r); o.rotation.y = a; o.visible = !vanishState && deadT < 0; });
    }
    // flashes
    flash = Math.max(0, flash - dt * 6);
    matBody.emissive.copy(flashCol).multiplyScalar(flash);
    matWpn.emissive.copy(flashCol).multiplyScalar(flash * 0.6);
    castGlow = Math.max(0, castGlow - dt * 3);
    const oc = st.buffs && st.buffs.overcharge;
    matWpn.userData.uGlow.value = 0.7 + A0.glow * 0 + (A.glow || 0) * 1.5 + castGlow * 1.5 + (oc ? 2.2 + Math.sin(time * 9) * 0.6 : 0);
    matBody.userData.uGlow.value = 1 + (A.glow || 0) * 0.3 + castGlow * 0.4;
    const hpF = st.maxHp ? st.hp / st.maxHp : 1;
    spikeFlare = Math.max(0, spikeFlare - dt * 2.2);
    matBody.userData.uCrack.value = (armor === 'thorn' ? 0.55 + (1 - hpF) * 3.4 + Math.sin(time * 3) * 0.12 * (1 - hpF + 0.2) : 0) + spikeFlare * 4;
    // phase flicker + after-images
    if (armor === 'phase') {
      flicker = Math.max(0, flicker - dt);
      const base = 0.5 + Math.sin(time * 4) * 0.06 + (Math.sin(time * 23) > 0.93 ? -0.25 : 0);
      matBody.opacity = flicker > 0 ? (Math.sin(time * 70) > 0 ? 0.1 : 0.45) : base;
      matWpn.opacity = 1;
      ghostT -= dt;
      if ((sb > 0.35 || flicker > 0) && ghostT <= 0 && !vanishState) { ghostT = 0.075; snapshotGhost(); }
    }
    for (const g2 of ghosts) if (g2.live) { g2.t += dt; g2.m.opacity = 0.45 * (1 - g2.t / 0.38); if (g2.t >= 0.38) { g2.live = false; if (g2.grp.parent) g2.grp.parent.remove(g2.grp); } }
    // shells
    if (shell) {
      shellScale = lerp(shellScale, shellTarget, clamp(dt * 9, 0, 1));
      shell.visible = shellScale > 0.02 && !vanishState; shell.scale.setScalar(Math.max(0.01, shellScale));
      shellFlash = Math.max(0, shellFlash - dt * 3.2);
      const u = shell.material.uniforms; u.uFlash.value = shellFlash; u.uInteg.value = lerp(0.35, 1.05, shellInteg); u.uHit.value.copy(hitLocal); u.uAlpha.value = 0.85 + Math.sin(time * 3) * 0.1;
      shell.position.y = 0.98 + A.root.y * 0.5;
    }
    domeScale = lerp(domeScale, domeTarget, clamp(dt * 7, 0, 1));
    dome.visible = domeScale > 0.02; dome.scale.setScalar(Math.max(0.01, domeScale) * 0.85);
    domeFlash = Math.max(0, domeFlash - dt * 2);
    { const u = domeMat.uniforms; u.uFlash.value = domeFlash; u.uHit.value.set(0, 1.2, 0.5); u.uAlpha.value = 0.7 + Math.sin(time * 2.5) * 0.12; dome.rotation.y += dt * 0.15; }
    // guard marker
    guard.visible = !!g && deadT < 0; if (guard.visible) { guard.position.set(0, 1.12 + Math.sin(time * 3) * 0.03, 0.62); guard.rotation.y = Math.sin(time * 1.5) * 0.25; }
    // active ring
    ringOn = lerp(ringOn, activeOn && deadT < 0 ? 1 : 0, clamp(dt * 10, 0, 1)); ring.visible = ringOn > 0.02; ring.scale.setScalar(0.85 + ringOn * 0.15 + Math.sin(time * 4) * 0.03); ring.material.opacity = ringOn;
    // smoke at low hp
    if (st.alive && hpF < 0.34 && pl && !vanishState) {
      smokeT -= dt;
      if (smokeT <= 0) { smokeT = 0.12 + hpF * 0.3; const d = pl.reset(); _v.set(((hash3(time * 100 | 0, 1, 1)) - 0.5) * 0.3, 1.2, -0.1); object3D.localToWorld(_v);
        d.x = _v.x; d.y = _v.y; d.z = _v.z; d.vy = 0.9; d.vx = (Math.random() - 0.5) * 0.3; d.vz = (Math.random() - 0.5) * 0.3; d.size = 0.1; d.grow = 2.6; d.life = 1.1; d.attack = 0.2; d.release = 0.5; d.r = d.g = d.b = 0.16; pl.solid();
        if (hpF < 0.18) { const e = pl.reset(); pl.color(S.emissive, 3); e.x = _v.x; e.y = _v.y - 0.2; e.z = _v.z; e.size = 0.05; e.vy = 1.5; e.life = 0.35; pl.glow(); } }
    }
    if (oc && pl && Math.random() < dt * 14) { wpnNodes[0] && wpnNodes[0].localToWorld(_v.set(0, 0.8, 0)); const d = pl.reset(); pl.color('#ff9a3a', 3); d.x = _v.x; d.y = _v.y; d.z = _v.z; d.vy = 1; d.size = 0.05; d.life = 0.4; pl.glow(); }
    // death marker
    if (marker) { markerT += dt; const k = clamp(markerT / 0.5, 0, 1); marker.scale.setScalar(Math.max(0.01, 1 + Math.sin(k * 3) * 0.25 * (1 - k)) * k); }
  }

  // ---- marker (tombstone) built on first death
  function makeMarker() {
    const vp = new VoxPart('marker'); const M = L.M;
    vp.box(-5, 0, -3, 4, 0, 2, M.lo); vp.box(-4, 1, -2, 3, 1, 1, M.main);
    vp.box(-3, 2, -1, 2, 8, 0, M.dark); vp.box(-2, 9, -1, 1, 9, 0, M.dark);
    vp.box(-3, 2, 0, 2, 2, 0, M.trim); vp.box(-1, 5, 1, 0, 7, 1, M.glow); vp.box(-2, 6, 1, 1, 6, 1, M.glow);
    const m = new THREE.Mesh(vp.toGeometry([0, 0, 0]), makeVoxMaterial()); m.castShadow = true; m.frustumCulled = false; m.userData.own = true;
    const g = new THREE.Group(); g.add(m); g.rotation.y = 0.3; return g;
  }
  function setAlive(on) {
    if (on && deadT >= 0) { deadT = -1; body.visible = true; plate.setVisible(true); if (marker) { object3D.remove(marker); marker.children[0].geometry.dispose(); marker.children[0].material.dispose(); marker = null; } }
  }

  // ---- public API ---------------------------------------------------------------------------
  const unit = {
    id, side, cls, armor, name, object3D, stats: { tris: look.tris },
    place(p, lookAt) {
      pos.copy(p); object3D.position.copy(pos); walkJob = null; shoveJob = null;
      if (lookAt) { const dx = lookAt.x - p.x, dz = lookAt.z - p.z; if (dx * dx + dz * dz > 1e-6) { yaw = tgtYaw = Math.atan2(dx, dz); object3D.rotation.y = yaw; } }
      body.visible = deadT < 0; vanishState = 0; vanishDir = 0; plate.setVisible(deadT < 0);
    },
    face(p) { const dx = p.x - pos.x, dz = p.z - pos.z; if (dx * dx + dz * dz > 1e-6) tgtYaw = Math.atan2(dx, dz); },
    walk(points, msPerCell = 240) {
      if (disposed || !points || !points.length) return Promise.resolve();
      if (walkJob) { const r = walkJob.res; walkJob = null; pending.delete(r); r(); }
      return new Promise((res) => {
        pending.add(res);
        walkJob = { pts: [pos.clone(), ...points.map((p) => p.clone())], i: 0, t: 0, ms: msPerCell / 1000, res };
      });
    },
    attack(style = 'melee', targetPos) { if (disposed || deadT >= 0) return Promise.resolve(); return startAction(style === 'ranged' || style === 'deadeye' || style === 'overwatch' || style === 'melee' ? (style === 'melee' ? 'melee' : style) : 'melee', targetPos); },
    cast(ability, targetPos) { if (disposed || deadT >= 0) return Promise.resolve(); return startAction(ability, targetPos); },
    vanish() { if (disposed) return Promise.resolve(); finishAction(); vanishDir = 1; vanishT = 0; return new Promise((res) => { pending.add(res); vanishJob = res; }); },
    appear(p) { if (disposed) return Promise.resolve(); if (p) unit.place(p); body.visible = true; plate.setVisible(true); vanishDir = -1; vanishT = 0; vanishState = 0; flash = 1; flashCol.set('#ffffff'); return new Promise((res) => { pending.add(res); vanishJob = res; }); },
    hurt({ amount = 10, shieldAbsorbed = 0, tags = [], from = null, lethal = false } = {}) {
      if (disposed || deadT >= 0) return;
      hurtT = 0; hurtAmp = clamp(0.5 + (amount || 0) / 35, 0.45, 1.5);
      if (from) {
        _v.copy(from).sub(pos); _v.y = 0; const l = _v.length() || 1; _v.divideScalar(l);
        const cy = Math.cos(yaw), sy = Math.sin(yaw);               // world -> local (rotate by -yaw)
        hurtDir.set(_v.x * cy - _v.z * sy, _v.x * sy + _v.z * cy).normalize();
      } else hurtDir.set(0, 1);
      const has = (t) => tags && tags.includes(t);
      flash = 1; flashCol.set('#ffffff').multiplyScalar(0.5);
      // where the energy lands, in shell-local space
      hitLocal.set(hurtDir.x * 0.55, 1.0 + (Math.random() - 0.5) * 0.4, hurtDir.y * 0.55);
      const chest = unit.chest();
      if (armor === 'bastion' || has('plate')) {
        flashCol.set(S.color).multiplyScalar(1.3); flash = 1; sparkBurst(chest.clone().add(_v2.set(hurtDir.x * 0.3, 0, hurtDir.y * 0.3).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw)), '#ffe08a', 9, 4);
      }
      if (armor === 'aegis') { if (shieldAbsorbed > 0 || has('shield')) { shellFlash = 1; flash = 0.25; } else flash = 0.7; }
      if (armor === 'phase' && (has('glance') || tags.length === 0 || true) && (has('glance') || amount < 14)) { flicker = 0.55; }
      if (armor === 'thorn') {
        spikeFlare = 1; flashCol.set(S.emissive).multiplyScalar(0.9);
        if (from) { const a = unit.chest(), b = from.clone(); b.y = Math.max(b.y, a.y); bolt(a, b, side === 'sol' ? '#ff8a1f' : '#8b5cf6'); }
      }
    },
    shove(toPos) {
      if (disposed || !toPos) return Promise.resolve();
      finishAction(); walkJob = null;
      return new Promise((res) => { pending.add(res); shoveJob = { a: pos.clone(), b: toPos.clone(), t: 0, dur: 0.32, res, lean: 0 }; });
    },
    setStatus(s = {}) {
      const prevShield = st.shield, prevMax = st.maxShield;
      for (const k of ['hp', 'maxHp', 'shield', 'maxShield', 'cooldown']) if (s[k] != null) st[k] = s[k];
      if (s.buffs) st.buffs = { guard: !!s.buffs.guard, bulwark: !!s.buffs.bulwark, overcharge: s.buffs.overcharge || 0 };
      if (s.alive != null) { if (s.alive && deadT >= 0) setAlive(true); st.alive = !!s.alive; }
      plate.set({ hp: st.hp, maxHp: st.maxHp, shield: st.shield, maxShield: st.maxShield, cooldown: st.cooldown, buffs: st.buffs, alive: st.alive });
      if (shell) {
        const had = prevShield > 0 && prevMax > 0, has = st.shield > 0 && st.maxShield > 0;
        shellInteg = st.maxShield ? clamp(st.shield / st.maxShield, 0, 1) : 0;
        if (had && !has) { shellTarget = 0; shellScale = 1.35; shellFlash = 1; hitLocal.set(0, 1, 0.5); const chest = unit.chest(); sparkBurst(chest, side === 'sol' ? '#ffd27a' : '#5eeaff', 26, 6, 4); }
        else if (!had && has) { shellTarget = 1; shellScale = 0.6; shellFlash = 1; }
        else shellTarget = has ? 1 : 0;
      }
      const bw = !!(st.buffs && st.buffs.bulwark);
      if (bw && domeTarget === 0) domeFlash = 1;
      domeTarget = bw && st.alive ? 1 : 0;
    },
    async die() {
      if (disposed || deadT >= 0) return;
      finishAction(); walkJob = null; shoveJob = null; deadT = 0; st.alive = false;
      shatter(); body.visible = false; plate.setVisible(false); shellTarget = 0; domeTarget = 0; if (shell) shell.visible = false; dome.visible = false; guard.visible = false;
      marker = makeMarker(); markerT = 0; object3D.add(marker);
      await promiseAt(0.35);
    },
    setActive(on) { activeOn = !!on; ring.material.color.set(S.color).multiplyScalar(2.4); },
    setNameplateVisible(v) { plate.setVisible(!!v && deadT < 0); },
    muzzle() {
      object3D.updateMatrixWorld(true);
      const w = L.parts.find((p) => p.name === 'wpnR');
      if (w && w.muzzle && nodes.wpnR) return nodes.wpnR.localToWorld(new THREE.Vector3(w.muzzle[0] * VS, w.muzzle[1] * VS, w.muzzle[2] * VS));
      return unit.chest().add(new THREE.Vector3(0, 0, 0.5).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw));
    },
    chest() { object3D.updateMatrixWorld(true); return nodes.torso.localToWorld(new THREE.Vector3(0, D.tTop - D.t0 > 0 ? (D.tTop - D.t0) * 0.5 * VS : 0.5, 0)); },
    head() { object3D.updateMatrixWorld(true); return nodes.head.localToWorld(new THREE.Vector3(0, 4 * VS, 0)); },
    /** showcase helper: play any clip by name. */
    play(nm, towards) {
      const map = { melee: 'melee', ranged: 'ranged', ability: CLASSES[cls].ability.id, hurt: 'hurt', guard: 'guard', shove: 'shove', die: 'die', victory: 'victory' };
      const k = map[nm] || nm;
      if (k === 'hurt') return unit.hurt({ amount: 20, shieldAbsorbed: ARM.shield ? 10 : 0, tags: [], from: towards });
      if (k === 'guard') { st.buffs.guard = !st.buffs.guard; return; }
      if (k === 'shove') return unit.shove(pos.clone().addScaledVector(_v.copy(pos).sub(towards || pos).setY(0).normalize(), 2));
      if (k === 'die') return unit.die();
      if (k === 'victory') return;
      if (k === 'melee' || k === 'ranged' || k === 'deadeye' || k === 'overwatch') return unit.attack(k === 'melee' && !isMelee ? 'ranged' : k, towards);
      return unit.cast(k, towards);
    },
    update,
    dispose() {
      if (disposed) return; disposed = true; resolveAll(); timers.length = 0;
      if (object3D.parent) object3D.parent.remove(object3D);
      matBody.dispose(); matWpn.dispose(); plate.dispose(); glowMat.dispose(); domeMat.dispose(); if (shell) shell.material.dispose();
      ring.geometry.dispose(); ring.material.dispose();
      for (const g2 of ghosts) { if (g2.grp.parent) g2.grp.parent.remove(g2.grp); g2.m.dispose(); }
      for (const o of orbs) { o.material.dispose(); }
      if (orbs[0]) orbs[0].geometry.dispose();
      if (marker) { marker.children[0].geometry.dispose(); marker.children[0].material.dispose(); }
      if (pool && fxScene) releasePool(fxScene); pool = null;
    },
  };
  let vanishJob = null;
  unit.update = update;
  return unit;
}
