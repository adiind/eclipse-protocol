// Grid geometry: blocking, line of sight, cover, breadth-first pathing. Pure functions over a snapshot `g = mkGrid(match)`.
import { GRID } from '../../shared/data.js';

export const idx = (x, y) => y * GRID + x;
export const inB = (x, y) => x >= 0 && y >= 0 && x < GRID && y < GRID;
export const cheb = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));
/** Side-relative tie-break key: Umbra sees the 180-degree rotated ordering, so ties never favour one side. */
export const sk = (side, x, y) => (side === 'sol' ? y * GRID + x : (GRID - 1 - y) * GRID + (GRID - 1 - x));

const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]];
const dirsFor = (side) => (side === 'sol' ? DIRS : DIRS.map(([a, b]) => [-a, -b]));

/** Snapshot of the board right now (rebuild after anything moves or dies). */
export function mkGrid(m) {
  const N = GRID * GRID, st = m.state;
  const blocked = new Uint8Array(N), opaque = new Uint8Array(N), high = new Uint8Array(N), hazard = new Uint8Array(N);
  const coverBlock = new Uint8Array(N), occ = new Int16Array(N).fill(-1), objAt = new Int16Array(N).fill(-1);
  const portalAt = new Int16Array(N).fill(-1);
  for (let y = 0; y < GRID; y++) for (let x = 0; x < GRID; x++) {
    const ch = m.arena.cells[y][x], i = idx(x, y);
    if (ch === '#') { blocked[i] = 1; opaque[i] = 1; coverBlock[i] = 1; }
    else if (ch === '~') blocked[i] = 1;
    else if (ch === '^') high[i] = 1;
    else if (ch === '!') hazard[i] = 1;
  }
  st.objects.forEach((o, k) => {
    if (o.destroyed) return;
    const i = idx(o.x, o.y);
    if (o.type === 'portal') { portalAt[i] = k; return; }
    blocked[i] = 1; objAt[i] = k;
    if (o.type === 'barricade' || o.type === 'turret') opaque[i] = 1;
    if (o.type === 'barricade') coverBlock[i] = 1;
  });
  st.units.forEach((u, k) => { if (u.alive) occ[idx(u.x, u.y)] = k; });
  return { blocked, opaque, high, hazard, coverBlock, occ, objAt, portalAt };
}

// Sight line. Where the ideal line passes exactly between two cells (a rounding tie) both cells are candidates and
// the line is blocked only if every candidate is opaque. That rule is invariant under 180-degree rotation and under
// swapping the endpoints, so neither side gets a rounding advantage.
function lineClear(g, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, n = Math.max(Math.abs(dx), Math.abs(dy));
  const cand = (a, d, i) => {
    const num = 2 * d * i + n;                 // round(a + d*i/n) with .5 ties split into both neighbours
    return num % (2 * n) === 0 ? [a + num / (2 * n) - 1, a + num / (2 * n)] : [a + Math.floor(num / (2 * n))];
  };
  for (let i = 1; i < n; i++) {
    let open = false;
    for (const cx of cand(ax, dx, i)) for (const cy of cand(ay, dy, i)) if (!g.opaque[idx(cx, cy)]) open = true;
    if (!open) return false;
  }
  return true;
}
/** Symmetric line of sight. Endpoints never block. */
export const los = (g, ax, ay, bx, by) => lineClear(g, ax, ay, bx, by);

/** Ranged cover: target orthogonally next to a wall/barricade that lies strictly on the attacker's side. */
export function hasCover(g, ax, ay, tx, ty) {
  if (tx + 1 < GRID && g.coverBlock[idx(tx + 1, ty)] && ax > tx) return true;
  if (tx - 1 >= 0 && g.coverBlock[idx(tx - 1, ty)] && ax < tx) return true;
  if (ty + 1 < GRID && g.coverBlock[idx(tx, ty + 1)] && ay > ty) return true;
  if (ty - 1 >= 0 && g.coverBlock[idx(tx, ty - 1)] && ay < ty) return true;
  return false;
}

/** BFS from (sx,sy). Other living units block; diagonal steps may not cut blocked corners. */
export function bfs(g, sx, sy, side, limit = 99) {
  const dist = new Int16Array(GRID * GRID).fill(-1), par = new Int16Array(GRID * GRID).fill(-1);
  const q = [idx(sx, sy)]; dist[q[0]] = 0;
  const dirs = dirsFor(side);
  for (let h = 0; h < q.length; h++) {
    const c = q[h], x = c % GRID, y = (c / GRID) | 0;
    if (dist[c] >= limit) continue;
    for (const [dx, dy] of dirs) {
      const nx = x + dx, ny = y + dy;
      if (!inB(nx, ny)) continue;
      const ni = idx(nx, ny);
      if (dist[ni] >= 0 || g.blocked[ni] || g.occ[ni] >= 0) continue;
      if (dx && dy && (g.blocked[idx(x + dx, y)] || g.blocked[idx(x, y + dy)])) continue;
      dist[ni] = dist[c] + 1; par[ni] = c; q.push(ni);
    }
  }
  return { dist, par, sx, sy };
}
export function pathTo(bf, tx, ty) {
  const out = []; let c = idx(tx, ty);
  if (bf.dist[c] < 0) return null;
  while (c !== -1) { out.push([c % GRID, (c / GRID) | 0]); c = bf.par[c]; }
  return out.reverse();
}
/** Cells reachable within `n` steps (excluding the start). */
export function reachCells(bf, n) {
  const out = [];
  for (let i = 0; i < bf.dist.length; i++) if (bf.dist[i] > 0 && bf.dist[i] <= n) out.push({ x: i % GRID, y: (i / GRID) | 0, d: bf.dist[i] });
  return out;
}
export const free = (g, x, y) => inB(x, y) && !g.blocked[idx(x, y)] && g.occ[idx(x, y)] < 0;
