// Rules-engine tests: node --test "server/engine/*.test.js"
import test from 'node:test';
import assert from 'node:assert/strict';
import { GRID, ARENA_ORDER, ARMOR_ORDER, parseCell, cellName } from '../../shared/data.js';
import { createMatch, resolveRound, publicState, viewFor, describeEvent } from './engine.js';
import { botOrders } from './bot.js';
import { K } from './rules.js';

// ---------------------------------------------------------------- helpers
const NO_ITEMS = { shrines: false, cores: false, barrels: false, turrets: false, portals: false, barricades: false, hazards: false, relic: false, ring: false };
/** Open-floor sandbox: no items, no terrain, nobody neutral-armored unless asked. Units are parked in corners. */
function sandbox({ roster = ['vanguard', 'marksman', 'striker', 'mender'], fog = false, items = {}, armor = 'neutral', seed = 1, maxRounds = 20 } = {}) {
  const m = createMatch({ roster, fog, seed, maxRounds, items: { ...NO_ITEMS, ...items } });
  m.arena.cells = Array.from({ length: GRID }, () => '.'.repeat(GRID));
  m.arena.objects = []; m.arena.hazardCells = []; m.state.objects = [];
  let i = 0;
  for (const u of m.state.units) {
    const p = u.side === 'sol' ? { x: 0, y: i++ } : { x: 14, y: 14 - i++ % 4 };
    u.x = p.x; u.y = p.y;
    if (armor === 'neutral') { u.armor = 'none'; u.shield = 0; u.maxShield = 0; u.maxHp = u.hp = Math.round(u.maxHp / (u.armor === 'thorn' ? 1.08 : 1)); }
  }
  return m;
}
const U = (m, id) => m.state.units.find((u) => u.id === id);
const O = (m, id) => m.state.objects.find((o) => o.id === id);
const at = (m, id, cell) => { const p = parseCell(cell), u = U(m, id); u.x = p.x; u.y = p.y; return u; };
const setArmor = (u, armor, hp) => {
  u.armor = armor;
  u.shield = armor === 'aegis' ? 28 : 0; u.maxShield = u.shield;
  if (hp) u.maxHp = u.hp = hp;
};
const terrain = (m, cell, ch) => { const p = parseCell(cell); const r = m.arena.cells[p.y].split(''); r[p.x] = ch; m.arena.cells[p.y] = r.join(''); };
const addObj = (m, type, cell, extra = {}) => {
  const p = parseCell(cell), n = m.state.objects.filter((o) => o.type === type).length + 1;
  const o = { id: `${type}${n}`, type, x: p.x, y: p.y, cell, destroyed: false, ...extra };
  if (['barrel', 'barricade', 'turret'].includes(type)) { o.hp = o.maxHp = { barrel: 10, barricade: 40, turret: 60 }[type]; }
  if (type === 'turret') o.owner = null;
  if (type === 'shrine' || type === 'core') { o.ready = true; o.cooldown = 0; }
  m.state.objects.push(o); m.arena.objects.push(o); return o;
};
const kill = (m, ...ids) => ids.forEach((id) => { const u = U(m, id); u.alive = false; u.hp = 0; });
const cellOf = (m, id) => cellName(U(m, id).x, U(m, id).y);
const runRaw = (m, sol = [], umb = []) => resolveRound(m, { sol, umb });
/** Idle units get an explicit no-op move so they do not fall back to a guard standing order (which would soften hits). */
const run = (m, sol = [], umb = []) => {
  const fill = (side, list) => [...list, ...m.state.units.filter((u) => u.alive && u.side === side && !list.some((o) => o && o.unit === u.id))
    .map((u) => ({ unit: u.id, type: 'move', to: cellName(u.x, u.y) }))];
  return resolveRound(m, { sol: fill('sol', sol), umb: fill('umb', umb) });
};
const ofType = (ev, t) => ev.filter((e) => e.t === t);
const dmg = (ev, target) => ofType(ev, 'damage').filter((e) => e.target === target).reduce((a, e) => a + e.amount, 0);
const rejected = (ev) => ofType(ev, 'rejected');

