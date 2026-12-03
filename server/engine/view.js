// viewFor(match, side): the fog-filtered, pre-computed briefing data for commanders and the bot.
// Values are what will be true when the round starts (after upkeep: cooldown ticks, Aegis refill, Mender aura).
import { GRID, SIDES, otherSide, cellName } from '../../shared/data.js';
import { mkGrid, bfs, idx, cheb, los, hasCover, sk } from './grid.js';
import {
  K, unitById, foes, relicOn, ringOn, hitCalc, flankOK, attackCells, blinkCells, objectCanBeUsedBy, visibleEnemies,
  isMelee, INTERACTABLE, ATTACKABLE,
} from './rules.js';
import { applyUpkeep } from './engine.js';

const LEGEND = '. floor  # wall  ^ high ground  ~ pit  ! hazard cell | H shrine  P core  X barrel  B barricade  O portal  R relic  '
  + 'T neutral turret  t your turret  E enemy turret | your units 1-4 (vanguard marksman striker mender = S1..S4/U1..U4)  enemy units a-d (a=vanguard b=marksman c=striker d=mender)';
const OBJ_CHAR = { shrine: 'H', core: 'P', barrel: 'X', barricade: 'B', portal: 'O', relic: 'R' };

function project(m) {
  const pm = { config: m.config, arena: m.arena, state: structuredClone(m.state) };
  if (!pm.state.over) applyUpkeep(pm, null);
  return pm;
}
const buffList = (u) => [u.buffs.guard && 'guard', u.buffs.bulwark && 'bulwark', u.buffs.overcharge > 0 && `overcharge x${u.buffs.overcharge}`].filter(Boolean);
export function standingOrderText(st, u) {
  if (u.last && u.last.enemy) {
    const t = unitById(st, u.last.enemy);
    return t.alive ? `attack ${t.id} ${t.name}` : 'attack the nearest visible enemy';
  }
  return 'guard';
}

