// ECLIPSE PROTOCOL rules engine. Deterministic, synchronous, JSON-serialisable. See docs/engine.md.
import {
  GRID, SIDES, SIDE_IDS, otherSide, ARENAS, ARENA_ORDER, CLASS_ORDER, DEFAULT_CONFIG, DEFAULT_ROSTER,
  cellName, parseCell, unitId, CLASSES, cheb as _cheb,
} from '../../shared/data.js';
import { buildArena } from '../../shared/arenas.js';
import { mkGrid, bfs, pathTo, idx, cheb, los, free, sk } from './grid.js';
import {
  K, unitById, objById, living, foes, ATTACKABLE, INTERACTABLE, relicOn, ringOn, hitCalc, flankOK, attackWorksFrom,
  attackCells, blinkCells, objectCanBeUsedBy, cellVisible, visibleEnemies, reconActive, isMelee,
} from './rules.js';
import { viewFor } from './view.js';

export { viewFor };
void _cheb;

// ================================================================ createMatch
const clamp = (v, a, b, d) => (Number.isFinite(+v) ? Math.min(b, Math.max(a, Math.trunc(+v))) : d);
function normalizeConfig(input) {
  const c = input && typeof input === 'object' ? input : {};
  const d = DEFAULT_CONFIG;
  const roster = Array.isArray(c.roster) ? CLASS_ORDER.filter((k) => c.roster.includes(k)) : [];
  const sides = {};
  for (const s of SIDE_IDS) {
    const src = (c.sides && c.sides[s]) || {};
    sides[s] = {
      ...d.sides[s], ...src,
      armor: K.armors[src.armor] ? src.armor : d.sides[s].armor,
      hpScale: Number.isFinite(+src.hpScale) && +src.hpScale > 0 ? Math.min(4, Math.max(0.25, +src.hpScale)) : 1,
      doctrine: typeof src.doctrine === 'string' ? src.doctrine : '',
    };
  }
  const items = { ...d.items };
  if (c.items && typeof c.items === 'object') for (const k of Object.keys(d.items)) if (k in c.items) items[k] = c.items[k] !== false;
  return {
    ...d, ...c,
    arena: ARENA_ORDER.includes(c.arena) ? c.arena : d.arena,
    roster: roster.length ? roster : DEFAULT_ROSTER.slice(),
    items, sides,
    fog: !!c.fog, memory: c.memory !== false, comms: c.comms !== false,
    clock: c.clock === 'metronome' ? 'metronome' : 'sync',
    maxRounds: clamp(c.maxRounds, 1, 99, d.maxRounds),
    seed: clamp(c.seed, -1e9, 1e9, 1),
  };
}

export function createMatch(config = {}) {
  const cfg = normalizeConfig(config);
  const arena = buildArena(cfg.arena, cfg.items);
  const units = [];
  for (const side of SIDE_IDS) for (const cls of cfg.roster) {
    const cd = K.classes[cls], sc = cfg.sides[side], ar = K.armors[sc.armor];
    const maxHp = Math.round(cd.hp * sc.hpScale * (1 + (ar.hpBonus || 0)));
    const sp = arena.spawns[side][cls];
    units.push({
      id: unitId(side, cls), side, cls, name: cd.callsign[side], armor: sc.armor, x: sp.x, y: sp.y,
      hp: maxHp, maxHp, shield: ar.shield || 0, maxShield: ar.shield || 0, alive: true, cooldown: 0,
      buffs: { guard: false, bulwark: false, overcharge: 0 }, bulwarkFrom: null, overwatch: false,
      hitThisRound: false, dmgThisRound: false, dmgLastRound: false, last: null,
    });
  }
  const objects = arena.objects.map((o) => {
    const ob = { ...o, destroyed: false };
    if (o.type === 'barrel') { ob.hp = ob.maxHp = K.items.barrels.hp; }
    if (o.type === 'barricade') { ob.hp = ob.maxHp = K.items.barricades.hp; }
    if (o.type === 'turret') { ob.hp = ob.maxHp = K.items.turrets.hp; ob.owner = null; }
    if (o.type === 'shrine' || o.type === 'core') { ob.ready = true; ob.cooldown = 0; }
    return ob;
  });
  const zero = () => ({ dominion: 0, damage: 0, kills: 0, healing: 0 });
  const state = {
    round: 1, priority: Math.abs(cfg.seed) % 2 === 1 ? 'sol' : 'umb', over: false, winner: null, winReason: null, winKind: null,
    units, objects, inset: 0, score: { sol: zero(), umb: zero() },
    recon: { sol: { cell: null, round: 0, cd: 0 }, umb: { cell: null, round: 0, cd: 0 } },
    seen: { sol: {}, umb: {} }, logs: { sol: [], umb: [] }, rejects: { sol: [], umb: [] },
  };
  const m = { config: cfg, arena, state };
  updateSeen(m);
  return m;
}

function updateSeen(m) {
  const st = m.state, g = mkGrid(m);
  for (const side of SIDE_IDS) for (const e of foes(st, side)) {
    if (cellVisible(m, g, side, e.x, e.y)) st.seen[side][e.id] = { cell: cellName(e.x, e.y), round: st.round };
  }
}

// ================================================================ events + per-side fog logs
const UNIT_RE = /^[SU][1-4]$/;
const FIELDS = ['unit', 'target', 'source', 'by'];
function evUnits(e) {
  const out = [];
  for (const f of FIELDS) if (typeof e[f] === 'string' && UNIT_RE.test(e[f])) out.push(e[f]);
  return out;
}
function emit(c, e) {
  c.ev.push(e);
  const m = c.m, st = m.state;
  if (e.t === 'turn' || e.t === 'attack' || e.t === 'objectState' || e.t === 'rejected') return;
  if (e.t === 'recon') { const l = describeEvent(m, e); if (l) st.logs[e.side].push(l); return; }
  if (!m.config.fog) { const l = describeEvent(m, e); if (l) { st.logs.sol.push(l); st.logs.umb.push(l); } return; }
  const ids = evUnits(e);
  if (e.t === 'upkeep') {
    for (const side of SIDE_IDS) {
      const own = (x) => unitById(st, x.unit).side === side;
      const l = describeEvent(m, { ...e, regen: e.regen.filter(own), shields: e.shields.filter(own) });
      if (l) st.logs[side].push(l);
    }
    return;
  }
  if (!ids.length) { const l = describeEvent(m, e); if (l) { st.logs.sol.push(l); st.logs.umb.push(l); } return; }
  const g = mkGrid(m);
  for (const side of SIDE_IDS) {
    let own = false; const vis = new Set();
    for (const id of ids) {
      const u = unitById(st, id);
      if (u.side === side) own = true; else if (cellVisible(m, g, side, u.x, u.y)) vis.add(id);
    }
    if (!own && !vis.size) continue;
    const cp = { ...e };
    for (const f of FIELDS) if (typeof cp[f] === 'string' && UNIT_RE.test(cp[f]) && unitById(st, cp[f]).side !== side && !vis.has(cp[f])) cp[f] = null;
    if (e.t === 'move' && !own) cp.path = [e.path[e.path.length - 1]];
    const l = describeEvent(m, cp);
    if (l) st.logs[side].push(l);
  }
}
function reject(c, side, unit, reason) {
  emit(c, { t: 'rejected', side, unit, reason });
  c.m.state.rejects[side].push({ unit, reason });
}

