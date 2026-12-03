// Generates the voxel parts of one fighter from (side, class, armor).
// Coordinates are VOXELS in body space: +Z forward, +X = the figure's LEFT, feet on y=0, x mirrors as x -> -1-x.
// Left-side limbs are authored once and mirrored for the right side.
import * as THREE from 'three';
import { VoxPart, mat } from './voxel.js';

const PAL = {
  sol: { main: '#c8730c', hi: '#e29a26', lo: '#7d3f0a', trim: '#e8c880', deep: '#a8320a', cloth: '#d9c48e', clothDark: '#8f3d1f', dark: '#2a1c18', under: '#4f2c1e',
    glow: '#ff8a1f', glowHi: '#ffd980', visor: '#120b0a', rim: '#ffb23e' },
  umb: { main: '#2a1f5c', hi: '#4a39a0', lo: '#140f30', trim: '#8a46ff', deep: '#5b21b6', cloth: '#231c4d', clothDark: '#120e2a', dark: '#0a0816', under: '#17142e',
    glow: '#2fd0ee', glowHi: '#a8f0ff', visor: '#040308', rim: '#3ee6ff' },
};
const mix = (hex, to, k) => '#' + new THREE.Color(hex).lerp(new THREE.Color(to), k).getHexString();

export function makeMats(side, armor) {
  const p = { ...PAL[side] };
  if (armor === 'phase') { p.main = mix(p.main, '#ffffff', 0.22); p.hi = mix(p.hi, '#ffffff', 0.25); p.under = mix(p.under, p.main, 0.3); }
  if (armor === 'thorn') { p.main = mix(p.main, '#140a08', 0.4); p.lo = mix(p.lo, '#0c0605', 0.4); p.hi = mix(p.hi, '#2a1008', 0.25); }
  if (armor === 'aegis') { p.under = mix(p.under, side === 'sol' ? '#fff1c9' : '#3b3a66', 0.25); }
  const m = mat;
  return {
    pal: p,
    main: m(p.main), plate: m(p.main, { seam: 3 }), hi: m(p.hi), lo: m(p.lo), trim: m(p.trim, { n: 0.04 }), deep: m(p.deep),
    cloth: m(p.cloth, { n: 0.1, edge: 0 }), clothDark: m(p.clothDark, { n: 0.1, edge: 0 }), dark: m(p.dark, { n: 0.04 }),
    under: m(p.under, { n: 0.08, edge: 0.03 }), visor: m(p.visor, { n: 0.02, edge: 0 }),
    glow: m(p.glow, { e: 0.3, n: 0.03, edge: 0 }), glowHi: m(p.glowHi, { e: 0.7, n: 0.02, edge: 0 }),
    crack: m(p.glow, { e: -3.2, n: 0.02, edge: 0 }), crackHi: m(p.glowHi, { e: -4, n: 0.02, edge: 0 }),
    ghost: m(p.rim, { e: 0.8, n: 0.02, edge: 0 }),
  };
}

export const BODY = {
  vanguard: { hw: 8, tz0: -4, tz1: 3, th: 9, legW: 5, armW: 5, shin: 4, thigh: 5 },
  marksman: { hw: 5, tz0: -3, tz1: 2, th: 8, legW: 4, armW: 3, shin: 5, thigh: 6 },
  striker: { hw: 5, tz0: -3, tz1: 2, th: 7, legW: 4, armW: 3, shin: 4, thigh: 5 },
  mender: { hw: 5, tz0: -3, tz1: 2, th: 8, legW: 4, armW: 3, shin: 4, thigh: 5 },
};

// ---- small shape helpers
function disc(p, px, py, z, r, m, inner) {          // filled stepped circle around (px,py) at depth z (x,y plane)
  for (let x = Math.floor(px - r - 1); x <= Math.ceil(px + r); x++) for (let y = Math.floor(py - r - 1); y <= Math.ceil(py + r); y++) {
    const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
    if (d <= r && (!inner || d >= inner)) p.set(x, y, z, m, 1 + (((x * 7 + y * 13) & 3) - 1.5) * 0.02);
  }
}
function crescent(p, px, py, z, r, m) {
  const ox = px + r * 0.5, oy = py + r * 0.35, r2 = r * 0.82;
  for (let x = Math.floor(px - r - 1); x <= Math.ceil(px + r); x++) for (let y = Math.floor(py - r - 1); y <= Math.ceil(py + r); y++) {
    const d = Math.hypot(x + 0.5 - px, y + 0.5 - py), d2 = Math.hypot(x + 0.5 - ox, y + 0.5 - oy);
    if (d <= r && d2 > r2) p.set(x, y, z, m);
  }
}
/** Solari sun disc with rays / Umbra crescent. size r in voxels. */
function emblem(p, side, M, px, py, z, r) {
  if (side === 'sol') {
    disc(p, px, py, z, r, M.trim);
    disc(p, px, py, z + 0, r - 1.2, M.glow);
    disc(p, px, py, z, r - 2.3, M.glowHi);
    const rr = Math.round(r + 1);
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) p.set(Math.round(px - 0.5 + dx * rr), Math.round(py - 0.5 + dy * rr), z, M.trim);
    for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) p.set(Math.round(px - 0.5 + dx * (rr - 1)), Math.round(py - 0.5 + dy * (rr - 1)), z, M.trim);
  } else {
    disc(p, px, py, z, r + 0.4, M.dark);
    crescent(p, px, py, z, r, M.glow);
    crescent(p, px, py, z, r - 1.1, M.glowHi);
  }
}
const sym = (p, x0, y0, z0, x1, y1, z1, m, o) => { p.box(x0, y0, z0, x1, y1, z1, m, o); p.box(-1 - x0, y0, z0, -1 - x1, y1, z1, m, o); };

