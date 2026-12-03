// ECLIPSE PROTOCOL — the commander's toolbelt.
// One Anthropic tool per game mechanic. The tool list is built once per (match, side) and is
// deterministic (same config -> byte-identical JSON), because tools sit at the very front of the
// prompt-cache prefix. Both sides get the same tools in the same order; only the unit ids differ.
//
// Nothing here calls the API. `parse()` turns one tool_use block into a contract Order
// (docs/CONTRACT.md section 5) or a plain-English rejection reason.

import {
  CLASSES, CLASS_ORDER, RULES, SIDES, otherSide, parseCell, cellName, unitId,
} from '../shared/data.js';

export const TAUNT_MAX = 140;
export const NOTE_MAX = 600;

const ATTACKABLE = ['barrel', 'barricade', 'turret'];       // object types a basic attack may target
const USABLE = ['shrine', 'core', 'turret', 'portal'];      // object types `interact` works on

const CELL_HINT = 'A cell name: column letter A-O (west to east) then row number 1-15 (north to south), for example "F7".';

/** Classes in the match, in slot order (the roster is the same for both sides). */
export function rosterClasses(config) {
  const wanted = new Set(config.roster || []);
  return CLASS_ORDER.filter((c) => wanted.has(c));
}

/** @returns {{id:string, cls:string, name:string}[]} */
export function squad(config, side) {
  return rosterClasses(config).map((cls) => ({ id: unitId(side, cls), cls, name: CLASSES[cls].callsign[side] }));
}

function abilityLine(cls) {
  const c = CLASSES[cls];
  const a = c.ability;
  const head = `${c.name} = ${a.name} (cooldown ${a.cooldown} rounds)`;
  if (a.id === 'bulwark') return `${head}: no target, leave "target" out. ${a.text}`;
  if (a.id === 'deadeye') return `${head}: "target" = an enemy unit within ${a.range} cells with line of sight. The unit does NOT move, so "from" is ignored. ${a.damage} damage, ignores cover.`;
  if (a.id === 'blink') return `${head}: "target" = a visible enemy unit within ${a.range} cells (walls do not matter). The unit teleports next to it and strikes for ${a.damage}.`;
  if (a.id === 'mend') return `${head}: "target" = one of YOUR units (or the Mender itself) within ${a.range} cells with line of sight; heals ${a.heal} HP. The Mender walks into range first if it can.`;
  return `${head}: ${a.text}`;
}

/** Short, human summaries for the HUD / GET /api/meta. Same set and order as the real tools. */
export function toolSummaries(config, arena) {
  const out = [
    { name: 'move', summary: 'Walk a unit toward a cell.' },
    { name: 'attack', summary: 'Basic attack on an enemy or a destructible object; walks into range by itself.' },
    { name: 'ability', summary: 'Use the unit\'s class ability (Bulwark, Deadeye, Blink Strike, Mend).' },
  ];
  if (!arena || arena.objects.some((o) => USABLE.includes(o.type))) {
    out.push({ name: 'interact', summary: 'Use a shrine, core, turret or rift gate.' });
  }
  out.push({ name: 'guard', summary: 'Hold position: take less damage and fire one overwatch shot.' });
  if (config.fog) out.push({ name: 'recon', summary: 'Reveal an area of the map for the next round.' });
  if (config.comms) out.push({ name: 'taunt', summary: 'Say one short line to the opponent and the audience.' });
  if (config.memory) out.push({ name: 'remember', summary: 'Rewrite the commander\'s private note (its only memory).' });
  return out;
}

/**
 * Build the toolbelt for one side of one match.
 * @param {object} config  validated match config
 * @param {'sol'|'umb'} side
 * @param {object} arena   buildArena() output
 * @returns {{ tools: object[], summaries: {name:string,summary:string}[], parse: (block:object, live?:object)=>ParsedCall,
 *             own: string[], enemies: string[], names: Record<string,string> }}
 *
 * @typedef {{ kind:'order', order:object, summary:string }
 *         | { kind:'taunt', text:string, summary:string }
 *         | { kind:'note', text:string, summary:string }
 *         | { kind:'rejected', unit:string|null, reason:string, summary:string }} ParsedCall
 */
