// ECLIPSE PROTOCOL world: cartoon voxel diorama. See docs/world.md.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { THEMES } from './theme.js';
import { buildIsland, cw } from './build.js';
import { makeSky, makeClouds } from './sky.js';
import { createProp } from './props.js';
import { rng, easeOut } from './util.js';

const CELL = 2;
const LAYER = { solid: 'solid' };

export async function createWorld(canvas, opts = { quality: 'high' }) {
  const low = opts.quality === 'low';
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: !low, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, low ? 1 : 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = !low; renderer.shadowMap.type = THREE.PCFShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1.6, 0.5, 900); camera.position.set(0, 22, 26); camera.lookAt(0, 0, 0); scene.add(camera);
  const key = new THREE.DirectionalLight(0xffffff, 3); key.castShadow = !low;
  Object.assign(key.shadow, { bias: -0.0004, normalBias: 0.05, radius: 5 }); key.shadow.mapSize.set(4096, 4096);
  Object.assign(key.shadow.camera, { left: -27, right: 27, top: 27, bottom: -27, near: 5, far: 120 });
  const hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
  scene.add(key, key.target, hemi);
  let composer = null, bloom = null;
  const size = { w: 1, h: 1 };
  if (!low) {
    composer = new EffectComposer(renderer); composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.7, 0.9); composer.addPass(bloom); composer.addPass(new OutputPass());
  }
  // screen flash
  const flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  flashMesh.position.z = -0.6; flashMesh.renderOrder = 999; flashMesh.frustumCulled = false; camera.add(flashMesh);
  let flashT = 0, flashDur = 1, flashGain = 0.55, flashCol = new THREE.Color('#fff');

  let A = null;           // current arena state
  let disposed = false, time = 0;
  const hz = { warning: false, active: false, erupt: 0, resolve: null };

  const world = {
    scene, camera, renderer, quality: low ? 'low' : 'high', stats: { calls: 0, triangles: 0 },
    cellPos(x, y) {
      const ch = A ? A.arena.cells[y]?.[x] : '.';
      return new THREE.Vector3(cw(x), ch === '^' ? 1 : ch === '#' ? 2 : 0, cw(y));
    },
    prop(id) { return A?.props.get(id); },
    async setArena(arena) { teardown(); build(arena); },
    setHazard({ warning = false, active = false } = {}) { hz.warning = !!warning; hz.active = !!active; },
    eruptHazards() {
      if (!A) return Promise.resolve();
      hz.erupt = 0.0001; hz.t = 0; A.burst(); this.flash(A.T.hazard, 200, 0.2);      // a soft tint: a full-strength flash washed the whole board out
      return new Promise((res) => setTimeout(() => { hz.erupt = 0; res(); }, 900));
    },
    setRing(inset, animate = true) { if (!A) return; A.ringTarget = inset; if (!animate) A.ringCur = inset; },
    setZone(owner) { if (!A) return; A.zone = owner || null; A.props.get('relic')?.setZone?.(A.zone); },
    flash(color = '#ffffff', ms = 200, gain = 0.55) { flashCol = new THREE.Color(color); flashGain = gain; flashT = flashDur = Math.max(1, ms) / 1000; },
    update(dt, t) {
      if (disposed || !A) return; time = t ?? time + dt; A.update(dt, time);
      if (flashT > 0) { flashT = Math.max(0, flashT - dt); flashMesh.material.opacity = (flashT / flashDur) * flashGain; flashMesh.material.color.copy(flashCol); } else flashMesh.material.opacity = 0;
    },
    render() { if (disposed) return; if (composer) composer.render(); else renderer.render(scene, camera); },
    resize(w, h) {
      size.w = w; size.h = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
      flashMesh.scale.set(camera.aspect * 1.0, 1, 1); const hh = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.6 * 2; flashMesh.scale.set(hh * camera.aspect / 4, hh / 4, 1);
      if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); }
    },
    /** Draw calls / triangles of one scene pass. */
    measure() { renderer.info.autoReset = false; renderer.info.reset(); renderer.render(scene, camera); const r = renderer.info.render; renderer.info.autoReset = true; return (world.stats = { calls: r.calls, triangles: r.triangles }); },
    dispose() { if (disposed) return; disposed = true; teardown(); composer?.dispose?.(); renderer.dispose(); },
  };

  function teardown() {
    if (!A) return; scene.remove(A.root); A.root.traverse((o) => { o.geometry?.dispose?.(); const m = o.material; if (m) (Array.isArray(m) ? m : [m]).forEach((x) => { x.map?.dispose?.(); x.dispose(); }); }); A = null;
  }

  function build(arena) {
    const T = THEMES[arena.id] || THEMES.coliseum; const r = rng(77);
    const root = new THREE.Group(); scene.add(root);
    const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 }), glow = new THREE.MeshBasicMaterial({ vertexColors: true });
    const isl = buildIsland(T, arena);
    // sky / light / fog
    const sky = makeSky(T); root.add(sky); const clouds = makeClouds(T); root.add(clouds.mesh);
    const L = T.light; scene.fog = new THREE.Fog(L.fog, L.fogNear, L.fogFar); scene.background = new THREE.Color(L.fog);
    key.color.set(L.key); key.intensity = L.keyI; key.position.set(...L.keyPos); key.target.position.set(0, 0, 0);
    hemi.color.set(L.hemiSky); hemi.groundColor.set(L.hemiGround); hemi.intensity = L.hemiI; renderer.toneMappingExposure = L.exposure;
    if (bloom) { bloom.strength = L.bloom[0]; bloom.radius = L.bloom[1]; bloom.threshold = L.bloom[2]; }
    root.add(isl.sb.build({ solid, glow }));
    const anim = [];
    // pits: liquid
    if (isl.pits.length) {
      const lq = T.liquid, tex = liquidTexture(T), g = new THREE.PlaneGeometry(1.94, 1.94).rotateX(-Math.PI / 2);
      const geos = isl.pits.map((p) => g.clone().translate(p.x, lq.y, p.z)); const merged = mergeG(geos);
      const m = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(lq.color).multiplyScalar(lq.k), transparent: lq.opacity < 1, opacity: lq.opacity });
      root.add(new THREE.Mesh(merged, m)); anim.push((dt, t) => { tex.offset.set(t * 0.03, t * 0.018); });
    }
    // hazard overlay + eruption columns
    let hazU = null;
    if (isl.hazards.length) {
      const g = new THREE.PlaneGeometry(1.9, 1.9).rotateX(-Math.PI / 2);
      const merged = mergeG(isl.hazards.map((p) => g.clone().translate(p.x, 0.09, p.z)));
      hazU = { uTime: { value: 0 }, uWarn: { value: 0 }, uErupt: { value: 0 }, uCol: { value: new THREE.Color(T.hazard) }, uHot: { value: new THREE.Color('#fff2c0') } };
      const mat = new THREE.ShaderMaterial({ uniforms: hazU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}', fragmentShader: `varying vec2 vUv; uniform float uTime,uWarn,uErupt; uniform vec3 uCol,uHot;
        float hs(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
        void main(){ vec2 q=floor(vUv*8.0)/8.0; vec2 c=abs(vUv-0.5)*2.0; float e=max(c.x,c.y); float frame=step(0.86,e);
          float h=hs(q+floor(uTime*5.0)*0.37); float pulse=0.5+0.5*sin(uTime*(3.0+uWarn*10.0)); float warn=uWarn*(0.3+0.7*pulse);
          float chev=step(0.5,fract((vUv.x+vUv.y)*3.0-uTime*1.0));
          float a=frame*(0.35+warn*0.9)+(1.0-frame)*(0.12+0.1*h+warn*(0.2+h*0.5)+uWarn*chev*0.25)+uErupt*0.75;
          vec3 col=mix(uCol,uHot,clamp(uWarn*0.7+uErupt,0.0,1.0)); gl_FragColor=vec4(col*(1.7-uErupt*0.6),clamp(a,0.0,1.0)); }` });
      const mesh = new THREE.Mesh(merged, mat); mesh.renderOrder = 2; root.add(mesh);
    }
    // particles (ambient) + burst pool
    const part = makeParticles(T, low, r); root.add(part.mesh);
    const burst = makeBurst(T, isl.hazards); root.add(burst.mesh);
    // flames
    const flames = makeFlames(isl.flames, T); if (flames) root.add(flames.mesh);
    // banners
    const banners = isl.banners.map((b) => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.5, 0.95), new THREE.MeshStandardMaterial({ color: b.color, roughness: 0.8, emissive: b.color, emissiveIntensity: 0.15 })); m.position.set(b.x, b.y - 0.1, b.z + 0.55); m.castShadow = true; const e = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.35, 0.35), new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff2c0').multiplyScalar(1.5) })); e.position.set(0, 0.1, 0); m.add(e); const pv = new THREE.Group(); pv.position.set(b.x, b.y + 0.7, b.z); m.position.set(0, -0.8, 0.55); pv.add(m); pv.userData.ph = b.ph; root.add(pv); return pv; });
    // ring
    const ring = makeRing(T, root);
    // zone marker + relic floor
    const zone = makeZone(arena, root);
    // props
    const props = new Map();
    for (const o of arena.objects) { const p = createProp(o, T, world.cellPos(o.x, o.y), { arena }); root.add(p.object3D); p.object3D.traverse((m) => { if (m.isMesh && m.material.isMeshStandardMaterial) { m.castShadow = true; m.receiveShadow = true; } }); props.set(o.id, p); }
    const st = { arena, T, root, props, zone: null, ringCur: 0, ringTarget: 0, burst: () => burst.spawn() };
    st.update = (dt, t) => {
      if (hazU) { hazU.uTime.value = t; hazU.uWarn.value += ((hz.warning ? 1 : 0) - hazU.uWarn.value) * Math.min(1, dt * 6); hazU.uErupt.value = hz.erupt ? Math.max(0, 1 - (hz.t = (hz.t || 0) + dt) / 0.9) : 0; }
      sky.material.uniforms.uTime.value = t; sky.position.copy(camera.position);
      for (const f of anim) f(dt, t); clouds.update(dt, t); part.update(dt, t); burst.update(dt); flames?.update(t);
      for (const b of banners) b.rotation.y = Math.sin(t * 2 + b.userData.ph) * 0.35;
      if (st.ringCur !== st.ringTarget) { const d = st.ringTarget - st.ringCur; st.ringCur += Math.sign(d) * Math.min(Math.abs(d), dt * 1.2); }
      ring.update(st.ringCur, t, arena); zone.update(st.zone, t);
      for (const p of props.values()) p.update(dt, t);
    };
    A = st;
  }
  world.resize(canvas.clientWidth || 1280, canvas.clientHeight || 720);
  return world;
}

// ---------------------------------------------------------------- helpers
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
function mergeG(list) { const g = mergeGeometries(list); list.forEach((x) => x.dispose()); return g; }

function liquidTexture(T) {
  const c = document.createElement('canvas'); c.width = c.height = 16; const x = c.getContext('2d'); const r = rng(9);
  const pal = { lava: ['#ffe27a', '#ff9a2a', '#e24a14', '#a02010'], ice: ['#d8fbff', '#58d0ff', '#2a80e0', '#1a4aa8'], pool: ['#d8ffec', '#58f0c0', '#26b8a0', '#16786e'], dark: ['#4a2a2a', '#2a1a20', '#1c1018', '#140c12'] }[T.liquid.kind];
  for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) { const v = (Math.sin(i * 0.8 + Math.sin(j * 0.55) * 2) + Math.sin(j * 0.7 + i * 0.3)) * 0.25 + 0.5; let k = v > 0.8 ? 0 : v > 0.5 ? 1 : v > 0.28 ? 2 : 3; if (r() < 0.05) k = 0; if (T.liquid.kind === 'dark' && r() < 0.06) { x.fillStyle = '#ff8a2a'; } else x.fillStyle = pal[k]; x.fillRect(i, j, 1, 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = t.minFilter = THREE.NearestFilter; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2); t.generateMipmaps = false; return t;
}

function makeParticles(T, low, r) {
  const P = T.particles, N = low ? 0 : P.count; const geo = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), Math.max(N, 1)); mesh.count = N; mesh.frustumCulled = false;
  const d = []; const base = new THREE.Color(P.color); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3(), sv = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < N; i++) { d.push({ x: r.range(-26, 26), y: r.range(-1, 11), z: r.range(-26, 26), s: P.kind === 'snow' ? r.range(0.07, 0.16) : P.kind === 'sparks' ? r.range(0.05, 0.1) : P.kind === 'fireflies' ? r.range(0.1, 0.16) : r.range(0.05, 0.11), v: r.range(0.3, 1), ph: r() * 6.28 }); mesh.setColorAt(i, base); }
  return { mesh, update(dt, t) {
    for (let i = 0; i < N; i++) {
      const p = d[i];
      if (P.kind === 'dust') { p.x += dt * (0.5 + p.v * 0.6); p.y += Math.sin(t * 0.7 + p.ph) * dt * 0.2; if (p.x > 26) p.x = -26; }
      else if (P.kind === 'snow') { p.y -= dt * (0.8 + p.v); p.x += Math.sin(t + p.ph) * dt * 0.4; if (p.y < -1) p.y = 11; }
      else if (P.kind === 'sparks') { p.y += dt * (1 + p.v * 2.5); p.x += Math.sin(t * 2 + p.ph) * dt * 0.5; if (p.y > 12) { p.y = -1.5; p.x = (Math.random() - 0.5) * 50; p.z = (Math.random() - 0.5) * 50; } }
      else { p.x += Math.sin(t * 0.6 + p.ph) * dt * 0.7; p.z += Math.cos(t * 0.5 + p.ph * 1.3) * dt * 0.7; p.y += Math.sin(t * 0.9 + p.ph) * dt * 0.4; }
      let k = 1.4; if (P.kind === 'fireflies') k = 0.2 + 2.6 * Math.max(0, Math.sin(t * 1.6 + p.ph)); if (P.kind === 'sparks') k = 2.5; if (P.kind === 'dust') k = 1.1;
      mesh.setMatrixAt(i, m4.compose(pv.set(p.x, p.y, p.z), q, sv.setScalar(p.s * (P.kind === 'fireflies' ? 0.5 + k * 0.3 : 1)))); mesh.setColorAt(i, c.copy(base).multiplyScalar(k));
    }
    mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
  } };
}

function makeBurst(T, hazards) {
  const N = 220; const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), N); mesh.frustumCulled = false;
  const ps = Array.from({ length: N }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 0.2 })); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3(), sv = new THREE.Vector3(), c = new THREE.Color();
  const cols = [new THREE.Color(T.hazard).multiplyScalar(2.2), new THREE.Color('#fff2c0').multiplyScalar(2.5), new THREE.Color(T.accent).multiplyScalar(1.8)];
  let ptr = 0;
  mesh.setMatrixAt(0, m4.makeScale(0, 0, 0)); for (let i = 0; i < N; i++) { mesh.setMatrixAt(i, m4.makeScale(0, 0, 0)); mesh.setColorAt(i, cols[0]); }
  return { mesh,
    spawn() { for (const h of hazards) for (let k = 0; k < Math.max(3, Math.floor(N / Math.max(1, hazards.length) / 1.2)); k++) { const p = ps[ptr++ % N]; p.life = 0.7 + Math.random() * 0.5; p.x = h.x + (Math.random() - 0.5) * 1.4; p.z = h.z + (Math.random() - 0.5) * 1.4; p.y = 0.1; p.vx = (Math.random() - 0.5) * 2; p.vz = (Math.random() - 0.5) * 2; p.vy = 4 + Math.random() * 6; p.s = 0.14 + Math.random() * 0.22; p.c = (Math.random() * 3) | 0; } },
    update(dt) { for (let i = 0; i < N; i++) { const p = ps[i]; if (p.life <= 0) { if (p.s) { mesh.setMatrixAt(i, m4.makeScale(0, 0, 0)); p.s = 0; } continue; } p.life -= dt; p.vy -= 14 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; mesh.setMatrixAt(i, m4.compose(pv.set(p.x, p.y, p.z), q, sv.setScalar(p.s * Math.min(1, p.life * 2)))); mesh.setColorAt(i, cols[p.c || 0]); } mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; },
  };
}

function makeFlames(list, T) {
  if (!list.length) return null; const N = list.length * 4; const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff }), N); mesh.frustumCulled = false;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3(), sv = new THREE.Vector3(), c = new THREE.Color();
  const cols = [new THREE.Color('#ff5a1a').multiplyScalar(2.4), new THREE.Color('#ff9a2a').multiplyScalar(2.6), new THREE.Color('#ffd860').multiplyScalar(2.8), new THREE.Color('#fff2c0').multiplyScalar(3)];
  return { mesh, update(t) { let i = 0; for (const f of list) for (let k = 0; k < 4; k++, i++) { const w = 0.5 - k * 0.1, fl = 0.75 + 0.25 * Math.sin(t * (9 + k * 3) + f.ph + k), jx = Math.sin(t * 7 + f.ph + k * 2) * 0.04; mesh.setMatrixAt(i, m4.compose(pv.set(f.x + jx, f.y + k * 0.22 * f.s * fl, f.z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t + k), sv.set(w * f.s * 0.8, 0.3 * f.s * fl + 0.1, w * f.s * 0.8))); mesh.setColorAt(i, cols[k]); } mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true; } };
}

function makeRing(T, root) {
  const uni = { uTime: { value: 0 }, uCol: { value: new THREE.Color(T.ring) } };
  const wm = new THREE.ShaderMaterial({ uniforms: uni, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}', fragmentShader: `varying vec2 vUv; uniform float uTime; uniform vec3 uCol;
    void main(){ float y=floor(vUv.y*12.0)/12.0; float x=floor(vUv.x*60.0); float b=step(0.5,fract(x*0.2+uTime*0.6+y*2.0)); float edge=1.0-smoothstep(0.0,0.35,abs(vUv.y-0.5)*2.0-0.65); float a=(0.18+0.3*b)*(1.0-vUv.y*0.7)+step(0.94,vUv.y)*0.8; gl_FragColor=vec4(uCol*1.8,a); }` });
  const walls = []; for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), wm); m.visible = false; m.frustumCulled = false; root.add(m); walls.push(m); }
  const cells = new THREE.InstancedMesh(new THREE.BoxGeometry(1.98, 0.06, 1.98), new THREE.MeshBasicMaterial({ color: 0xffffff }), 225); cells.frustumCulled = false; cells.count = 0; root.add(cells);
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  return { update(inset, t, arena) {
    uni.uTime.value = t; const on = inset > 0.001; walls.forEach((w) => (w.visible = on));
    if (on) { const e = 15 - inset * CELL, H = 3.2, len = e * 2; const set = (w, x, z, ry) => { w.position.set(x, H / 2, z); w.scale.set(len, H, 1); w.rotation.y = ry; }; set(walls[0], 0, -e, 0); set(walls[1], 0, e, 0); set(walls[2], -e, 0, Math.PI / 2); set(walls[3], e, 0, Math.PI / 2); }
    let n = 0; if (on) for (let y = 0; y < 15; y++) for (let x = 0; x < 15; x++) { const X = cw(x), Z = cw(y); if (Math.max(Math.abs(X), Math.abs(Z)) <= 15 - inset * CELL + 0.01) continue; const ch = arena.cells[y][x]; const top = ch === '#' ? 2.12 : ch === '^' ? 1.06 : ch === '~' ? -1.9 : 0.1; if (ch === '~') continue; m4.makeTranslation(X, top, Z); cells.setMatrixAt(n, m4); c.set((x + y) & 1 ? '#2a0e12' : '#3a1216').multiplyScalar(1 + 0.8 * Math.max(0, Math.sin(t * 2 + x * 1.3 + y * 0.7) - 0.7)); c.r += 0.25 * (0.5 + 0.5 * Math.sin(t * 3 + x + y * 2)); cells.setColorAt(n, c); n++; }
    cells.count = n; cells.instanceMatrix.needsUpdate = true; if (cells.instanceColor) cells.instanceColor.needsUpdate = true;
  } };
}

function makeZone(arena, root) {
  if (!arena.relicZone?.length) return { update() {} };
  const c = document.createElement('canvas'); c.width = c.height = 48; const x = c.getContext('2d');
  x.fillStyle = '#fff'; const ring = (r0, r1) => { for (let j = 0; j < 48; j++) for (let i = 0; i < 48; i++) { const d = Math.hypot(i - 23.5, j - 23.5); if (d >= r0 && d <= r1) x.fillRect(i, j, 1, 1); } };
  ring(21, 22.6); ring(13, 14.2); for (let j = 0; j < 48; j++) for (let i = 0; i < 48; i++) { const d = Math.max(Math.abs(i - 23.5), Math.abs(j - 23.5)); if (d > 20.5 && d < 23.8 && ((i >> 2) + (j >> 2)) % 2) x.fillRect(i, j, 1, 1); }
  x.fillRect(22, 4, 4, 5); x.fillRect(22, 39, 4, 5); x.fillRect(4, 22, 5, 4); x.fillRect(39, 22, 5, 4); ring(0, 3.2);
  const t = new THREE.CanvasTexture(c); t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(6, 6).rotateX(-Math.PI / 2), mat); m.position.y = 0.07; m.renderOrder = 1; root.add(m);
  const col = { sol: new THREE.Color('#ffb23e'), umb: new THREE.Color('#3ee6ff'), none: new THREE.Color('#b8b4d8'), v: new THREE.Color('#d88cff') };
  return { update(z, tm) { const k = z ? 1.6 : 0.45; const cc = z === 'sol' ? col.sol : z === 'umb' ? col.umb : z === 'contested' ? (Math.sin(tm * 6) > 0 ? col.sol : col.umb) : col.none; mat.color.copy(cc).multiplyScalar(k + (z === 'contested' ? 0.4 * Math.sin(tm * 8) : 0.12 * Math.sin(tm * 2))); } };
}