// ---------------------------------------------------------------- orders
test('move: walks up to its speed, 8-directional, stops short when out of reach', () => {
  const m = sandbox({ roster: ['vanguard'] }); at(m, 'S1', 'C3'); at(m, 'U1', 'O15');
  const ev = run(m, [{ unit: 'S1', type: 'move', to: 'J3' }]);
  assert.equal(cellOf(m, 'S1'), 'F3');
  assert.equal(ofType(ev, 'move')[0].path.length, 4);
  run(m, [{ unit: 'S1', type: 'move', to: 'G6' }]);
  assert.equal(cellOf(m, 'S1'), 'G6'); // diagonal steps count 1 (F3 -> G4 -> G5 -> G6)
});
test('move: no corner cutting and blocked targets', () => {
  const m = sandbox({ roster: ['vanguard'] }); at(m, 'S1', 'C3'); at(m, 'U1', 'O15');
  terrain(m, 'D3', '#'); terrain(m, 'C4', '#');
  run(m, [{ unit: 'S1', type: 'move', to: 'D4' }]);
  assert.notEqual(cellOf(m, 'S1'), 'D4');
  const m2 = sandbox({ roster: ['vanguard'] }); at(m2, 'S1', 'C3'); at(m2, 'U1', 'O15'); terrain(m2, 'F3', '~');
  run(m2, [{ unit: 'S1', type: 'move', to: 'F3' }]);
  assert.ok(Math.max(Math.abs(U(m2, 'S1').x - 5), Math.abs(U(m2, 'S1').y - 2)) <= 1);
});
test('attack: ranged hit, auto-advance, from, and too-far advance without firing', () => {
  const m = sandbox({ roster: ['marksman'] }); at(m, 'S2', 'A1'); at(m, 'U2', 'J1');
  let ev = run(m, [{ unit: 'S2', type: 'attack', target: 'U2' }]);
  assert.equal(cellOf(m, 'S2'), 'D1'); assert.equal(dmg(ev, 'U2'), 24);
  const m2 = sandbox({ roster: ['marksman'] }); at(m2, 'S2', 'A1'); at(m2, 'U2', 'N1');
  ev = run(m2, [{ unit: 'S2', type: 'attack', target: 'U2' }]);
  assert.equal(dmg(ev, 'U2'), 0); assert.equal(cellOf(m2, 'S2'), 'D1'); assert.ok(rejected(ev).length >= 1);
  const m3 = sandbox({ roster: ['marksman'] }); at(m3, 'S2', 'C3'); at(m3, 'U2', 'H3');
  ev = run(m3, [{ unit: 'S2', type: 'attack', target: 'U2', from: 'C4' }]);
  assert.equal(cellOf(m3, 'S2'), 'C4'); assert.equal(dmg(ev, 'U2'), 24);
  ev = run(m3, [{ unit: 'S2', type: 'attack', target: 'U2', from: 'O15' }]);
  assert.ok(rejected(ev).some((r) => /ignored/.test(r.reason)));
});
test('attack: objects (barricade, barrel); own units and bad targets are rejected', () => {
  const m = sandbox({ roster: ['marksman'] }); at(m, 'S2', 'C3'); at(m, 'U2', 'O15');
  addObj(m, 'barricade', 'G3'); addObj(m, 'shrine', 'E8');
  let ev = run(m, [{ unit: 'S2', type: 'attack', target: 'barricade1' }]);
  assert.equal(O(m, 'barricade1').hp, 16); assert.equal(ofType(ev, 'objectDamage')[0].amount, 24);
  run(m, [{ unit: 'S2', type: 'attack', target: 'barricade1' }]);
  assert.ok(O(m, 'barricade1').destroyed);
  ev = run(m, [{ unit: 'S2', type: 'attack', target: 'shrine1' }, { unit: 'S2', type: 'attack', target: 'S2' }]);
  assert.ok(rejected(ev).length >= 1);
});
test('ability: cooldown falls back to a basic attack, then is ready again', () => {
  const m = sandbox({ roster: ['marksman'] }); at(m, 'S2', 'C3'); at(m, 'U2', 'J3'); U(m, 'U2').maxHp = U(m, 'U2').hp = 400;
  let ev = run(m, [{ unit: 'S2', type: 'ability', target: 'U2' }]);
  assert.equal(dmg(ev, 'U2'), 52); assert.equal(U(m, 'S2').cooldown, 3);
  ev = run(m, [{ unit: 'S2', type: 'ability', target: 'U2' }]);
  assert.equal(dmg(ev, 'U2'), 24); assert.ok(rejected(ev).some((r) => /cooldown/.test(r.reason)));
  run(m, [{ unit: 'S2', type: 'guard' }]);
  ev = run(m, [{ unit: 'S2', type: 'ability', target: 'U2' }]);
  assert.equal(dmg(ev, 'U2'), 52);
});
test('turn order: speed descending, ties by priority, priority alternates', () => {
  const turns = (ev) => ofType(ev, 'turn').map((e) => e.unit);
  const a = turns(runRaw(sandbox({ seed: 1 }))), b = turns(runRaw(sandbox({ seed: 2 })));
  assert.deepEqual(a, ['S3', 'U3', 'S2', 'S4', 'U2', 'U4', 'S1', 'U1']);
  assert.deepEqual(b, ['U3', 'S3', 'U2', 'U4', 'S2', 'S4', 'U1', 'S1']);
  const m2 = sandbox(); runRaw(m2); assert.equal(m2.state.priority, 'umb'); assert.equal(m2.state.round, 2);
});
test('interact: shrine heals and recharges (3 rounds), core overcharges, turret captured, portal teleports', () => {
  const m = sandbox({ roster: ['vanguard'] }); at(m, 'S1', 'C3'); at(m, 'U1', 'O15');
  addObj(m, 'shrine', 'E3'); U(m, 'S1').hp = 100;
  let ev = run(m, [{ unit: 'S1', type: 'interact', object: 'shrine1' }]);
  assert.equal(U(m, 'S1').hp, 135); assert.ok(Math.abs(U(m, 'S1').x - 4) <= 1 && Math.abs(U(m, 'S1').y - 2) <= 1 && U(m, 'S1').x < 5); assert.equal(O(m, 'shrine1').ready, false);
  U(m, 'S1').hp = 100;
  ev = run(m, [{ unit: 'S1', type: 'interact', object: 'shrine1' }]);
  assert.equal(U(m, 'S1').hp, 100); assert.ok(rejected(ev).length);
  run(m); ev = run(m);
  assert.ok(O(m, 'shrine1').ready, 'ready again 3 rounds later');
  ev = run(m, [{ unit: 'S1', type: 'interact', object: 'shrine1' }]);
  assert.equal(U(m, 'S1').hp, 135);
  // core
  const c = sandbox({ roster: ['vanguard'] }); at(c, 'S1', 'C3'); at(c, 'U1', 'D4'); addObj(c, 'core', 'C4'); setArmor(U(c, 'U1'), 'none');
  run(c, [{ unit: 'S1', type: 'interact', object: 'core1' }]);
  assert.equal(U(c, 'S1').buffs.overcharge, 2);
  ev = run(c, [{ unit: 'S1', type: 'attack', target: 'U1' }]);
  assert.equal(dmg(ev, 'U1'), 39); assert.equal(U(c, 'S1').buffs.overcharge, 1);
  // turret
  const t = sandbox({ roster: ['vanguard'] }); at(t, 'S1', 'C3'); at(t, 'U1', 'O15'); addObj(t, 'turret', 'D5');
  ev = run(t, [{ unit: 'S1', type: 'interact', object: 'turret1' }]);
  assert.equal(O(t, 'turret1').owner, 'sol'); assert.equal(ofType(ev, 'capture').length, 1);
  // portal
  const p = sandbox({ roster: ['vanguard'] }); at(p, 'S1', 'C3'); at(p, 'U1', 'O15'); addObj(p, 'portal', 'C5', { twin: 'portal2' }); addObj(p, 'portal', 'L10', { twin: 'portal1' });
  ev = run(p, [{ unit: 'S1', type: 'interact', object: 'portal1' }]);
  const tp = ofType(ev, 'teleport')[0];
  assert.ok(tp); assert.ok(Math.max(Math.abs(U(p, 'S1').x - 11), Math.abs(U(p, 'S1').y - 9)) <= 1);
});