// ================================================================ order validation
const ORDER_TYPES = new Set(['move', 'attack', 'ability', 'interact', 'guard']);
function validateOrders(c, orders) {
  const st = c.m.state, byUnit = new Map(), recon = {};
  for (const side of SIDE_IDS) {
    const list = orders && Array.isArray(orders[side]) ? orders[side] : [];
    list.forEach((o) => {
      if (!o || typeof o !== 'object') return reject(c, side, null, 'An order must be an object like {"unit":"S1","type":"move","to":"F7"}.');
      if (o.type === 'recon') {
        const cell = parseCell(o.cell);
        if (!c.m.config.fog) return reject(c, side, null, 'Recon is only available when fog of war is on.');
        if (st.recon[side].cd > 0) return reject(c, side, null, `Recon is on cooldown (${st.recon[side].cd} more round${st.recon[side].cd === 1 ? '' : 's'}).`);
        if (!cell) return reject(c, side, null, `Recon needs a cell like "J8"; got ${JSON.stringify(o.cell)}.`);
        recon[side] = cell; return;
      }
      const u = typeof o.unit === 'string' ? unitById(st, o.unit.toUpperCase()) : null;
      if (!u) return reject(c, side, typeof o.unit === 'string' ? o.unit : null, `Unknown unit ${JSON.stringify(o.unit)}. Your units are ${living(st, side).map((x) => x.id).join(', ') || 'none'}.`);
      if (u.side !== side) return reject(c, side, u.id, `${u.id} is not on your side. Your units are ${living(st, side).map((x) => x.id).join(', ')}.`);
      if (!u.alive) return reject(c, side, u.id, `${u.id} ${u.name} is destroyed and cannot act.`);
      if (!ORDER_TYPES.has(o.type)) return reject(c, side, u.id, `Unknown order type ${JSON.stringify(o.type)}. Use move, attack, ability, interact or guard.`);
      const n = { unit: u.id, type: o.type, from: null };
      if (o.from !== undefined && o.from !== null && o.from !== '') {
        n.from = parseCell(o.from);
        if (!n.from) return reject(c, side, u.id, `"from" must be a cell like "E6"; got ${JSON.stringify(o.from)}.`);
      }
      const tid = typeof o.target === 'string' ? o.target.trim() : null;
      if (o.type === 'move') {
        n.to = parseCell(o.to);
        if (!n.to) return reject(c, side, u.id, `move needs "to" as a cell like "F7"; got ${JSON.stringify(o.to)}.`);
      } else if (o.type === 'attack') {
        const tu = tid && unitById(st, tid.toUpperCase()), tob = tid && objById(st, tid);
        if (tu) {
          if (tu.side === side) return reject(c, side, u.id, `${tu.id} is on your side; attack targets must be enemies.`);
          if (!tu.alive) return reject(c, side, u.id, `${tu.id} ${tu.name} is already destroyed. Pick a living enemy.`);
          n.target = tu.id;
        } else if (tob) {
          if (!ATTACKABLE.has(tob.type)) return reject(c, side, u.id, `${tob.id} (${tob.type}) cannot be attacked. Attackable objects: barrel, barricade, turret.`);
          if (tob.destroyed) return reject(c, side, u.id, `${tob.id} is already destroyed.`);
          if (tob.type === 'turret' && tob.owner === side) return reject(c, side, u.id, `${tob.id} is your own turret.`);
          n.target = tob.id;
        } else return reject(c, side, u.id, `attack needs a target: an enemy unit id or an object id; got ${JSON.stringify(o.target)}.`);
      } else if (o.type === 'ability') {
        const ab = K.classes[u.cls].ability, tu = tid && unitById(st, tid.toUpperCase());
        if (ab.target === 'enemy') {
          if (!tu) return reject(c, side, u.id, `${ab.name} needs an enemy unit as target; got ${JSON.stringify(o.target)}.`);
          if (tu.side === side) return reject(c, side, u.id, `${ab.name} targets enemies; ${tu.id} is on your side.`);
          if (!tu.alive) return reject(c, side, u.id, `${tu.id} ${tu.name} is already destroyed.`);
          n.target = tu.id;
        } else if (ab.target === 'ally') {
          if (!tu || tu.side !== side) return reject(c, side, u.id, `${ab.name} needs one of your own units as target (it may be the Mender itself); got ${JSON.stringify(o.target)}.`);
          if (!tu.alive) return reject(c, side, u.id, `${tu.id} ${tu.name} is destroyed and cannot be healed.`);
          n.target = tu.id;
        }
      } else if (o.type === 'interact') {
        const ob = typeof o.object === 'string' ? objById(st, o.object.trim()) : null;
        if (!ob) return reject(c, side, u.id, `interact needs "object" as an object id like "shrine1"; got ${JSON.stringify(o.object)}.`);
        if (!INTERACTABLE.has(ob.type)) return reject(c, side, u.id, `${ob.id} (${ob.type}) cannot be used. Usable: shrine, core, turret (capture), portal.`);
        if (ob.destroyed) return reject(c, side, u.id, `${ob.id} is destroyed.`);
        n.object = ob.id;
      }
      byUnit.set(u.id, n);
    });
  }
  return { byUnit, recon };
}