export function viewFor(match, side) {
  const pm = project(match), st = pm.state, g = mkGrid(pm), es = otherSide(side), cfg = pm.config;
  const vis = visibleEnemies(pm, g, side), visIds = new Set(vis.map((e) => e.id));
  const mine = st.units.filter((u) => u.alive && u.side === side);

  // ---- map
  const rows = pm.arena.cells.map((r) => r.split(''));
  for (const o of st.objects) {
    if (o.destroyed) continue;
    rows[o.y][o.x] = o.type === 'turret' ? (o.owner === side ? 't' : o.owner ? 'E' : 'T') : OBJ_CHAR[o.type];
  }
  for (const u of mine) rows[u.y][u.x] = String(K.classes[u.cls].slot);
  for (const e of vis) rows[e.y][e.x] = 'abcd'[K.classes[e.cls].slot - 1];

  // ---- own units
  const own = mine.map((u) => {
    const cd = K.classes[u.cls], move = cd.move, bf = bfs(g, u.x, u.y, side);
    const kind = isMelee(u) ? 'melee' : 'ranged', ab = cd.ability;
    const reachable = [];
    for (let i = 0; i < bf.dist.length; i++) if (bf.dist[i] > 0 && bf.dist[i] <= move) reachable.push({ x: i % GRID, y: (i / GRID) | 0, d: bf.dist[i] });
    reachable.sort((a, b) => a.d - b.d || sk(side, a.x, a.y) - sk(side, b.x, b.y));
    const targets = vis.map((e) => {
      const cells = attackCells(g, u, bf, e.x, e.y, move);
      const fl = kind === 'melee' && flankOK(st, u, e);
      const calc = (cx, cy) => hitCalc(g, u, e, cd.attack.damage, kind, { ax: cx, ay: cy, flank: fl });
      let best = null;
      for (const c of cells) {
        const h = calc(c.x, c.y);
        if (!best || h.amount > best.h.amount || (h.amount === best.h.amount && (c.d < best.c.d || (c.d === best.c.d && sk(side, c.x, c.y) < sk(side, best.c.x, best.c.y))))) best = { c, h };
      }
      const h = best ? best.h : calc(u.x, u.y);
      const from = best ? best.c : { x: u.x, y: u.y };
      const dist = cheb(u.x, u.y, e.x, e.y), sight = los(g, u.x, u.y, e.x, e.y);
      let abilityReachable = false, abilityDamage = null;
      if (ab.id === 'deadeye') {
        abilityReachable = u.cooldown === 0 && dist <= ab.range && sight;
        abilityDamage = hitCalc(g, u, e, ab.damage, 'ranged', { ignoreCover: true }).amount;
      } else if (ab.id === 'blink') {
        abilityReachable = u.cooldown === 0 && (dist <= 1 || blinkCells(g, e.x, e.y, side).length > 0)
          && (dist <= ab.range || reachable.some((c) => cheb(c.x, c.y, e.x, e.y) <= ab.range));
        abilityDamage = hitCalc(g, u, e, ab.damage, 'melee', { flank: flankOK(st, u, e) }).amount;
      }
      return {
        id: e.id, dist, lineOfSight: sight, inRangeNow: cells.some((c) => c.d === 0), reachableThisTurn: cells.length > 0,
        abilityReachable, abilityDamage, inCover: kind === 'ranged' && hasCover(g, from.x, from.y, e.x, e.y),
        estDamage: h.amount, bestFrom: best ? cellName(from.x, from.y) : null, estTags: h.tags,
        attackCells: cells.sort((a, b) => a.d - b.d || sk(side, a.x, a.y) - sk(side, b.x, b.y)).map((c) => cellName(c.x, c.y)),
      };
    });
    const objectsInReach = [], objectTargets = [];
    for (const o of st.objects) {
      if (o.destroyed) continue;
      const dist = cheb(u.x, u.y, o.x, o.y);
      if (INTERACTABLE.has(o.type)) {
        let can = objectCanBeUsedBy(o, u) === null;
        if (can && o.type === 'portal') { const tw = st.objects.find((p) => p.id === o.twin); can = !!tw && blinkCells(g, tw.x, tw.y, side).length > 0; }
        if (can) {
          can = false;
          for (let i = 0; i < bf.dist.length && !can; i++) {
            const d = bf.dist[i]; if (d < 0 || d > move) continue;
            const x = i % GRID, y = (i / GRID) | 0;
            if (cheb(x, y, o.x, o.y) <= 1 && (x !== o.x || y !== o.y || o.type === 'portal')) can = true;
          }
        }
        objectsInReach.push({ id: o.id, type: o.type, cell: o.cell, dist, canUseThisTurn: can });
      }
      if (ATTACKABLE.has(o.type) && !(o.type === 'turret' && o.owner === side)) {
        const cells = attackCells(g, u, bf, o.x, o.y, move);
        if (dist <= move + cd.attack.range + 1) objectTargets.push({ id: o.id, type: o.type, cell: o.cell, dist, inRangeNow: cells.some((c) => c.d === 0), reachableThisTurn: cells.length > 0 });
      }
    }
    return {
      id: u.id, cls: u.cls, name: u.name, cell: cellName(u.x, u.y), hp: u.hp, maxHp: u.maxHp, shield: u.shield, maxShield: u.maxShield,
      cooldown: u.cooldown, buffs: buffList(u), onHigh: !!g.high[idx(u.x, u.y)], move, armor: u.armor, standingOrder: standingOrderText(st, u),
      reachable: reachable.map((c) => cellName(c.x, c.y)), targets, objectsInReach, objectTargets,
    };
  });

  const enemies = vis.map((e) => ({
    id: e.id, cls: e.cls, name: e.name, cell: cellName(e.x, e.y), hp: e.hp, maxHp: e.maxHp, shield: e.shield, maxShield: e.maxShield,
    cooldown: e.cooldown, buffs: buffList(e), onHigh: !!g.high[idx(e.x, e.y)], armor: e.armor,
  }));
  const lastSeen = [];
  for (const [id, s] of Object.entries(st.seen[side])) {
    const e = unitById(st, id);
    if (e && e.alive && !visIds.has(id)) lastSeen.push({ id, cls: e.cls, cell: s.cell, roundsAgo: Math.max(0, st.round - s.round) });
  }
  const objects = st.objects.filter((o) => !o.destroyed).map((o) => {
    const r = { id: o.id, type: o.type, cell: o.cell };
    if (o.type === 'shrine' || o.type === 'core') r.status = o.ready ? 'ready' : `recharging ${o.cooldown}`;
    else if (o.type === 'turret') { r.status = `${o.owner ? (o.owner === side ? 'yours' : 'enemy') : 'neutral'}, hp ${o.hp}/${o.maxHp}`; r.owner = o.owner === side ? 'you' : o.owner ? 'enemy' : null; }
    else if (o.hp !== undefined) r.status = `hp ${o.hp}/${o.maxHp}`;
    else if (o.type === 'portal') { r.status = `linked to ${o.twin}`; r.twin = o.twin; }
    else r.status = 'centre';
    return r;
  });
  const hz = pm.arena.hazardCells, fires = hz.length > 0 && st.round % K.rules.hazardPeriod === 0;
  const rr = ringOn(pm) ? st.inset : 0;
  let shrinksIn = null;
  if (ringOn(pm) && st.inset < K.rules.ringMaxInset) {
    let r = Math.max(st.round, K.rules.ringStartRound);
    while ((r - K.rules.ringStartRound) % K.rules.ringEvery !== 0) r++;
    shrinksIn = r - st.round;
  }
  const sc = (s) => ({ ...st.score[s] });
  return {
    side, round: st.round, maxRounds: cfg.maxRounds, hasPriority: st.priority === side, fog: !!cfg.fog,
    map: rows.map((r) => r.join('')), legend: LEGEND,
    own, enemies, lastSeen, objects,
    hazard: { cells: hz.map((h) => cellName(h.x, h.y)), firesThisRound: fires, firesIn: hz.length ? (K.rules.hazardPeriod - (st.round % K.rules.hazardPeriod)) % K.rules.hazardPeriod : null },
    ring: { inset: rr, safeFrom: cellName(rr, rr), safeTo: cellName(GRID - 1 - rr, GRID - 1 - rr), shrinksIn },
    score: { own: sc(side), enemy: sc(es), dominionToWin: K.rules.dominionToWin },
    relicZone: relicOn(pm) ? pm.arena.relicZone.map((z) => cellName(z.x, z.y)) : [],
    armor: { own: cfg.sides[side].armor, enemy: cfg.sides[es].armor },
    reconReady: !!cfg.fog && st.recon[side].cd === 0,
    lastRound: { log: (match.state.logs[side] || []).slice(), rejected: (match.state.rejects[side] || []).slice() },
    over: st.over, sides: { own: SIDES[side].name, enemy: SIDES[es].name },
  };
}
void foes;