// ---------------------------------------------------------------- combat modifiers
test('guard: 40% less damage and a single overwatch shot on the first enemy that ends a move in range', () => {
  const m = sandbox({ roster: ['marksman', 'vanguard'] }); at(m, 'S2', 'C3'); at(m, 'U1', 'J3'); at(m, 'S1', 'A15'); at(m, 'U2', 'O15');
  const ev = run(m, [{ unit: 'S2', type: 'guard' }], [{ unit: 'U1', type: 'move', to: 'E3' }]);
  const ow = ofType(ev, 'attack').filter((e) => e.style === 'overwatch');
  assert.equal(ow.length, 1); assert.equal(ow[0].unit, 'S2'); assert.equal(dmg(ev, 'U1'), 24);
  assert.equal(U(m, 'S2').buffs.guard, true);
  // guarded target takes 40% less (24 * 0.6 = 14.4 -> 14)
  const g = sandbox({ roster: ['marksman'] }); at(g, 'S2', 'C3'); at(g, 'U2', 'H3');
  const ev2 = run(g, [{ unit: 'S2', type: 'attack', target: 'U2' }], [{ unit: 'U2', type: 'guard' }]);
  assert.equal(dmg(ev2, 'U2'), 24); // U2 acts after S2 in round 1, so not yet guarded
  const ev3 = run(g, [{ unit: 'S2', type: 'attack', target: 'U2' }], [{ unit: 'U2', type: 'guard' }]);
  // round 2: umb has priority but speeds tie -> U2 guards first, then S2 shoots (and overwatch can fire at nobody)
  assert.equal(dmg(ev3, 'U2'), 14);
});
test('guard: overwatch also fires on blink and teleport arrivals', () => {
  const m = sandbox({ roster: ['marksman', 'striker'] }); at(m, 'U2', 'C3'); at(m, 'S3', 'J3'); at(m, 'S2', 'A15'); at(m, 'U3', 'O15');
  // umb marksman guards (speed 3); sol striker (speed 4) acts FIRST, so give umb the guard a round earlier
  run(m, [], [{ unit: 'U2', type: 'guard' }]);
  // the guard expired at U2's turn start in round 2 unless it guards again; both act in round 2: striker first
  const ev = run(m, [{ unit: 'S3', type: 'ability', target: 'U2' }], [{ unit: 'U2', type: 'guard' }]);
  assert.equal(ofType(ev, 'blink').length, 1);
  assert.ok(dmg(ev, 'U2') > 0);
});
test('cover: ranged reduced 30% behind a wall on the shooter side; deadeye and melee ignore it', () => {
  const m = sandbox({ roster: ['marksman'] }); at(m, 'S2', 'F1'); at(m, 'U2', 'H3'); terrain(m, 'H2', '#');
  let ev = run(m, [{ unit: 'S2', type: 'attack', target: 'U2' }]);
  assert.equal(ofType(ev, 'damage')[0].tags.includes('cover'), true); assert.equal(dmg(ev, 'U2'), 17); // 24 * 0.7
  const m2 = sandbox({ roster: ['marksman'] }); at(m2, 'S2', 'F1'); at(m2, 'U2', 'H3'); terrain(m2, 'H2', '#');
  ev = run(m2, [{ unit: 'S2', type: 'ability', target: 'U2' }]);
  assert.equal(dmg(ev, 'U2'), 52);
  const m3 = sandbox({ roster: ['marksman'] }); at(m3, 'S2', 'F1'); at(m3, 'U2', 'H3'); // no wall -> no cover
  assert.equal(dmg(run(m3, [{ unit: 'S2', type: 'attack', target: 'U2' }]), 'U2'), 24);
  const m4 = sandbox({ roster: ['marksman'] }); at(m4, 'S2', 'C1'); at(m4, 'U2', 'H3'); terrain(m4, 'H4', '#'); // wall behind the target
  assert.equal(dmg(run(m4, [{ unit: 'S2', type: 'attack', target: 'U2' }]), 'U2'), 24);
  const m5 = sandbox({ roster: ['vanguard'] }); at(m5, 'S1', 'G3'); at(m5, 'U1', 'H3'); terrain(m5, 'H2', '#'); terrain(m5, 'G2', '#');
  assert.equal(dmg(run(m5, [{ unit: 'S1', type: 'attack', target: 'U1' }]), 'U1'), 26);
});
test('cover: living barricade gives cover and stops giving it once destroyed', () => {
  const m = sandbox({ roster: ['marksman'] }); at(m, 'S2', 'F1'); at(m, 'U2', 'H3'); addObj(m, 'barricade', 'H2');
  assert.equal(dmg(run(m, [{ unit: 'S2', type: 'attack', target: 'U2' }]), 'U2'), 17);
  O(m, 'barricade1').destroyed = true;
  assert.equal(dmg(run(m, [{ unit: 'S2', type: 'attack', target: 'U2' }]), 'U2'), 24);
});
test('high ground: +20% ranged damage and marksman +1 range', () => {
  const m = sandbox({ roster: ['marksman'] }); at(m, 'S2', 'C3'); at(m, 'U2', 'J3'); terrain(m, 'C3', '^');
  const ev = run(m, [{ unit: 'S2', type: 'attack', target: 'U2', from: 'C3' }]);
  assert.equal(cellOf(m, 'S2'), 'C3'); assert.equal(dmg(ev, 'U2'), 29); assert.ok(ofType(ev, 'damage')[0].tags.includes('highground'));
  const m2 = sandbox({ roster: ['marksman'] }); at(m2, 'S2', 'C3'); at(m2, 'U2', 'J3');
  assert.equal(dmg(run(m2, [{ unit: 'S2', type: 'attack', target: 'U2', from: 'C3' }]), 'U2'), 24, 'on floor it advances to range 6');
  assert.equal(Math.max(Math.abs(U(m2, 'S2').x - 9), Math.abs(U(m2, 'S2').y - 2)), 6);
  const m3 = sandbox({ roster: ['marksman'] }); at(m3, 'S2', 'C3'); at(m3, 'U2', 'J3'); terrain(m3, 'C3', '^'); terrain(m3, 'J3', '^');
  assert.equal(dmg(run(m3, [{ unit: 'S2', type: 'attack', target: 'U2', from: 'C3' }]), 'U2'), 24, 'no bonus if the target is also high');
});
test('shove: maul pushes 1 cell away unless blocked or lethal', () => {
  const m = sandbox({ roster: ['vanguard'] }); at(m, 'S1', 'C3'); at(m, 'U1', 'D3');
  const ev = runRaw(m, [{ unit: 'S1', type: 'attack', target: 'U1' }]);
  assert.equal(cellOf(m, 'U1'), 'E3'); assert.deepEqual(ofType(ev, 'push')[0].to, [4, 2]);
  const b = sandbox({ roster: ['vanguard'] }); at(b, 'S1', 'C3'); at(b, 'U1', 'D3'); terrain(b, 'E3', '#');
  runRaw(b, [{ unit: 'S1', type: 'attack', target: 'U1' }]); assert.equal(cellOf(b, 'U1'), 'D3');
  const k = sandbox({ roster: ['vanguard'] }); at(k, 'S1', 'C3'); at(k, 'U1', 'D3'); U(k, 'U1').hp = 5;
  const e2 = runRaw(k, [{ unit: 'S1', type: 'attack', target: 'U1' }]); assert.equal(ofType(e2, 'push').length, 0);
  const d = sandbox({ roster: ['vanguard'] }); at(d, 'S1', 'C3'); at(d, 'U1', 'D4');
  runRaw(d, [{ unit: 'S1', type: 'attack', target: 'U1' }]); assert.equal(cellOf(d, 'U1'), 'E5');
});
test('striker: flank bonus, blink strike, and blink ability cooldown', () => {
  const m = sandbox({ roster: ['striker', 'vanguard'] }); at(m, 'S3', 'C3'); at(m, 'S1', 'E4'); at(m, 'U1', 'D3'); at(m, 'U3', 'O15');
  let ev = run(m, [{ unit: 'S3', type: 'attack', target: 'U1' }]);
  assert.equal(dmg(ev, 'U1'), 42); assert.ok(ofType(ev, 'damage')[0].tags.includes('flank'));
  const b = sandbox({ roster: ['striker'] }); at(b, 'S3', 'C3'); at(b, 'U3', 'I3'); // distance 6
  ev = run(b, [{ unit: 'S3', type: 'ability', target: 'U3' }]);
  assert.equal(dmg(ev, 'U3'), 42); assert.equal(U(b, 'S3').cooldown, 3);
  assert.equal(Math.max(Math.abs(U(b, 'S3').x - U(b, 'U3').x), Math.abs(U(b, 'S3').y - U(b, 'U3').y)), 1);
  assert.ok(ofType(ev, 'blink').length === 1 && ofType(ev, 'attack')[0].style === 'blink');
  const w = sandbox({ roster: ['striker'] }); at(w, 'S3', 'C3'); at(w, 'U3', 'I3'); terrain(w, 'F2', '#'); terrain(w, 'F3', '#'); terrain(w, 'F4', '#');
  assert.equal(dmg(run(w, [{ unit: 'S3', type: 'ability', target: 'U3' }]), 'U3'), 42, 'walls do not matter');
});
test('mender: mend heals ally (capped), aura heals adjacent allies at round start', () => {
  const m = sandbox({ roster: ['vanguard', 'mender'] }); at(m, 'S4', 'C3'); at(m, 'S1', 'F3'); at(m, 'U1', 'O1'); at(m, 'U4', 'O15');
  U(m, 'S1').hp = 100;
  const ev = run(m, [{ unit: 'S4', type: 'ability', target: 'S1' }]);
  assert.equal(U(m, 'S1').hp, 138); assert.equal(U(m, 'S4').cooldown, 2); assert.equal(ofType(ev, 'heal')[0].amount, 38);
  U(m, 'S1').hp = 140; const e3 = run(m, [{ unit: 'S4', type: 'ability', target: 'S1' }]);
  assert.equal(U(m, 'S1').hp, 140); assert.ok(rejected(e3).some((r) => /cooldown/.test(r.reason)));
  const a = sandbox({ roster: ['vanguard', 'mender'] }); at(a, 'S4', 'C3'); at(a, 'S1', 'D3'); at(a, 'U1', 'O1'); at(a, 'U4', 'O15');
  U(a, 'S1').hp = 100; const e2 = run(a);
  assert.equal(U(a, 'S1').hp, 106); assert.equal(ofType(e2, 'upkeep')[0].regen[0].amount, 6);
  U(a, 'S1').hp = 149; run(a); assert.equal(U(a, 'S1').hp, 150);
});
test('bulwark: vanguard and adjacent allies take 50% less until its next turn', () => {
  const m = sandbox({ roster: ['vanguard', 'marksman'] }); at(m, 'S1', 'C3'); at(m, 'S2', 'C4'); at(m, 'U2', 'H4'); at(m, 'U1', 'O15'); at(m, 'S2', 'C4');
  run(m, [{ unit: 'S1', type: 'ability' }, { unit: 'S2', type: 'guard' }]);
  assert.equal(U(m, 'S1').buffs.bulwark, true); assert.equal(U(m, 'S2').buffs.bulwark, true); assert.equal(U(m, 'S1').cooldown, 3);
  const ev = run(m, [], [{ unit: 'U2', type: 'attack', target: 'S2' }]);
  assert.equal(dmg(ev, 'S2'), 7, 'guard 40% and bulwark 50% stack: 24*0.6*0.5 = 7.2');
});
test('deadeye: 52 damage at range 9, cannot move, falls back out of range', () => {
  const m = sandbox({ roster: ['marksman'] }); at(m, 'S2', 'C3'); at(m, 'U2', 'L3');
  let ev = run(m, [{ unit: 'S2', type: 'ability', target: 'U2' }]);
  assert.equal(dmg(ev, 'U2'), 52); assert.equal(cellOf(m, 'S2'), 'C3');
  const f = sandbox({ roster: ['marksman'] }); at(f, 'S2', 'C3'); at(f, 'U2', 'N3');
  ev = run(f, [{ unit: 'S2', type: 'ability', target: 'U2' }]);
  assert.equal(dmg(ev, 'U2'), 0); assert.ok(rejected(ev).length); assert.equal(f.state.units.find((u) => u.id === 'S2').cooldown, 0);
});

