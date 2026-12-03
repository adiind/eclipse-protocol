// ECLIPSE PROTOCOL — pixel minimap of an arena layout, drawn on a canvas. (UI owner)
// Uses buildArena(), so it always shows exactly what the engine will build for these item toggles.
import { GRID, ARENAS, SIDES, CLASSES } from '/shared/data.js';
import { buildArena } from '/shared/arenas.js';

const hex = (c) => { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const mix = (a, b, t) => { const A = hex(a), B = hex(b); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`; };

/** Colours used for objects, also exported so legends / item chips match the map. */
export const MAP_COLORS = {
  shrine: '#6ee7a0', core: '#ffe14a', barrel: '#ff5d4d', turret: '#c9d2e3', portal: '#c084fc',
  barricade: '#c79a62', relic: '#ffffff', hazard: '#ff8a1f', ring: '#ff5d6c',
};
export const ITEM_COLOR = {
  shrines: MAP_COLORS.shrine, cores: MAP_COLORS.core, barrels: MAP_COLORS.barrel, turrets: MAP_COLORS.turret, portals: MAP_COLORS.portal,
  barricades: MAP_COLORS.barricade, hazards: MAP_COLORS.hazard, relic: MAP_COLORS.relic, ring: MAP_COLORS.ring,
};

/**
 * @param {HTMLCanvasElement} canvas
 * @param {string} arenaId
 * @param {object} items   config.items toggles
 * @param {{ cell?: number, roster?: string[], detail?: boolean }} opts  cell = canvas pixels per arena cell
 */
export function drawMinimap(canvas, arenaId, items = {}, opts = {}) {
  const c = opts.cell || 10;
  const detail = opts.detail !== false && c >= 8;
  const size = GRID * c;
  if (canvas.width !== size) { canvas.width = size; canvas.height = size; }
  const g = canvas.getContext('2d');
  let arena;
  try { arena = buildArena(arenaId, items); } catch { return; }
  const th = (ARENAS[arenaId] || {}).theme || { ground: '#444a5a', accent: '#ffffff', sky: ['#000', '#111', '#222'] };
  const dark = '#07080f';
  const floorA = mix(th.ground, dark, 0.62), floorB = mix(th.ground, dark, 0.68);
  const wallTop = mix(th.ground, '#ffffff', 0.38), wallSide = mix(th.ground, dark, 0.25);
  const highA = mix(th.ground, '#ffffff', 0.05), highEdge = mix(th.ground, '#ffffff', 0.45);
  const pit = mix(th.accent, dark, 0.86), pitGlow = mix(th.accent, dark, 0.55);
  const px = Math.max(1, Math.round(c / 8));

  g.fillStyle = dark; g.fillRect(0, 0, size, size);
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const ch = arena.cells[y][x];
      const X = x * c, Y = y * c;
      g.fillStyle = (x + y) % 2 ? floorA : floorB; g.fillRect(X, Y, c, c);
      if (ch === '#') {
        g.fillStyle = wallSide; g.fillRect(X, Y, c, c);
        g.fillStyle = wallTop; g.fillRect(X, Y, c, c - Math.max(1, Math.round(c * 0.3)));
      } else if (ch === '^') {
        g.fillStyle = highA; g.fillRect(X, Y, c, c);
        g.fillStyle = highEdge; g.fillRect(X, Y, c, px); g.fillRect(X, Y, px, c);
        if (detail) { g.fillRect(X + c / 2 - px, Y + c / 2 - px, px * 2, px); g.fillRect(X + c / 2 - px * 2, Y + c / 2, px, px); g.fillRect(X + c / 2 + px, Y + c / 2, px, px); }
      } else if (ch === '~') {
        g.fillStyle = pit; g.fillRect(X, Y, c, c);
        g.fillStyle = pitGlow; g.fillRect(X + px, Y + c - px * 2, c - px * 2, px);
        g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(X, Y, c, px * 2);
      } else if (ch === '!') {
        g.fillStyle = mix(MAP_COLORS.hazard, dark, 0.55); g.fillRect(X, Y, c, c);
        g.fillStyle = MAP_COLORS.hazard;
        if (detail) { for (let i = -c; i < c; i += px * 3) for (let k = 0; k < c; k += px) { const xx = X + i + k; if (xx >= X && xx < X + c) g.fillRect(xx, Y + c - px - k, px, px); } }
        else g.fillRect(X + px, Y + px, c - px * 2, c - px * 2);
      }
    }
  }
  // relic zone
  if (arena.relicZone.length) {
    const z0 = 6 * c, zs = 3 * c;
    g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(z0, z0, zs, zs);
    g.fillStyle = 'rgba(255,255,255,0.75)';
    for (let i = 0; i < zs; i += px * 2) { g.fillRect(z0 + i, z0, px, px); g.fillRect(z0 + i, z0 + zs - px, px, px); g.fillRect(z0, z0 + i, px, px); g.fillRect(z0 + zs - px, z0 + i, px, px); }
  }
  // objects
  for (const o of arena.objects) {
    const X = o.x * c, Y = o.y * c, col = MAP_COLORS[o.type] || '#fff';
    const m = Math.max(1, Math.round(c * 0.2)), s = c - m * 2;
    g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(X + m, Y + m + px, s, s);
    g.fillStyle = col;
    if (!detail) { g.fillRect(X + m, Y + m, s, s); continue; }
    const t = Math.max(px, Math.round(s / 3));
    if (o.type === 'shrine') { g.fillRect(X + m + t, Y + m, s - 2 * t, s); g.fillRect(X + m, Y + m + t, s, s - 2 * t); }
    else if (o.type === 'core') { g.fillRect(X + m + t, Y + m, s - 2 * t, s); g.fillRect(X + m, Y + m + t, s, s - 2 * t); g.fillStyle = '#fff'; g.fillRect(X + m + t, Y + m + t, s - 2 * t, s - 2 * t); }
    else if (o.type === 'barrel') { g.fillRect(X + m, Y + m, s, s); g.fillStyle = '#3a0d0a'; g.fillRect(X + m, Y + m + t, s, Math.max(px, s - 2 * t)); }
    else if (o.type === 'turret') { g.fillRect(X + m, Y + m, s, s); g.fillStyle = '#1a1f2e'; g.fillRect(X + m + t, Y + m + t, s - 2 * t, s - 2 * t); }
    else if (o.type === 'portal') { g.fillRect(X + m, Y + m, s, s); g.fillStyle = '#1b0b33'; g.fillRect(X + m + px, Y + m + px, s - 2 * px, s - 2 * px); g.fillStyle = col; g.fillRect(X + m + t, Y + m + t, s - 2 * t, s - 2 * t); }
    else if (o.type === 'barricade') { g.fillRect(X + px, Y + m + t - px, c - px * 2, s - 2 * t + px * 2); g.fillStyle = '#5c4326'; g.fillRect(X + px, Y + c / 2, c - px * 2, px); }
    else if (o.type === 'relic') { g.fillRect(X + m + t, Y + m - px, s - 2 * t, s + px * 2); g.fillRect(X + m - px, Y + m + t, s + px * 2, s - 2 * t); g.fillStyle = '#0a0c14'; g.fillRect(X + m + t, Y + m + t, s - 2 * t, s - 2 * t); }
    else g.fillRect(X + m, Y + m, s, s);
  }
  // spawns
  const roster = opts.roster || [];
  for (const side of ['sol', 'umb']) {
    for (const cls of roster) {
      const sp = arena.spawns[side][cls];
      if (!sp || !CLASSES[cls]) continue;
      const X = sp.x * c, Y = sp.y * c, m = Math.max(1, Math.round(c * 0.2));
      g.fillStyle = '#05060b'; g.fillRect(X + m - px, Y + m - px, c - 2 * m + 2 * px, c - 2 * m + 2 * px);
      g.fillStyle = SIDES[side].color; g.fillRect(X + m, Y + m, c - 2 * m, c - 2 * m);
    }
  }
  // collapse ring: the edge that burns first
  if (items.ring !== false) {
    g.fillStyle = MAP_COLORS.ring;
    const step = detail ? px * 4 : px * 2, len = detail ? px * 2 : px;
    for (let i = 0; i < size; i += step) { g.fillRect(i, 0, len, px); g.fillRect(i, size - px, len, px); g.fillRect(0, i, px, len); g.fillRect(size - px, i, px, len); }
  }
}

/** How many of each item this arena has when everything is switched on. */
export function itemCounts(arenaId) {
  const a = buildArena(arenaId, {});
  const n = { shrines: 0, cores: 0, barrels: 0, turrets: 0, portals: 0, barricades: 0, hazards: a.hazardCells.length, relic: 0, ring: 1 };
  const byType = { shrine: 'shrines', core: 'cores', barrel: 'barrels', turret: 'turrets', portal: 'portals', barricade: 'barricades', relic: 'relic' };
  for (const o of a.objects) n[byType[o.type]]++;
  return n;
}