export function buildToolbelt(config, side, arena) {
  const mine = squad(config, side);
  const theirs = squad(config, otherSide(side));
  const own = mine.map((u) => u.id);
  const enemies = theirs.map((u) => u.id);
  const names = Object.fromEntries([...mine, ...theirs].map((u) => [u.id, u.name]));
  const classOf = Object.fromEntries([...mine, ...theirs].map((u) => [u.id, u.cls]));
  const objType = Object.fromEntries(arena.objects.map((o) => [o.id, o.type]));
  const attackable = arena.objects.filter((o) => ATTACKABLE.includes(o.type)).map((o) => o.id);
  const usable = arena.objects.filter((o) => USABLE.includes(o.type)).map((o) => o.id);
  const sideName = SIDES[side].name;

  const unitProp = { type: 'string', enum: own, description: `Which of your units (${sideName}) gets this order.` };
  // eager_input_streaming + strict: the tool reference says tool properties combine freely (the only two
  // exceptions are defer_loading+cache_control and strict+code-execution callers). Eager streaming means the
  // API no longer validates the input for us, so parse() below checks every field itself.
  const tool = (name, description, properties, required) => ({
    name,
    description,
    strict: true,
    eager_input_streaming: true,
    input_schema: { type: 'object', properties, required, additionalProperties: false },
  });

  const tools = [];

  tools.push(tool('move',
    'Order one of your units to walk toward a cell and do nothing else this turn. Call this to reposition: take high ground (^), step into the relic zone, get out of a hazard cell or the collapse ring, or retreat. '
    + 'The unit walks up to its move allowance along the shortest path and stops as close to the cell as it can get, so a far-away or blocked cell is fine. '
    + 'Do not use move to get into attack range: call attack instead, it walks into range by itself and then hits.',
    { unit: unitProp, to: { type: 'string', description: `Destination cell. ${CELL_HINT}` } },
    ['unit', 'to']));

  tools.push(tool('attack',
    'Order one of your units to make its basic attack on an enemy unit'
    + (attackable.length ? ' or on a destructible object (canister, barricade, turret)' : '') + '. '
    + 'The unit first walks into range by itself if it can get there this turn; if it cannot, it moves as close as it can and does not attack. '
    + 'Read the TARGETS table in the briefing first: "hit" says whether the attack lands this turn (now = without moving, move = after walking, no = it only closes the distance). '
    + 'Leave "from" out unless you want the unit to attack from one specific cell (for example high ground or behind cover).',
    {
      unit: unitProp,
      target: { type: 'string', enum: [...enemies, ...attackable], description: 'Enemy unit id' + (attackable.length ? ' or object id (for example "barrel1")' : '') + '.' },
      from: { type: 'string', description: `Optional. Cell to attack from; it must be reachable this turn and in range of the target. ${CELL_HINT}` },
    },
    ['unit', 'target']));

  tools.push(tool('ability',
    'Order one of your units to use its class ability instead of a basic attack. Only call it when that unit\'s cooldown in the briefing is "ready"; on cooldown the order is wasted (it turns into a basic attack or guard). '
    + mine.map((u) => abilityLine(u.cls)).join(' ')
    + ' The "abil" column of the TARGETS table says whether the ability can hit that enemy this turn.',
    {
      unit: unitProp,
      target: { type: 'string', enum: [...enemies, ...own], description: 'Unit the ability is aimed at: an enemy id for damaging abilities, one of your own ids for a heal. Leave out for abilities without a target.' },
      from: { type: 'string', description: `Optional. Cell to use the ability from. Normally leave it out. ${CELL_HINT}` },
    },
    ['unit']));

  if (usable.length) {
    tools.push(tool('interact',
      'Order one of your units to walk next to an arena object and use it: a shrine heals the unit, a core overcharges its next attacks, a turret is captured for your side, a rift gate teleports the unit next to the twin gate. '
      + 'Call it only for objects the briefing lists as usable (shrine or core "ready", turret not already "yours"). If the unit cannot get next to the object this turn it just walks closer.',
      { unit: unitProp, object: { type: 'string', enum: usable, description: 'Object id from the OBJECTS list, for example "shrine1".' } },
      ['unit', 'object']));
  }

  tools.push(tool('guard',
    `Order one of your units to hold its cell. Until its next turn it takes ${pct(RULES.guardReduction)} less damage, and it fires one free overwatch shot (a basic attack) at the first enemy that ends a move inside its basic attack range with line of sight. `
    + 'Call it for a unit that has nothing useful to reach this turn, or to hold the relic zone or a choke point.',
    { unit: unitProp },
    ['unit']));

  if (config.fog) {
    tools.push(tool('recon',
      `Fog of war is on. Call this at most once per round, in addition to your unit orders, to scan an area: in the NEXT round's briefing you also see everything within ${RULES.reconRadius} cells of the chosen cell. `
      + `It then needs ${RULES.reconCooldown} rounds to recharge; the briefing says "recon ready" when you may call it.`,
      { cell: { type: 'string', description: `Centre of the scan. ${CELL_HINT}` } },
      ['cell']));
  }
  if (config.comms) {
    tools.push(tool('taunt',
      `Optional, at most once per round, in addition to your unit orders: say one short line (max ${TAUNT_MAX} characters) to the enemy commander. The audience reads it now; the enemy reads it in its next briefing. Keep it in character and clean. It has no effect on the rules.`,
      { text: { type: 'string', description: `One line, max ${TAUNT_MAX} characters.` } },
      ['text']));
  }
  if (config.memory) {
    tools.push(tool('remember',
      `Optional, at most once per round, in addition to your unit orders: REPLACE your private note (max ${NOTE_MAX} characters). You have no memory between rounds; this note is the only thing carried over, and it is shown back to you in every later briefing. `
      + 'Call it when your plan changes or you learned something about the enemy. The note is replaced, not appended, so repeat what you still need.',
      { note: { type: 'string', description: `The full new note, max ${NOTE_MAX} characters.` } },
      ['note']));
  }

  const label = (id) => (names[id] ? `${id} ${names[id]}` : id);
  const reject = (unit, reason, toolName, input) => ({
    kind: 'rejected', unit: unit ?? null, reason,
    summary: `${unit ? label(unit) : toolName}: REJECTED, ${reason}`, tool: toolName, input,
  });

  /** Normalise a cell argument. @returns {string|null} canonical name like "F7" */
  const cell = (v) => { const p = parseCell(v); return p ? cellName(p.x, p.y) : null; };

  /**
   * Turn one tool_use block into an order.
   * @param {{name:string, input:any}} block
   * @param {{alive?: string[]}} [live]  optional: ids of this side's living units when the call started
   * @returns {ParsedCall}
   */
  function parse(block, live) {
    const name = block?.name;
    const input = block?.input;
    if (!tools.some((t) => t.name === name)) return reject(null, `"${name}" is not one of your tools`, String(name), input);
    if (!input || typeof input !== 'object' || Array.isArray(input)) return reject(null, 'the tool input was not an object', name, input);

    if (name === 'taunt') {
      const text = clean(input.text, TAUNT_MAX, true);
      if (!text) return reject(null, 'taunt text was empty', name, input);
      return { kind: 'taunt', text, summary: `taunt: "${text}"` };
    }
    if (name === 'remember') {
      const text = clean(input.note, NOTE_MAX, false);
      if (!text) return reject(null, 'the note was empty', name, input);
      return { kind: 'note', text, summary: `note saved (${text.length} chars)` };
    }
    if (name === 'recon') {
      const c = cell(input.cell);
      if (!c) return reject(null, `recon cell "${short(input.cell)}" is not a cell on the 15x15 grid (use A1..O15)`, name, input);
      return { kind: 'order', order: { type: 'recon', cell: c }, summary: `recon ${c}` };
    }

    const unit = input.unit;
    if (typeof unit !== 'string' || !own.includes(unit)) {
      return reject(null, `"${short(unit)}" is not one of your units (yours are ${own.join(', ')})`, name, input);
    }
    if (live?.alive && !live.alive.includes(unit)) return reject(unit, `${unit} is dead and cannot take orders`, name, input);

    if (name === 'guard') return { kind: 'order', order: { unit, type: 'guard' }, summary: `${label(unit)}: guard` };

    if (name === 'move') {
      const to = cell(input.to);
      if (!to) return reject(unit, `move destination "${short(input.to)}" is not a cell on the 15x15 grid (use A1..O15)`, name, input);
      return { kind: 'order', order: { unit, type: 'move', to }, summary: `${label(unit)}: move to ${to}` };
    }

    // optional "from" cell shared by attack and ability
    let from;
    if (input.from !== undefined && input.from !== null && input.from !== '') {
      from = cell(input.from);
      if (!from) return reject(unit, `"from" cell "${short(input.from)}" is not a cell on the 15x15 grid (use A1..O15, or leave it out)`, name, input);
    }

    if (name === 'attack') {
      const target = input.target;
      if (typeof target !== 'string' || !(enemies.includes(target) || attackable.includes(target))) {
        const why = own.includes(target) ? 'that is your own unit' : objType[target] ? `a ${objType[target]} cannot be attacked` : 'no such enemy or object';
        return reject(unit, `cannot attack "${short(target)}": ${why}`, name, input);
      }
      const order = { unit, type: 'attack', target };
      if (from) order.from = from;
      return { kind: 'order', order, summary: `${label(unit)}: attack ${target}${from ? ` from ${from}` : ''}` };
    }

    if (name === 'ability') {
      const ability = CLASSES[classOf[unit]].ability;
      let target = input.target;
      if (target === null || target === '') target = undefined;
      const order = { unit, type: 'ability' };
      if (ability.target === 'none') {
        // A target on a no-target ability is harmless: drop it instead of wasting the order.
      } else if (ability.target === 'enemy') {
        if (typeof target !== 'string' || !enemies.includes(target)) {
          return reject(unit, `${ability.name} needs an enemy unit as "target" (${enemies.join(', ')}), got "${short(target)}"`, name, input);
        }
        order.target = target;
      } else if (ability.target === 'ally') {
        if (target === undefined) target = unit;                       // "or itself"
        if (typeof target !== 'string' || !own.includes(target)) {
          return reject(unit, `${ability.name} needs one of your own units as "target" (${own.join(', ')}), got "${short(target)}"`, name, input);
        }
        if (live?.alive && !live.alive.includes(target)) return reject(unit, `${ability.name} target ${target} is dead`, name, input);
        order.target = target;
      }
      if (from && !ability.noMove) order.from = from;
      return {
        kind: 'order', order,
        summary: `${label(unit)}: ${ability.name}${order.target ? ` on ${order.target}` : ''}${order.from ? ` from ${order.from}` : ''}`,
      };
    }

    if (name === 'interact') {
      const object = input.object;
      if (typeof object !== 'string' || !usable.includes(object)) {
        const why = objType[object] ? `a ${objType[object]} cannot be used (attack it instead)` : 'no such object in this arena';
        return reject(unit, `cannot interact with "${short(object)}": ${why}`, name, input);
      }
      return { kind: 'order', order: { unit, type: 'interact', object }, summary: `${label(unit)}: use ${object}` };
    }

    return reject(unit, `"${name}" is not an order tool`, name, input);
  }

  return { tools, summaries: toolSummaries(config, arena), parse, own, enemies, names };
}

