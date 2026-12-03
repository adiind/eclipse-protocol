// Shared cube-particle pool. Every particle in the game is a cube; this file draws all of them with
// TWO instanced meshes per scene (2 draw calls, no per-frame garbage):
//   glow  — unlit HDR colour (values above 1 bloom). Sparks, tracers, rings, flashes, beams.
//   solid — lit, matte. Debris, smoke, dust.
// Particles never fade with alpha: they shrink to nothing (voxel style), so both meshes stay opaque.
//
//   const pool = acquirePool(scene);          // ref-counted, one pool per scene root
//   const d = pool.reset();                   // reusable spawn descriptor, back to defaults
//   d.x = 1; d.y = 2; d.z = 3; d.vy = 4; d.size = 0.12; d.life = 0.5; d.r = 4; d.g = 2; d.b = 0.5;
//   pool.glow();                              // spawn one glow cube from the descriptor (descriptor is kept, tweak + spawn again)
//   pool.solid();                             // spawn one lit cube
//   pool.tick(dt, t);                         // once per frame; safe to call from several owners (same t = no-op)
//   releasePool(scene);
import * as THREE from 'three';

const STRIDE = 34;
// field offsets inside one particle record
const PX = 0, PY = 1, PZ = 2, VX = 3, VY = 4, VZ = 5, SX = 6, SY = 7, SZ = 8,
  QX = 9, QY = 10, QZ = 11, QW = 12, AX = 13, AY = 14, AZ = 15, ANG = 16, SPIN = 17,
  AGE = 18, LIFE = 19, GRAV = 20, DRAG = 21, FLOOR = 22, BOUNCE = 23,
  R0 = 24, G0 = 25, B0 = 26, R1 = 27, G1 = 28, B1 = 29, ATK = 30, REL = 31, GROW = 32, OVER = 33;