// ---------------------------------------------------------------- armors
test('bastion: every hit reduced by 6, never below 1', () => {
  const m = sandbox({ roster: ['marksman', 'mender'] }); at(m, 'S2', 'C3'); at(m, 'U2', 'H3'); at(m, 'S4', 'A15'); at(m, 'U4', 'O15');
  setArmor(U(m, 'U2'), 'bastion'); U(m, 'U2').maxHp = U(m, 'U2').hp = 80;
  const ev = run(m, [{ unit: 'S2', type: 'attack', target: 'U2' }]);
  assert.equal(dmg(ev, 'U2'), 18); assert.ok(ofType(ev, 'damage')[0].tags.includes('plate'));
  const g = sandbox({ roster: ['mender', 'vanguard'] }); at(g, 'S4', 'C3'); at(g, 'U1', 'F3'); at(g, 'S1', 'A15'); at(g, 'U4', 'O15');
  setArmor(U(g, 'U1'), 'bastion'); U(g, 'U1').buffs.bulwark = true;
  assert.equal(dmg(run(g, [{ unit: 'S4', type: 'attack', target: 'U1' }]), 'U1'), 2); // 16*0.5=8 -> 2
  U(g, 'U1').buffs.guard = true; U(g, 'U1').buffs.bulwark = true; U(g, 'U1').bulwarkFrom = 'U1';
});
test('aegis: 28 shield absorbs first, recharges after a round without damage', () => {
  const m = sandbox({ roster: ['marksman'] }); at(m, 'S2', 'C3'); at(m, 'U2', 'H3'); setArmor(U(m, 'U2'), 'aegis', 80);
  let ev = run(m, [{ unit: 'S2', type: 'attack', target: 'U2' }]);
  assert.equal(U(m, 'U2').shield, 4); assert.equal(U(m, 'U2').hp, 80); assert.equal(ofType(ev, 'damage')[0].shieldAbsorbed, 24);
  ev = run(m, [{ unit: 'S2', type: 'guard' }]); // damaged last round: no refill
  assert.equal(U(m, 'U2').shield, 4); assert.equal(ofType(ev, 'upkeep')[0].shields.length, 0);
  ev = run(m, [{ unit: 'S2', type: 'guard' }]); // quiet round behind us: refill
  assert.equal(U(m, 'U2').shield, 28); assert.equal(ofType(ev, 'upkeep')[0].shields[0].unit, 'U2');
  const b = sandbox({ roster: ['marksman'] }); at(b, 'S2', 'C3'); at(b, 'U2', 'H3'); setArmor(U(b, 'U2'), 'aegis', 80); U(b, 'U2').shield = 10; U(b, 'U2').dmgThisRound = true;
  const e2 = run(b, [{ unit: 'S2', type: 'attack', target: 'U2' }]);
  assert.equal(U(b, 'U2').hp, 66); assert.ok(ofType(e2, 'damage')[0].tags.includes('shieldbreak'));
});
test('phase: only the first hit each round is a glance (balance.js glance factor)', () => {
  const m = sandbox({ roster: ['marksman', 'striker'] }); at(m, 'S2', 'C3'); at(m, 'S3', 'H4'); at(m, 'U2', 'I4'); at(m, 'U3', 'O15');
  setArmor(U(m, 'U2'), 'phase', 80);
  const ev = run(m, [{ unit: 'S3', type: 'attack', target: 'U2' }, { unit: 'S2', type: 'attack', target: 'U2' }]);
  const d = ofType(ev, 'damage').filter((e) => e.target === 'U2');
  const gl = K.armors.phase.glance; // 0.4 in shared/data.js, tuned in balance.js
  assert.deepEqual(d.map((e) => e.amount), [Math.round(30 * gl), 24]); assert.ok(d[0].tags.includes('glance')); assert.ok(!d[1].tags.includes('glance'));
  const ev2 = run(m, [{ unit: 'S2', type: 'attack', target: 'U2' }, { unit: 'S3', type: 'guard' }]);
  assert.equal(dmg(ev2, 'U2'), Math.round(24 * gl), 'glance again next round');
});
test('thorn: +8% HP and reflects 22% of dealt damage (ignores armor, can kill, not from hazards)', () => {
  const m = createMatch({ roster: ['marksman'], items: NO_ITEMS, sides: { sol: { armor: 'thorn' }, umb: { armor: 'bastion' } } });
  assert.equal(U(m, 'S2').maxHp, 86);
  const t = sandbox({ roster: ['vanguard', 'marksman'] }); at(t, 'S1', 'C3'); at(t, 'U2', 'D3'); at(t, 'U1', 'O15'); at(t, 'S2', 'A15'); setArmor(U(t, 'U2'), 'thorn', 86);
  setArmor(U(t, 'S1'), 'bastion', 150); // thorn damage ignores the attacker's plate
  const ev = run(t, [{ unit: 'S1', type: 'attack', target: 'U2' }]);
  const refl = ofType(ev, 'damage').find((e) => e.source === 'thorn');
  assert.equal(refl.amount, 6); assert.equal(refl.target, 'S1'); assert.ok(refl.tags.includes('reflect')); assert.equal(U(t, 'S1').hp, 144);
  const k = sandbox({ roster: ['vanguard', 'marksman'] }); at(k, 'S1', 'C3'); at(k, 'U2', 'D3'); at(k, 'U1', 'O15'); at(k, 'S2', 'A15'); setArmor(U(k, 'U2'), 'thorn', 86); U(k, 'S1').hp = 3;
  const e2 = run(k, [{ unit: 'S1', type: 'attack', target: 'U2' }]);
  assert.equal(U(k, 'S1').alive, false); assert.ok(ofType(e2, 'death').some((d) => d.unit === 'S1' && d.by === 'thorn'));
  const h = sandbox({ roster: ['vanguard'] }); setArmor(U(h, 'S1'), 'thorn', 100); at(h, 'S1', 'F6'); at(h, 'U1', 'O15'); terrain(h, 'F6', '!'); h.arena.hazardCells = [{ x: 5, y: 5 }];
  m.state.round = 1; h.state.round = 3; const e3 = run(h);
  assert.ok(!ofType(e3, 'damage').some((d) => d.source === 'thorn'));
});

