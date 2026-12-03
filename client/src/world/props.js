// Cartoon voxel-ish props. Each returns a Prop: { id, type, object3D, pos, top(), setState(), pulse(), update(dt,t) }.
import * as THREE from 'three';
import { SB } from './builder.js';

const solidMat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, flatShading: false });
const glowMat = () => new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
const SOL = '#ffb23e', UMB = '#3ee6ff', GREY = '#9aa0b4';
const lerpC = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t);
const box = (w, h, d, c, k = 1) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k) })); return m; };

export function createProp(obj, T, pos, ctx = {}) {
  const g = new THREE.Group(); g.position.copy(pos);
  const P = { id: obj.id, type: obj.type, object3D: g, pos: pos.clone(), state: {}, flash: 0, t0: Math.random() * 6, _top: 1.6, top() { return new THREE.Vector3(pos.x, pos.y + this._top, pos.z); }, setState() {}, pulse() {}, update() {} };
  const build = { shrine, core, barrel, turret, portal, barricade, relic }[obj.type];
  if (build) build(P, g, T, obj, ctx);
  return P;
}
// decay helper
const decay = (P, dt) => { P.flash = Math.max(0, P.flash - dt * 2.2); };

function shrine(P, g, T) {
  const sb = new SB();
  sb.slab(0, 0, 0, 0.3, 1.7, 1.7, '#e9dcc4'); sb.slab(0, 0, 0.3, 0.55, 1.35, 1.35, '#f4e9d4');
  for (const [x, z] of [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]]) { sb.slab(x, z, 0.55, 2.0, 0.24, 0.24, '#fbf3e2'); sb.slab(x, z, 2.0, 2.12, 0.34, 0.34, '#e0cfae'); }
  sb.slab(0, 0, 2.12, 2.36, 1.75, 1.75, '#e9a36a'); sb.slab(0, 0, 2.36, 2.52, 1.2, 1.2, '#f7c88a');
  const runes = new SB(); for (const s of [-1, 1]) { runes.box(0, 0.4, s * 0.69, 0.9, 0.06, 0.04, '#7dffb0', { glow: 2 }); runes.box(s * 0.69, 0.4, 0, 0.04, 0.06, 0.9, '#7dffb0', { glow: 2 }); }
  const s = sb.build({ solid: solidMat(), glow: glowMat() }); const r = runes.build({ solid: solidMat(), glow: glowMat() });
  g.add(s, r);
  const heart = new THREE.Group(); const hm = new THREE.MeshBasicMaterial({ color: 0xffffff }); heart.add(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), hm), new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), hm).rotateY(Math.PI / 4).rotateX(Math.PI / 4));
  heart.children[1].scale.setScalar(0.8); heart.position.y = 1.2; g.add(heart);
  const halo = box(1.9, 0.05, 1.9, '#7dffb0', 2); halo.material.transparent = true; halo.material.opacity = 0; halo.position.y = 0.1; g.add(halo);
  P._top = 1.8; let ready = true;
  P.setState = (st) => { P.state = { ...P.state, ...st }; if (st.ready !== undefined) ready = !!st.ready; };
  P.pulse = (k) => { if (k === 'use') P.flash = 1; };
  P.update = (dt, t) => {
    decay(P, dt); const f = P.flash;
    heart.rotation.y = t * 1.2 + P.t0; heart.position.y = 1.25 + Math.sin(t * 2 + P.t0) * 0.08 + f * 0.3;
    const c = ready ? lerpC('#7dffb0', '#ffffff', f) : new THREE.Color('#444a55');
    hm.color.copy(c).multiplyScalar(ready ? 1.6 + f * 2 : 0.5); heart.scale.setScalar(ready ? 1 + f * 0.5 : 0.7);
    r.userData.glow.material.color.setScalar(ready ? 0.9 + Math.sin(t * 3) * 0.15 + f : 0.12);
    halo.material.opacity = f * 0.6; halo.scale.setScalar(1 + (1 - f) * 0.6);
  };
}