// ================================================================ damage helpers
function consumeOvercharge(c, u) {
  if (u.buffs.overcharge > 0) {
    u.buffs.overcharge--;
    if (u.buffs.overcharge === 0) emit(c, { t: 'buff', unit: u.id, buff: 'overcharge', on: false });
  }
}
function killUnit(c, t, by, credit) {
  const st = c.m.state;
  t.alive = false; t.hp = 0;
  if (credit && credit !== t.side) st.score[credit].kills++;
  emit(c, { t: 'death', unit: t.id, by });
  for (const w of st.units) if (w.bulwarkFrom === t.id) {
    w.buffs.bulwark = false; w.bulwarkFrom = null;
    if (w.alive) emit(c, { t: 'buff', unit: w.id, buff: 'bulwark', on: false });
  }
  t.buffs = { guard: false, bulwark: false, overcharge: 0 }; t.overwatch = false;
}
function damageUnit(c, t, amount, { source, tags = [], credit = null, style = null, mark = false }) {
  const st = c.m.state;
  const sh = Math.min(t.shield, amount), loss = Math.min(t.hp, amount - sh);
  t.shield -= sh; t.hp -= loss;
  const dealt = sh + loss;
  if (sh > 0 && t.shield === 0) tags = [...tags, 'shieldbreak'];
  t.dmgThisRound = true; if (mark) t.hitThisRound = true;
  if (credit && credit !== t.side) st.score[credit].damage += dealt;
  emit(c, { t: 'damage', target: t.id, amount: dealt, shieldAbsorbed: sh, hp: t.hp, shield: t.shield, source, tags, lethal: t.hp <= 0, style });
  if (t.hp <= 0) killUnit(c, t, source, credit);
  return dealt;
}
function envDamage(c, u, amount, source, credit) {
  const tags = [];
  if (u.armor === 'bastion') { const a = Math.max(1, amount - K.armors.bastion.flatReduction); if (a < amount) tags.push('plate'); amount = a; }
  return damageUnit(c, u, amount, { source, tags, credit });
}
function healUnit(c, t, amount, source) {
  const a = Math.max(0, Math.min(amount, t.maxHp - t.hp));
  if (a <= 0) return 0;
  t.hp += a; c.m.state.score[t.side].healing += a;
  emit(c, { t: 'heal', target: t.id, amount: a, hp: t.hp, source });
  return a;
}
function damageObject(c, o, amount, source, credit) {
  const a = Math.min(amount, o.hp);
  o.hp -= a;
  const destroyed = o.hp <= 0;
  emit(c, { t: 'objectDamage', object: o.id, amount: a, hp: o.hp, destroyed, source });
  if (destroyed) {
    o.destroyed = true;
    if (o.type === 'barrel') { c.queue.push({ o, credit }); if (!c.exploding) runExplosions(c); }
  }
}
function runExplosions(c) {
  const st = c.m.state, it = K.items.barrels;
  c.exploding = true;
  while (c.queue.length) {
    const { o, credit } = c.queue.shift();
    emit(c, { t: 'explode', object: o.id, at: [o.x, o.y], radius: it.radius });
    for (const u of st.units.filter((u) => u.alive && cheb(u.x, u.y, o.x, o.y) <= it.radius)) envDamage(c, u, it.damage, 'explosion', credit);
    for (const ob of st.objects) {
      if (ob.destroyed || ob === o || ob.hp === undefined || cheb(ob.x, ob.y, o.x, o.y) > it.radius) continue;
      damageObject(c, ob, it.damage, o.id, credit);
    }
  }
  c.exploding = false;
}

function doUnitAttack(c, att, t, { base, kind, style, ignoreCover = false }) {
  const st = c.m.state, g = mkGrid(c.m);
  emit(c, { t: 'attack', unit: att.id, object: null, target: t.id, targetKind: 'unit', style, from: [att.x, att.y], to: [t.x, t.y] });
  const hit = hitCalc(g, att, t, base, kind, { ignoreCover, flank: kind === 'melee' && flankOK(st, att, t) });
  consumeOvercharge(c, att);
  const dealt = damageUnit(c, t, hit.amount, { source: att.id, tags: hit.tags, credit: att.side, style, mark: true });
  if (t.alive && att.cls === 'vanguard' && (style === 'melee' || style === 'overwatch')) {
    const dx = Math.sign(t.x - att.x), dy = Math.sign(t.y - att.y), nx = t.x + dx, ny = t.y + dy;
    if (free(mkGrid(c.m), nx, ny)) {
      const from = [t.x, t.y]; t.x = nx; t.y = ny;
      emit(c, { t: 'push', unit: t.id, from, to: [nx, ny], by: att.id });
    }
  }
  if (t.armor === 'thorn' && dealt > 0 && att.alive) {
    const r = Math.round(dealt * K.armors.thorn.reflect);
    if (r > 0) damageUnit(c, att, r, { source: 'thorn', tags: ['reflect'], credit: t.side, style: 'thorn' });
  }
}
function doObjectAttack(c, att, o) {
  emit(c, { t: 'attack', unit: att.id, object: null, target: o.id, targetKind: 'object', style: isMelee(att) ? 'melee' : 'ranged', from: [att.x, att.y], to: [o.x, o.y] });
  const mult = att.buffs.overcharge > 0 ? 1 + K.rules.overchargeBonus : 1;
  consumeOvercharge(c, att);
  damageObject(c, o, Math.max(1, Math.round(K.classes[att.cls].attack.damage * mult)), att.id, att.side);
}

function afterMove(c, mover) {
  const st = c.m.state;
  for (const w of st.units.slice().sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!mover.alive) return false;
    if (!w.alive || w.side === mover.side || !w.overwatch) continue;
    if (attackWorksFrom(mkGrid(c.m), w, w.x, w.y, mover.x, mover.y)) {
      w.overwatch = false;
      doUnitAttack(c, w, mover, { base: K.classes[w.cls].attack.damage, kind: isMelee(w) ? 'melee' : 'ranged', style: 'overwatch' });
    }
  }
  return mover.alive;
}
function doMove(c, u, path) {
  const end = path[path.length - 1];
  u.x = end[0]; u.y = end[1];
  emit(c, { t: 'move', unit: u.id, path });
  return afterMove(c, u);
}

// ================================================================ planning one turn
const guardPlan = () => ({ order: { type: 'guard' }, path: null, act: { kind: 'guard' } });
const nearestOf = (u, list) => list.slice().sort((a, b) => cheb(u.x, u.y, a.x, a.y) - cheb(u.x, u.y, b.x, b.y) || sk(u.side, a.x, a.y) - sk(u.side, b.x, b.y) || (a.id < b.id ? -1 : 1))[0];
function trunc(path, n) { return path && path.length > n + 1 ? path.slice(0, n + 1) : path; }
const movePlanTo = (u, bf, tx, ty, order) => {
  const p = pathTo(bf, tx, ty);
  const move = K.classes[u.cls].move;
  return { order, path: p && p.length > 1 ? trunc(p, move) : null, act: null };
};
/** Plain move toward (tx,ty): the full path if reachable, else toward the closest reachable cell. */
function planMoveToward(g, u, bf, tx, ty, order) {
  if (bf.dist[idx(tx, ty)] >= 0) return movePlanTo(u, bf, tx, ty, order);
  let best = null;
  for (let i = 0; i < bf.dist.length; i++) {
    if (bf.dist[i] < 0) continue;
    const x = i % GRID, y = (i / GRID) | 0, d = cheb(x, y, tx, ty);
    if (!best || d < best.d || (d === best.d && bf.dist[i] < best.k) || (d === best.d && bf.dist[i] === best.k && sk(u.side, x, y) < sk(u.side, best.x, best.y))) best = { x, y, d, k: bf.dist[i] };
  }
  return best ? movePlanTo(u, bf, best.x, best.y, order) : { order, path: null, act: null };
}