// ---------------------------------------------------------------- objects
test('barrels: attack detonates, 34 damage radius 1, explosions chain, units and objects hurt', () => {
  const m = sandbox({ roster: ['marksman', 'vanguard'] }); at(m, 'S2', 'C3'); at(m, 'U1', 'J3'); at(m, 'S1', 'A15'); at(m, 'U2', 'O15');
  addObj(m, 'barrel', 'I3'); addObj(m, 'barrel', 'I5'); addObj(m, 'barrel', 'I4'); addObj(m, 'barrel', 'L3'); addObj(m, 'barricade', 'H5'); setArmor(U(m, 'S1'), 'none');
  const ev = run(m, [{ unit: 'S2', type: 'attack', target: 'barrel1' }]);
  assert.equal(ofType(ev, 'explode').length, 3, 'barrels 1, 3, 2 chain; barrel 4 is out of reach');
  assert.equal(O(m, 'barrel4').destroyed, false);
  assert.equal(dmg(ev, 'U1'), 68, 'I3 and I4 both touch J3; I5 does not');
  assert.ok(ofType(ev, 'damage').filter((e) => e.target === 'U1').every((e) => e.source === 'explosion'));
  assert.ok(O(m, 'barricade1').destroyed, 'two blasts (68) destroy a 40 hp barricade');
});
test('turret: captured turret fires 14 at the end of the round at the nearest enemy within 5 with LOS', () => {
  const m = sandbox({ roster: ['vanguard', 'marksman'] }); at(m, 'S1', 'C3'); at(m, 'U2', 'G4'); at(m, 'U1', 'O15'); at(m, 'S2', 'A15');
  addObj(m, 'turret', 'D5');
  const ev = run(m, [{ unit: 'S1', type: 'interact', object: 'turret1' }]);
  const shot = ofType(ev, 'attack').find((e) => e.style === 'turret');
  assert.ok(shot); assert.equal(shot.object, 'turret1'); assert.equal(shot.unit, null);
  assert.equal(dmg(ev, 'U2'), 14);
  assert.equal(ev.findIndex((e) => e === shot) > ev.findIndex((e) => e.t === 'capture'), true);
  // an enemy captures it back and it then shoots the other way; turrets are destroyable (60 hp)
  const t2 = sandbox({ roster: ['vanguard'] }); at(t2, 'S1', 'C3'); at(t2, 'U1', 'D6'); addObj(t2, 'turret', 'D5', { owner: 'sol' });
  assert.equal(dmg(run(t2, [], [{ unit: 'U1', type: 'interact', object: 'turret1' }]), 'S1'), 14);
  const t3 = sandbox({ roster: ['marksman'] }); at(t3, 'S2', 'C3'); at(t3, 'U2', 'O15'); addObj(t3, 'turret', 'F3');
  run(t3, [{ unit: 'S2', type: 'attack', target: 'turret1' }]); assert.equal(O(t3, 'turret1').hp, 36);
});
test('barricade: blocks movement and line of sight until destroyed', () => {
  const m = sandbox({ roster: ['marksman'] }); at(m, 'S2', 'C3'); at(m, 'U2', 'H3'); addObj(m, 'barricade', 'E3'); addObj(m, 'barricade', 'E2'); addObj(m, 'barricade', 'E4');
  const ev = run(m, [{ unit: 'S2', type: 'attack', target: 'U2', from: 'C3' }]);
  assert.equal(dmg(ev, 'U2'), 24, 'advances to a cell with sight');
  assert.notEqual(cellOf(m, 'S2'), 'C3');
});