function core(P, g, T) {
  const sb = new SB(); sb.cyl(0, 0.2, 0, 0.8, 0.4, '#5a6078'); sb.cyl(0, 0.5, 0, 0.55, 0.2, '#8a92b0');
  for (const a of [0, 1.57, 3.14, 4.71]) sb.box(Math.cos(a) * 0.7, 0.55, Math.sin(a) * 0.7, 0.14, 0.3, 0.14, '#2a2f44');
  g.add(sb.build({ solid: solidMat(), glow: glowMat() }));
  const cube = new THREE.Group(); const m = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const inner = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), m); const frame = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.78, 0.78), new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true }));
  cube.add(inner, frame); g.add(cube);
  const orb = []; for (let i = 0; i < 3; i++) { const o = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), m); g.add(o); orb.push(o); }
  P._top = 1.8; let ready = true;
  P.setState = (st) => { P.state = { ...P.state, ...st }; if (st.ready !== undefined) ready = !!st.ready; };
  P.pulse = (k) => { if (k === 'use') P.flash = 1; };
  P.update = (dt, t) => {
    decay(P, dt); const f = P.flash;
    cube.position.y = 1.3 + Math.sin(t * 1.8 + P.t0) * 0.12 + f * 0.3; cube.rotation.set(t * 0.8, t * 1.1, 0);
    const c = ready ? lerpC('#d8ff3e', '#ffffff', f) : new THREE.Color('#3a3e4c');
    m.color.copy(c).multiplyScalar(ready ? 1.8 + f * 2 : 0.6); frame.material.color.copy(ready ? new THREE.Color('#fff7a0').multiplyScalar(1.4) : new THREE.Color('#222'));
    orb.forEach((o, i) => { const a = t * (ready ? 2.2 : 0.4) + i * 2.09; o.position.set(Math.cos(a) * 0.7, cube.position.y + Math.sin(a * 1.3) * 0.2, Math.sin(a) * 0.7); o.visible = ready; });
  };
}

function barrel(P, g, T) {
  const sb = new SB(); sb.cyl(0, 0.62, 0, 0.5, 1.24, '#e8553a'); for (const y of [0.25, 0.62, 1.0]) sb.cyl(0, y, 0, 0.53, 0.1, '#3a2a2a');
  sb.cyl(0, 1.27, 0, 0.35, 0.1, '#5a4a4a'); sb.box(0, 0.65, 0.5, 0.3, 0.3, 0.05, '#ffe45a'); sb.box(0, 0.65, -0.5, 0.3, 0.3, 0.05, '#ffe45a');
  const gl = new SB(); gl.box(0, 1.36, 0, 0.3, 0.1, 0.3, '#ff8a2a', { glow: 2.2 });
  const body = new THREE.Group(); body.add(sb.build({ solid: solidMat(), glow: glowMat() }), gl.build({ solid: solidMat(), glow: glowMat() })); g.add(body);
  const scorch = new SB(); scorch.box(0, 0.02, 0, 1.6, 0.03, 1.6, '#1a1214'); scorch.box(0.4, 0.04, 0.2, 0.9, 0.03, 0.9, '#2a1a1a'); for (let i = 0; i < 6; i++) scorch.box(Math.cos(i * 1.1) * 0.8, 0.08, Math.sin(i * 1.1) * 0.8, 0.18, 0.15, 0.18, '#3a2a2a', { ry: i });
  const sc = scorch.build({ solid: solidMat(), glow: glowMat() }); sc.visible = false; g.add(sc);
  P._top = 1.4; let boom = 0;
  P.setState = (st) => { P.state = { ...P.state, ...st }; if (st.destroyed) { body.visible = false; sc.visible = true; } else if (st.destroyed === false) { body.visible = true; sc.visible = false; } };
  P.pulse = (k) => { if (k === 'hit') P.flash = 1; if (k === 'explode') { body.visible = false; sc.visible = true; P.state.destroyed = true; } };
  P.update = (dt, t) => { decay(P, dt); body.rotation.z = Math.sin(t * 9) * 0.05 * P.flash; body.position.y = Math.abs(Math.sin(t * 2 + P.t0)) * 0.015; };
}

