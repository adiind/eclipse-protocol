// Rule constants (shared data + balance overrides), the damage pipeline, visibility and attack geometry.
import { CLASSES, ARMORS, RULES, ITEMS, cellName } from '../../shared/data.js';
import { BALANCE } from './balance.js';
import { idx, cheb, los, hasCover, free, sk } from './grid.js';

function merge(base, over) {
  if (!over || typeof over !== 'object') return base;
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const k of Object.keys(over)) out[k] = base && typeof base[k] === 'object' && base[k] !== null && typeof over[k] === 'object' ? merge(base[k], over[k]) : over[k];
  return out;
}
const mergeMap = (b, o) => Object.fromEntries(Object.keys(b).map((k) => [k, merge(b[k], (o || {})[k])]));
export const K = {
  classes: mergeMap(CLASSES, BALANCE.classes),
  armors: mergeMap(ARMORS, BALANCE.armors),
  rules: merge(RULES, BALANCE.rules),
  items: mergeMap(ITEMS, BALANCE.items),
};

export const unitById = (st, id) => st.units.find((u) => u.id === id);
export const objById = (st, id) => st.objects.find((o) => o.id === id);
export const cname = (o) => cellName(o.x, o.y);
export const living = (st, side) => st.units.filter((u) => u.alive && (!side || u.side === side));
export const foes = (st, side) => st.units.filter((u) => u.alive && u.side !== side);
export const ATTACKABLE = new Set(['barrel', 'barricade', 'turret']);
export const INTERACTABLE = new Set(['shrine', 'core', 'turret', 'portal']);
export const relicOn = (m) => m.arena.relicZone.length > 0;
export const ringOn = (m) => m.config.items.ring !== false;

export function basicRange(g, u, x = u.x, y = u.y) {
  const a = K.classes[u.cls].attack;
  return a.range + (u.cls === 'marksman' && g.high[idx(x, y)] ? 1 : 0);
}
export const isMelee = (u) => K.classes[u.cls].attack.kind === 'melee';

/**
 * Damage pipeline for one hit (before shield). `a` = {x,y,cls,buffs,side} (turret: cls null, buffs {}).
 * opts: kind 'melee'|'ranged', ignoreCover, ax, ay (attack-from cell).
 */
export function hitCalc(g, a, t, base, kind, opts = {}) {
  const ax = opts.ax ?? a.x, ay = opts.ay ?? a.y, tags = [];
  let mult = 1;
  if (opts.flank) { mult *= 1 + K.rules.flankBonus; tags.push('flank'); }
  if (kind === 'ranged' && g.high[idx(ax, ay)] && !g.high[idx(t.x, t.y)]) { mult *= 1 + K.rules.highGroundBonus; tags.push('highground'); }
  if (a.buffs && a.buffs.overcharge > 0) { mult *= 1 + K.rules.overchargeBonus; tags.push('overcharge'); }
  if (kind === 'ranged' && !opts.ignoreCover && hasCover(g, ax, ay, t.x, t.y)) { mult *= 1 - K.rules.coverReduction; tags.push('cover'); }
  if (t.buffs.guard) { mult *= 1 - K.rules.guardReduction; tags.push('guard'); }
  if (t.buffs.bulwark) { mult *= 1 - K.rules.bulwarkReduction; tags.push('bulwark'); }
  if (t.armor === 'phase' && !t.hitThisRound) { mult *= K.armors.phase.glance; tags.push('glance'); }
  let amount = Math.max(1, Math.round(base * mult));
  if (t.armor === 'bastion') {
    const after = Math.max(1, amount - K.armors.bastion.flatReduction);
    if (after < amount) tags.push('plate');
    amount = after;
  }
  return { amount, tags };
}

/** Does the striker passive apply: another living ally of the attacker adjacent to the target. */
export function flankOK(st, att, t) {
  if (att.cls !== 'striker') return false;
  return st.units.some((o) => o.alive && o.side === att.side && o.id !== att.id && cheb(o.x, o.y, t.x, t.y) <= 1);
}

// ---------------------------------------------------------------- visibility (fog of war)
export function reconActive(st, side) {
  const r = st.recon[side];
  return r.cell && r.round === st.round ? r.cell : null;
}
/** Can `side` see something standing at (x,y)? Always true with fog off. */
export function cellVisible(m, g, side, x, y) {
  if (!m.config.fog) return true;
  const st = m.state;
  for (const u of st.units) {
    if (!u.alive || u.side !== side) continue;
    if (cheb(u.x, u.y, x, y) <= K.classes[u.cls].vision && los(g, u.x, u.y, x, y)) return true;
  }
  for (const o of st.objects) if (o.type === 'turret' && !o.destroyed && o.owner === side && cheb(o.x, o.y, x, y) <= K.items.turrets.range) return true;
  const rc = reconActive(st, side);
  if (rc && cheb(rc.x, rc.y, x, y) <= K.rules.reconRadius) return true;
  return false;
}
export function visibleEnemies(m, g, side) {
  return foes(m.state, side).filter((e) => cellVisible(m, g, side, e.x, e.y));
}

// ---------------------------------------------------------------- attack geometry
/** Can u basic-attack a target standing at (tx,ty) if u stands at (cx,cy)? */
export function attackWorksFrom(g, u, cx, cy, tx, ty) {
  if (cx === tx && cy === ty) return false;
  const d = cheb(cx, cy, tx, ty);
  if (isMelee(u)) return d <= 1;
  return d <= basicRange(g, u, cx, cy) && los(g, cx, cy, tx, ty);
}
/** Reachable cells (incl. own cell) from which the basic attack works. */
export function attackCells(g, u, bf, tx, ty, move) {
  const out = [];
  for (let i = 0; i < bf.dist.length; i++) {
    const d = bf.dist[i];
    if (d < 0 || d > move) continue;
    const x = i % 15, y = (i / 15) | 0;
    if (attackWorksFrom(g, u, x, y, tx, ty)) out.push({ x, y, d });
  }
  return out;
}
/** Free cells next to (tx,ty) a blink can land on. */
export function blinkCells(g, tx, ty, side) {
  const out = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if ((dx || dy) && free(g, tx + dx, ty + dy)) out.push({ x: tx + dx, y: ty + dy });
  }
  return out.sort((a, b) => sk(side, a.x, a.y) - sk(side, b.x, b.y));
}
export const objectCanBeUsedBy = (o, u) => {
  if (o.destroyed) return 'it is destroyed';
  if (o.type === 'shrine') return !o.ready ? `${o.id} is recharging (${o.cooldown} more round${o.cooldown === 1 ? '' : 's'})` : u.hp >= u.maxHp ? `${u.id} is already at full HP` : null;
  if (o.type === 'core') return !o.ready ? `${o.id} is recharging (${o.cooldown} more round${o.cooldown === 1 ? '' : 's'})` : u.buffs.overcharge > 0 ? `${u.id} is already overcharged` : null;
  if (o.type === 'turret') return o.owner === u.side ? `${o.id} is already yours` : null;
  return null;
};
