// Camera-facing textured quad whose on-screen size is clamped in CSS pixels.
// Used for unit nameplates and floating combat text: natural size in world units, but never
// smaller than `minPx` tall (stays readable from the broadcast camera) nor bigger than `maxPx`.
//
//   const bb = createBillboard({ texture, worldHeight: 0.6, aspect: 4, minPx: 30, maxPx: 64 });
//   parent.add(bb.mesh);  bb.mesh.position.set(0, 2.4, 0);
//   bb.setOpacity(0.5); bb.setScale(1.2); bb.dispose();
//
// The quad is anchored at `anchor` (0 = bottom edge sits on the position, 0.5 = centred).
import * as THREE from 'three';

const VERT = /* glsl */ `
uniform vec2 uView;      // render target size in device pixels
uniform float uPx;       // device pixels per CSS pixel
uniform vec4 uSize;      // worldHeight, aspect, minPx, maxPx
uniform vec3 uXform;     // scale, anchorY, rotation (radians, screen space)
uniform vec2 uOffsetPx;  // screen offset in CSS px
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec4 clip = projectionMatrix * mv;
  float pxPerUnit = projectionMatrix[1][1] * uView.y * 0.5 / max(clip.w, 0.0001);
  float hPx = clamp(uSize.x * pxPerUnit, uSize.z * uPx, uSize.w * uPx) * uXform.x;
  float wPx = hPx * uSize.y;
  vec2 p = vec2(position.x * wPx, (position.y + 0.5 - uXform.y) * hPx);
  float c = cos(uXform.z), s = sin(uXform.z);
  p = vec2(p.x * c - p.y * s, p.x * s + p.y * c) + uOffsetPx * uPx;
  // snap the quad origin to whole device pixels so pixel art stays crisp
  vec2 ndc = clip.xy / clip.w;
  vec2 scr = floor((ndc * 0.5 + 0.5) * uView + 0.5);
  ndc = (scr / uView - 0.5) * 2.0;
  clip.xy = (ndc + p / uView * 2.0) * clip.w;
  gl_Position = clip;
}`;

const FRAG = /* glsl */ `
uniform sampler2D map;
uniform float uOpacity;
uniform float uGain;
uniform vec3 uTint;
varying vec2 vUv;
void main() {
  vec4 t = texture2D(map, vUv);
  if (t.a * uOpacity < 0.01) discard;
  gl_FragColor = vec4(t.rgb * uTint * uGain, t.a * uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const _v2 = new THREE.Vector2();
let _geo = null;

/**
 * @param {{texture: THREE.Texture, worldHeight?: number, aspect?: number, minPx?: number, maxPx?: number,
 *          anchor?: number, gain?: number, renderOrder?: number, depthTest?: boolean}} o
 */
export function createBillboard(o) {
  const { texture, worldHeight = 0.6, aspect = 4, minPx = 28, maxPx = 72, anchor = 0, gain = 1, renderOrder = 900, depthTest = false } = o;
  if (!_geo) _geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      map: { value: texture }, uView: { value: new THREE.Vector2(1440, 900) }, uPx: { value: 1 },
      uSize: { value: new THREE.Vector4(worldHeight, aspect, minPx, maxPx) },
      uXform: { value: new THREE.Vector3(1, anchor, 0) }, uOffsetPx: { value: new THREE.Vector2(0, 0) },
      uOpacity: { value: 1 }, uGain: { value: gain }, uTint: { value: new THREE.Color(1, 1, 1) },
    },
    vertexShader: VERT, fragmentShader: FRAG,
    transparent: true, depthTest, depthWrite: false, fog: false, toneMapped: true,
  });
  const mesh = new THREE.Mesh(_geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  mesh.castShadow = false; mesh.receiveShadow = false;
  mesh.onBeforeRender = (renderer) => {
    const rt = renderer.getRenderTarget();
    if (rt) _v2.set(rt.width, rt.height); else renderer.getDrawingBufferSize(_v2);
    mat.uniforms.uView.value.copy(_v2);
    const ch = renderer.domElement && renderer.domElement.clientHeight;
    mat.uniforms.uPx.value = ch ? Math.max(0.5, _v2.y / ch) : renderer.getPixelRatio();
  };
  return {
    mesh, material: mat,
    setOpacity(v) { mat.uniforms.uOpacity.value = v; mesh.visible = v > 0.005; },
    setScale(v) { mat.uniforms.uXform.value.x = v; },
    setRotation(r) { mat.uniforms.uXform.value.z = r; },
    setOffsetPx(x, y) { mat.uniforms.uOffsetPx.value.set(x, y); },
    setSize(worldH, asp, minP, maxP) {
      const s = mat.uniforms.uSize.value;
      s.x = worldH; s.y = asp; if (minP != null) s.z = minP; if (maxP != null) s.w = maxP;
    },
    setTexture(t) { mat.uniforms.map.value = t; },
    dispose() { mat.dispose(); if (mesh.parent) mesh.parent.remove(mesh); },
  };
}

/** Canvas + texture pair tuned for pixel art drawn at `texel` canvas pixels per logical pixel. */
export function createPixelCanvas(w, h, texel = 4) {
  const canvas = document.createElement('canvas');
  canvas.width = w * texel; canvas.height = h * texel;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.setTransform(texel, 0, 0, texel, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  return { canvas, ctx, texture, w, h, texel };
}
