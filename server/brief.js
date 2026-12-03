// ECLIPSE PROTOCOL — the briefing a commander model reads.
//
//   buildSystemPrompt(config, side, arena)  fixed for the whole match (cached): the complete rules, written
//                                           from shared/data.js so the words can never drift from the numbers.
//   buildRoundMessage(view, extra)          one user message per decision, built from engine viewFor().
//
// Fairness: both sides go through exactly the same code path. There is no `if (side === ...)` anywhere in
// this file; the only differences between the two briefings are names, ids and what each side can see.

import {
  CLASSES, ARMORS, RULES, ITEMS, ITEM_ORDER, SIDES, otherSide, cellName, GRID, COLS,
} from '../shared/data.js';
import { squad, pct, TAUNT_MAX, NOTE_MAX } from './tools.js';

const USABLE = new Set(['shrine', 'core', 'turret', 'portal']);

/** Default map legend. The engine may ship its own (view.legend); if it does, that one is used. */
export const DEFAULT_LEGEND = '. floor  # wall  ^ high ground  ~ pit  ! hazard  H shrine  P core  X canister  T turret  O rift gate  B barricade  R relic  1-4 your units  a-d enemy units (a=slot 1)';

const times = (bonus) => `x${(1 + bonus).toFixed(2).replace(/0$/, '')}`;
const less = (cut) => `x${(1 - cut).toFixed(2).replace(/0$/, '')}`;

function classLine(u) {
  const c = CLASSES[u.cls];
  const a = c.attack;
  const reach = a.kind === 'melee' ? `melee, range ${a.range}` : `ranged, range ${a.range}, needs line of sight`;
  return `- ${u.id} "${u.name}", ${c.name} (${c.role}): ${c.hp} HP, moves ${c.move}, speed ${c.speed}, sees ${c.vision}. `
    + `Basic attack ${a.name}: ${a.damage} damage, ${reach}. `
    + `Ability ${c.ability.name} (cooldown ${c.ability.cooldown}): ${c.ability.text} `
    + `Passive ${c.passive.name}: ${c.passive.text}`;
}

/**
 * The fixed system prompt for one side of one match.
 * @param {object} config validated match config
 * @param {'sol'|'umb'} side
 * @param {object} arena buildArena() output
 * @returns {string}
 */
