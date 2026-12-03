// Camera director. Three modes:
//   auto  — slow broadcast orbit that leans toward whatever is acting, pushes in a little on hits
//   top   — straight-down tactical view
//   free  — the viewer drags (OrbitControls)
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const BROADCAST = { dist: 46, height: 36, fov: 34 };

export function createCameraRig(camera, dom) {
  camera.fov = BROADCAST.fov;
  camera.near = 0.5; camera.far = 900;
  camera.updateProjectionMatrix();

  let mode = 'auto';
  let angle = Math.PI * 0.5;                 // orbit angle; PI/2 looks from the south edge toward north
  const focus = new THREE.Vector3(0, 0, 0);  // smoothed look-at
  const focusGoal = new THREE.Vector3(0, 0, 0);
  let zoom = 1, zoomGoal = 1;                // 1 = broadcast distance; smaller = closer
  let drift = 0.035;                         // radians per second
  let shake = 0;
  const tmp = new THREE.Vector3();

  const controls = new OrbitControls(camera, dom);
  controls.enabled = false;
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.minDistance = 8; controls.maxDistance = 90;

  function setMode(m) {
    mode = m === 'top' || m === 'free' ? m : 'auto';
    controls.enabled = mode === 'free';
    if (mode === 'free') controls.target.copy(focus);
  }

  /** Look toward a point (Vector3) or the midpoint of two; tight=true pushes in. */
  function lookAt(a, b = null, tight = false) {
    if (!a) return;
    if (b) focusGoal.copy(a).add(b).multiplyScalar(0.5); else focusGoal.copy(a);
    focusGoal.y = 0.6;
    focusGoal.multiplyScalar(0.55);          // never drift far from the centre: the whole board stays in frame
    zoomGoal = tight ? 0.8 : 0.9;
  }
  function overview() { focusGoal.set(0, 0, 0); zoomGoal = 1; }
  function setDrift(v) { drift = v; }
  function addShake(amount) { shake = Math.min(1.2, shake + amount); }

  function update(dt) {
    if (mode === 'free') { controls.update(); return; }
    const k = 1 - Math.exp(-dt * 2.2);
    focus.lerp(focusGoal, k);
    zoom += (zoomGoal - zoom) * k;
    if (mode === 'top') {
      camera.position.set(focus.x * 0.3, 78 * zoom + 6, focus.z * 0.3 + 0.01);
      camera.up.set(0, 0, -1);
      camera.lookAt(focus.x * 0.3, 0, focus.z * 0.3);
    } else {
      angle += drift * dt;
      const d = BROADCAST.dist * zoom, h = BROADCAST.height * zoom;
      camera.up.set(0, 1, 0);
      camera.position.set(focus.x + Math.cos(angle) * d, h, focus.z + Math.sin(angle) * d);
      camera.lookAt(focus);
    }
    if (shake > 0.001) {
      tmp.set((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(shake * 0.5);
      camera.position.add(tmp);
      shake *= Math.exp(-dt * 9);
    }
  }

  return { setMode, lookAt, overview, setDrift, addShake, update, get mode() { return mode; }, dispose() { controls.dispose(); } };
}