function turret(P, g, T) {
  const sb = new SB(); sb.slab(0, 0, 0, 0.35, 1.5, 1.5, '#5a6078'); sb.cyl(0, 0.55, 0, 0.5, 0.4, '#7a8298'); sb.cyl(0, 0.85, 0, 0.3, 0.3, '#3a3f54');
  g.add(sb.build({ solid: solidMat(), glow: glowMat() }));
  const head = new THREE.Group(); head.position.y = 1.25; g.add(head);
  const bodyMat = new THREE.MeshStandardMaterial({ color: GREY, roughness: 0.6 });
  const hb = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.9), bodyMat); hb.castShadow = true; head.add(hb);
  const trim = new THREE.MeshBasicMaterial({ color: new THREE.Color(GREY).multiplyScalar(0.8) });
  const tr = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.1, 0.96), trim); tr.position.y = 0.18; head.add(tr);
  const gun = new THREE.Group(); head.add(gun); const gm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 1.1), new THREE.MeshStandardMaterial({ color: '#2a2f40', roughness: 0.5 })); gm.position.z = 0.8; gm.castShadow = true; gun.add(gm);
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.1), trim); lens.position.set(0, 0.05, 0.47); head.add(lens);
  const flashM = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff2a0').multiplyScalar(3) })); flashM.position.z = 1.5; flashM.visible = false; gun.add(flashM);
  const wreck = new SB(); for (let i = 0; i < 7; i++) wreck.box(Math.cos(i * 0.9) * 0.5, 0.2 + (i % 3) * 0.1, Math.sin(i * 0.9) * 0.5, 0.5, 0.3, 0.4, i % 2 ? '#2a2c38' : '#444858', { ry: i, rz: 0.3 * (i % 3 - 1) });
  const wk = wreck.build({ solid: solidMat(), glow: glowMat() }); wk.visible = false; g.add(wk); const smoke = box(0.3, 0.3, 0.3, '#555', 1); smoke.visible = false; g.add(smoke);
  let owner = null, destroyed = false, yaw = 0, targetYaw = 0, recoil = 0, scan = true;
  const colour = () => (owner === 'sol' ? SOL : owner === 'umb' ? UMB : GREY);
  P._top = 1.7; P.muzzle = () => { const v = new THREE.Vector3(0, 0, 1.6); gun.localToWorld(v); return v; };
  P.aimAt = (p) => { targetYaw = Math.atan2(p.x - P.pos.x, p.z - P.pos.z); scan = false; };
  P.setState = (st) => {
    P.state = { ...P.state, ...st };
    if (st.owner !== undefined) owner = st.owner; if (st.destroyed !== undefined) destroyed = !!st.destroyed;
    const c = colour(); bodyMat.color.set(owner ? lerpC(GREY, c, 0.75) : GREY); trim.color.set(c).multiplyScalar(owner ? 2.2 : 0.7);
    head.visible = !destroyed; wk.visible = destroyed; smoke.visible = destroyed;
  };
  P.pulse = (k) => { if (k === 'fire') { recoil = 1; P.flash = 1; } if (k === 'capture') P.flash = 1; if (k === 'hit') P.flash = 0.6; };
  P.update = (dt, t) => {
    decay(P, dt); recoil = Math.max(0, recoil - dt * 5); if (scan) targetYaw = Math.sin(t * 0.5 + P.t0) * 1.2 + (owner === 'umb' ? 1.57 : owner === 'sol' ? -1.57 : 0);
    yaw += (targetYaw - yaw) * Math.min(1, dt * 4); head.rotation.y = yaw; gun.position.z = -recoil * 0.3; flashM.visible = recoil > 0.7;
    if (owner) trim.color.set(colour()).multiplyScalar(1.8 + P.flash * 2);
    smoke.position.set(0.2, 0.6 + ((t * 0.6) % 1) * 1.2, 0.1); smoke.scale.setScalar(1 - ((t * 0.6) % 1) * 0.6);
  };
}

