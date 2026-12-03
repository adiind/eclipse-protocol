// Sky dome shader + drifting cube clouds.
import * as THREE from 'three';
import { rng } from './util.js';

export function makeSky(T) {
  const s = T.sky, c = (h) => new THREE.Color(h);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTop: { value: c(s.top) }, uMid: { value: c(s.mid) }, uHor: { value: c(s.horizon) }, uSun: { value: new THREE.Vector3(...s.sun).normalize() }, uSunCol: { value: c(s.sunCol) }, uSunSize: { value: s.sunSize }, uStars: { value: s.stars }, uA1: { value: c(s.aurora ? s.aurora[0] : '#000') }, uA2: { value: c(s.aurora ? s.aurora[1] : '#000') }, uAur: { value: s.aurora ? 1 : 0 }, uTime: { value: 0 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position.z = gl_Position.w; }',
    fragmentShader: `varying vec3 vDir; uniform vec3 uTop,uMid,uHor,uSun,uSunCol,uA1,uA2; uniform float uSunSize,uStars,uAur,uTime;
      float hs(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      void main(){
        vec3 d = normalize(vDir); float h = d.y; float q = floor(h*16.0)/16.0;
        vec3 col = q>0.0 ? mix(uHor, mix(uMid,uTop,smoothstep(0.25,0.85,q)), smoothstep(0.0,0.3,q)) : mix(uHor, uMid*0.7, smoothstep(0.0,-0.4,q));
        float ang = atan(d.z,d.x);
        if (uStars>0.0 && h>0.05){ vec2 g=floor(vec2(ang*70.0,h*70.0)); float v=hs(g); if(v>1.0-0.02*uStars) col += vec3(1.0)*(0.6+0.8*hs(g+3.0))*smoothstep(0.05,0.3,h); }
        if (uAur>0.5 && h>0.08){ float w = sin(ang*5.0+uTime*0.15+sin(ang*13.0)*0.8); float band = smoothstep(0.55,1.0,w)*smoothstep(0.08,0.3,h)*smoothstep(0.75,0.35,h); band = floor(band*5.0)/5.0; col += mix(uA1,uA2,smoothstep(0.1,0.6,h))*band*0.9; }
        float sd = dot(d,uSun); float cs = cos(uSunSize);
        col += uSunCol*smoothstep(cs-0.03,cs,sd)*0.8 + uSunCol*step(cs,sd)*2.0 + uHor*pow(max(sd,0.0),12.0)*0.5;
        gl_FragColor = vec4(col,1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(500, 32, 16), mat); m.renderOrder = -10; m.frustumCulled = false;
  return m;
}

/** Cube clouds: a sea below the island and a few puffs around. Returns { mesh, update }. */
export function makeClouds(T) {
  const r = rng(41), geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true });
  const items = [];
  const add = (x, y, z, s) => { const n = 3 + r.int(4); for (let i = 0; i < n; i++) items.push([x + (i - n / 2) * s * 0.8 + r() * s * 0.4, y + (i % 2) * s * 0.18, z + (r() - 0.5) * s, s * r.range(1.1, 1.8), s * r.range(0.5, 0.8), s * r.range(0.9, 1.4), i % 3 === 0 ? 1 : 0]); };
  for (let i = 0; i < 26; i++) { const a = r() * 6.28, d = 55 + r() * 130; add(Math.cos(a) * d, -26 - r() * 10, Math.sin(a) * d - 10, r.range(6, 13)); }
  for (let i = 0; i < 9; i++) { const a = -2.4 + i * 0.7, d = 150 + r() * 80; add(Math.cos(a) * d, 5 + r() * 30, Math.sin(a) * d, r.range(8, 16)); }
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const m4 = new THREE.Matrix4(), c1 = new THREE.Color(T.sky.cloud), c2 = new THREE.Color(T.sky.cloudShade);
  items.forEach((it, i) => { m4.compose(new THREE.Vector3(it[0], it[1], it[2]), new THREE.Quaternion(), new THREE.Vector3(it[3], it[4], it[5])); mesh.setMatrixAt(i, m4); mesh.setColorAt(i, it[6] ? c1 : c2.clone().lerp(c1, 0.5)); });
  mesh.frustumCulled = false;
  return { mesh, update: (dt, t) => { mesh.position.x = Math.sin(t * 0.02) * 6; } };
}