export function buildSystemPrompt(config, side, arena) {
  const me = SIDES[side];
  const foe = SIDES[otherSide(side)];
  const mine = squad(config, side);
  const theirs = squad(config, otherSide(side));
  const myIds = mine.map((u) => u.id).join(', ');
  const foeIds = theirs.map((u) => u.id).join(', ');
  const on = (key) => config.items?.[key] !== false;
  const has = (type) => arena.objects.some((o) => o.type === type);
  const myArmor = ARMORS[config.sides[side].armor];
  const foeArmor = ARMORS[config.sides[otherSide(side)].armor];
  const n = mine.length;
  const interactable = arena.objects.some((o) => USABLE.has(o.type));
  const orderTools = ['move', 'attack', 'ability', ...(interactable ? ['interact'] : []), 'guard'];
  const hasRelic = on('relic') && arena.relicZone.length > 0;
  const zone = hasRelic
    ? `${cellName(arena.relicZone[0].x, arena.relicZone[0].y)} to ${cellName(arena.relicZone.at(-1).x, arena.relicZone.at(-1).y)}`
    : '';
  const L = [];

  L.push(`You are the commander of the ${me.name} squad (unit ids ${myIds}) in Eclipse Protocol, a turn-based tactics battle on a ${GRID}x${GRID} grid. `
    + `Another AI commands the ${foe.name} squad (${foeIds}). An audience watches every order. You play only through tool calls. Play to win.`);

  L.push('', '# How to answer (the most important part)',
    'Each round you get one briefing. Answer it in ONE response:',
    `- Call exactly one order tool (${orderTools.join(', ')}) for EACH of your living units, all in this same response as parallel tool calls. ${n} living units = ${n} order calls.`,
    '- No tool results will ever come back. Never wait for one, never ask a question, never save orders for a later message: this single response is your whole turn.',
    '- You may write one short sentence with your plan before the calls. No other text.',
    '- A unit that gets no order falls back to its "default" shown in the briefing (it repeats its last attack, or guards). That is nearly always worse than a fresh order.',
    '- If you give the same unit two orders, the later one counts.');
  const extras = [];
  if (config.fog) extras.push('recon');
  if (config.comms) extras.push('taunt');
  if (config.memory) extras.push('remember');
  if (extras.length) L.push(`- Optional extras in the same response, at most one of each: ${extras.join(', ')}. They never replace a unit's order.`
    + (config.comms ? ' The audience enjoys a short in-character taunt each round, so do use `taunt` (one line).' : '')
    + (config.memory ? ' Use `remember` every round or two to save your plan and what you learned about the enemy: it is your only memory.' : ''));
  L.push(config.memory
    ? '- You remember nothing between rounds. Every briefing is complete on its own, and the note you write with `remember` is the only thing you carry over.'
    : '- You remember nothing between rounds. Every briefing is complete on its own.');

  L.push('', '# The board',
    `- Cells are a column letter plus a row number. Columns ${COLS[0]}-${COLS[GRID - 1]} run west to east, rows 1-${GRID} run north to south: A1 is the north-west corner, ${cellName(GRID - 1, GRID - 1)} the south-east corner.`,
    `- Your squad starts on the ${me.spawnEdge} edge, the enemy on the ${foe.spawnEdge} edge. The map is 180-degree symmetric, so both squads face the same battlefield.`,
    '- Distance counts a diagonal step as 1 (D4 to F7 is 3 cells). Units walk in 8 directions and cannot cut a corner past a blocked cell.',
    `- Terrain: "." floor. "#" wall, blocks movement and line of sight. "^" high ground, walkable. "~" pit (${arena.pitName}), blocks movement but not line of sight.`
      + (on('hazards') && arena.hazardCells.length ? ` "!" hazard cell (${arena.hazardName}), walkable.` : ''),
    '- Arena objects are solid: nothing walks through them'
      + (has('portal') ? ' (except rift gates, which a unit may stand on)' : '') + '.'
      + (has('barricade') || has('turret') ? ' Barricades and turrets also block line of sight while they stand.' : ''),
    '- Two units can never share a cell.');

  L.push('', '# How a round plays out',
    'Both commanders choose all their orders at the same time, from the same kind of briefing. Then the round resolves:',
    '1. Upkeep: ability cooldowns tick down by 1'
      + (has('shrine') || has('core') ? ', shrines and cores recharge' : '')
      + (mine.some((u) => u.cls === 'mender') ? `, each Mender heals allies next to it for ${menderAura()}` : '')
      + '.',
    '2. Every living unit takes one turn, fastest class first (speeds are in the class sheet). When speeds are equal, the side with PRIORITY this round goes first; priority alternates every round and the briefing tells you who has it.',
    '3. End of round, in this order: '
      + [
        on('hazards') && arena.hazardCells.length ? `hazard cells erupt if it is round ${RULES.hazardPeriod}, ${RULES.hazardPeriod * 2}, ${RULES.hazardPeriod * 3}... (${RULES.hazardDamage} damage to any unit standing on one)` : null,
        has('turret') ? 'captured turrets fire' : null,
        hasRelic ? 'Dominion is scored' : null,
        on('ring') ? 'the collapse ring burns' : null,
        'the win check',
      ].filter(Boolean).join('; ') + '.',
    'Because units act in speed order, an enemy may have moved or died before your slower unit acts. The engine copes: an attack whose target died switches to the nearest visible enemy.');

  L.push('', '# Orders (one per unit per round)',
    '- move {unit, to}: walk up to the unit\'s move allowance along the shortest path toward a cell; it stops as close as it can. No attack this turn.',
    '- attack {unit, target, from?}: basic attack on an enemy unit'
      + (arena.objects.some((o) => ['barrel', 'barricade', 'turret'].includes(o.type)) ? ' or a destructible object' : '')
      + '. If the unit is not already in range with line of sight, it first walks to the nearest cell from which the attack works. If no such cell is reachable this turn, it walks as close as it can and does not attack. '
      + 'So "attack" is also the right order for closing in on an enemy. Give "from" only when you want one particular firing cell.',
    '- ability {unit, target?, from?}: the class ability, with the same walk-into-range behaviour (Deadeye never moves). An ability on cooldown is wasted: the order turns into a basic attack or guard. The briefing shows each cooldown.',
    interactable ? '- interact {unit, object}: walk next to an arena object and use it (see "Arena objects"). If the unit cannot get next to it this turn, it only walks closer.' : null,
    `- guard {unit}: stay put. Until its next turn the unit takes ${pct(RULES.guardReduction)} less damage and gets one OVERWATCH shot: the first enemy that ends a move, blink or teleport inside its basic attack range with line of sight is hit by a basic attack at once.`,
    'A badly formed order (unknown unit, a cell that is not on the grid, wrong kind of target) is rejected, the unit does its default instead, and the next briefing tells you why.');
  if (config.fog) {
    L.push(`- recon {cell}: commander order, not a unit order. In the next round's briefing you also see everything within ${RULES.reconRadius} cells of that cell. Then it recharges for ${RULES.reconCooldown} rounds.`);
  }

  L.push('', '# Class sheet (both squads field the same classes)',
    ...mine.map(classLine),
    `Enemy units: ${theirs.map((u) => `${u.id} "${u.name}" is their ${CLASSES[u.cls].name}`).join(', ')}. Same numbers as yours, apart from armor.`,
    'HP above is the base value; the briefing shows each unit\'s real current and maximum HP.');

  L.push('', '# Armor',
    `- Your squad wears ${myArmor.name}: ${myArmor.text}`,
    `- The enemy squad wears ${foeArmor.name}: ${foeArmor.text}`);

  L.push('', '# Damage (no dice: the same hit always does the same damage)',
    'One hit = the attack\'s base damage, multiplied by every modifier that applies, rounded, minimum 1:',
    `- Flank ${times(RULES.flankBonus)}: a Striker's melee hit when another unit of its side stands next to the target.`,
    `- High ground ${times(RULES.highGroundBonus)}: a ranged attacker standing on "^" against a target that is not on "^".`,
    has('core') ? `- Overcharge ${times(RULES.overchargeBonus)}: the attacker's next ${RULES.overchargeHits} attacks after using a core.` : null,
    `- Cover ${less(RULES.coverReduction)}: a ranged hit on a target standing directly north, south, east or west of a wall`
      + (has('barricade') ? ' or barricade' : '') + ' that lies between it and the shooter. Melee and Deadeye ignore cover.',
    `- Guard ${less(RULES.guardReduction)} and Bulwark ${less(RULES.bulwarkReduction)}: on the defender.`,
    `After that the defender's armor applies: Bastion Plate takes ${ARMORS.bastion.flatReduction} off the hit (never below 1); Phase Weave makes the first hit each round count only ${pct(ARMORS.phase.glance)}; an Aegis shield (${ARMORS.aegis.shield} points) soaks damage before HP; Thornmail sends ${pct(ARMORS.thorn.reflect)} of the damage back at the attacker.`,
    'You do not have to do this math: the "dmg" column of the briefing is the damage a basic attack would do to that target right now, armor and cover included.');

  const itemLines = [];
  for (const key of ITEM_ORDER) {
    if (!on(key)) continue;
    const item = ITEMS[key];
    if (item.objectType && !has(item.objectType)) continue;
    if (key === 'hazards' && !arena.hazardCells.length) continue;
    if (key === 'relic' || key === 'ring') continue;               // explained under "How to win"
    const idHint = item.objectType
      ? ` Ids: ${arena.objects.filter((o) => o.type === item.objectType).map((o) => `${o.id} at ${o.cell}`).join(', ')}.`
      : ` Cells: ${arena.hazardCells.map((c) => cellName(c.x, c.y)).join(', ')}.`;
    itemLines.push(`- ${item.name}: ${item.text}${idHint}`);
  }
  if (itemLines.length) L.push('', `# Arena objects in this match (${arena.name})`, ...itemLines);

  L.push('', '# How to win',
    '- Kill every enemy unit. If both squads die in the same round it is a draw.');
  if (hasRelic) {
    L.push(`- Or reach ${RULES.dominionToWin} Dominion. The Eclipse Relic stands on H8 and its zone is the 3x3 block ${zone}. At the end of a round, if your side has at least one living unit in the zone and the enemy has none, you score 1 Dominion. The relic itself is solid, so units stand on the 8 cells around it.`);
  }
  if (on('ring')) {
    L.push(`- Collapse ring: at the end of round ${RULES.ringStartRound} and every ${RULES.ringEvery} rounds after that, the safe area shrinks by 1 cell from every edge (at most ${RULES.ringMaxInset}). At the end of every round, each unit outside the safe area takes ${RULES.ringDamage} damage. The briefing shows the safe area.`);
  }
  L.push(`- The match lasts at most ${config.maxRounds} rounds. If nobody has won by then: `
    + (hasRelic ? 'higher Dominion wins, then ' : '')
    + 'the squad with the higher total HP percentage wins, then the one that dealt more damage; otherwise it is a draw.');

  if (config.fog) {
    L.push('', '# Fog of war',
      '- You only see an enemy unit when one of your living units has it within its vision range with line of sight'
        + (has('turret') ? `, or it is within ${ITEMS.turrets.range} cells of a turret you own` : '')
        + ', or it is inside an active recon scan. The enemy sees you by the same rule.',
      '- Unseen enemies are missing from the map and the tables; "last seen" lists where each was spotted last.',
      '- An order against an enemy you cannot see at that moment makes the unit walk toward the last known cell.');
  }

  L.push('', '# Reading the briefing',
    '- MAP: the board as you see it this round, with a legend underneath.',
    '- YOUR UNITS / ENEMY UNITS: cell, HP, shield, ability cooldown ("ready" or rounds left), active effects. "default" is what your unit does without an order.',
    '- TARGETS: one row per (your unit, enemy) pair. "dist" = cells away. "sight" = line of sight right now. '
      + '"hit" = will a basic attack order land THIS turn: "now" (already in range), "move" (yes, after walking into range), "no" (too far: the unit only closes in). '
      + '"abil" = can its ability hit that enemy this turn ("-" = that ability does not target enemies, "cd N" = on cooldown). "dmg" = basic attack damage on that target.',
    '- OBJECTS: every arena object with its state, then which ones each of your units can use this turn.',
    '- LAST ROUND: what happened, and any of your orders that were rejected, with the reason. Do not repeat a rejected order.');

  const doctrine = typeof config.sides[side].doctrine === 'string' ? config.sides[side].doctrine.trim() : '';
  if (doctrine) {
    L.push('', '# Coach\'s note', 'The person who set up this match left this note for you. Follow it where it does not conflict with the rules above:', doctrine);
  }

  return L.filter((x) => x !== null).join('\n');
}

