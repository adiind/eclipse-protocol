// Generic island builder: grid cells, rim, layered underside, themed decorations. Returns dynamic bits to animate.
import * as THREE from 'three';
import { SB } from './builder.js';
import { rng, hash } from './util.js';

const CS = 2;
export const cw = (x) => (x - 7) * CS;

/** @returns {{ sb: SB, flames: any[], banners: any[], lamps: any[], pits: {x,z}[], hazards: {x,z}[] }} */
export function buildIsland(T, arena) {
  const sb = new SB(); const r = rng(arena.id.length * 977 + 5);
  const out = { sb, flames: [], banners: [], pits: [], hazards: [] };
  const cells = arena.cells;
  const at = (x, y) => (x < 0 || y < 0 || x > 14 || y > 14 ? '.' : cells[y][x]);
  // grout underlay (gives the subtle cell lines)
  sb.slab(0, 0, -3, -0.35, 30.4, 30.4, T.grout);
  for (let y = 0; y < 15; y++) for (let x = 0; x < 15; x++) {
    const ch = cells[y][x], X = cw(x), Z = cw(y), h = hash(x, y, 1, 7), alt = (x + y) & 1;
    const col = alt ? T.floorA : T.floorB;
    if (ch === '.' || ch === '!') {
      sb.slab(X, Z, -0.4, 0, 1.94, 1.94, col, { v: 0.1 });
      if (ch === '!') {
        out.hazards.push({ x: X, z: Z });
        sb.slab(X, Z, -0.4, 0.02, 1.94, 1.94, T.hazardBase);
        for (const [dx, dz] of [[-0.5, 0], [0.5, 0], [0, -0.5], [0, 0.5]]) sb.box(X + dx, 0.03, Z + dz, dx ? 0.16 : 1.3, 0.04, dx ? 1.3 : 0.16, T.hazard, { glow: 1.6 });
        for (const s of [-1, 1]) { sb.box(X + s * 0.92, 0.05, Z, 0.1, 0.08, 1.8, T.hazard, { glow: 1.2 }); sb.box(X, 0.05, Z + s * 0.92, 1.8, 0.08, 0.1, T.hazard, { glow: 1.2 }); }
      } else {
        if (h < 0.22) sb.box(X, 0.015, Z, 1.2, 0.03, 1.2, T.floorTrim, { v: 0.05 });          // inlay
        else if (h < 0.34) { sb.box(X - 0.2, 0.012, Z + 0.1, 0.9, 0.025, 0.07, T.grout, { ry: 0.5 }); sb.box(X + 0.3, 0.012, Z - 0.3, 0.5, 0.025, 0.07, T.grout, { ry: -0.9 }); } // cracks
        else if (h < 0.42) { sb.box(X, 0.015, Z, 1.2, 0.03, 1.2, T.floorTrim, { v: 0.05 }); sb.box(X, 0.03, Z, 0.5, 0.03, 0.5, T.accent2, { v: 0 }); }
        if (hash(x, y, 2, 9) < 0.5) { const sx = hash(x, y, 3, 1) < 0.5 ? -1 : 1, sz = hash(x, y, 4, 1) < 0.5 ? -1 : 1; sb.box(X + sx * 0.78, 0.06, Z + sz * 0.7, 0.12 + h * 0.1, 0.12, 0.12, T.floorTrim, { v: 0.2, ry: h * 3 }); }
      }
    } else if (ch === '#') {
      sb.slab(X, Z, -3, 1.75, 1.94, 1.94, T.wall, { v: 0.08 });
      for (const by of [0.35, 1.05]) sb.slab(X, Z, by, by + 0.14, 1.99, 1.99, T.wallBand);
      sb.slab(X, Z, 1.75, 2, 2.06, 2.06, T.cap);
      if (h < 0.5) sb.box(X + (h < 0.25 ? -0.55 : 0.55), 2.06, Z - 0.5, 0.45, 0.12, 0.45, T.cap, { v: 0.1 });
    } else if (ch === '^') {
      sb.slab(X, Z, -3, 0.5, 1.98, 1.98, T.hiSide, { v: 0.06 });
      sb.slab(X, Z, 0.5, 1, 1.66, 1.66, T.hi, { v: 0.06 });
      sb.slab(X, Z, 0.5, 0.58, 1.82, 1.82, T.hiEdge);
      sb.box(X, 1.01, Z, 0.7, 0.03, 0.7, T.floorTrim);
    } else if (ch === '~') {
      out.pits.push({ x: X, z: Z });
      sb.slab(X, Z, -3, -1.9, 1.94, 1.94, T.pit);
      if (hash(x, y, 5, 5) < 0.7) sb.box(X + (h - 0.5), -1.8, Z + (hash(x, y, 6, 6) - 0.5), 0.5, 0.35, 0.5, T.pit, { v: 0.5, ry: h * 3 });
    }
  }
  // kerb around the grid
  for (const s of [-1, 1]) { sb.box(0, 0.06, s * 15.2, 30.8, 0.2, 0.4, T.kerb); sb.box(s * 15.2, 0.06, 0, 0.4, 0.2, 30.8, T.kerb); }
  // rim (3 cells), corners notched
  const rimSpots = [];
  for (let cy = -3; cy <= 17; cy++) for (let cx = -3; cx <= 17; cx++) {
    if (cx >= 0 && cx <= 14 && cy >= 0 && cy <= 14) continue;
    const a = Math.max(0, -cx, cx - 14), b = Math.max(0, -cy, cy - 14);
    if (a >= 2 && b >= 2) continue;
    const X = cw(cx), Z = cw(cy), h = hash(cx, cy, 3, 3);
    sb.slab(X, Z, -3, -0.3 + (h - 0.5) * 0.3, 1.98, 1.98, T.rim[(h * 3) | 0], { v: 0.1 });
    if (a + b >= 1 && a < 3 && b < 3 && !(a >= 2 && b >= 1) && !(b >= 2 && a >= 1)) rimSpots.push({ x: X, z: Z, a, b });
  }
  // layered underside
  const under = (i) => T.under[i % T.under.length];
  for (let t = 0; t < 6; t++) {
    const w = 42 - t * 6.6, top = -3 - t * 2.3, hgt = 2.3;
    sb.slab(0, 0, top - hgt, top, w, w - 8 + t * 1.2, under(t), { v: 0.1 });
    sb.slab(0, 0, top - hgt, top, w - 8 + t * 1.2, w, under(t + 1), { v: 0.1 });
    for (let k = 0; k < 7; k++) { const ang = r() * 6.28, rr = w / 2 - 1; sb.box(Math.cos(ang) * rr * r.range(0.4, 1), top - r.range(0.4, 1.8), Math.sin(ang) * rr * r.range(0.4, 1), r.range(1.2, 2.6), r.range(1, 2), r.range(1.2, 2.6), under(t + 2 + k), { v: 0.15 }); }
  }
  // hanging bits
  const hangKind = { coliseum: 'root', foundry: 'chain', observatory: 'icicle', sanctum: 'root' }[T.id];
  for (let k = 0; k < 26; k++) {
    const ang = r() * 6.28, tier = r.int(4), rr = (42 - tier * 6.6) / 2 - 0.8, x = Math.cos(ang) * rr * r.range(0.3, 1), z = Math.sin(ang) * rr * r.range(0.3, 1), y0 = -3 - tier * 2.3 - 2.3;
    const len = r.range(1.5, 4.2);
    if (hangKind === 'icicle') { sb.add('cone4', x, y0 - len / 2, z, 0.7, len, 0.7, '#e8f8ff', { rx: Math.PI, glow: 1.05 }); sb.add('cone4', x, y0 - len / 2, z, 0.7, len, 0.7, '#cfeeff', { rx: Math.PI }); }
    else if (hangKind === 'chain') { sb.cyl(x, y0 - len / 2, z, 0.07, len, '#3a3f58'); for (let j = 0; j < len; j += 0.55) sb.box(x, y0 - j - 0.2, z, 0.22, 0.2, 0.22, '#5a6084'); sb.box(x, y0 - len, z, 0.35, 0.35, 0.35, T.glow, { glow: 2 }); }
    else { sb.cyl(x, y0 - len / 2, z, 0.09, len, T.id === 'sanctum' ? '#4a3220' : '#7a4a2a'); sb.box(x, y0 - len - 0.1, z, 0.3, 0.3, 0.3, T.id === 'sanctum' ? T.glow : T.accent, { glow: T.id === 'sanctum' ? 2 : 1.3 }); }
  }
  sb.cone(0, -3 - 6 * 2.3 - 2.2, 0, 2.6, 4.4, under(1), { rx: Math.PI }); sb.cone(2.4, -3 - 6 * 2.3 - 1.4, 1.3, 1.3, 3, under(2), { rx: Math.PI });
  // rim decor
  decorate(T, sb, r, rimSpots, out);
  // distant islets
  for (let i = 0; i < 6; i++) {
    const ang = -2.5 + i * 0.85 + r() * 0.3, dist = 80 + r() * 60, X = Math.cos(ang) * dist, Z = Math.sin(ang) * dist - 20, Y = r.range(-6, 22), s = r.range(0.8, 1.9);
    const ib = (dx, dy, dz, w, h, d, c) => sb.box(X + dx * s, Y + dy * s, Z + dz * s, w * s, h * s, d * s, c, { v: 0.1 });
    ib(0, 0, 0, 9, 1.4, 9, T.rim[0]); ib(0, -1.5, 0, 7, 1.6, 7, under(0)); ib(0, -3, 0, 4.6, 1.6, 4.6, under(1)); sb.cone(X, Y - 5.4 * s, Z, 1.6 * s, 3 * s, under(2), { rx: Math.PI });
    if (T.id === 'observatory') { sb.pyr(X, Y + 2.2 * s, Z, 1.3 * s, 3.4 * s, '#bff4ff', { glow: 1.2 }); }
    else if (T.id === 'sanctum') { sb.cyl(X, Y + 1.2 * s, Z, 0.35 * s, 2 * s, '#e8d0ff'); sb.cyl(X, Y + 2.6 * s, Z, 1.5 * s, 0.8 * s, T.accent2, { glow: 1.2 }); }
    else if (T.id === 'foundry') { sb.cyl(X, Y + 2.2 * s, Z, 0.8 * s, 3.4 * s, '#4a4670'); sb.cyl(X, Y + 4 * s, Z, 0.9 * s, 0.3 * s, T.glow, { glow: 2 }); }
    else { sb.cyl(X, Y + 1.8 * s, Z, 0.55 * s, 2.6 * s, '#f1d9a8'); sb.box(X, Y + 3.3 * s, Z, 1.5 * s, 0.4 * s, 1.5 * s, '#f8e6c0'); sb.cyl(X + 1.8 * s, Y + 1 * s, Z + 1 * s, 0.5 * s, 1 * s, '#d9a066'); }
  }
  return out;
}