/**
 * @returns {{parts: Array, B: object, M: object, top: number, muzzle: number[], chestY: number}}
 */
export function buildLook(side, cls, armor) {
  const B = BODY[cls], M = makeMats(side, armor), sol = side === 'sol';
  const { hw, tz0, tz1, th, legW, armW, shin, thigh } = B;
  const yA = 2, yK = yA + shin, yH = yK + thigh, t0 = yH + 2, tTop = yH + 1 + th, h0 = tTop + 1, yS = tTop - 1, yE = yS - 6;
  const armD = armW, az0 = -Math.floor(armW / 2), az1 = az0 + armW - 1;
  const lz0 = -2, lz1 = lz0 + Math.min(legW, 5) - 1;
  const bast = armor === 'bastion', aeg = armor === 'aegis', pha = armor === 'phase', tho = armor === 'thorn';
  const heavy = cls === 'vanguard';
  const parts = [];
  const add = (name, parent, pivot, vox, extra = {}) => { parts.push({ name, parent, pivot, vox, ...extra }); return vox; };

  // ============================================================ PELVIS
  const pel = new VoxPart('pelvis');
  pel.box(-legW - 1, yH - 1, tz0 + 1, legW, yH + 1, tz1 - 1, M.under);
  pel.box(-legW - 1, yH + 1, tz0 + 1, legW, yH + 1, tz1 - 1, M.dark);                     // belt line
  sym(pel, 0, yH + 1, tz1 - 1, 1, yH + 1, tz1, M.trim);                                      // buckle
  if (!pha) sym(pel, 2, yH - 1, tz1 - 1, legW, yH, tz1, M.plate);                            // hip plates front
  sym(pel, legW, yH - 1, tz0 + 2, legW + 1, yH + 1, tz1 - 2, M.plate);                       // hip guards
  if (sol) pel.box(-1, yH - 1, tz1, 0, yH, tz1 + 1, M.glow); else pel.box(-1, yH, tz1, 0, yH, tz1, M.glow);
  add('pelvis', 'root', [0, yH, 0], pel);

  // ============================================================ TORSO
  const tor = new VoxPart('torso');
  tor.box(-hw, t0, tz0, hw - 1, tTop, tz1, M.under);
  const fz = tz1 + 1, bz = tz0 - 1;
  if (heavy) {
    // thick overlapping plate armour: chest, ribs, belly bands, back
    tor.box(-hw + 1, t0 + 3, fz, hw - 2, tTop - 1, fz + 1, M.plate);
    tor.box(-hw + 3, t0 + 4, fz + 2, hw - 4, tTop - 2, fz + 2, M.hi);
    tor.box(-hw + 2, t0 + 1, fz, hw - 3, t0 + 2, fz, M.main);                                  // lower band
    tor.box(-hw + 3, t0, fz, hw - 4, t0, fz, M.lo);
    tor.box(-1, t0 + 1, fz + 1, 0, tTop - 1, fz + 2, M.trim);                                   // centre spine ridge
    sym(tor, -hw - 1 + 1, t0 + 2, tz0 + 1, -hw + 1, tTop - 3, tz1 - 1, M.plate);               // side plates (x -hw..)
    sym(tor, hw - 1, t0 + 2, tz0 + 1, hw, tTop - 3, tz1 - 1, M.plate);
    tor.box(-hw + 1, t0 + 2, bz - 1, hw - 2, tTop - 1, bz, M.plate);
    tor.box(-hw + 3, t0 + 3, bz - 2, hw - 4, tTop - 2, bz - 2, M.lo);
    sym(tor, -4, tTop, tz0 + 1, 3, tTop + 0, tz1 - 1, M.main);                                 // gorget lip
    for (let x = -hw + 2; x < hw - 1; x += 3) { tor.set(x, tTop - 1, fz + 1, M.trim); tor.set(x, t0 + 3, fz + 1, M.trim); }   // rivets
    emblem(tor, side, M, 0, t0 + 5.2, fz + 2.5 | 0, 2.9);
  } else {
    // fitted chest plate over a suit
    tor.box(-hw + 1, t0 + 2, fz, hw - 2, tTop - 1, fz, M.plate);
    tor.box(-hw + 2, t0 + 3, fz + 1, hw - 3, tTop - 2, fz + 1, M.hi);
    tor.box(-1, t0 + 1, fz, 0, t0 + 1, fz, M.trim);
    tor.box(-hw + 1, t0 + 2, bz, hw - 2, tTop - 1, bz, M.plate);
    sym(tor, -3, tTop + 0, tz0 + 1, 2, tTop, tz1 - 1, M.main);
    tor.box(-hw, t0, tz0, hw - 1, t0, tz1, M.dark);                                              // sash/belt
    emblem(tor, side, M, 0, t0 + 4.4, fz + 1.6 | 0, cls === 'mender' ? 2.4 : 2.2);
  }

  // ============================================================ HEAD
  const hd = new VoxPart('head');
  const hx0 = -4, hx1 = 3, hz0 = -4, hz1 = 3, hy1 = h0 + 7;
  hd.box(hx0, h0, hz0, hx1, hy1, hz1, M.main);
  hd.box(hx0, h0 + 7, hz0, hx1, h0 + 7, hz1, M.hi);
  // face: dark mask panel and glowing eyes / visor
  if (sol) {
    hd.box(-3, h0 + 2, hz1, 2, h0 + 4, hz1, M.visor);
    hd.box(-1, h0 + 1, hz1, 0, h0 + 6, hz1 + 1, M.hi);                                          // nasal ridge
    sym(hd, 1, h0 + 3, hz1, 2, h0 + 3, hz1, M.glowHi);                                            // eyes
    hd.box(hx0, h0 + 5, hz1, hx1, h0 + 5, hz1 + 1, M.trim);                                        // brow
    sym(hd, -3, h0, hz1, -2, h0 + 1, hz1, M.dark);                                                 // chin vents
    sym(hd, hx0 - 1, h0 + 2, -1, hx0 - 1, h0 + 4, 1, M.hi);                                        // ear discs
    sym(hd, hx0 - 1, h0 + 3, 0, hx0 - 1, h0 + 3, 0, M.glow);
  } else {
    hd.box(-3, h0 + 2, hz1, 2, h0 + 4, hz1, M.visor);
    hd.box(-3, h0 + 3, hz1, 2, h0 + 3, hz1 + 0, M.glow);                                           // full-width cyan visor slit
    hd.box(-2, h0 + 3, hz1, 1, h0 + 3, hz1, M.glowHi);
    hd.box(hx0, h0 + 5, hz1, hx1, h0 + 5, hz1 + 1, M.lo);
    sym(hd, -4, h0 + 4, 1, -4, h0 + 4, 3, M.glow);                                                  // cheek seams
    sym(hd, -3, h0, hz1, -2, h0 + 1, hz1 + 0, M.lo);
  }
  const headExtra = [];
  if (sol) {                                                                                          // ray crest: fan of sun rays
    hd.box(-1, hy1 + 1, -3, 0, hy1 + 3, 2, M.deep);
    hd.box(-1, hy1 + 1, -3, 0, hy1 + 1, 2, M.trim);
    sym(hd, 1, hy1 + 1, -3, 2, hy1 + 2, 0, M.deep);
    sym(hd, 2, hy1 + 1, -4, 3, hy1 + 1, -1, M.trim);
    hd.box(-1, hy1 + 4, -2, 0, hy1 + 4, 1, M.glowHi);
    if (heavy) { hd.box(-1, hy1 + 4, -3, 0, hy1 + 5, 2, M.deep); hd.box(-1, hy1 + 6, -1, 0, hy1 + 6, 0, M.trim); }
    sym(hd, -4, h0 + 6, -4, -4, h0 + 7, -3, M.trim);
  } else {                                                                                            // swept fins + crescent horn
    sym(hd, 4, h0 + 4, -3, 4, h0 + 5, -1, M.lo);
    sym(hd, 5, h0 + 5, -4, 5, h0 + 6, -2, M.trim);
    sym(hd, 6, h0 + 6, -6, 6, h0 + 7, -4, M.trim);
    sym(hd, 6, h0 + 7, -7, 6, h0 + 7, -7, M.glow);
    hd.box(-1, hy1 + 1, -4, 0, hy1 + 2, 1, M.lo);
    hd.box(-1, hy1 + 3, -4, 0, hy1 + 3, -1, M.trim);
    hd.box(-1, hy1 + 1, -5, 0, hy1 + 1, -5, M.glow);
  }
  if (cls === 'marksman') {                                                                           // sensor lens over one eye + hood back
    hd.box(-4, h0 + 3, hz1 - 1, -3, h0 + 5, hz1 + 2, M.dark);
    hd.box(-4, h0 + 4, hz1 + 2, -3, h0 + 4, hz1 + 2, M.glowHi);
    hd.box(-4, h0 + 5, hz1 + 1, -3, h0 + 5, hz1 + 1, M.glow);
  }
  if (cls === 'striker') {                                                                            // cloth face mask
    hd.box(-4, h0, hz1, 3, h0 + 1, hz1 + 1, M.clothDark);
    hd.box(-4, h0, hz1, 3, h0, hz1 + 1, M.deep);
  }
  if (cls === 'mender') {                                                                             // hood trim
    hd.box(hx0, h0 + 6, hz0, hx1, h0 + 7, hz0 + 1, M.cloth);
    hd.box(hx0, h0, hz0, hx1, h0 + 1, hz0 + 0, M.cloth);
  }
  if (pha) { sym(hd, 4, h0 + 5, -1, 5, h0 + 7, 1, M.glow); }
  if (tho) {                                                                                          // horns
    sym(hd, 3, hy1 - 1, -1, 4, hy1, 0, M.lo); sym(hd, 4, hy1 + 1, -1, 4, hy1 + 2, 0, M.hi);
    sym(hd, 4, hy1 + 3, -1, 4, hy1 + 4, 0, M.trim); sym(hd, 3, hy1 + 5, -1, 3, hy1 + 5, 0, M.trim);
  }
  add('head', 'torso', [0, h0, 0], hd);

  // ============================================================ ARMS (left authored, right mirrored)
  const ua = new VoxPart('armL'), fa = new VoxPart('foreL');
  ua.box(hw, yE, az0, hw + armW - 1, yS + 1, az1, M.under);
  fa.box(hw, yE - 5, az0, hw + armW - 1, yE - 1, az1, M.under);
  // vambrace plate on the forearm and hand
  fa.box(hw - (heavy ? 0 : 0), yE - 4, az0 - 1, hw + armW - 1 + (heavy ? 1 : 0), yE - 1, az1 + 1, M.plate);
  fa.box(hw + 1, yE - 5, az0 - 1, hw + armW - 2, yE - 5, az0 - 1, M.trim);
  fa.box(hw, yE - 8, az0, hw + armW - 1, yE - 6, az1, M.lo);                                        // gauntlet fist
  fa.box(hw, yE - 6, az0, hw + armW - 1, yE - 6, az1, M.trim);
  ua.box(hw, yE, az0 - 1, hw + armW - 1, yE + 1, az1 + 1, M.main);                                  // elbow cop
  // pauldron
  if (bast) {
    const w = armW + (heavy ? 4 : 3);
    for (let i = 0; i < 3; i++) {
      const x0 = hw - 2 + i, x1 = hw + w - 2 - i * (heavy ? 1 : 0) - (heavy ? 0 : 0), y0 = yS + 2 - i * 2, y1 = y0 + 1;
      ua.box(x0 - (i === 0 ? 0 : 0), y0 - 0, az0 - 3, x1 + (i === 2 ? 1 : 0) + 1, y1 + 1, az1 + 3, i % 2 ? M.main : M.plate);
    }
    ua.box(hw - 1, yS + 3, az0 - 1, hw + w - 2, yS + 3, az1 + 1, M.hi);
    ua.box(hw + w - 1, yS - 2, az0 - 1, hw + w, yS + 1, az1 + 1, M.lo);
    for (let z = az0; z <= az1; z += 2) ua.set(hw + w, yS - 1, z, M.trim);
    ua.box(hw + 1, yS + 4, az0 + 1, hw + w - 3, yS + 4, az1 - 1, sol ? M.trim : M.glow);              // crest on the top plate
    ua.box(hw + 1, yS + 5, 0, hw + w - 3, yS + 5, 0, sol ? M.deep : M.glowHi);
  } else if (aeg) {
    ua.box(hw - 1, yS + 1, az0 - 1, hw + armW, yS + 2, az1 + 1, M.plate);
    ua.box(hw, yS + 3, az0, hw + armW - 1, yS + 3, az1, M.hi);
    ua.box(hw + armW - 1, yS + 3, 0, hw + armW - 1, yS + 4, 0, M.glowHi);                              // emitter node
    fa.box(hw + (armW >> 1), yE - 3, az1 + 1, hw + (armW >> 1), yE - 2, az1 + 1, M.glowHi);
  } else if (pha) {
    ua.box(hw - 1, yS, az0, hw + armW, yS + 1, az1, M.plate);
    ua.box(hw, yS + 2, az0, hw + armW - 1, yS + 2, az1, M.hi);
    ua.box(hw + armW, yS + 1, az0, hw + armW, yS + 1, az1, M.glow);
    fa.box(hw, yE - 1, az0 - 1, hw + armW - 1, yE - 1, az1 + 1, M.glow);
  } else {                                                                                             // thorn
    ua.box(hw - 1, yS + 1, az0 - 1, hw + armW, yS + 2, az1 + 1, M.plate);
    ua.box(hw + armW, yS + 1, 0, hw + armW + 1, yS + 2, 0, M.lo);                                      // spikes
    ua.box(hw + armW + 1, yS + 3, 0, hw + armW + 1, yS + 4, 0, M.hi);
    ua.box(hw + 1, yS + 3, 0, hw + 1, yS + 5, 0, M.hi); ua.box(hw + 1, yS + 6, 0, hw + 1, yS + 7, 0, M.trim);
    ua.box(hw + 1, yS + 3, -1, hw + 2, yS + 8, 0, M.hi); ua.box(hw + 1, yS + 9, 0, hw + 1, yS + 12, 0, M.crackHi);      // tall shoulder spike
    ua.box(hw + armW, yS + 1, -1, hw + armW + 4, yS + 3, 0, M.hi); ua.box(hw + armW + 5, yS + 2, 0, hw + armW + 6, yS + 2, 0, M.crackHi);
    fa.box(hw + armW, yE - 4, 0, hw + armW + 1, yE - 3, 0, M.hi); fa.box(hw + (armW >> 1), yE - 3, az1 + 1, hw + (armW >> 1), yE - 3, az1 + 2, M.hi);
    ua.box(hw + 1, yE + 2, az1, hw + armW - 2, yS - 1, az1, M.crack);
  }
  // side-coloured trim line on the upper arm
  ua.box(hw, yE + 2, az1, hw + armW - 1, yE + 2, az1, sol ? M.deep : M.glow);
  const sx = hw + armW / 2;
  add('armL', 'torso', [sx, yS, 0], ua);   add('armR', 'torso', [-sx, yS, 0], ua.mirrored('armR'));
  add('foreL', 'armL', [sx, yE, 0], fa);   add('foreR', 'armR', [-sx, yE, 0], fa.mirrored('foreR'));

  // ============================================================ LEGS
  const th_ = new VoxPart('thighL'), sh = new VoxPart('shinL');
  th_.box(1, yK, lz0, legW, yH - 1, lz1, M.under);
  sh.box(1, yA, lz0, legW, yK - 1, lz1, M.under);
  sh.box(1, yA, lz0 - 1, legW, yK - 2, lz1 + 1, M.plate);                                            // greave
  sh.box(1, yK - 1, lz0 - 1, legW, yK - 1, lz1 + 1, M.main);
  sh.box(1, 0, lz0 - 1, legW + (heavy ? 1 : 0), 1, lz1 + 3, M.lo);                                     // boot / sabaton
  sh.box(1, 1, lz1 + 2, legW + (heavy ? 1 : 0), 1, lz1 + 3, M.main);
  sh.box(1, yA, lz0 - 1, legW, yA, lz1 + 1, M.trim);
  th_.box(1, yK + 1, lz0 - 1, legW, yH - 1, lz1 + 1, bast || heavy ? M.plate : M.main);              // thigh guard
  th_.box(1, yK, lz1 + 1, legW, yK + 1, lz1 + 2, M.main);                                              // kneecap
  if (heavy || bast) {                                                                                 // tasset
    th_.box(0, yK + 2, lz1 + 1, legW + 1, yH - 1, lz1 + 2, M.plate);
    th_.box(1, yK + 2, lz1 + 3, legW, yK + 3, lz1 + 3, M.trim);
  }
  if (aeg) { th_.box(legW, yK + 2, 0, legW, yK + 3, 0, M.glowHi); sh.box(legW + 1, yK - 3, 0, legW + 1, yK - 2, 0, M.glow); }
  if (pha) { sh.box(1, yA + 1, lz0 - 1, legW, yA + 1, lz1 + 1, M.glow); }
  if (tho) { th_.box(1, yK, lz1 + 3, legW, yK + 1, lz1 + 3, M.hi); th_.box(2, yK, lz1 + 4, legW - 1, yK, lz1 + 5, M.trim);
    sh.box(legW + 1, yA + 2, 0, legW + 2, yA + 3, 0, M.hi); sh.box(1, yA + 1, lz0 - 1, legW, yK - 3, lz0 - 1, M.crack); }
  add('thighL', 'hips', [legW / 2 + 0.5, yH, 0], th_); add('thighR', 'hips', [-legW / 2 - 0.5, yH, 0], th_.mirrored('thighR'));
  add('shinL', 'thighL', [legW / 2 + 0.5, yK, 0], sh); add('shinR', 'thighR', [-legW / 2 - 0.5, yK, 0], sh.mirrored('shinR'));

  // ============================================================ ARMOUR KITS on torso / pelvis
  if (bast) {
    tor.box(-hw + 1, tTop - 2, fz + 1, hw - 2, tTop - 2, fz + 1, M.hi);
    tor.box(-hw, t0 + 1, tz0, hw - 1, t0 + 1, tz1, M.main);
  }
  if (aeg) {
    for (const x of [-hw + 2, hw - 3]) tor.box(x, tTop - 2, fz + 1, x + 1, tTop - 1, fz + 1, M.glowHi);   // chest emitter nodes
    tor.box(-hw + 1, t0 + 3, bz - 1, hw - 2, t0 + 3, bz - 1, M.glow);
    tor.box(-1, t0 + 4, bz - 1, 0, tTop - 2, bz - 1, M.glow);
    sym(tor, -hw - 0, t0 + 1, 0, -hw - 0, t0 + 3, 0, M.glow);
    pel.box(-legW - 1, yH - 1, 0, legW, yH - 1, 0, M.glow);
  }
  if (pha) {
    tor.box(-hw, t0 + 3, tz0, hw - 1, t0 + 3, tz1, M.glow);
    tor.box(-hw, t0 + 6, tz0, hw - 1, t0 + 6, tz1, M.glow);
    for (let x = -hw; x < hw; x += 2) tor.box(x, t0 + 2, fz + 1, x, t0 + 2, fz + 1, M.hi);
  }
  if (tho) {
    sym(tor, 2, tTop - 1, fz + 1, hw - 3, tTop - 1, fz + 2, M.hi);
    for (const [x, y] of [[-hw + 2, t0 + 3], [hw - 3, t0 + 3], [-1, t0 + 6], [0, t0 + 6]]) tor.box(x, y, fz + 1, x, y + 1, fz + 3, M.hi);
    for (let i = 0; i < 4; i++) tor.box(-3 + i * 2 - 1, tTop + 0, bz - 1 - (i % 2), -3 + i * 2 - 1, tTop + 6 + (i % 2) * 3, bz - 1 - (i % 2), M.hi), tor.box(-3 + i * 2 - 1, tTop + 7 + (i % 2) * 3, bz - 1 - (i % 2), -3 + i * 2 - 1, tTop + 9 + (i % 2) * 3, bz - 1 - (i % 2), M.crackHi); // back spines
    tor.box(-hw + 1, t0 + 2, fz, -hw + 4, t0 + 2, fz, M.crack); tor.box(hw - 5, t0 + 4, fz, hw - 2, t0 + 4, fz, M.crack);
    tor.box(-2, t0 + 3, fz, -2, t0 + 4, fz, M.crackHi); tor.box(1, t0 + 6, fz, 1, t0 + 8, fz, M.crack);
    tor.box(-3, t0 + 5, bz, 4, t0 + 5, bz, M.crack); tor.box(0, t0 + 1, bz, 0, t0 + 4, bz, M.crack);
  }
  add('torso', 'hips', [0, t0, 0], tor);

  // ============================================================ CLASS GEAR
  const out = { parts, B, M, side, cls, armor, dims: { yA, yK, yH, t0, tTop, h0, yS, yE, hw, armW, az0, az1, legW } };
  const handX = hw + armW / 2, handY = yE - 6.5;     // grip point (left); right = -handX
  out.grip = { x: handX, y: handY, z: 0 };

  if (cls === 'vanguard') {
    // MAUL: handle along +Y from the grip, held in the right hand
    const w = new VoxPart('maul');
    w.box(-1, -7, -1, 0, 24, 0, M.dark);
    for (let y = -6; y < 22; y += 6) w.box(-1, y, -1, 0, y, 0, M.trim);
    w.box(-2, -8, -2, 1, -7, 1, M.main);
    w.box(-6, 24, -4, 5, 31, 3, M.lo);
    w.box(-7, 25, -3, 6, 30, 2, M.main);
    w.box(-7, 27, -3, 6, 28, 2, M.dark, { hole: (x, y, z) => x > -6 && x < 5 });
    w.box(-9, 25, -3, -8, 30, 2, M.hi); w.box(7, 25, -3, 8, 30, 2, M.hi);
    w.box(-10, 26, -2, -10, 29, 1, M.glow); w.box(9, 26, -2, 9, 29, 1, M.glow);                        // strike faces glow
    w.box(-3, 32, -2, 2, 32, 1, M.trim); w.box(-1, 33, -1, 0, 35, 0, M.trim);
    w.box(-6, 31, -4, 5, 31, -4, M.trim); w.box(-6, 31, 3, 5, 31, 3, M.trim);
    if (sol) { emblem(w, side, M, 0, 27.5, 4, 2.2); } else { emblem(w, side, M, 0, 27.5, 4, 2.2); }
    add('wpnR', 'foreR', [-handX, handY, 0.5], w, { rot: [0.55, 0, 0], muzzle: [0, 28, 0] });
    // TOWER SHIELD on the left forearm
    const s = new VoxPart('shield');
    for (let y = -11; y <= 10; y++) {
      const hwid = y > 6 ? 6 - (y - 6) : (y < -8 ? 6 + (y + 8) : 7);            // pointed bottom/top corners
      const half = Math.max(2, hwid);
      s.box(-half, y, 0, half - 1, y, 1, M.main);
    }
    s.box(-7, -9, 2, 6, 8, 2, M.plate, { hole: (x, y) => y > 6 && Math.abs(x + 0.5) > 6 - (y - 6) });
    s.shape(-8, -12, 3, 7, 11, 3, (x, y) => { const w2 = y > 7 ? 5 - (y - 7) : (y < -8 ? 5 + (y + 8) : 6); return Math.abs(x + 0.5) <= w2 && y >= -9 && y <= 10; }, M.deep);
    s.box(-6, 9, 4, 5, 9, 4, M.trim); s.box(-6, -10, 4, 5, -10, 4, M.trim);                               // rim
    s.box(-7, -8, 4, -7, 8, 4, M.trim); s.box(6, -8, 4, 6, 8, 4, M.trim);
    s.box(-1, -9, 4, 0, 8, 4, M.trim);
    emblem(s, side, M, 0, 0.5, 5, 4.4);
    for (const y of [-7, 7]) for (const x of [-6, 5]) s.set(x, y, 5, M.glowHi);
    out.shieldSize = 22;
    add('shield', 'foreL', [handX - 3, handY + 3, 4], s, { rot: [0.5, 0.2, 0], gripHand: true });
    // BACK: sun-forge pack / void reactor
    const pk = new VoxPart('pack');
    pk.box(-5, t0 + 1, bz - 4, 4, tTop - 3, bz - 1, M.lo);
    pk.box(-4, t0 + 2, bz - 5, 3, tTop - 4, bz - 5, M.main);
    pk.box(-4, tTop - 2, bz - 4, -3, tTop + 3, bz - 3, M.dark); pk.box(2, tTop - 2, bz - 4, 3, tTop + 3, bz - 3, M.dark);
    pk.box(-4, tTop + 3, bz - 4, -3, tTop + 3, bz - 3, M.glow); pk.box(2, tTop + 3, bz - 4, 3, tTop + 3, bz - 3, M.glow);
    pk.box(-3, t0 + 3, bz - 5, 2, t0 + 3, bz - 5, M.glow); pk.box(-3, t0 + 5, bz - 5, 2, t0 + 5, bz - 5, M.glow);
    pk.box(-5, t0 + 1, bz - 4, 4, t0 + 1, bz - 4, M.trim);
    add('pack', 'torso', [0, t0, bz], pk);
    // tabard
    tabard(M, side, add, yH, tz1 + 1, legW + 0, 9, 'tabF', true);
  }
  if (cls === 'marksman') {
    const r = new VoxPart('rifle');   // barrel along +Y. grip at origin
    r.box(-1, -5, -2, 0, 0, 1, M.dark);                                                  // stock end
    r.box(-1, 0, -2, 0, 5, 1, M.lo); r.box(-1, 5, -1, 0, 24, 0, M.dark);                // receiver + long barrel
    r.box(-1, 5, 1, 0, 14, 1, M.main); r.box(-1, 5, -2, 0, 14, -2, M.main);
    r.box(-1, 6, 2, 0, 12, 2, M.glow);                                                   // rail core
    r.box(-1, 25, -1, 0, 26, 0, M.trim);
    r.box(-1, 22, -1, 0, 28, 0, M.lo, { hole: (x, y) => y > 25 });
    r.box(-1, 27, -2, 0, 28, 1, M.glowHi);
    r.box(-1, 3, -3, 0, 4, -3, M.hi); r.box(-1, 8, 3, 0, 15, 4, M.lo);                  // scope
    r.box(-1, 9, 4, 0, 14, 4, M.dark); r.box(-1, 15, 3, 0, 15, 4, M.glowHi);
    r.box(-1, -4, 2, 0, -1, 2, M.main);
    add('wpnR', 'foreR', [-handX, handY, 0.5], r, { rot: [1.15, 0, 0], muzzle: [0, 29, 0] });
    // long cloak: three chained segments
    cape(M, side, add, hw, tTop, bz, t0, 3, hw - 1);
    sym(tor, -hw, tTop - 1, tz0, -hw + 1, tTop, tz1, M.cloth);
    tor.box(-hw, tTop - 1, bz, hw - 1, tTop, bz - 1, M.cloth);
    tabard(M, side, add, yH, tz1 + 1, 3, 7, 'tabF', true);
  }
  if (cls === 'striker') {
    const bl = new VoxPart('blade');   // short energy blade along +Y
    bl.box(-1, -4, -1, 0, 0, 0, M.dark); bl.box(-2, 1, -2, 1, 1, 1, M.trim);             // hilt + guard
    bl.box(-1, 2, -1, 0, 16, 0, M.lo);
    bl.box(-1, 3, 1, 0, 15, 1, M.glow);
    bl.box(-1, 17, -1, 0, 17, 0, M.glow); bl.box(-1, 18, 0, 0, 19, 0, M.glow);
    bl.box(-1, 3, -2, 0, 12, -2, M.glow);
    add('wpnR', 'foreR', [-handX, handY, 0.5], bl, { rot: [1.2, 0, 0], muzzle: [0, 18, 0] });
    add('wpnL', 'foreL', [handX, handY, 0.5], bl.mirrored('blade'), { rot: [1.2, 0, 0], muzzle: [0, 18, 0] });
    // scarf: ribbon chain from the neck
    scarf(M, side, add, tTop, bz, 4, 'scarf');
    sym(tor, -3, tTop, tz0, 2, tTop + 0, tz1, M.clothDark);
    tabard(M, side, add, yH, tz1 + 1, 2, 5, 'tabF', true);
    tor.box(-hw, t0 + 1, tz0, hw - 1, t0 + 1, tz1, M.deep);
  }
  if (cls === 'mender') {
    const st = new VoxPart('staff');
    st.box(-1, -8, -1, 0, 36, 0, M.dark);
    for (let y = -6; y < 34; y += 8) st.box(-1, y, -1, 0, y, 0, M.trim);
    st.box(-2, 36, -2, 1, 37, 1, M.trim); st.box(-2, 38, -2, 1, 41, 1, M.glowHi);
    st.box(-1, 42, -1, 0, 42, 0, M.glowHi);
    // sun / moon cradle
    if (sol) { for (let a = 0; a < 8; a++) { const x = Math.round(Math.cos(a * Math.PI / 4) * 4 - 0.5), y = 40 + Math.round(Math.sin(a * Math.PI / 4) * 4 - 0.5); st.box(x, y, -1, x, y, 0, M.trim); } }
    else { crescent(st, 0, 40, 0, 5, M.trim); crescent(st, 0, 40, -1, 5, M.trim); }
    add('wpnR', 'foreR', [-handX, handY, 0.5], st, { rot: [0.55, 0, 0], muzzle: [0, 40, 0] });
    // projector backpack with dish
    const pk = new VoxPart('pack');
    pk.box(-4, t0 + 2, bz - 3, 3, tTop - 2, bz - 1, M.lo);
    pk.box(-3, t0 + 3, bz - 4, 2, tTop - 3, bz - 4, M.main);
    pk.box(-1, tTop - 1, bz - 3, 0, tTop + 2, bz - 2, M.dark);
    // dish (stepped ring) behind the head pointing up/back
    for (let x = -5; x <= 4; x++) for (let z = -3; z <= 2; z++) {
      const d = Math.hypot(x + 0.5, (z + 0.5) * 1.3);
      if (d <= 5.2 && d >= 3.4) pk.set(x, tTop + 3, bz - 2 + z, M.trim);
      else if (d < 3.4 && d >= 1.5) pk.set(x, tTop + 3, bz - 2 + z, M.lo);
      else if (d < 1.5) pk.set(x, tTop + 4, bz - 2 + z, M.glowHi);
    }
    pk.box(-3, t0 + 3, bz - 5, 2, t0 + 3, bz - 5, M.glow);
    add('pack', 'torso', [0, t0, bz], pk);
    // robe skirt front/back panels
    tabard(M, side, add, yH, tz1 + 1, 4, 10, 'tabF', true, true);
    out.orbs = true;
  }
  // ============================================================ ARMOUR EXTRAS: ribbons / ghost parts
  if (pha) {
    ribbon(M, side, add, 'ribA', 'torso', [sx - 1, yS - 1, bz], 6, 3, 0);
    ribbon(M, side, add, 'ribB', 'torso', [-sx + 1, yS - 1, bz], 6, 3, 0);
    ribbon(M, side, add, 'ribC', 'hips', [legW, yH, tz0 + 1], 7, 2, 1);
    ribbon(M, side, add, 'ribD', 'hips', [-legW - 1, yH, tz0 + 1], 7, 2, 1);
  }
  out.top = h0 + 8;
  out.muzzleDefault = [0, tTop - 2, tz1 + 6];
  return out;
}