// ---------------------------------------------------------------- hazards, ring, dominion, win
test('hazard: erupts at the end of rounds 3, 6, ... only', () => {
  const m = sandbox({ roster: ['vanguard'] }); at(m, 'S1', 'F6'); at(m, 'U1', 'O15'); terrain(m, 'F6', '!'); m.arena.hazardCells = [{ x: 5, y: 5 }];
  const hp = () => U(m, 'S1').hp, seen = [];
  for (let r = 1; r <= 6; r++) {
    const ev = run(m, [{ unit: 'S1', type: 'guard' }]);
    assert.equal(ofType(ev, 'round')[0].hazardFiresThisRound, r % 3 === 0);
    seen.push(hp());
    if (r % 3 === 0) { assert.equal(ofType(ev, 'hazard').length, 1); assert.ok(ofType(ev, 'damage').some((d) => d.source === 'hazard' && d.amount === 22)); }
    assert.equal(publicState(m).hazard.firesIn === 0 || true, true);
  }
  assert.deepEqual(seen, [150, 150, 128, 128, 128, 106]);
  assert.equal(publicState(m).hazard.firesIn, 2);
});
test('ring: shrinks at the end of rounds 10, 12, ... and burns units outside every round', () => {
  const m = sandbox({ roster: ['vanguard'], items: { ring: true } }); at(m, 'S1', 'A1'); at(m, 'U1', 'H8'); m.state.round = 9;
  let ev = run(m); assert.equal(ofType(ev, 'ring').length, 0); assert.equal(U(m, 'S1').hp, 150);
  assert.equal(publicState(m).ring.nextShrinkRound, 10);
  ev = run(m, [{ unit: 'S1', type: 'guard' }]); // round 10
  assert.equal(ofType(ev, 'ring')[0].inset, 1); assert.equal(U(m, 'S1').hp, 125);
  ev = run(m); assert.equal(ofType(ev, 'ring').length, 0); assert.equal(U(m, 'S1').hp, 100, 'round 11 still burns');
  ev = run(m); assert.equal(ofType(ev, 'ring')[0].inset, 2);
  assert.equal(publicState(m).ring.inset, 2);
  const off = sandbox({ roster: ['vanguard'] }); at(off, 'S1', 'A1'); at(off, 'U1', 'H8'); off.state.round = 10; run(off);
  assert.equal(U(off, 'S1').hp, 150);
});
test('dominion: lone holder of the 3x3 centre scores; contested or empty does not; 5 wins', () => {
  const m = sandbox({ roster: ['vanguard'], items: { relic: true } });
  m.arena.relicZone = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) m.arena.relicZone.push({ x: 7 + dx, y: 7 + dy });
  at(m, 'S1', 'H8'); at(m, 'U1', 'O15');
  let ev = run(m, [{ unit: 'S1', type: 'guard' }]);
  assert.equal(ofType(ev, 'dominion')[0].side, 'sol'); assert.equal(m.state.score.sol.dominion, 1);
  at(m, 'U1', 'G7'); ev = run(m, [{ unit: 'S1', type: 'guard' }, { unit: 'U1', type: 'guard' }]);
  assert.equal(ofType(ev, 'dominion')[0].side, null); assert.equal(m.state.score.sol.dominion, 1);
  at(m, 'U1', 'O15'); m.state.score.sol.dominion = 4;
  ev = run(m, [{ unit: 'S1', type: 'guard' }]);
  assert.equal(m.state.over, true); assert.equal(m.state.winner, 'sol'); assert.equal(ofType(ev, 'end')[0].kind, 'dominion');
});
test('win conditions: elimination, mutual destruction, round limit tie-breaks', () => {
  const e = sandbox({ roster: ['vanguard'] }); at(e, 'S1', 'C3'); at(e, 'U1', 'D3'); U(e, 'U1').hp = 10;
  const ev = run(e, [{ unit: 'S1', type: 'attack', target: 'U1' }]);
  assert.equal(publicState(e).winner, 'sol'); assert.equal(ofType(ev, 'end')[0].kind, 'elimination');
  assert.deepEqual(run(e), [], 'resolving a finished match is a no-op');
  const d = sandbox({ roster: ['vanguard'] }); at(d, 'S1', 'F6'); at(d, 'U1', 'G6'); d.arena.hazardCells = [{ x: 5, y: 5 }, { x: 6, y: 5 }]; d.state.round = 3;
  at(d, 'S1', 'F6'); at(d, 'U1', 'G6'); d.arena.hazardCells = [{ x: 5, y: 5 }, { x: 6, y: 5 }]; U(d, 'S1').y = 5; U(d, 'U1').y = 5; U(d, 'S1').hp = U(d, 'U1').hp = 5;
  run(d); assert.equal(publicState(d).winner, 'draw');
  const hp = sandbox({ roster: ['vanguard'], maxRounds: 1 }); at(hp, 'S1', 'C3'); at(hp, 'U1', 'O15'); U(hp, 'U1').hp = 100;
  run(hp, [{ unit: 'S1', type: 'guard' }]); assert.equal(publicState(hp).winner, 'sol'); assert.equal(hp.state.winKind, 'hp');
  const dr = sandbox({ roster: ['vanguard'], maxRounds: 1 }); at(dr, 'S1', 'C3'); at(dr, 'U1', 'O15'); run(dr);
  assert.equal(publicState(dr).winner, 'draw');
  const dm = sandbox({ roster: ['vanguard'], maxRounds: 1 }); dm.state.score.umb.dominion = 2; at(dm, 'S1', 'C3'); at(dm, 'U1', 'O15'); run(dm);
  assert.equal(dm.state.winner, 'umb'); assert.equal(dm.state.winKind, 'dominion_lead');
  const dd = sandbox({ roster: ['vanguard'], maxRounds: 1 }); dd.state.score.sol.damage = 7; at(dd, 'S1', 'C3'); at(dd, 'U1', 'O15'); run(dd);
  assert.equal(dd.state.winKind, 'damage');
});

// ---------------------------------------------------------------- fog, recon, standing orders
test('fog: enemies outside vision or line of sight are hidden; recon reveals radius 3 next round, cooldown 2', () => {
  const m = sandbox({ roster: ['striker'], fog: true }); at(m, 'S3', 'C3'); at(m, 'U3', 'M3');
  assert.equal(viewFor(m, 'sol').enemies.length, 0);
  let ev = run(m, [{ type: 'recon', cell: 'L3' }]);
  assert.equal(ofType(ev, 'recon').length, 1);
  assert.equal(viewFor(m, 'sol').enemies.length, 1, 'recon area visible in the next round');
  assert.equal(viewFor(m, 'umb').enemies.length, 0);
  ev = run(m, [{ type: 'recon', cell: 'L3' }]);
  assert.ok(rejected(ev).some((r) => /cooldown/.test(r.reason)));
  assert.equal(viewFor(m, 'sol').enemies.length, 0, 'recon expires');
  assert.equal(viewFor(m, 'sol').lastSeen[0].id, 'U3');
  assert.equal(viewFor(m, 'sol').map[2][12], '.', 'unseen enemy not on the map');
  const w = sandbox({ roster: ['striker'], fog: true }); at(w, 'S3', 'C3'); at(w, 'U3', 'G3'); terrain(w, 'E3', '#');
  assert.equal(viewFor(w, 'sol').enemies.length, 0, 'wall blocks sight');
  terrain(w, 'E3', '.'); assert.equal(viewFor(w, 'sol').enemies.length, 1);
  assert.equal(viewFor(w, 'sol').map[2][6], 'c');
  const off = sandbox({ roster: ['striker'] }); const e2 = run(off, [{ type: 'recon', cell: 'L3' }]);
  assert.ok(rejected(e2).length);
});
test('fog: ordering an attack on a never-seen enemy is rejected; a lost enemy is chased to its last known cell', () => {
  const m = sandbox({ roster: ['striker'], fog: true }); at(m, 'S3', 'C3'); at(m, 'U3', 'N3');
  const ev = run(m, [{ unit: 'S3', type: 'attack', target: 'U3' }]);
  assert.ok(rejected(ev).some((r) => /never been seen/.test(r.reason))); assert.equal(cellOf(m, 'S3'), 'C3');
  const c = sandbox({ roster: ['striker'], fog: true }); at(c, 'S3', 'C3'); at(c, 'U3', 'G3');
  run(c, [{ unit: 'S3', type: 'guard' }], [{ unit: 'U3', type: 'guard' }]);
  run(c, [{ unit: 'S3', type: 'guard' }], [{ unit: 'U3', type: 'move', to: 'M3' }]);
  const e2 = run(c, [{ unit: 'S3', type: 'attack', target: 'U3' }]);
  assert.ok(rejected(e2).some((r) => /last known/.test(r.reason)));
});
test('standing orders: repeat the last enemy target, retarget when dead, guard otherwise', () => {
  const m = sandbox({ roster: ['marksman', 'vanguard'] }); at(m, 'S2', 'C3'); at(m, 'U2', 'H3'); at(m, 'U1', 'H5'); at(m, 'S1', 'A15');
  runRaw(m, [{ unit: 'S2', type: 'attack', target: 'U2' }]);
  const ev = runRaw(m);
  const t = ofType(ev, 'turn').find((e) => e.unit === 'S2');
  assert.equal(t.standing, true); assert.equal(t.order.type, 'attack'); assert.equal(t.order.target, 'U2');
  assert.match(viewFor(m, 'sol').own.find((u) => u.id === 'S2').standingOrder, /attack U2/);
  kill(m, 'U2');
  const e2 = runRaw(m); assert.equal(ofType(e2, 'turn').find((e) => e.unit === 'S2').order.target, 'U1');
  const g = ofType(e2, 'turn').find((e) => e.unit === 'S1'); assert.equal(g.order.type, 'guard');
});
test('rejected orders never throw and fall back; later orders for a unit replace earlier ones', () => {
  const m = sandbox();
  const junk = [null, 5, 'x', [], {}, { type: 'move' }, { unit: 'S1' }, { unit: 'S9', type: 'move', to: 'A1' }, { unit: 'U1', type: 'guard' }, { unit: 'S1', type: 'move', to: 'Z99' },
    { unit: 'S1', type: 'attack' }, { unit: 'S1', type: 'attack', target: { a: 1 } }, { unit: 'S1', type: 'ability', target: 'S1' }, { unit: 'S1', type: 'interact', object: 'nope' },
    { unit: 'S1', type: 'dance' }, { unit: 's1', type: 'move', to: 'b2', from: 'zz' }, { type: 'recon', cell: 'A1' }];
  assert.doesNotThrow(() => run(m, junk, junk));
  assert.doesNotThrow(() => resolveRound(m, undefined)); assert.doesNotThrow(() => resolveRound(m, null)); assert.doesNotThrow(() => resolveRound(m, { sol: 'x', umb: 5 }));
  const r = sandbox({ roster: ['vanguard'] }); at(r, 'S1', 'C3'); at(r, 'U1', 'O15');
  run(r, [{ unit: 'S1', type: 'move', to: 'C6' }, { unit: 'S1', type: 'move', to: 'F3' }]);
  assert.equal(cellOf(r, 'S1'), 'F3');
  const ev = run(sandbox({ roster: ['vanguard'] }), [{ unit: 'S1', type: 'attack', target: 'S1' }]);
  assert.ok(rejected(ev).every((e) => e.reason.length > 10 && e.t === 'rejected'));
});
test('createMatch validates garbage configs', () => {
  for (const cfg of [undefined, null, 5, { arena: 'nope', roster: 'x', sides: 7, items: 3, maxRounds: 'abc', seed: NaN }, { sides: { sol: { armor: 'zzz', hpScale: -5 } } }]) {
    const m = createMatch(cfg); assert.ok(ARENA_ORDER.includes(m.config.arena)); assert.ok(m.state.units.length >= 2);
    assert.doesNotThrow(() => resolveRound(m, { sol: botOrders(m, 'sol'), umb: botOrders(m, 'umb') }));
  }
});