function planAttack(c, g, u, tid, from, rej) {
  const m = c.m, st = m.state, move = K.classes[u.cls].move;
  let t = unitById(st, tid), o = t ? null : objById(st, tid);
  const vis = visibleEnemies(m, g, u.side);
  if ((t && !t.alive) || (o && o.destroyed)) {
    t = vis.length ? nearestOf(u, vis) : null; o = null;
    if (!t) return null;
    rej.push(`${tid} was already gone when ${u.id} acted; switched to the nearest visible enemy ${t.id}.`);
  }
  const bf = bfs(g, u.x, u.y, u.side);
  if (t && !vis.includes(t)) {
    const seen = st.seen[u.side][t.id];
    if (!seen) { rej.push(`${t.id} is not visible and has never been seen; use recon or scout first.`); return null; }
    const p = parseCell(seen.cell);
    rej.push(`${t.id} is not visible right now; ${u.id} moves toward its last known cell ${seen.cell} instead of attacking.`);
    return planMoveToward(g, u, bf, p.x, p.y, { type: 'move', to: seen.cell });
  }
  const T = t || o, ordBase = { type: 'attack', target: T.id };
  const cells = attackCells(g, u, bf, T.x, T.y, move);
  let pick = null;
  if (from) {
    pick = cells.find((q) => q.x === from.x && q.y === from.y);
    if (!pick) rej.push(`"from" ${cellName(from.x, from.y)} was ignored: ${u.id} cannot reach it this turn or cannot attack ${T.id} from there.`);
  }
  if (!pick) pick = cells.find((q) => q.x === u.x && q.y === u.y);
  if (!pick && cells.length) {
    const rng = !isMelee(u);
    pick = cells.slice().sort((a, b) => a.d - b.d || (rng ? cheb(b.x, b.y, T.x, T.y) - cheb(a.x, a.y, T.x, T.y) : 0) || sk(u.side, a.x, a.y) - sk(u.side, b.x, b.y))[0];
  }
  const act = { kind: 'attack', tk: t ? 'unit' : 'object', id: T.id };
  if (pick) {
    const path = pick.d > 0 ? trunc(pathTo(bf, pick.x, pick.y), move) : null;
    return { order: { ...ordBase, ...(pick.d > 0 ? { from: cellName(pick.x, pick.y) } : {}) }, path, act };
  }
  // cannot attack this turn: walk as close as possible
  const far = attackCells(g, u, bf, T.x, T.y, 99);
  let dest = far.length ? far.slice().sort((a, b) => a.d - b.d || sk(u.side, a.x, a.y) - sk(u.side, b.x, b.y))[0] : null;
  rej.push(`${u.id} cannot attack ${T.id} this turn (too far or no line of sight); it advances instead.`);
  if (dest) return movePlanTo(u, bf, dest.x, dest.y, { type: 'move', to: cellName(dest.x, dest.y) });
  return planMoveToward(g, u, bf, T.x, T.y, { type: 'move', to: cellName(T.x, T.y) });
}

function planAbility(c, g, u, raw, rej, standing) {
  const m = c.m, st = m.state, cd = K.classes[u.cls], ab = cd.ability, move = cd.move;
  if (u.cooldown > 0) {
    rej.push(`${ab.name} is on cooldown (${u.cooldown} more round${u.cooldown === 1 ? '' : 's'}).`);
    if (raw.target && ab.target === 'enemy') { const p = planAttack(c, g, u, raw.target, null, rej); if (p) return p; }
    return guardPlan();
  }
  if (ab.id === 'bulwark') return { order: { type: 'ability' }, path: null, act: { kind: 'bulwark' } };
  const vis = visibleEnemies(m, g, u.side);
  let t = unitById(st, raw.target);
  if (ab.target === 'enemy') {
    if (!t.alive) { t = vis.length ? nearestOf(u, vis) : null; if (!t) return null; rej.push(`${raw.target} was already gone; switched to ${t.id}.`); }
    if (!vis.includes(t)) return planAttack(c, g, u, t.id, null, rej);
    if (ab.id === 'deadeye') {
      const dist = cheb(u.x, u.y, t.x, t.y);
      if (dist <= ab.range && los(g, u.x, u.y, t.x, t.y)) return { order: { type: 'ability', target: t.id }, path: null, act: { kind: 'deadeye', id: t.id } };
      rej.push(`Deadeye cannot move: ${t.id} is ${dist > ab.range ? `${dist} cells away (range ${ab.range})` : 'out of line of sight'} from ${u.id}'s cell. Fell back to a basic attack, which may advance.`);
      return planAttack(c, g, u, t.id, null, rej);
    }
    // blink
    const bf = bfs(g, u.x, u.y, u.side);
    const ok = (x, y) => cheb(x, y, t.x, t.y) <= ab.range;
    if (!blinkCells(g, t.x, t.y, u.side).length && !(cheb(u.x, u.y, t.x, t.y) <= 1)) { rej.push(`No free cell next to ${t.id} to blink into.`); return null; }
    let path = null;
    if (!ok(u.x, u.y)) {
      let best = null;
      for (let i = 0; i < bf.dist.length; i++) {
        const d = bf.dist[i]; if (d < 0 || d > move) continue;
        const x = i % GRID, y = (i / GRID) | 0;
        if (ok(x, y) && (!best || d < best.d || (d === best.d && sk(u.side, x, y) < sk(u.side, best.x, best.y)))) best = { x, y, d };
      }
      if (!best) {
        rej.push(`${t.id} is more than ${ab.range} cells away even after moving; ${u.id} advances instead.`);
        return planMoveToward(g, u, bf, t.x, t.y, { type: 'move', to: cellName(t.x, t.y) });
      }
      path = trunc(pathTo(bf, best.x, best.y), move);
    }
    return { order: { type: 'ability', target: t.id, ...(raw.from ? { from: cellName(raw.from.x, raw.from.y) } : {}) }, path, act: { kind: 'blink', id: t.id, from: raw.from } };
  }
  // mend (ally)
  if (!t.alive) { rej.push(`${t.id} is destroyed.`); return null; }
  if (t.hp >= t.maxHp) { rej.push(`${t.id} is already at full HP; Mend would be wasted.`); return null; }
  const bf = bfs(g, u.x, u.y, u.side), okc = (x, y) => cheb(x, y, t.x, t.y) <= ab.range && (t === u || los(g, x, y, t.x, t.y));
  let path = null;
  if (!okc(u.x, u.y)) {
    let best = null;
    for (let i = 0; i < bf.dist.length; i++) {
      const d = bf.dist[i]; if (d < 0 || d > move) continue;
      const x = i % GRID, y = (i / GRID) | 0;
      if (okc(x, y) && (!best || d < best.d || (d === best.d && sk(u.side, x, y) < sk(u.side, best.x, best.y)))) best = { x, y, d };
    }
    if (!best) {
      rej.push(`${t.id} is out of Mend range (${ab.range}) and line of sight even after moving; ${u.id} moves closer instead.`);
      return planMoveToward(g, u, bf, t.x, t.y, { type: 'move', to: cellName(t.x, t.y) });
    }
    path = trunc(pathTo(bf, best.x, best.y), move);
  }
  return { order: { type: 'ability', target: t.id }, path, act: { kind: 'mend', id: t.id } };
}

