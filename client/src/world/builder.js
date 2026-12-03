// Static geometry batcher: collect cartoon primitives (box / cylinder / cone) with baked colours, merge into
// one solid mesh and one emissive mesh. Keeps draw calls tiny.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PRIM = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
  cyl6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
  cone: new THREE.ConeGeometry(0.5, 1, 6),
  cone4: new THREE.ConeGeometry(0.5, 1, 4),
};
for (const g of Object.values(PRIM)) g.deleteAttribute('uv');
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();

export class SB {
  constructor() { this.solid = []; this.glow = []; }
  /** generic: kind, centre, size (w,h,d / diameter,h,diameter), colour, opts { glow:k, rx, ry, rz, v: shade jitter } */
  add(kind, x, y, z, w, h, d, color, o = {}) {
    const g = PRIM[kind].clone();
    _e.set(o.rx || 0, o.ry || 0, o.rz || 0);
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(w, h, d));
    if (o.m) _m.premultiply(o.m);
    g.applyMatrix4(_m);
    _c.set(color);
    let k = o.glow || 1;
    if (!o.glow && o.v) k *= 1 + (Math.sin(x * 12.9 + z * 78.2 + y * 3.1) * 0.5) * o.v;
    const n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = _c.r * k; col[i * 3 + 1] = _c.g * k; col[i * 3 + 2] = _c.b * k; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    (o.glow ? this.glow : this.solid).push(g);
  }
  box(x, y, z, w, h, d, c, o) { this.add('box', x, y, z, w, h, d, c, o); }
  /** box given by min corner y0..y1 */
  slab(x, z, y0, y1, w, d, c, o) { this.add('box', x, (y0 + y1) / 2, z, w, y1 - y0, d, c, o); }
  cyl(x, y, z, r, h, c, o) { this.add('cyl', x, y, z, r * 2, h, r * 2, c, o); }
  cone(x, y, z, r, h, c, o) { this.add('cone', x, y, z, r * 2, h, r * 2, c, o); }
  pyr(x, y, z, r, h, c, o) { this.add('cone4', x, y, z, r * 2, h, r * 2, c, { ry: Math.PI / 4, ...o }); }
  /** merge into meshes. mats = { solid, glow } */
  build(mats, { cast = true, receive = true } = {}) {
    const grp = new THREE.Group();
    if (this.solid.length) { const m = new THREE.Mesh(mergeGeometries(this.solid), mats.solid); m.castShadow = cast; m.receiveShadow = receive; grp.add(m); grp.userData.solid = m; }
    if (this.glow.length) { const m = new THREE.Mesh(mergeGeometries(this.glow), mats.glow); grp.add(m); grp.userData.glow = m; }
    for (const g of [...this.solid, ...this.glow]) g.dispose();
    return grp;
  }
}
