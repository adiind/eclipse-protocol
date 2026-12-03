// Drill Bot: a scripted commander that sees exactly what a model sees (viewFor) and nothing else.
import { GRID, cellName, parseCell } from '../../shared/data.js';
import { viewFor } from './view.js';

const CLS_W = { mender: 30, marksman: 22, striker: 12, vanguard: 0 };
const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const P = (n) => parseCell(n);
const SOLID = new Set('#~HPXBTtER');

export function botOrders(match, side) {
  const v = viewFor(match, side);
  const orders = [];
  const sign = side === 'sol' ? 1 : -1;
  const skey = (c) => (side === 'sol' ? c.y * GRID + c.x : (GRID - 1 - c.y) * GRID + (GRID - 1 - c.x));
  const grid = v.map.map((r) => r.split(''));
  const staticBlocked = (x, y) => SOLID.has(grid[y][x]);

  // ---- danger cells (hazard about to erupt, ring about to burn)
  const dangerSet = new Set();
  if (v.hazard.firesThisRound) v.hazard.cells.forEach((c) => dangerSet.add(c));
  const inset = v.ring.inset + (v.ring.shrinksIn === 0 && v.ring.inset < 5 ? 1 : 0);
  const outsideRing = (c) => inset > 0 && (c.x < inset || c.x > GRID - 1 - inset || c.y < inset || c.y > GRID - 1 - inset);
  const danger = (name) => dangerSet.has(name) || outsideRing(P(name));

  // ---- distance map from a destination over the static map
  const distCache = new Map();
  function distFrom(t) {
    const key = `${t.x},${t.y}`;
    if (distCache.has(key)) return distCache.get(key);
    const d = Array.from({ length: GRID }, () => Array(GRID).fill(99));
    d[t.y][t.x] = 0; const q = [[t.x, t.y]];
    for (let h = 0; h < q.length; h++) {
      const [x, y] = q[h];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const nx = x + dx, ny = y + dy;
        if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= GRID || ny >= GRID || d[ny][nx] !== 99) continue;
        if (staticBlocked(nx, ny) && !(nx === t.x && ny === t.y)) continue;
        if (dx && dy && (staticBlocked(x + dx, y) || staticBlocked(x, y + dy))) continue;
        d[ny][nx] = d[y][x] + 1; q.push([nx, ny]);
      }
    }
    distCache.set(key, d); return d;
  }

  // nearest first, ties by the side-relative cell order, so neither side gets a fixed-id advantage
  const nearFirst = (list) => (list || []).slice().sort((a, b) => (a.dist ?? 0) - (b.dist ?? 0) || skey(P(a.cell)) - skey(P(b.cell)));
  const enemyById = new Map(v.enemies.map((e) => [e.id, e]));
  const expected = {};                        // damage already planned against each enemy
  const claimedCells = new Set(), claimedObjs = new Set(), spent = new Set();
  const own = v.own.slice().sort((a, b) => ['marksman', 'striker', 'vanguard', 'mender'].indexOf(a.cls) - ['marksman', 'striker', 'vanguard', 'mender'].indexOf(b.cls));
  const relicCells = v.relicZone.map(P).filter((c) => !staticBlocked(c.x, c.y)).sort((a, b) => skey(a) - skey(b));

  // ---- recon under fog
  if (v.fog && v.reconReady && (!v.enemies.length || v.lastSeen.length)) {
    orders.push({ type: 'recon', cell: v.enemies.length ? v.enemies[0].cell : (v.lastSeen[0] ? v.lastSeen[0].cell : 'H8') });
  }

  function targetScore(e, u) {
    const reachers = own.filter((o) => (o.targets.find((t) => t.id === e.id) || {}).reachableThisTurn).length;
    const left = e.hp + e.shield - (expected[e.id] || 0);
    const t = u.targets.find((x) => x.id === e.id);
    const kill = t && t.estDamage >= left;
    return (kill ? 400 : 0) + (1 - Math.max(0, left) / e.maxHp) * 100 + (CLS_W[e.cls] || 0) + reachers * 10 + (left <= 0 ? -1000 : 0);
  }
  function pickTarget(u) {
    let best = null;
    for (const t of u.targets) {
      if (!t.reachableThisTurn) continue;
      const e = enemyById.get(t.id), s = targetScore(e, u);
      if (!best || s > best.s || (s === best.s && t.id < best.t.id)) best = { t, e, s };
    }
    return best;
  }
  function chooseFrom(u, info, ranged) {
    const cells = info.attackCells;
    const safe = cells.filter((c) => !danger(c));
    const pool = (safe.length ? safe : cells).filter((c) => !claimedCells.has(c) || c === u.cell);
    const use = pool.length ? pool : cells;
    if (use.includes(u.cell) && !danger(u.cell)) return null;
    let pick;
    if (ranged) {
      const T = P(info.id && enemyById.get(info.id).cell);
      pick = use.slice().sort((a, b) => cheb(P(b), T) - cheb(P(a), T) || skey(P(a)) - skey(P(b)))[0];
    } else pick = use.includes(info.bestFrom) ? info.bestFrom : use[0];
    return pick;
  }
  function attackOrder(u, info) {
    const ranged = u.cls === 'marksman' || u.cls === 'mender';
    const from = chooseFrom(u, info, ranged);
    const o = { unit: u.id, type: 'attack', target: info.id };
    if (from && from !== u.cell) { o.from = from; claimedCells.add(from); } else claimedCells.add(u.cell);
    return o;
  }
  function advance(u, dest, hold) {
    const here = P(u.cell), d = distFrom(dest);
    let best = null;
    for (const c of u.reachable) {
      if (danger(c) || claimedCells.has(c)) continue;
      const p = P(c), k = d[p.y][p.x];
      if (!best || k < best.k || (k === best.k && skey(p) < skey(best.p))) best = { c, k, p };
    }
    const cur = d[here.y][here.x];
    if (!best || best.k >= cur || (danger(u.cell) === false && hold && cur <= hold)) {
      if (danger(u.cell) && best) { claimedCells.add(best.c); return { unit: u.id, type: 'move', to: best.c }; }
      claimedCells.add(u.cell); return { unit: u.id, type: 'guard' };
    }
    claimedCells.add(best.c);
    return { unit: u.id, type: 'move', to: best.c };
  }

  for (const u of own) {
    let order = null;
    const hurt = u.hp / u.maxHp;
    const here = P(u.cell);
    const nearestEnemy = v.enemies.slice().sort((a, b) => cheb(here, P(a.cell)) - cheb(here, P(b.cell)))[0];

    // 1 Mender: heal the most wounded ally
    if (u.cls === 'mender' && u.cooldown === 0) {
      const cand = v.own.map((a) => ({ a, def: a.maxHp - a.hp })).filter((x) => x.def >= 28 && cheb(here, P(x.a.cell)) <= u.move + 4)
        .sort((x, y) => y.def - x.def || (x.a.id < y.a.id ? -1 : 1))[0];
      if (cand) order = { unit: u.id, type: 'ability', target: cand.a.id };
    }
    // 2 hurt: use a shrine
    if (!order && hurt < 0.5) {
      const sh = nearFirst(u.objectsInReach).find((o) => o.type === 'shrine' && o.canUseThisTurn && !claimedObjs.has(o.id));
      if (sh) { claimedObjs.add(sh.id); order = { unit: u.id, type: 'interact', object: sh.id }; }
    }
    // 3 detonate a barrel that hurts them and not us
    if (!order) {
      for (const b of nearFirst(u.objectTargets)) {
        if (b.type !== 'barrel' || !b.reachableThisTurn || claimedObjs.has(b.id)) continue;
        const bc = P(b.cell);
        const hit = v.enemies.filter((e) => cheb(bc, P(e.cell)) <= 1).length;
        const friends = v.own.filter((a) => cheb(bc, P(a.cell)) <= 1).length;
        if (hit >= 1 && friends === 0) { claimedObjs.add(b.id); order = { unit: u.id, type: 'attack', target: b.id }; break; }
      }
    }
    // 4 fight
    const pick = order ? null : pickTarget(u);
    if (!order && pick) {
      const { t, e } = pick, left = e.hp + e.shield - (expected[e.id] || 0);
      if (u.cls === 'vanguard' && u.cooldown === 0 && nearestEnemy && cheb(here, P(nearestEnemy.cell)) <= 3
          && (v.own.some((a) => a.id !== u.id && cheb(here, P(a.cell)) <= 1) || hurt < 0.7)) {
        order = { unit: u.id, type: 'ability' };
      } else if (u.cls === 'marksman' && u.cooldown === 0 && t.abilityReachable && (t.abilityDamage >= left || t.abilityDamage - t.estDamage >= 14)) {
        order = { unit: u.id, type: 'ability', target: e.id };
        expected[e.id] = (expected[e.id] || 0) + t.abilityDamage; claimedCells.add(u.cell);
      } else if (u.cls === 'striker' && u.cooldown === 0 && t.abilityReachable && t.abilityDamage > t.estDamage) {
        order = { unit: u.id, type: 'ability', target: e.id };
        expected[e.id] = (expected[e.id] || 0) + t.abilityDamage;
      } else {
        order = attackOrder(u, t);
        expected[e.id] = (expected[e.id] || 0) + t.estDamage;
      }
    }
    // 5 nothing to hit: grab a core / turret, else position
    if (!order) {
      const core = nearFirst(u.objectsInReach).find((o) => o.type === 'core' && o.canUseThisTurn && !claimedObjs.has(o.id));
      if (core && nearestEnemy && u.cls !== 'mender') { claimedObjs.add(core.id); order = { unit: u.id, type: 'interact', object: core.id }; }
    }
    if (!order) {
      const tur = nearFirst(u.objectsInReach).find((o) => o.type === 'turret' && o.canUseThisTurn && !claimedObjs.has(o.id));
      if (tur && hurt >= 0.5 && (u.cls === 'vanguard' || u.cls === 'mender' || !nearestEnemy)) { claimedObjs.add(tur.id); order = { unit: u.id, type: 'interact', object: tur.id }; }
    }
    if (!order) {
      let dest = relicCells.length ? relicCells[0] : { x: 7, y: 7 };
      // spread over the zone so units do not queue for one cell
      if (relicCells.length) dest = relicCells[(v.own.findIndex((a) => a.id === u.id) * 3) % relicCells.length];
      if (u.cls === 'mender') {
        const van = v.own.find((a) => a.cls === 'vanguard') || v.own.find((a) => a.id !== u.id);
        if (van && cheb(here, P(van.cell)) > 2) dest = P(van.cell);
      }
      const inZone = v.relicZone.includes(u.cell);
      if (nearestEnemy && (u.cls === 'striker' || (u.cls === 'vanguard' && cheb(here, P(nearestEnemy.cell)) <= 6))) dest = P(nearestEnemy.cell);
      else if (!nearestEnemy && v.lastSeen.length && (u.cls === 'striker')) dest = P(v.lastSeen[0].cell);
      if (inZone && !danger(u.cell) && u.cls !== 'striker') { claimedCells.add(u.cell); order = { unit: u.id, type: 'guard' }; }
      else order = advance(u, dest, 0);
    }
    spent.add(u.id);
    orders.push(order);
  }
  void sign; void cellName;
  return orders;
}