function menderAura() {
  const m = /(\d+)\s*HP/.exec(CLASSES.mender.passive.text);
  return m ? `${m[1]} HP` : 'a few HP';
}

// ------------------------------------------------------------------------------------------ round message

const yn = (b) => (b ? 'yes' : 'no');

function table(rows) {
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i] ?? '').length)));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? String(c ?? '') : String(c ?? '').padEnd(w[i]))).join('  ').trimEnd());
}

function unitRow(u, extraCol) {
  const row = [
    u.id, u.name ?? '', u.cls, u.cell + (u.onHigh ? '^' : ''),
    `${u.hp}/${u.maxHp}`,
    u.maxShield ? `${u.shield}/${u.maxShield}` : '-',
    u.cooldown > 0 ? `${u.cooldown} rd` : 'ready',
    u.buffs?.length ? u.buffs.join('+') : '-',
  ];
  if (extraCol !== undefined) row.push(extraCol);
  return row;
}

/**
 * The per-round user message.
 * @param {object} view   engine viewFor(match, side)
 * @param {{ note?: string, enemyTaunt?: string, toolRejects?: {unit:string|null, reason:string}[],
 *           memory?: boolean, comms?: boolean, fog?: boolean, maxLog?: number }} [extra]
 * @returns {string}
 */