function portal(P, g, T, obj, ctx) {
  const sb = new SB(); const st = '#8a88b8', st2 = '#b4b0e0';
  sb.slab(0, 0, 0, 0.3, 2.0, 1.0, '#5a587e');
  for (const s of [-1, 1]) { sb.slab(s * 0.75, 0, 0.3, 2.2, 0.4, 0.7, st); sb.slab(s * 0.75, 0, 2.2, 2.4, 0.5, 0.8, st2); }
  sb.slab(0, 0, 2.2, 2.7, 2.0, 0.8, st); sb.slab(0, 0, 2.7, 2.85, 2.2, 0.9, st2);
  const gl = new SB(); for (const s of [-1, 1]) gl.box(s * 0.53, 1.25, 0.0, 0.07, 1.8, 0.75, '#b88cff', { glow: 2 }); gl.box(0, 2.1, 0, 1.0, 0.07, 0.75, '#b88cff', { glow: 2 }); gl.box(0, 2.75, 0.43, 0.4, 0.25, 0.06, '#3ee6ff', { glow: 2.4 });
  g.add(sb.build({ solid: solidMat(), glow: glowMat() }), gl.build({ solid: solidMat(), glow: glowMat() }));
  const N = 48, inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial({ color: 0xffffff }), N); g.add(inst);
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  const plane = box(0.98, 1.85, 0.05, '#8a5aff', 0.5); plane.material.transparent = true; plane.material.opacity = 0.3; plane.position.y = 1.18; g.add(plane);
  const fy = Math.atan2(-pos(P).x, -pos(P).z); g.rotation.y = Math.round(fy / (Math.PI / 2)) * (Math.PI / 2);
  P._top = 2.5;
  P.pulse = (k) => { if (k === 'teleport' || k === 'use') P.flash = 1; };
  P.update = (dt, t) => {
    decay(P, dt); const f = P.flash;
    for (let i = 0; i < N; i++) { const a = t * (1.5 + f * 4) + i * 0.62, r = 0.08 + ((i / N + t * 0.15) % 1) * 0.46; m4.makeTranslation(Math.cos(a) * r, 1.18 + Math.sin(a) * r * 1.8, 0); inst.setMatrixAt(i, m4); c.set(i % 3 ? '#b88cff' : '#3ee6ff').multiplyScalar(1.5 + f * 2); inst.setColorAt(i, c); }
    inst.instanceMatrix.needsUpdate = true; inst.instanceColor.needsUpdate = true; plane.material.opacity = 0.25 + f * 0.4 + Math.sin(t * 3) * 0.05;
  };
}
const pos = (P) => P.pos;

function barricade(P, g, T) {
  const rot = ((Math.round(P.pos.x + P.pos.z) / 2) & 1) ? Math.PI / 2 : 0;
  const mk = (stage) => {
    const sb = new SB(); const wood = T.id === 'observatory' ? '#bfe6f7' : T.id === 'foundry' ? '#6a7098' : T.id === 'sanctum' ? '#7a5a3a' : '#a07a46', dk = T.id === 'observatory' ? '#8ec6e6' : T.id === 'foundry' ? '#3a3f5c' : T.id === 'sanctum' ? '#4f3a26' : '#5a3f26';
    if (stage === 3) { for (let i = 0; i < 9; i++) sb.box((i % 5 - 2) * 0.35, 0.12 + (i % 2) * 0.1, ((i / 5) | 0) * 0.4 - 0.2, 0.3 + (i % 3) * 0.1, 0.22, 0.28, i % 2 ? wood : dk, { ry: i * 0.7 }); return sb; }
    const n = stage === 0 ? 4 : stage === 1 ? 3 : 2;
    for (let i = 0; i < n; i++) { const x = (i - (n - 1) / 2) * 0.62; sb.slab(x, 0, 0, 0.62 - (stage === 2 && i === 0 ? 0.3 : 0), 0.58, 0.7, i % 2 ? wood : dk, { v: 0.1 }); sb.box(x, 0.3, 0.36, 0.5, 0.06, 0.03, '#2a1a12'); }
    if (stage < 2) for (let i = 0; i < n - 1; i++) sb.slab((i - (n - 2) / 2) * 0.62, 0, 0.62, 1.2 - stage * 0.3, 0.58, 0.7, i % 2 ? dk : wood, { v: 0.1 });
    if (stage === 0) sb.slab(0, 0, 1.2, 1.35, 2.0, 0.8, '#d9c9a8');
    if (stage > 0) for (let i = 0; i < 3; i++) sb.box(0.9 + i * 0.12, 0.1, 0.1 * i, 0.3, 0.2, 0.3, dk, { ry: i });
    return sb;
  };
  const stages = [0, 1, 2, 3].map((s) => { const o = mk(s).build({ solid: solidMat(), glow: glowMat() }); o.visible = s === 0; o.rotation.y = rot; g.add(o); return o; });
  P._top = 1.5;
  P.setState = (st) => { P.state = { ...P.state, ...st }; const s = P.state; let k = 0; if (s.destroyed) k = 3; else if (s.hp !== undefined && s.maxHp) { const f = s.hp / s.maxHp; k = f > 0.66 ? 0 : f > 0.33 ? 1 : 2; } stages.forEach((o, i) => { o.visible = i === k; }); };
  P.pulse = (k) => { if (k === 'hit') P.flash = 1; };
  P.update = (dt) => { decay(P, dt); g.position.x = P.pos.x + (P.flash > 0.2 ? Math.sin(P.flash * 40) * 0.04 : 0); };
}