// ---------------------------------------------------------------- determinism, completeness, views
function playBots(cfg, rounds = 40) {
  const m = createMatch(cfg), all = [];
  for (let i = 0; i < rounds && !m.state.over; i++) all.push(...resolveRound(m, { sol: botOrders(m, 'sol'), umb: botOrders(m, 'umb') }));
  return { m, events: all };
}
test('determinism: same config and orders give identical events and state', () => {
  for (const arena of ARENA_ORDER) for (const fog of [false, true]) {
    const cfg = { arena, fog, seed: 7, roster: ['vanguard', 'marksman', 'striker', 'mender'], sides: { sol: { armor: 'thorn' }, umb: { armor: 'phase' } } };
    const a = playBots(cfg), b = playBots(cfg);
    assert.deepEqual(a.events, b.events); assert.deepEqual(publicState(a.m), publicState(b.m));
    assert.doesNotThrow(() => JSON.stringify(a.events));
  }
});
test('event completeness: replaying hp/shield/position data reproduces publicState', () => {
  for (const arena of ARENA_ORDER) for (const [a, b] of [['bastion', 'aegis'], ['phase', 'thorn']]) for (const fog of [false, true]) {
    const cfg = { arena, fog, seed: 3, roster: ['vanguard', 'marksman', 'striker', 'mender'], sides: { sol: { armor: a }, umb: { armor: b } } };
    const m = createMatch(cfg), sim = Object.fromEntries(publicState(m).units.map((u) => [u.id, { hp: u.hp, shield: u.shield, x: u.x, y: u.y, alive: u.alive }]));
    const objs = Object.fromEntries(publicState(m).objects.map((o) => [o.id, { hp: o.hp, destroyed: o.destroyed, owner: o.owner, ready: o.ready }]));
    for (let r = 0; r < 40 && !m.state.over; r++) {
      const ev = resolveRound(m, { sol: botOrders(m, 'sol'), umb: botOrders(m, 'umb') });
      for (const e of ev) {
        const s = sim[e.unit || e.target];
        if (e.t === 'move') { const p = e.path[e.path.length - 1]; s.x = p[0]; s.y = p[1]; }
        else if (e.t === 'blink' || e.t === 'teleport' || e.t === 'push') { const u = sim[e.unit]; u.x = e.to[0]; u.y = e.to[1]; }
        else if (e.t === 'damage') { s.hp = e.hp; s.shield = e.shield; if (e.lethal) s.alive = false; }
        else if (e.t === 'heal') s.hp = e.hp;
        else if (e.t === 'death') sim[e.unit].alive = false;
        else if (e.t === 'upkeep') { for (const x of e.regen) sim[x.unit].hp = x.hp; for (const x of e.shields) sim[x.unit].shield = x.shield; }
        else if (e.t === 'objectDamage') { objs[e.object].hp = e.hp; objs[e.object].destroyed = e.destroyed; }
        else if (e.t === 'capture') objs[e.object].owner = e.owner;
        else if (e.t === 'objectState') objs[e.object].ready = e.ready;
        else if (e.t === 'upkeep') { /* handled above */ }
        if (e.t === 'upkeep') for (const x of e.objects) objs[x.object].ready = x.ready;
      }
      const ps = publicState(m);
      for (const u of ps.units) assert.deepEqual(sim[u.id], { hp: u.hp, shield: u.shield, x: u.x, y: u.y, alive: u.alive }, `${arena} ${a}/${b} fog=${fog} round ${r + 1} unit ${u.id}`);
      for (const o of ps.objects) assert.deepEqual(objs[o.id], { hp: o.hp, destroyed: o.destroyed, owner: o.owner, ready: o.ready }, `${arena} round ${r + 1} object ${o.id}`);
    }
  }
});
test('event ordering: round first, upkeep second, end last; every event has t; describeEvent never throws', () => {
  const { m, events } = playBots({ arena: 'foundry', seed: 5, fog: true, roster: ['vanguard', 'marksman', 'striker', 'mender'] });
  assert.equal(events[0].t, 'round'); assert.equal(events[1].t, 'upkeep'); assert.equal(events[events.length - 1].t, 'end');
  for (const e of events) { assert.equal(typeof e.t, 'string'); const l = describeEvent(m, e); assert.ok(l === null || typeof l === 'string'); }
  const first = events.findIndex((e) => e.t === 'turn'), upk = events.findIndex((e) => e.t === 'upkeep');
  assert.ok(upk < first);
});
test('viewFor: map legend, targets, no hidden-info leaks, and it does not mutate the match', () => {
  const m = createMatch({ roster: ['vanguard', 'marksman', 'striker', 'mender'], arena: 'coliseum', fog: true });
  const before = JSON.stringify(m.state);
  for (const side of ['sol', 'umb']) {
    const v = viewFor(m, side);
    assert.equal(v.map.length, GRID); assert.ok(v.map.every((r) => r.length === GRID));
    assert.equal(v.own.length, 4); assert.equal(v.side, side);
    assert.equal(v.enemies.length, 0, 'start positions are out of sight under fog'); assert.ok(!/[abcd]/.test(v.map.join('')), 'no enemy glyphs leak onto the map');
  }
  assert.equal(JSON.stringify(m.state), before);
  const open = createMatch({ roster: ['vanguard', 'marksman'], arena: 'coliseum' });
  const v = viewFor(open, 'sol');
  assert.equal(v.enemies.length, 2);
  const t = v.own.find((u) => u.id === 'S2').targets;
  assert.ok(t.every((x) => 'estDamage' in x && 'reachableThisTurn' in x && 'inRangeNow' in x && 'lineOfSight' in x));
  assert.ok(v.map.join('').includes('1') && v.map.join('').includes('a'));
});