// ---- soft parts ---------------------------------------------------------------
function tabard(M, side, add, yH, z, halfW, len, name, front, robe) {
  const v = new VoxPart(name);
  const cl = side === 'sol' ? M.cloth : M.clothDark;
  v.box(-halfW, yH - len + 2, 0, halfW - 1, yH + 0, 0, cl, { grad: [0.78, 1] });
  v.box(-halfW, yH - len + 2, 0, halfW - 1, yH - len + 2, 0, side === 'sol' ? M.deep : M.glow);
  v.box(-halfW, yH - len + 2, 0, -halfW, yH, 0, side === 'sol' ? M.deep : M.trim);
  v.box(halfW - 1, yH - len + 2, 0, halfW - 1, yH, 0, side === 'sol' ? M.deep : M.trim);
  if (side === 'sol') { v.box(-1, yH - len + 4, 0, 0, yH - 1, 0, M.deep); v.box(-1, yH - 3, 0, 0, yH - 3, 0, M.glow); }
  else { v.box(-1, yH - len + 4, 0, 0, yH - 1, 0, M.trim); v.box(-1, yH - 3, 0, 0, yH - 3, 0, M.glow); }
  if (robe) { v.box(-halfW, yH - len + 2, 0, halfW - 1, yH - len + 3, 0, M.deep); }
  add(name, 'hips', [0, yH, z + 0], v, { cloth: { amp: 0.5, front: true } });
  add('tabB', 'hips', [0, yH, -z - 6], (() => {
    const b = new VoxPart('tabB'); b.box(-halfW + 1, yH - len + 3, 0, halfW - 2, yH, 0, M.clothDark, { grad: [0.7, 1] });
    b.box(-halfW + 1, yH - len + 3, 0, halfW - 2, yH - len + 3, 0, side === 'sol' ? M.glow : M.trim); return b;
  })(), { cloth: { amp: 0.5, front: false } });
}
function cape(M, side, add, hw, tTop, bz, t0, n, halfW) {
  let parent = 'torso', py = tTop, pz = bz - 1;
  for (let i = 0; i < n; i++) {
    const v = new VoxPart('cape' + i);
    const len = 8, w = halfW - (i ? 0 : 0) + (i > 0 ? 1 : 0);
    const cl = i % 2 ? M.clothDark : M.cloth;
    v.box(-w, py - len + 1, pz - 1, w - 1, py, pz, side === 'sol' ? cl : M.cloth, { grad: [0.72, 1] });
    v.box(-w, py - len + 1, pz - 1, w - 1, py - len + 1, pz, side === 'sol' ? M.deep : M.glow);
    if (i === 0) v.box(-w, py - 1, pz - 1, w - 1, py, pz, M.main);
    add('cape' + i, parent, [0, py, pz], v, { cloth: { amp: 0.45 + i * 0.35, lag: i, chain: true } });
    parent = 'cape' + i; py = py - len + 1; pz = pz - 0;
  }
}
function scarf(M, side, add, tTop, bz, n, name) {
  let parent = 'torso', py = tTop - 1, pz = bz - 1;
  for (let i = 0; i < n; i++) {
    const v = new VoxPart(name + i);
    const w = 2 - (i > 1 ? 1 : 0);
    v.box(-w, py - 1, pz - 4, w - 1, py, pz, i % 2 ? M.deep : M.clothDark);
    if (i === n - 1) v.box(-w, py - 1, pz - 4, w - 1, py - 1, pz - 4, M.glow);
    // scarf trails BACKWARDS (in -z) as it hangs
    add(name + i, parent, [0, py, pz], v, { cloth: { amp: 0.5 + i * 0.3, lag: i, chain: true, trail: true } });
    parent = name + i; pz = pz - 4; py = py - 0;
  }
}
function ribbon(M, side, add, name, parent, piv, len, w, dir) {
  let par = parent, py = piv[1], pz = piv[2], px = piv[0];
  for (let i = 0; i < 3; i++) {
    const v = new VoxPart(name + i);
    const seg = Math.ceil(len / 3) + 1;
    v.box(Math.floor(px) - 0, py - (dir ? seg : 1), pz - (dir ? 1 : seg + 2), Math.floor(px) + 0, py, pz, i % 2 ? M.glow : M.hi);
    v.box(Math.floor(px), py - (dir ? seg : 1), pz - (dir ? 1 : seg + 2), Math.floor(px) + 1, py - (dir ? seg : 1), pz - (dir ? 1 : seg + 2), M.glowHi);
    add(name + i, par, [px, py, pz], v, { cloth: { amp: 0.6 + i * 0.3, lag: i, chain: true, trail: !dir }, ribbon: true });
    par = name + i; if (dir) py -= seg; else pz -= seg + 2;
  }
}