// ---------------------------------------------------------------- rim scenery
function decorate(T, sb, r, spots, out) {
  const north = (s) => s.z < -14;
  const flame = (x, y, z, s = 1) => out.flames.push({ x, y, z, s, ph: r() * 6.28 });
  // coliseum seating tiers on the north rim
  if (T.id === 'coliseum') {
    for (let row = 0; row < 3; row++) for (let i = -7; i <= 7; i++) {
      if (hash(i, row, 5, 3) < 0.18 + row * 0.08) continue;
      const w = 3.9, x = i * 3.9, z = -17 - row * 1.5, hh = 0.9 + row * 0.8;
      sb.slab(x, z, -0.3, hh, w - 0.12, 1.42, (i + row) & 1 ? '#e6a266' : '#f1c283', { v: 0.12 }); sb.slab(x, z + 0.1, hh, hh + 0.14, w - 0.12, 1.2, T.cap);
    }
  }
  for (const s of spots) {
    const h = hash(s.x * 3, s.z * 5, 1, 2), k = r.int(6), X = s.x + (r() - 0.5) * 0.8, Z = s.z + (r() - 0.5) * 0.8, tall = Z < 10, y0 = -0.3;
    if (T.id === 'coliseum') {
      if (k === 0 || k === 1) { const hh = tall ? r.range(2.2, 4.8) : r.range(0.6, 1.1); sb.slab(X, Z, y0, y0 + 0.3, 1.2, 1.2, T.cap); sb.cyl(X, y0 + 0.3 + hh / 2, Z, 0.42, hh, '#fbe6c0', { v: 0.05 }); if (hh > 2.5 && h < 0.7) sb.slab(X, Z, y0 + 0.3 + hh, y0 + 0.6 + hh, 1.25, 1.25, T.cap); else sb.box(X + 0.2, y0 + 0.3 + hh, Z, 0.5, 0.25, 0.4, '#fbe6c0', { ry: h * 3 }); }
      else if (k === 2) { sb.cyl(X, y0 + 0.4, Z, 0.4, 1.4, '#fbe6c0', { rz: Math.PI / 2, ry: h * 3 }); sb.cyl(X + 1.4, y0 + 0.4, Z + 0.5, 0.4, 1.0, '#f3d4a0', { rz: Math.PI / 2, ry: h * 3 + 1 }); }
      else if (k === 3) { sb.slab(X, Z, y0, y0 + 0.5, 1.6, 1.6, '#e9be7c'); sb.slab(X, Z, y0 + 0.5, y0 + 0.9, 1.0, 1.0, '#f4d296'); sb.slab(X, Z, y0 + 0.9, y0 + 1.15, 0.6, 0.6, '#fbe3ad'); }
      else if (k === 4) { sb.slab(X, Z, y0, y0 + 0.9, 0.5, 0.5, '#8a5a3c'); sb.slab(X, Z, y0 + 0.9, y0 + 1.2, 1.0, 1.0, '#6a4a3a'); sb.slab(X, Z, y0 + 1.2, y0 + 1.3, 0.8, 0.8, T.glow, { glow: 1.7 }); flame(X, y0 + 1.5, Z); }
      else if (tall) { const c = X < 0 ? T.sol : X > 0 ? T.umb : '#d9544a'; sb.cyl(X, y0 + 1.7, Z, 0.07, 3.4, '#6a4a3a'); out.banners.push({ x: X, y: y0 + 3.0, z: Z, color: c, ph: r() * 6 }); }
    } else if (T.id === 'foundry') {
      if (k === 0 || k === 1) { const hh = tall ? r.range(3, 6.5) : r.range(0.8, 1.2); sb.cyl(X, y0 + hh / 2, Z, 0.5, hh, '#5a6090'); for (let j = 0.6; j < hh; j += 1.3) sb.cyl(X, y0 + j, Z, 0.65, 0.2, '#8a92c0'); sb.cyl(X, y0 + hh + 0.1, Z, 0.55, 0.25, T.glow, { glow: 2.2 }); if (tall) flame(X, y0 + hh + 0.4, Z, 1.2); }
      else if (k === 2) { sb.slab(X, Z, y0, y0 + 0.5, 1.6, 1.6, '#3a3f58'); sb.cyl(X, y0 + 1.3, Z, 0.25, 1.6, '#aab0d8'); sb.slab(X, Z, y0 + 2.1, y0 + 2.5, 1.2, 1.2, '#5a6090'); }
      else if (k === 3 && tall) { const c = h < 0.5 ? T.accent2 : '#3ee6ff'; sb.cyl(X, y0 + 1.5, Z, 0.09, 3, '#3a3f58'); sb.slab(X, Z, y0 + 2.6, y0 + 4.2, 1.7, 0.18, '#1a1a2a'); sb.box(X, y0 + 3.4, Z + 0.12, 1.3, 0.25, 0.08, c, { glow: 2.4 }); sb.box(X - 0.4, y0 + 2.9, Z + 0.12, 0.4, 0.4, 0.08, c, { glow: 2.4 }); sb.box(X + 0.4, y0 + 3.8, Z + 0.12, 0.4, 0.3, 0.08, T.accent, { glow: 2.4 }); }
      else if (k === 4) { sb.cyl(X, y0 + 0.6, Z, 0.9, 1.2, '#4a5078'); sb.cyl(X, y0 + 1.25, Z, 0.95, 0.15, '#7a82b0'); sb.box(X, y0 + 0.7, Z + 0.9, 0.5, 0.35, 0.05, T.accent, { glow: 2 }); }
      else { sb.slab(X, Z, y0, y0 + 0.7, 1.5, 0.5, '#3a3f58', { ry: h * 3 }); sb.slab(X, Z, y0 + 0.7, y0 + 0.9, 1.6, 0.6, '#ffb020', { ry: h * 3 }); }
    } else if (T.id === 'observatory') {
      if (k === 0 || k === 1) { const n = 3 + r.int(3); for (let j = 0; j < n; j++) { const hh = (tall ? r.range(1.6, 4.2) : r.range(0.6, 1.2)), ox = (r() - 0.5) * 1.5, oz = (r() - 0.5) * 1.5; sb.pyr(X + ox, y0 + hh / 2, Z + oz, 0.38 + r() * 0.2, hh, j & 1 ? T.accent : '#b9a8ff', { glow: 1.25, rx: (r() - 0.5) * 0.3, rz: (r() - 0.5) * 0.3 }); } }
      else if (k === 2) { sb.slab(X, Z, y0, y0 + 0.55, 2.2, 2.0, '#ffffff', { v: 0.04 }); sb.slab(X, Z, y0 + 0.55, y0 + 0.9, 1.4, 1.3, '#f4fbff'); }
      else if (k === 3 && tall) { sb.cyl(X, y0 + 1.1, Z, 0.9, 2.2, '#cfeaff'); sb.cone(X, y0 + 2.8, Z, 1.1, 1.4, '#7fc2ea'); sb.box(X, y0 + 1.2, Z + 0.88, 0.4, 0.6, 0.05, T.accent, { glow: 2 }); }
      else if (k === 4) { sb.slab(X, Z, y0, y0 + 0.4, 1.8, 1.8, '#ffffff'); sb.slab(X, Z, y0 + 0.4, y0 + 0.7, 1.1, 1.1, '#ffffff'); sb.pyr(X + 0.6, y0 + 0.6, Z, 0.35, 0.9, T.accent, { glow: 1.2 }); }
      else { sb.pyr(X, y0 + (tall ? 1.6 : 0.6), Z, 0.7, tall ? 3.4 : 1.2, '#9ed0ee'); }
    } else {
      if (k === 0 || k === 1) { const hh = tall ? r.range(2.2, 4.2) : r.range(0.7, 1.2), cr = hh * 0.42 + 0.6; sb.cyl(X, y0 + hh / 2, Z, 0.33, hh, '#f0e0c8'); sb.cyl(X, y0 + hh + 0.15, Z, cr, 0.3, '#b058d8'); sb.cyl(X, y0 + hh + 0.45, Z, cr * 0.7, 0.3, '#c46ae6'); sb.cyl(X, y0 + hh - 0.02, Z, cr * 0.8, 0.12, T.glow, { glow: 1.9 }); sb.box(X + cr * 0.35, y0 + hh + 0.65, Z, 0.25, 0.1, 0.25, '#ffffff', { glow: 1.4 }); sb.box(X - cr * 0.3, y0 + hh + 0.5, Z + cr * 0.3, 0.2, 0.1, 0.2, '#ffffff', { glow: 1.4 }); }
      else if (k === 2) { sb.cyl(X, y0 + 0.5, Z, 0.07, 1.0, '#3a8a4a'); for (let j = 0; j < 6; j++) sb.box(X + Math.cos(j * 1.047) * 0.35, y0 + 1.05, Z + Math.sin(j * 1.047) * 0.35, 0.4, 0.1, 0.22, '#ff8ad0', { ry: -j * 1.047 }); sb.box(X, y0 + 1.1, Z, 0.25, 0.25, 0.25, '#fff0a0', { glow: 1.6 }); }
      else if (k === 3) { for (let j = 0; j < 4; j++) sb.box(X + (r() - 0.5) * 1.2, y0 + 0.35 + j * 0.05, Z + (r() - 0.5) * 1.2, 0.8 + r() * 0.5, 0.7, 0.8 + r() * 0.5, T.rim[j % 3] === '#5aa05a' ? '#3f8a4a' : '#3f8a4a', { v: 0.3 }); }
      else if (k === 4 && tall) { sb.cyl(X, y0 + 1.6, Z, 0.55, 3.2, '#4f8a68'); for (const yy of [0.7, 1.6, 2.5]) sb.cyl(X, y0 + yy, Z, 0.62, 0.14, T.glow, { glow: 2 }); sb.cyl(X, y0 + 3.3, Z, 0.6, 0.2, '#9be08a'); }
      else { sb.box(X, y0 + 0.4, Z, 1.6, 0.8, 1.2, '#4f7a52', { ry: h * 3, v: 0.2 }); sb.box(X + 0.5, y0 + 0.85, Z, 0.6, 0.2, 0.6, '#9be08a'); }
    }
  }
}