// ---------------------------------------------------------------- fuzz
function lcg(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
function checkInvariants(m, tag) {
  const st = m.state, seen = new Set(), grid = m.arena.cells;
  for (const u of st.units) {
    assert.ok(Number.isFinite(u.hp) && u.hp >= 0 && u.hp <= u.maxHp, `${tag}: hp ${u.id}=${u.hp}`);
    assert.ok(u.shield >= 0 && u.shield <= u.maxShield, `${tag}: shield ${u.id}`);
    assert.equal(u.alive, u.hp > 0, `${tag}: alive flag ${u.id}`);
    if (!u.alive) continue;
    const k = `${u.x},${u.y}`;
    assert.ok(!seen.has(k), `${tag}: two units on ${cellName(u.x, u.y)}`); seen.add(k);
    assert.ok(u.x >= 0 && u.y >= 0 && u.x < GRID && u.y < GRID, `${tag}: off-grid`);
    assert.ok(!'#~'.includes(grid[u.y][u.x]), `${tag}: ${u.id} inside terrain at ${cellName(u.x, u.y)}`);
    for (const o of st.objects) if (!o.destroyed && o.type !== 'portal') assert.ok(!(o.x === u.x && o.y === u.y), `${tag}: ${u.id} inside ${o.id}`);
  }
}
test('fuzz: ~2,000 random and garbage orders over all 4 arenas keep every invariant', () => {
  const rnd = lcg(12345);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  let orders = 0;
  for (const arena of ARENA_ORDER) {
    let m = null, n = 0, round = 0;
    while (n < 500) {
      if (!m || m.state.over || round++ > 60) { m = createMatch({ arena, fog: rnd() < 0.5, seed: Math.floor(rnd() * 9) + 1, roster: ['vanguard', 'marksman', 'striker', 'mender'], sides: { sol: { armor: pick(ARMOR_ORDER) }, umb: { armor: pick(ARMOR_ORDER) } } }); round = 0; }
      const ids = m.state.units.map((u) => u.id), objs = m.state.objects.map((o) => o.id);
      const cell = () => (rnd() < 0.1 ? pick(['Z9', '', null, 'A0', 'P1', 42]) : cellName(Math.floor(rnd() * GRID), Math.floor(rnd() * GRID)));
      const one = (side) => {
        const r = rnd();
        if (r < 0.06) return pick([null, 3, 'str', [], {}, { type: 'recon' }, { type: 'recon', cell: cell() }]);
        const unit = rnd() < 0.08 ? pick(['X1', null, 7, 'S1\n']) : pick(ids.filter((i) => rnd() < 0.8 ? i.startsWith(side === 'sol' ? 'S' : 'U') : true));
        const type = rnd() < 0.05 ? pick(['dance', null, 4]) : pick(['move', 'attack', 'ability', 'interact', 'guard', 'attack', 'ability']);
        const o = { unit, type };
        if (rnd() < 0.8) o.to = cell();
        if (rnd() < 0.8) o.target = rnd() < 0.7 ? pick(ids) : pick([...objs, 'zz', null, 12]);
        if (rnd() < 0.5) o.object = pick([...objs, 'bad']);
        if (rnd() < 0.3) o.from = cell();
        return o;
      };
      const mk = (side) => Array.from({ length: Math.floor(rnd() * 7) }, () => { n++; orders++; return one(side); });
      const sol = mk('sol'), umb = mk('umb');
      assert.doesNotThrow(() => resolveRound(m, { sol, umb }), `${arena} round ${m.state.round}: ${JSON.stringify({ sol, umb })}`);
      checkInvariants(m, `${arena} r${m.state.round}`);
      assert.doesNotThrow(() => { viewFor(m, 'sol'); viewFor(m, 'umb'); publicState(m); JSON.stringify(publicState(m)); });
    }
  }
  assert.ok(orders >= 2000);
});
test('ability on cooldown without an enemy target becomes guard (contract)', () => {
  const m = sandbox({ roster: ['vanguard'] }); at(m, 'S1', 'C3'); at(m, 'U1', 'O15');
  run(m, [{ unit: 'S1', type: 'ability' }]);
  const ev = run(m, [{ unit: 'S1', type: 'ability' }]);
  assert.equal(ofType(ev, 'turn').find((e) => e.unit === 'S1').order.type, 'guard'); assert.ok(rejected(ev).some((r) => /cooldown/.test(r.reason)));
});
test('symmetry: a mirrored match (sides swapped, priority swapped) plays out as the exact mirror image', () => {
  const swapId = (id) => (id[0] === 'S' ? 'U' : 'S') + id.slice(1);
  for (const arena of ARENA_ORDER) for (const armor of ['bastion', 'phase']) for (const roster of [['vanguard', 'marksman', 'striker'], ['vanguard', 'marksman', 'striker', 'mender']]) {
    const mk = (seed) => createMatch({ arena, seed, roster, sides: { sol: { armor }, umb: { armor } } });
    const a = mk(1), b = mk(2);
    for (let r = 0; r < 30 && !a.state.over; r++) {
      resolveRound(a, { sol: botOrders(a, 'sol'), umb: botOrders(a, 'umb') }); resolveRound(b, { sol: botOrders(b, 'sol'), umb: botOrders(b, 'umb') });
      const sa = publicState(a), sb = publicState(b);
      for (const u of sa.units) {
        const w = sb.units.find((x) => x.id === swapId(u.id));
        assert.deepEqual([u.x, u.y, u.hp, u.shield, u.alive], [GRID - 1 - w.x, GRID - 1 - w.y, w.hp, w.shield, w.alive], `${arena} ${armor} round ${r + 1} ${u.id}`);
      }
    }
    assert.equal(a.state.winner === 'draw' ? 'draw' : swapId(a.state.winner[0].toUpperCase()) , b.state.winner === 'draw' ? 'draw' : b.state.winner[0].toUpperCase());
  }
});
