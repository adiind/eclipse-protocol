// Voxel model builder: sparse voxel set -> ONE merged BufferGeometry per rigid part.
// Hidden faces are culled, every visible face vertex carries baked ambient occlusion,
// every voxel has its own colour with a little noise, and an optional emissive amount (aEmit).
import * as THREE from 'three';

export const VS = 0.0625;   // world units per voxel

export function hash3(x, y, z, s = 0) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 2147483647) + Math.imul(s | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
const K = (x, y, z) => (x + 512) + (y + 512) * 1024 + (z + 512) * 1048576;

/** Material descriptor for a run of voxels. e = emissive multiplier (HDR), n = noise, edge = bevel highlight. */
export function mat(hex, o = {}) {
  const c = new THREE.Color(hex);
  return { r: c.r, g: c.g, b: c.b, e: o.e || 0, n: o.n ?? 0.06, edge: o.edge ?? 0.09, seam: o.seam ?? 0 };
}

const AO = [0.5, 0.68, 0.85, 1.0];

export class VoxPart {
  constructor(name = 'part') { this.name = name; this.map = new Map(); }
  get size() { return this.map.size; }
  has(x, y, z) { return this.map.has(K(x, y, z)); }
  set(x, y, z, m, f = 1) {
    this.map.set(K(x, y, z), { x, y, z, r: Math.min(m.r * f, 4), g: Math.min(m.g * f, 4), b: Math.min(m.b * f, 4), e: m.e });
    return this;
  }
  del(x, y, z) { this.map.delete(K(x, y, z)); return this; }
  /** Inclusive box. opts.grad = [fromFactor, toFactor] darkens along Y; opts.hole = fn(x,y,z)->bool skips voxels. */
  box(x0, y0, z0, x1, y1, z1, m, o = {}) {
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    if (z0 > z1) [z0, z1] = [z1, z0];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      if (o.hole && o.hole(x, y, z)) continue;
      let edges = 0;
      if (x === x0 || x === x1) edges++;
      if (y === y0 || y === y1) edges++;
      if (z === z0 || z === z1) edges++;
      let f = 1 + (hash3(x, y, z, 7) - 0.5) * 2 * m.n;
      if (edges >= 2 && m.edge) f += m.edge;
      if (m.seam && ((y - y0) % m.seam === m.seam - 1)) f -= 0.16;
      if (o.grad) f *= o.grad[0] + (o.grad[1] - o.grad[0]) * ((y - y0) / Math.max(1, y1 - y0));
      this.set(x, y, z, m, f);
    }
    return this;
  }
  /** Fill voxels where fn(x,y,z) is true inside the bounds. */
  shape(x0, y0, z0, x1, y1, z1, fn, m) {
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      if (!fn(x, y, z)) continue;
      this.set(x, y, z, m, 1 + (hash3(x, y, z, 7) - 0.5) * 2 * m.n);
    }
    return this;
  }
  /** Tint voxels already present inside a box (e.g. paint an emblem). */
  paint(x0, y0, z0, x1, y1, z1, m, fn) {
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let z = Math.min(z0, z1); z <= Math.max(z0, z1); z++) {
      if (!this.has(x, y, z) || (fn && !fn(x, y, z))) continue;
      this.set(x, y, z, m, 1 + (hash3(x, y, z, 9) - 0.5) * 2 * m.n);
    }
    return this;
  }
  /** Copy with x -> -1-x. */
  mirrored(name) {
    const p = new VoxPart(name || this.name);
    for (const v of this.map.values()) p.map.set(K(-1 - v.x, v.y, v.z), { ...v, x: -1 - v.x });
    return p;
  }
  /** Add every voxel of another part (offset in voxels). */
  merge(o, dx = 0, dy = 0, dz = 0) {
    for (const v of o.map.values()) this.map.set(K(v.x + dx, v.y + dy, v.z + dz), { ...v, x: v.x + dx, y: v.y + dy, z: v.z + dz });
    return this;
  }
  voxels() { return [...this.map.values()]; }

  /** Build geometry with the pivot (in voxel coords) at the origin. */
  toGeometry(pivot = [0, 0, 0]) {
    const pos = [], nor = [], col = [], emi = [], idx = [];
    const has = (x, y, z) => this.map.has(K(x, y, z));
    const P = [0, 0, 0], T = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const v of this.map.values()) {
      const c = [v.x, v.y, v.z];
      for (let a = 0; a < 3; a++) for (let s = -1; s <= 1; s += 2) {
        const n = [c[0], c[1], c[2]]; n[a] += s;
        if (has(n[0], n[1], n[2])) continue;
        const b = (a + 1) % 3, d = (a + 2) % 3;
        const order = s > 0 ? [0, 1, 2, 3] : [3, 2, 1, 0];
        const base = pos.length / 3, ao = [];
        for (const oi of order) {
          const [sb, sd] = T[oi];
          const p = [0, 0, 0];
          p[a] = c[a] + (s > 0 ? 1 : 0); p[b] = c[b] + (sb > 0 ? 1 : 0); p[d] = c[d] + (sd > 0 ? 1 : 0);
          const q1 = [n[0], n[1], n[2]]; q1[b] += sb;
          const q2 = [n[0], n[1], n[2]]; q2[d] += sd;
          const q3 = [n[0], n[1], n[2]]; q3[b] += sb; q3[d] += sd;
          const s1 = has(q1[0], q1[1], q1[2]), s2 = has(q2[0], q2[1], q2[2]), s3 = has(q3[0], q3[1], q3[2]);
          const lvl = s1 && s2 ? 0 : 3 - (s1 + s2 + s3);
          ao.push(lvl);
          pos.push((p[0] - pivot[0]) * VS, (p[1] - pivot[1]) * VS, (p[2] - pivot[2]) * VS);
          nor.push(a === 0 ? s : 0, a === 1 ? s : 0, a === 2 ? s : 0);
          const f = v.e > 0 ? 0.9 + lvl * 0.033 : AO[lvl];
          col.push(v.r * f, v.g * f, v.b * f); emi.push(v.e);
        }
        if (ao[0] + ao[2] > ao[1] + ao[3]) idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        else idx.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aEmit', new THREE.Float32BufferAttribute(emi, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    g.userData.tris = idx.length / 3;
    return g;
  }
}

/** Lit voxel material with baked vertex colour + per-vertex emission (aEmit > 0 glow, < 0 "crack" channel). */
export function makeVoxMaterial(opts = {}) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: opts.roughness ?? 0.62, metalness: opts.metalness ?? 0.14,
    transparent: !!opts.transparent, opacity: opts.opacity ?? 1,
    emissive: new THREE.Color(0, 0, 0),
  });
  const uGlow = { value: 1 }, uCrack = { value: 0 };
  m.userData.uGlow = uGlow; m.userData.uCrack = uCrack;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = uGlow; sh.uniforms.uCrack = uCrack;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aEmit;\nvarying float vEmit;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEmit = aEmit;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vEmit;\nuniform float uGlow;\nuniform float uCrack;')
      .replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * (vEmit >= 0.0 ? vEmit * uGlow : -vEmit * uCrack);');
  };
  m.customProgramCacheKey = () => 'voxunit-v1';
  return m;
}