function planInteract(c, g, u, oid, rej) {
  const st = c.m.state, o = objById(st, oid), move = K.classes[u.cls].move;
  const why = objectCanBeUsedBy(o, u);
  if (why) { rej.push(`Cannot use ${o.id}: ${why}.`); return null; }
  if (o.type === 'portal') {
    const tw = objById(st, o.twin);
    if (!tw || !blinkCells(g, tw.x, tw.y, u.side).length) { rej.push(`${o.id} has no free cell next to its twin gate.`); return null; }
  }
  const bf = bfs(g, u.x, u.y, u.side);
  const spots = [];
  for (let i = 0; i < bf.dist.length; i++) {
    if (bf.dist[i] < 0) continue;
    const x = i % GRID, y = (i / GRID) | 0;
    if (cheb(x, y, o.x, o.y) <= 1 && (x !== o.x || y !== o.y || o.type === 'portal')) spots.push({ x, y, d: bf.dist[i] });
  }
  if (!spots.length) { rej.push(`${u.id} has no path to a cell next to ${o.id}.`); return null; }
  spots.sort((a, b) => a.d - b.d || sk(u.side, a.x, a.y) - sk(u.side, b.x, b.y));
  const s = spots[0], p = s.d > 0 ? trunc(pathTo(bf, s.x, s.y), move) : null;
  return { order: { type: 'interact', object: o.id }, path: p, act: s.d <= move ? { kind: 'interact', id: o.id } : null };
}

function planStanding(c, g, u) {
  const st = c.m.state;
  if (u.last && u.last.enemy) {
    let tid = u.last.enemy;
    const t = unitById(st, tid);
    if (!t.alive) { const vis = visibleEnemies(c.m, g, u.side); if (!vis.length) return guardPlan(); tid = nearestOf(u, vis).id; }
    const p = planAttack(c, g, u, tid, null, []);
    if (p) return p;
  }
  return guardPlan();
}

function planOrder(c, g, u, raw, rej) {
  const m = c.m;
  switch (raw.type) {
    case 'guard': return guardPlan();
    case 'move': {
      const bf = bfs(g, u.x, u.y, u.side);
      return planMoveToward(g, u, bf, raw.to.x, raw.to.y, { type: 'move', to: cellName(raw.to.x, raw.to.y) });
    }
    case 'attack': return planAttack(c, g, u, raw.target, raw.from, rej);
    case 'ability': return planAbility(c, g, u, raw, rej);
    case 'interact': return planInteract(c, g, u, raw.object, rej);
  }
  void m;
  return null;
}

// ================================================================ executing one turn
function execAct(c, u, act) {
  const m = c.m, st = m.state, cd = K.classes[u.cls];
  switch (act.kind) {
    case 'guard':
      u.buffs.guard = true; u.overwatch = true;
      emit(c, { t: 'buff', unit: u.id, buff: 'guard', on: true });
      return;
    case 'attack': {
      if (act.tk === 'object') return doObjectAttack(c, u, objById(st, act.id));
      return doUnitAttack(c, u, unitById(st, act.id), { base: cd.attack.damage, kind: isMelee(u) ? 'melee' : 'ranged', style: isMelee(u) ? 'melee' : 'ranged' });
    }
    case 'bulwark': {
      u.cooldown = cd.ability.cooldown;
      emit(c, { t: 'ability', unit: u.id, ability: 'bulwark', target: null, cooldown: u.cooldown });
      for (const w of st.units) if (w.alive && w.side === u.side && cheb(w.x, w.y, u.x, u.y) <= 1) {
        w.buffs.bulwark = true; w.bulwarkFrom = u.id;
        emit(c, { t: 'buff', unit: w.id, buff: 'bulwark', on: true });
      }
      return;
    }
    case 'deadeye': {
      const t = unitById(st, act.id);
      u.cooldown = cd.ability.cooldown;
      emit(c, { t: 'ability', unit: u.id, ability: 'deadeye', target: t.id, cooldown: u.cooldown });
      return doUnitAttack(c, u, t, { base: cd.ability.damage, kind: 'ranged', style: 'deadeye', ignoreCover: true });
    }
    case 'blink': {
      const t = unitById(st, act.id), g = mkGrid(m);
      const cells = blinkCells(g, t.x, t.y, u.side);
      let dest = act.from && cells.find((q) => q.x === act.from.x && q.y === act.from.y);
      if (!dest) {
        // a cell we already stand next to counts as free for us
        const adj = cheb(u.x, u.y, t.x, t.y) <= 1 ? { x: u.x, y: u.y } : null;
        dest = adj || cells.slice().sort((a, b) => cheb(u.x, u.y, a.x, a.y) - cheb(u.x, u.y, b.x, b.y) || sk(u.side, a.x, a.y) - sk(u.side, b.x, b.y))[0];
      }
      if (!dest) { reject(c, u.side, u.id, `No free cell next to ${t.id} to blink into.`); return; }
      u.cooldown = cd.ability.cooldown;
      emit(c, { t: 'ability', unit: u.id, ability: 'blink', target: t.id, cooldown: u.cooldown });
      const from = [u.x, u.y];
      if (dest.x !== u.x || dest.y !== u.y) {
        u.x = dest.x; u.y = dest.y;
        emit(c, { t: 'blink', unit: u.id, from, to: [u.x, u.y] });
        if (!afterMove(c, u)) return;
      }
      return doUnitAttack(c, u, t, { base: cd.ability.damage, kind: 'melee', style: 'blink' });
    }
    case 'mend': {
      const t = unitById(st, act.id);
      u.cooldown = cd.ability.cooldown;
      emit(c, { t: 'ability', unit: u.id, ability: 'mend', target: t.id, cooldown: u.cooldown });
      healUnit(c, t, cd.ability.heal, u.id);
      return;
    }
    case 'interact': {
      const o = objById(st, act.id);
      emit(c, { t: 'interact', unit: u.id, object: o.id, kind: o.type });
      if (o.type === 'shrine') {
        healUnit(c, u, K.items.shrines.heal, o.id);
        o.ready = false; o.cooldown = K.items.shrines.recharge;
        emit(c, { t: 'objectState', object: o.id, ready: false, cooldown: o.cooldown });
      } else if (o.type === 'core') {
        u.buffs.overcharge = K.rules.overchargeHits;
        emit(c, { t: 'buff', unit: u.id, buff: 'overcharge', on: true, hits: u.buffs.overcharge });
        o.ready = false; o.cooldown = K.items.cores.recharge;
        emit(c, { t: 'objectState', object: o.id, ready: false, cooldown: o.cooldown });
      } else if (o.type === 'turret') {
        o.owner = u.side;
        emit(c, { t: 'capture', object: o.id, owner: u.side });
      } else if (o.type === 'portal') {
        const tw = objById(st, o.twin), g = mkGrid(m);
        const cells = blinkCells(g, tw.x, tw.y, u.side).sort((a, b) => cheb(7, 7, a.x, a.y) - cheb(7, 7, b.x, b.y) || sk(u.side, a.x, a.y) - sk(u.side, b.x, b.y));
        if (!cells.length) return;
        const from = [u.x, u.y]; u.x = cells[0].x; u.y = cells[0].y;
        emit(c, { t: 'teleport', unit: u.id, from, to: [u.x, u.y], via: [o.id, tw.id] });
        afterMove(c, u);
      }
      return;
    }
  }
}