function relic(P, g, T) {
  const sb = new SB(); sb.slab(0, 0, 0, 0.3, 4.2, 4.2, '#4a4660'); sb.slab(0, 0, 0.3, 0.6, 3.4, 3.4, '#6a6688'); sb.slab(0, 0, 0.6, 0.9, 2.6, 2.6, '#8a86aa');
  for (const [x, z] of [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) { sb.slab(x, z, 0.3, 1.6, 0.4, 0.4, '#2a2840'); }
  sb.slab(0, 0, 0.9, 3.3, 0.55, 0.55, '#232034'); sb.cyl(0, 2.4, 0, 1.55, 0.3, '#17151f', { rx: Math.PI / 2 }); sb.cyl(0, 2.4, 0, 1.2, 0.35, '#0a0910', { rx: Math.PI / 2 });
  const body = sb.build({ solid: solidMat(), glow: glowMat() }); g.add(body);
  const corona = new THREE.Group(); const cm = new THREE.MeshBasicMaterial({ color: 0xffffff }); const N = 16;
  for (let i = 0; i < N; i++) { const a = (i / N) * 6.283, c = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), cm.clone()); c.position.set(Math.cos(a) * 1.55, Math.sin(a) * 1.55, 0); c.rotation.z = a; corona.add(c); }
  corona.position.y = 2.4; g.add(corona);
  const tips = []; for (const [x, z] of [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) { const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshBasicMaterial({ color: 0xffffff })); m.position.set(x, 1.75, z); g.add(m); tips.push(m); }
  let zone = null; P._top = 3.4;
  const colFor = (i, t) => zone === 'sol' ? new THREE.Color(SOL) : zone === 'umb' ? new THREE.Color(UMB) : zone === 'contested' ? new THREE.Color(i & 1 ? SOL : UMB) : new THREE.Color('#9a98b8');
  P.setZone = (z) => { zone = z; };
  P.pulse = (k) => { if (k === 'capture' || k === 'use') P.flash = 1; };
  P.update = (dt, t) => {
    decay(P, dt); const k = (zone ? 2.2 : 0.5) + P.flash * 2; corona.rotation.z = t * (zone === 'contested' ? 1.2 : 0.3);
    corona.children.forEach((c, i) => { c.material.color.copy(colFor(i, t)).multiplyScalar(k * (zone === 'contested' ? 0.8 + 0.5 * Math.sin(t * 6 + i) : 1)); });
    tips.forEach((m, i) => { m.material.color.copy(colFor(i, t)).multiplyScalar(k); m.position.y = 1.75 + Math.sin(t * 2 + i) * 0.06; });
  };
}