class Layer {
  constructor(cap, material) {
    this.cap = cap; this.n = 0;
    this.data = new Float32Array(cap * STRIDE);
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false; this.mesh.receiveShadow = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.name = 'fx-cubes';
  }
  spawn(d) {
    let i = this.n;
    if (i >= this.cap) i = (Math.random() * this.cap) | 0; else this.n++;   // full: overwrite a random one
    const a = this.data, o = i * STRIDE;
    a[o + PX] = d.x; a[o + PY] = d.y; a[o + PZ] = d.z;
    a[o + VX] = d.vx; a[o + VY] = d.vy; a[o + VZ] = d.vz;
    a[o + SX] = d.sx || d.size; a[o + SY] = d.sy || d.size; a[o + SZ] = d.sz || d.size;
    a[o + QX] = d.qx; a[o + QY] = d.qy; a[o + QZ] = d.qz; a[o + QW] = d.qw;
    let ax = d.ax, ay = d.ay, az = d.az;
    if (d.spin !== 0 && ax === 0 && ay === 0 && az === 0) {            // random tumble axis
      ax = Math.random() - 0.5; ay = Math.random() - 0.5; az = Math.random() - 0.5;
      const l = Math.hypot(ax, ay, az) || 1; ax /= l; ay /= l; az /= l;
    }
    a[o + AX] = ax; a[o + AY] = ay; a[o + AZ] = az; a[o + ANG] = d.angle; a[o + SPIN] = d.spin;
    a[o + AGE] = -d.delay; a[o + LIFE] = Math.max(0.001, d.life);
    a[o + GRAV] = d.gravity; a[o + DRAG] = d.drag; a[o + FLOOR] = d.floor; a[o + BOUNCE] = d.bounce;
    a[o + R0] = d.r; a[o + G0] = d.g; a[o + B0] = d.b;
    a[o + R1] = d.r2 < 0 ? d.r : d.r2; a[o + G1] = d.g2 < 0 ? d.g : d.g2; a[o + B1] = d.b2 < 0 ? d.b : d.b2;
    a[o + ATK] = d.attack; a[o + REL] = d.release; a[o + GROW] = d.grow; a[o + OVER] = d.overshoot;
  }
  update(dt) {
    const a = this.data, m = this.mesh.instanceMatrix.array, c = this.mesh.instanceColor.array;
    let n = this.n;
    for (let i = 0; i < n; i++) {
      let o = i * STRIDE;
      let age = a[o + AGE] + dt;
      if (age >= a[o + LIFE]) {                 // dead: move the last one into this slot and redo it
        n--;
        if (i < n) { a.copyWithin(o, n * STRIDE, n * STRIDE + STRIDE); i--; }
        continue;
      }
      a[o + AGE] = age;
      const mo = i * 16, co = i * 3;
      if (age < 0) {                            // still waiting for its delay: draw nothing
        m[mo] = m[mo + 5] = m[mo + 10] = 0; m[mo + 12] = a[o + PX]; m[mo + 13] = a[o + PY]; m[mo + 14] = a[o + PZ]; m[mo + 15] = 1;
        m[mo + 1] = m[mo + 2] = m[mo + 3] = m[mo + 4] = m[mo + 6] = m[mo + 7] = m[mo + 8] = m[mo + 9] = m[mo + 11] = 0;
        continue;
      }
      const u = age / a[o + LIFE];
      // motion
      const drag = a[o + DRAG];
      if (drag > 0) { const k = Math.exp(-drag * dt); a[o + VX] *= k; a[o + VY] *= k; a[o + VZ] *= k; }
      a[o + VY] -= a[o + GRAV] * dt;
      a[o + PX] += a[o + VX] * dt; a[o + PY] += a[o + VY] * dt; a[o + PZ] += a[o + VZ] * dt;
      // size envelope: attack (with optional overshoot) then release, times a linear grow
      const atk = a[o + ATK], rel = a[o + REL];
      let env = 1;
      if (atk > 0 && u < atk) {
        const k = u / atk; const ov = a[o + OVER];
        env = ov > 0 ? (1 + ov) * k * (2 - k) - ov * k * k * k : k * (2 - k);
      }
      if (rel > 0 && u > 1 - rel) { const k = (1 - u) / rel; env *= k * (2 - k) * 0.85 + k * 0.15; }
      env *= 1 + (a[o + GROW] - 1) * u;
      const sx = a[o + SX] * env, sy = a[o + SY] * env, sz = a[o + SZ] * env;
      const fl = a[o + FLOOR];
      if (fl > -1e8 && a[o + PY] - sy * 0.5 < fl) {
        a[o + PY] = fl + sy * 0.5;
        if (a[o + VY] < 0) {
          a[o + VY] = -a[o + VY] * a[o + BOUNCE]; a[o + VX] *= 0.62; a[o + VZ] *= 0.62; a[o + SPIN] *= 0.5;
          if (a[o + VY] < 0.6) { a[o + VY] = 0; a[o + SPIN] = 0; }
        }
      }
      // rotation = base quaternion * spin about the particle's own axis
      let qx = a[o + QX], qy = a[o + QY], qz = a[o + QZ], qw = a[o + QW];
      const spin = a[o + SPIN];
      if (spin !== 0 || a[o + ANG] !== 0) {
        const ang = (a[o + ANG] += spin * dt), h = ang * 0.5, s = Math.sin(h), cw = Math.cos(h);
        const bx = a[o + AX] * s, by = a[o + AY] * s, bz = a[o + AZ] * s;
        const nx = qw * bx + qx * cw + qy * bz - qz * by;
        const ny = qw * by - qx * bz + qy * cw + qz * bx;
        const nz = qw * bz + qx * by - qy * bx + qz * cw;
        const nw = qw * cw - qx * bx - qy * by - qz * bz;
        qx = nx; qy = ny; qz = nz; qw = nw;
      }
      const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
      const xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2, wx = qw * x2, wy = qw * y2, wz = qw * z2;
      m[mo] = (1 - (yy + zz)) * sx; m[mo + 1] = (xy + wz) * sx; m[mo + 2] = (xz - wy) * sx; m[mo + 3] = 0;
      m[mo + 4] = (xy - wz) * sy; m[mo + 5] = (1 - (xx + zz)) * sy; m[mo + 6] = (yz + wx) * sy; m[mo + 7] = 0;
      m[mo + 8] = (xz + wy) * sz; m[mo + 9] = (yz - wx) * sz; m[mo + 10] = (1 - (xx + yy)) * sz; m[mo + 11] = 0;
      m[mo + 12] = a[o + PX]; m[mo + 13] = a[o + PY]; m[mo + 14] = a[o + PZ]; m[mo + 15] = 1;
      c[co] = a[o + R0] + (a[o + R1] - a[o + R0]) * u;
      c[co + 1] = a[o + G0] + (a[o + G1] - a[o + G0]) * u;
      c[co + 2] = a[o + B0] + (a[o + B1] - a[o + B0]) * u;
    }
    this.n = n;
    this.mesh.count = n;
    if (n > 0 || this._dirty) {
      this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true;
    }
    this._dirty = n > 0;
  }
  dispose() {
    this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh.dispose();
    if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
  }
}