function doTurn(c, u, raw) {
  const m = c.m, st = m.state, g = mkGrid(m), rej = [];
  let plan = raw ? planOrder(c, g, u, raw, rej) : null, standing = false;
  if (!plan) { plan = planStanding(c, g, u); standing = true; }
  emit(c, { t: 'turn', unit: u.id, order: { ...plan.order }, standing });
  for (const r of rej) reject(c, u.side, u.id, r);
  if (!standing) {
    let enemy = null;
    if (plan.order.target) { const tu = unitById(st, plan.order.target); if (tu && tu.side !== u.side) enemy = tu.id; }
    u.last = { type: plan.order.type, enemy };
  }
  // this unit's guard / bulwarks expire at the start of its own turn
  if (u.buffs.guard) { u.buffs.guard = false; emit(c, { t: 'buff', unit: u.id, buff: 'guard', on: false }); }
  u.overwatch = false;
  for (const w of st.units) if (w.bulwarkFrom === u.id) {
    w.buffs.bulwark = false; w.bulwarkFrom = null;
    if (w.alive) emit(c, { t: 'buff', unit: w.id, buff: 'bulwark', on: false });
  }
  if (plan.path && plan.path.length > 1) { if (!doMove(c, u, plan.path)) return; }
  if (u.alive && plan.act) execAct(c, u, plan.act);
}

// ================================================================ upkeep
/** Start-of-round upkeep. `c` null = dry run (used by viewFor on a clone). Returns the upkeep event payload. */
export function applyUpkeep(m, c) {
  const st = m.state, regen = [], shields = [], objects = [], cooldowns = [];
  for (const u of st.units) {
    if (!u.alive) continue;
    if (u.cooldown > 0) { u.cooldown--; cooldowns.push({ unit: u.id, cooldown: u.cooldown }); }
    u.dmgLastRound = u.dmgThisRound; u.dmgThisRound = false; u.hitThisRound = false;
  }
  for (const o of st.objects) if (!o.destroyed && (o.type === 'shrine' || o.type === 'core') && !o.ready && o.cooldown > 0) {
    o.cooldown--; if (o.cooldown === 0) o.ready = true;
    objects.push({ object: o.id, ready: o.ready, cooldown: o.cooldown });
  }
  for (const s of SIDE_IDS) if (st.recon[s].cd > 0) st.recon[s].cd--;
  for (const u of st.units) if (u.alive && u.maxShield > 0 && !u.dmgLastRound && u.shield < u.maxShield) { u.shield = u.maxShield; shields.push({ unit: u.id, shield: u.shield }); }
  for (const me of st.units) {
    if (!me.alive || me.cls !== 'mender') continue;
    for (const a of st.units) {
      if (!a.alive || a.side !== me.side || a === me || cheb(a.x, a.y, me.x, me.y) > 1) continue;
      const amt = Math.min((K.rules.auraHeal ?? 6), a.maxHp - a.hp);
      if (amt > 0) { a.hp += amt; regen.push({ unit: a.id, amount: amt, hp: a.hp }); if (c) st.score[a.side].healing += amt; }
    }
  }
  if (c) emit(c, { t: 'upkeep', regen, shields, objects, cooldowns });
}