/** One line for the HUD describing an order that did not come from a tool call (bot commander). */
export function describeOrder(order, names = {}) {
  const label = (id) => (names[id] ? `${id} ${names[id]}` : id);
  if (!order || typeof order !== 'object') return 'no order';
  switch (order.type) {
    case 'move': return `${label(order.unit)}: move to ${order.to}`;
    case 'attack': return `${label(order.unit)}: attack ${order.target}${order.from ? ` from ${order.from}` : ''}`;
    case 'ability': return `${label(order.unit)}: ability${order.target ? ` on ${order.target}` : ''}${order.from ? ` from ${order.from}` : ''}`;
    case 'interact': return `${label(order.unit)}: use ${order.object}`;
    case 'guard': return `${label(order.unit)}: guard`;
    case 'recon': return `recon ${order.cell}`;
    default: return `${order.unit ? `${label(order.unit)}: ` : ''}${order.type}`;
  }
}

/** The tool call a given order corresponds to (used so the bot's orders look the same in the HUD). */
export function orderToCall(order) {
  const { type, unit, ...rest } = order;
  return { tool: type, input: unit ? { unit, ...rest } : rest };
}

export const pct = (x) => `${Math.round(x * 100)}%`;

function clean(v, max, oneLine) {
  if (typeof v !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  let s = v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  s = oneLine ? s.replace(/\s+/g, ' ') : s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
  s = s.trim();
  if (s.length > max) s = `${s.slice(0, max - 1).trimEnd()}…`;
  return s;
}

function short(v) {
  const s = typeof v === 'string' ? v : JSON.stringify(v) ?? String(v);
  return s.length > 24 ? `${s.slice(0, 24)}…` : s;
}