const DEFAULTS = {
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
  size: 0.1, sx: 0, sy: 0, sz: 0,           // sx/sy/sz = 0 -> use size (cube). Set them for bars / plates / beams.
  qx: 0, qy: 0, qz: 0, qw: 1,               // base orientation; see aim()
  ax: 0, ay: 0, az: 0, angle: 0, spin: 0,   // spin (rad/s) about axis (0,0,0 = random tumble axis)
  delay: 0, life: 0.5,                      // seconds. During `delay` the cube is invisible and frozen.
  gravity: 0, drag: 0,                      // gravity in units/s^2 (positive pulls down), drag = exponential damping per second
  floor: -1e9, bounce: 0.35,                // floor = world Y to bounce on (default none)
  r: 1, g: 1, b: 1, r2: -1, g2: -1, b2: -1, // linear colour (HDR allowed) at birth -> at death (r2 < 0 = same as start)
  attack: 0, release: 1, overshoot: 0,      // size envelope as fractions of life: grow in over `attack` (overshoot 0.3 = pops 30% past), shrink out over `release`
  grow: 1,                                  // extra size multiplier reached at end of life (smoke: 2.5)
};

const _c = new THREE.Color();
const _q = new THREE.Quaternion(), _va = new THREE.Vector3(), _vb = new THREE.Vector3(0, 0, 1);

export class CubePool {
  constructor(root, { glowCap = 4096, solidCap = 2048 } = {}) {
    this.root = root;
    this.glowLayer = new Layer(glowCap, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: true, fog: true }));
    this.solidLayer = new Layer(solidCap, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 }));
    this.solidLayer.mesh.receiveShadow = true;
    root.add(this.glowLayer.mesh, this.solidLayer.mesh);
    /** Reusable spawn descriptor (see DEFAULTS above for every field). */
    this.d = { ...DEFAULTS };
    this.frozen = 0;        // seconds of hit-stop left
    this.lastT = NaN;
    this.refs = 0;
    this.disposed = false;
  }
  /** Reset the descriptor to defaults and return it. */
  reset() { return Object.assign(this.d, DEFAULTS); }
  /** Set start colour from a hex / css colour, multiplied by `gain` (HDR). Optional end colour. */
  color(hex, gain = 1, hex2 = null, gain2 = 1) {
    const d = this.d;
    _c.set(hex); d.r = _c.r * gain; d.g = _c.g * gain; d.b = _c.b * gain;
    if (hex2 != null) { _c.set(hex2); d.r2 = _c.r * gain2; d.g2 = _c.g * gain2; d.b2 = _c.b * gain2; } else { d.r2 = d.g2 = d.b2 = -1; }
    return d;
  }
  /** Point the cube's local +Z along (dx,dy,dz): use with sz for streaks and beams. */
  aim(dx, dy, dz) {
    const l = Math.hypot(dx, dy, dz);
    if (l < 1e-6) { this.d.qx = this.d.qy = this.d.qz = 0; this.d.qw = 1; return this.d; }
    _q.setFromUnitVectors(_vb, _va.set(dx / l, dy / l, dz / l));
    this.d.qx = _q.x; this.d.qy = _q.y; this.d.qz = _q.z; this.d.qw = _q.w;
    return this.d;
  }
  glow() { if (!this.disposed) this.glowLayer.spawn(this.d); }
  solid() { if (!this.disposed) this.solidLayer.spawn(this.d); }
  /** Freeze every particle for `ms` (hit-stop). */
  hitStop(ms = 50) { this.frozen = Math.max(this.frozen, ms / 1000); }
  /** Advance. Idempotent per frame: several owners may call it with the same `t`. */
  tick(dt, t) {
    if (this.disposed) return;
    if (t !== undefined) { if (t === this.lastT) return; this.lastT = t; }
    if (!(dt > 0)) dt = 0;
    if (dt > 0.1) dt = 0.1;
    if (this.frozen > 0) { this.frozen -= dt; return; }
    this.glowLayer.update(dt); this.solidLayer.update(dt);
  }
  get live() { return this.glowLayer.n + this.solidLayer.n; }
  clear() { this.glowLayer.n = 0; this.solidLayer.n = 0; this.glowLayer.mesh.count = 0; this.solidLayer.mesh.count = 0; }
  dispose() { if (this.disposed) return; this.disposed = true; this.glowLayer.dispose(); this.solidLayer.dispose(); }
}

const POOLS = new WeakMap();

/** One shared pool per scene root. Call releasePool(root) when done. */
export function acquirePool(root) {
  let p = POOLS.get(root);
  if (!p || p.disposed) { p = new CubePool(root); POOLS.set(root, p); }
  p.refs++;
  return p;
}
export function releasePool(root) {
  const p = POOLS.get(root);
  if (!p) return;
  if (--p.refs <= 0) { p.dispose(); POOLS.delete(root); }
}