// ================================================================ end of round
const safeRect = (inset) => ({ lo: inset, hi: GRID - 1 - inset });
function endPhase(c) {
  const m = c.m, st = m.state, round = st.round;
  // 1 hazards
  if (m.arena.hazardCells.length && round % K.rules.hazardPeriod === 0) {
    emit(c, { t: 'hazard', cells: m.arena.hazardCells.map((h) => [h.x, h.y]) });
    for (const u of st.units.filter((u) => u.alive)) if (m.arena.hazardCells.some((h) => h.x === u.x && h.y === u.y)) envDamage(c, u, K.rules.hazardDamage, 'hazard', null);
  }
  // 2 turrets
  for (const o of st.objects.filter((o) => o.type === 'turret' && !o.destroyed && o.owner)) {
    const g = mkGrid(m), it = K.items.turrets;
    const cand = foes(st, o.owner).filter((e) => cheb(o.x, o.y, e.x, e.y) <= it.range && los(g, o.x, o.y, e.x, e.y));
    if (!cand.length) continue;
    cand.sort((a, b) => cheb(o.x, o.y, a.x, a.y) - cheb(o.x, o.y, b.x, b.y) || a.hp - b.hp || (a.id < b.id ? -1 : 1));
    const t = cand[0];
    emit(c, { t: 'attack', unit: null, object: o.id, target: t.id, targetKind: 'unit', style: 'turret', from: [o.x, o.y], to: [t.x, t.y] });
    const hit = hitCalc(g, { x: o.x, y: o.y, cls: null, buffs: {} }, t, it.damage, 'ranged', {});
    damageUnit(c, t, hit.amount, { source: o.id, tags: hit.tags, credit: o.owner, style: 'turret', mark: true });
  }
  // 3 dominion
  if (relicOn(m)) {
    const present = new Set();
    for (const u of st.units) if (u.alive && m.arena.relicZone.some((z) => z.x === u.x && z.y === u.y)) present.add(u.side);
    const who = present.size === 1 ? [...present][0] : null;
    if (who) st.score[who].dominion++;
    emit(c, { t: 'dominion', side: who, score: { sol: st.score.sol.dominion, umb: st.score.umb.dominion } });
  }
  // 4 ring
  if (ringOn(m)) {
    if (round >= K.rules.ringStartRound && (round - K.rules.ringStartRound) % K.rules.ringEvery === 0 && st.inset < K.rules.ringMaxInset) {
      st.inset++; emit(c, { t: 'ring', inset: st.inset });
    }
    if (st.inset > 0) {
      const { lo, hi } = safeRect(st.inset);
      for (const u of st.units.filter((u) => u.alive)) if (u.x < lo || u.x > hi || u.y < lo || u.y > hi) envDamage(c, u, K.rules.ringDamage, 'ring', null);
    }
  }
  // 5 win check
  const sol = living(st, 'sol'), umb = living(st, 'umb');
  const finish = (winner, kind, reason) => { st.over = true; st.winner = winner; st.winKind = kind; st.winReason = reason; emit(c, { t: 'end', winner, reason, kind }); };
  const N = (s) => SIDES[s].name;
  if (!sol.length || !umb.length) {
    if (!sol.length && !umb.length) finish('draw', 'mutual', 'Both squads were destroyed in the same round.');
    else { const w = sol.length ? 'sol' : 'umb'; finish(w, 'elimination', `${N(w)} destroyed every enemy unit.`); }
  } else if (relicOn(m) && (st.score.sol.dominion >= K.rules.dominionToWin || st.score.umb.dominion >= K.rules.dominionToWin)) {
    const w = st.score.sol.dominion >= K.rules.dominionToWin ? 'sol' : 'umb';
    finish(w, 'dominion', `${N(w)} reached ${K.rules.dominionToWin} Dominion.`);
  } else if (round >= m.config.maxRounds) {
    const d = st.score.sol.dominion - st.score.umb.dominion;
    const pct = (s) => { const us = st.units.filter((u) => u.side === s); return us.reduce((a, u) => a + u.hp, 0) / us.reduce((a, u) => a + u.maxHp, 0); };
    const dp = pct('sol') - pct('umb'), dd = st.score.sol.damage - st.score.umb.damage;
    if (d) { const w = d > 0 ? 'sol' : 'umb'; finish(w, 'dominion_lead', `Round limit: ${N(w)} leads Dominion ${st.score[w].dominion}-${st.score[otherSide(w)].dominion}.`); }
    else if (Math.abs(dp) > 1e-9) { const w = dp > 0 ? 'sol' : 'umb'; finish(w, 'hp', `Round limit: ${N(w)} has more total HP (${Math.round(pct(w) * 100)}% vs ${Math.round(pct(otherSide(w)) * 100)}%).`); }
    else if (dd) { const w = dd > 0 ? 'sol' : 'umb'; finish(w, 'damage', `Round limit: ${N(w)} dealt more damage.`); }
    else finish('draw', 'draw', 'Round limit: everything tied.');
  }
}

// ================================================================ resolveRound
export function resolveRound(match, orders) {
  const m = match, st = m.state;
  if (st.over) return [];
  const c = { m, ev: [], queue: [], exploding: false };
  st.logs = { sol: [], umb: [] }; st.rejects = { sol: [], umb: [] };
  emit(c, { t: 'round', round: st.round, priority: st.priority, hazardFiresThisRound: m.arena.hazardCells.length > 0 && st.round % K.rules.hazardPeriod === 0 });
  applyUpkeep(m, c);
  const { byUnit, recon } = validateOrders(c, orders);
  for (const side of SIDE_IDS) if (recon[side]) {
    st.recon[side] = { cell: recon[side], round: st.round + 1, cd: K.rules.reconCooldown };
    emit(c, { t: 'recon', side, at: [recon[side].x, recon[side].y], radius: K.rules.reconRadius });
  }
  const order = living(st).sort((a, b) => K.classes[b.cls].speed - K.classes[a.cls].speed
    || (a.side === st.priority ? -1 : 0) - (b.side === st.priority ? -1 : 0) || K.classes[a.cls].slot - K.classes[b.cls].slot);
  for (const u of order) if (u.alive) doTurn(c, u, byUnit.get(u.id));
  endPhase(c);
  if (!st.over) { st.round++; st.priority = otherSide(st.priority); }
  updateSeen(m);
  return c.ev;
}

// ================================================================ publicState
export function publicState(match) {
  const m = match, st = m.state, g = mkGrid(m);
  const hz = m.arena.hazardCells;
  const fires = hz.length > 0 && st.round % K.rules.hazardPeriod === 0;
  let next = null;
  if (ringOn(m) && st.inset < K.rules.ringMaxInset) {
    let r = Math.max(st.round, K.rules.ringStartRound);
    while ((r - K.rules.ringStartRound) % K.rules.ringEvery !== 0) r++;
    next = r;
  }
  return {
    round: st.round, maxRounds: m.config.maxRounds, priority: st.priority, over: st.over, winner: st.winner, winReason: st.winReason, winKind: st.winKind,
    units: st.units.map((u) => ({
      id: u.id, side: u.side, cls: u.cls, name: u.name, armor: u.armor, x: u.x, y: u.y, cell: cellName(u.x, u.y), hp: u.hp, maxHp: u.maxHp,
      shield: u.shield, maxShield: u.maxShield, alive: u.alive, cooldown: u.cooldown,
      buffs: { guard: u.buffs.guard, bulwark: u.buffs.bulwark, overcharge: u.buffs.overcharge }, overwatch: u.overwatch,
      onHigh: !!g.high[idx(u.x, u.y)],
      seenByEnemy: u.alive && cellVisible(m, g, otherSide(u.side), u.x, u.y),
    })),
    objects: st.objects.map((o) => {
      const r = { id: o.id, type: o.type, x: o.x, y: o.y, cell: o.cell, destroyed: o.destroyed };
      if (o.hp !== undefined) { r.hp = o.hp; r.maxHp = o.maxHp; }
      if (o.type === 'turret') r.owner = o.owner;
      if (o.ready !== undefined) { r.ready = o.ready; r.cooldown = o.cooldown; }
      if (o.twin) r.twin = o.twin;
      return r;
    }),
    hazard: { cells: hz.map((h) => ({ x: h.x, y: h.y })), firesThisRound: fires, firesIn: hz.length ? (K.rules.hazardPeriod - (st.round % K.rules.hazardPeriod)) % K.rules.hazardPeriod : null },
    ring: { inset: st.inset, nextShrinkRound: next },
    score: { sol: { ...st.score.sol }, umb: { ...st.score.umb } }, dominionToWin: K.rules.dominionToWin,
  };
}