export function buildRoundMessage(view, extra = {}) {
  const me = SIDES[view.side];
  const prefix = me.prefix;
  const own = view.own || [];
  const enemies = view.enemies || [];
  const enemyById = Object.fromEntries(enemies.map((e) => [e.id, e]));
  const L = [];

  L.push(`ROUND ${view.round} of ${view.maxRounds}. You command ${me.name} (${prefix} units). `
    + (view.hasPriority ? 'PRIORITY is YOURS this round: your units act first on equal speed.' : 'PRIORITY is the ENEMY\'S this round: their units act first on equal speed.'));

  // --- map
  L.push('', 'MAP (columns A-O west to east, rows 1-15 north to south)');
  L.push(`    ${COLS.split('').join(' ')}`);
  (view.map || []).forEach((row, i) => L.push(`${String(i + 1).padStart(2)}  ${String(row).split('').join(' ')}`));
  L.push(`Legend: ${view.legend || extra.legend || DEFAULT_LEGEND}`);

  // --- units
  L.push('', 'YOUR UNITS');
  L.push(...table([
    ['id', 'name', 'class', 'cell', 'hp', 'shield', 'ability', 'effects', 'default (if you give no order)'],
    ...own.map((u) => unitRow(u, u.standingOrder || 'guard')),
  ]));
  L.push('', `ENEMY UNITS${view.armor?.enemy && ARMORS[view.armor.enemy] ? ` (armor: ${ARMORS[view.armor.enemy].name})` : ''}`);
  if (enemies.length) {
    L.push(...table([
      ['id', 'name', 'class', 'cell', 'hp', 'shield', 'ability', 'effects'],
      ...enemies.map((u) => unitRow(u)),
    ]));
  } else {
    L.push('none visible');
  }
  if (extra.fog) {
    const seen = (view.lastSeen || []).map((s) => `${s.id} ${s.cls} at ${s.cell} (${s.roundsAgo} round${s.roundsAgo === 1 ? '' : 's'} ago)`);
    L.push(`Last seen: ${seen.length ? seen.join(', ') : 'nothing'}. Recon: ${view.reconReady ? 'ready' : 'recharging'}.`);
  }

  // --- targets
  L.push('', 'TARGETS (hit: now = lands without moving, move = lands this turn after walking, no = out of reach this turn)');
  const rows = [['unit', 'target', 'dist', 'sight', 'hit', 'abil', 'dmg']];
  for (const u of own) {
    const ability = CLASSES[u.cls]?.ability;
    for (const t of u.targets || []) {
      let abil = '-';
      if (ability?.target === 'enemy' && enemyById[t.id]) abil = u.cooldown > 0 ? `cd ${u.cooldown}` : yn(t.abilityReachable);
      rows.push([
        u.id, t.id, t.dist, yn(t.lineOfSight),
        t.inRangeNow ? 'now' : t.reachableThisTurn ? 'move' : 'no',
        abil,
        `${t.estDamage}${t.inCover ? ' (in cover)' : ''}`,
      ]);
    }
  }
  if (rows.length > 1) L.push(...table(rows)); else L.push('no targets visible');

  // --- objects
  L.push('', 'OBJECTS');
  const byType = new Map();
  for (const o of view.objects || []) {
    if (!byType.has(o.type)) byType.set(o.type, []);
    byType.get(o.type).push(`${o.id} ${o.cell}${o.status ? ` ${o.status}` : ''}`);
  }
  if (byType.size) for (const [type, list] of byType) L.push(`${type}: ${list.join(', ')}`); else L.push('none');
  const usable = own.map((u) => {
    const list = (u.objectsInReach || []).filter((o) => o.canUseThisTurn && USABLE.has(o.type)).map((o) => o.id);
    return `${u.id}: ${list.length ? list.join(', ') : 'none'}`;
  });
  if (byType.size) L.push(`Usable this turn with interact. ${usable.join('. ')}.`);

  // --- warnings, score
  L.push('', 'STATUS');
  const hz = view.hazard;
  if (hz?.cells?.length) {
    const standing = own.filter((u) => hz.cells.includes(u.cell)).map((u) => u.id);
    L.push(hz.firesThisRound
      ? `Hazard: ERUPTS AT THE END OF THIS ROUND on ${hz.cells.join(', ')} (${RULES.hazardDamage} damage).${standing.length ? ` ${standing.join(', ')} ${standing.length > 1 ? 'are' : 'is'} standing on one: move.` : ''}`
      : `Hazard: cells ${hz.cells.join(', ')} erupt in ${hz.firesIn} round${hz.firesIn === 1 ? '' : 's'}.`);
  }
  const ring = view.ring;
  if (ring) {
    if (ring.inset > 0) {
      L.push(`Ring: safe area is ${ring.safeFrom} to ${ring.safeTo}; outside it units take ${RULES.ringDamage} at the end of every round.`
        + (ring.shrinksIn != null ? ` Shrinks again in ${ring.shrinksIn} round${ring.shrinksIn === 1 ? '' : 's'}.` : ''));
    } else if (ring.shrinksIn != null) {
      L.push(`Ring: whole map is safe; first shrink in ${ring.shrinksIn} round${ring.shrinksIn === 1 ? '' : 's'}.`);
    }
  }
  const sc = view.score;
  if (sc) {
    const zone = view.relicZone?.length ? ` Relic zone: ${view.relicZone[0]} to ${view.relicZone.at(-1)}.` : '';
    L.push(view.relicZone?.length
      ? `Score: Dominion you ${sc.own?.dominion ?? 0}, enemy ${sc.enemy?.dominion ?? 0} (${sc.dominionToWin ?? RULES.dominionToWin} wins).${zone} Kills you ${sc.own?.kills ?? 0}, enemy ${sc.enemy?.kills ?? 0}.`
      : `Score: kills you ${sc.own?.kills ?? 0}, enemy ${sc.enemy?.kills ?? 0}; damage dealt you ${sc.own?.damage ?? 0}, enemy ${sc.enemy?.damage ?? 0}.`);
  }

  // --- last round
  L.push('', 'LAST ROUND');
  const log = view.lastRound?.log || [];
  const maxLog = extra.maxLog ?? 16;
  if (!log.length) L.push(view.round <= 1 ? 'Nothing yet: this is the first round.' : 'Nothing visible happened.');
  else {
    if (log.length > maxLog) L.push(`(${log.length - maxLog} earlier lines left out)`);
    for (const line of log.slice(-maxLog)) L.push(`- ${line}`);
  }
  const rejected = [...(view.lastRound?.rejected || []), ...(extra.toolRejects || [])];
  L.push(rejected.length
    ? `Rejected orders (yours, do not repeat them): ${rejected.map((r) => `${r.unit ? `${r.unit}: ` : ''}${r.reason}`).join(' | ')}`
    : 'Rejected orders: none.');
  if (extra.comms) L.push(`Enemy commander said: ${extra.enemyTaunt ? `"${extra.enemyTaunt}"` : 'nothing'}`);
  if (extra.memory) L.push(`Your note: ${extra.note ? extra.note : '(empty)'}`);

  const alive = own.map((u) => u.id);
  L.push('', alive.length
    ? `Give your orders now: one order call for each of ${alive.join(', ')}, all in this one response.`
    : 'You have no living units.');
  return L.join('\n');
}

/** Rough token estimate (no API call). Good enough to keep the briefing inside its budget. */
export const roughTokens = (text) => Math.ceil(text.length / 3.6);

export { TAUNT_MAX, NOTE_MAX };