// ================================================================ describeEvent
const VERB = { vanguard: 'mauls', marksman: 'rail-shots', striker: 'slashes', mender: 'arc-bolts' };
export function describeEvent(match, e) {
  const m = match, st = m.state;
  const U = (id) => { if (!id) return 'an unseen enemy'; const u = unitById(st, id); return u ? `${u.id} ${u.name}` : String(id); };
  const cell = (p) => cellName(p[0], p[1]);
  const maxOf = (id) => (unitById(st, id) || {}).maxHp;
  const srcName = (s) => {
    if (s === 'hazard') return m.arena.hazardName || 'The hazards';
    if (s === 'ring') return 'The collapse ring';
    if (s === 'explosion') return 'An explosion';
    if (s === 'thorn') return 'Thornmail';
    if (s && UNIT_RE.test(s)) return U(s);
    return s || 'an unseen enemy';
  };
  switch (e.t) {
    case 'round': return `Round ${e.round} - ${SIDES[e.priority].name} has priority${e.hazardFiresThisRound ? ` - ${m.arena.hazardName} erupt at the end of this round` : ''}`;
    case 'upkeep': {
      const parts = [];
      for (const r of e.regen) parts.push(`${U(r.unit)} +${r.amount} (aura)`);
      for (const s of e.shields) parts.push(`${U(s.unit)} shield recharged`);
      for (const o of e.objects) if (o.ready) parts.push(`${o.object} ready`);
      return parts.length ? `Upkeep: ${parts.join(', ')}` : null;
    }
    case 'rejected': return `Order rejected${e.unit ? ` for ${e.unit}` : ''}: ${e.reason}`;
    case 'move': return e.path.length > 1 ? `${U(e.unit)} moves ${cell(e.path[0])} -> ${cell(e.path[e.path.length - 1])}` : `${U(e.unit)} moves to ${cell(e.path[0])}`;
    case 'damage': {
      const tg = U(e.target), mx = maxOf(e.target), tags = (e.tags || []).filter((x) => x !== 'reflect');
      const ts = tags.length ? ` (${tags.join(', ')})` : '';
      const tail = e.lethal ? ' - DOWN' : ` - ${e.hp}/${mx}${e.shield > 0 ? ` +${e.shield} shield` : ''}`;
      if (e.source === 'thorn') return `Thornmail reflects ${e.amount} onto ${tg}${tail}`;
      if (e.source && UNIT_RE.test(e.source)) {
        const a = unitById(st, e.source);
        let verb = VERB[a.cls] || 'hits';
        if (e.style === 'deadeye') verb = 'deadeye-shoots';
        else if (e.style === 'blink') verb = 'blink-strikes';
        else if (e.style === 'overwatch') verb = `overwatch-${verb}`;
        return `${U(e.source)} ${verb} ${tg} for ${e.amount}${ts}${tail}`;
      }
      if (e.style === 'turret') return `${e.source} shoots ${tg} for ${e.amount}${ts}${tail}`;
      if (e.source === 'hazard' || e.source === 'ring' || e.source === 'explosion') return `${srcName(e.source)} ${e.source === 'explosion' ? 'blasts' : 'burn'} ${tg} for ${e.amount}${ts}${tail}`;
      return `${srcName(e.source)} hits ${tg} for ${e.amount}${ts}${tail}`;
    }
    case 'objectDamage': {
      const who = e.source && UNIT_RE.test(e.source) ? `${U(e.source)} hits ` : e.source ? `${e.source} blasts ` : '';
      const o = objById(st, e.object);
      return `${who}${e.object} for ${e.amount}${e.destroyed ? ' - destroyed' : ` - hp ${e.hp}/${o ? o.maxHp : '?'}`}`;
    }
    case 'explode': return `${e.object} explodes at ${cell(e.at)}!`;
    case 'push': return `${U(e.unit)} is shoved ${cell(e.from)} -> ${cell(e.to)}`;
    case 'ability':
      if (!e.unit) return null;
      if (e.ability === 'bulwark') return `${U(e.unit)} raises Bulwark`;
      if (e.ability === 'deadeye') return `${U(e.unit)} charges Deadeye on ${U(e.target)}`;
      return null;
    case 'blink': return e.unit ? `${U(e.unit)} blinks ${cell(e.from)} -> ${cell(e.to)}` : null;
    case 'heal': {
      if (!e.target) return null;
      const src = e.source && UNIT_RE.test(e.source) ? U(e.source) : e.source;
      return `${src} heals ${U(e.target)} +${e.amount} - ${e.hp}/${maxOf(e.target)}`;
    }
    case 'buff':
      if (!e.unit) return null;
      if (e.buff === 'overcharge' && e.on) return `${U(e.unit)} is overcharged (+50% on the next ${e.hits || 2} hits)`;
      if (e.buff === 'guard' && e.on) return `${U(e.unit)} guards (overwatch ready)`;
      return null;
    case 'interact': return e.kind === 'core' && e.unit ? `${U(e.unit)} uses ${e.object}` : null;
    case 'capture': return `${SIDES[e.owner].name} captures ${e.object}`;
    case 'teleport': return e.unit ? `${U(e.unit)} steps through ${e.via[0]} and emerges at ${cell(e.to)}` : null;
    case 'death': return e.unit ? `${U(e.unit)} is destroyed${e.by ? ` by ${srcName(e.by)}` : ''}` : null;
    case 'hazard': return `${m.arena.hazardName} erupt!`;
    case 'dominion': return e.side ? `${SIDES[e.side].name} holds the relic: Dominion ${e.score.sol}-${e.score.umb} (Solari-Umbra)` : null;
    case 'ring': { const r = safeRect(e.inset); return `The collapse ring closes in: safe zone is now ${cellName(r.lo, r.lo)} to ${cellName(r.hi, r.hi)}`; }
    case 'recon': return `${SIDES[e.side].name} recon sweeps ${cell(e.at)} (radius ${e.radius})`;
    case 'end': return `MATCH OVER - ${e.reason}`;
    default: return null;
  }
}
void CLASSES; void ARENAS; void reconActive;
