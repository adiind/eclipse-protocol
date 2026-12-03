// ECLIPSE PROTOCOL — shared game data. Single source of truth.
// Pure ES module, no imports. Loaded by BOTH Node (server/engine) and the browser (/shared/data.js).
// Numbers here are the rules. The engine reads them; the briefing and the setup screen display them.

export const GAME_NAME = 'Eclipse Protocol';

export const GRID = 15;                       // 15 x 15 cells
export const COLS = 'ABCDEFGHIJKLMNO';        // column letters, west -> east
export const CELL_SIZE = 2;                   // world units per cell (client)
export const CENTER = { x: 7, y: 7 };         // cell H8

// ---------------------------------------------------------------- sides
export const SIDES = {
  sol: {
    id: 'sol', name: 'Solari', title: 'The Solari Vanguard', prefix: 'S',
    motto: 'Light holds the line.',
    // visual identity (client): warm sun-forged metal
    color: '#ffb23e', colorDeep: '#c2410c', colorLight: '#fff1c9', emissive: '#ff8a1f',
    spawnEdge: 'west',
  },
  umb: {
    id: 'umb', name: 'Umbra', title: 'The Umbral Circuit', prefix: 'U',
    motto: 'Every shadow is a door.',
    // visual identity (client): cold void-tech
    color: '#3ee6ff', colorDeep: '#5b21b6', colorLight: '#d9f9ff', emissive: '#8b5cf6',
    spawnEdge: 'east',
  },
};
export const SIDE_IDS = ['sol', 'umb'];
export const otherSide = (s) => (s === 'sol' ? 'umb' : 'sol');

// ---------------------------------------------------------------- commanders (who gives the orders)
// price = USD per 1M tokens (input / output), cacheRead = USD per 1M cached input tokens.
export const MODELS = [
  { id: 'claude-fable-5-2',  label: 'Fable 5.2',  short: 'Fable',  kind: 'api', tier: 'Most capable',      price: { in: 8.0, out: 40.0, cacheRead: 0.20 } },
  { id: 'claude-opus-5-5',   label: 'Opus 5.5',   short: 'Opus',   kind: 'api', tier: 'Deep thinker',      price: { in: 4.0, out: 20.0, cacheRead: 0.20 } },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', short: 'Sonnet', kind: 'api', tier: 'Balanced',          price: { in: 2.0, out: 10.0, cacheRead: 0.10 } },
  { id: 'claude-haiku-5-5',  label: 'Haiku 5.5',  short: 'Haiku',  kind: 'api', tier: 'Fastest, cheapest', price: { in: 0.10, out: 0.50, cacheRead: 0.01 } },
  { id: 'bot-drill',         label: 'Drill Bot',  short: 'Bot',    kind: 'bot', tier: 'Scripted, free, instant', price: { in: 0, out: 0, cacheRead: 0 } },
];
export const EFFORTS = ['low', 'medium', 'high'];

// ---------------------------------------------------------------- unit classes
// One turn for a unit = move up to `move` cells, then ONE action (basic attack / ability / interact), or guard.
// Distances are Chebyshev (diagonals count 1). Ranged attacks need line of sight.
export const CLASSES = {
  vanguard: {
    id: 'vanguard', name: 'Vanguard', role: 'Front-line tank', slot: 1,
    callsign: { sol: 'Dawn', umb: 'Dusk' },
    hp: 150, move: 3, speed: 2, vision: 5,
    attack: { name: 'Maul', damage: 26, range: 1, kind: 'melee' },
    ability: { id: 'bulwark', name: 'Bulwark', cooldown: 3, target: 'none',
      text: 'Until this unit\'s next turn, it and allies within 1 cell take 50% less damage.' },
    passive: { id: 'shove', name: 'Shove',
      text: 'Maul pushes the target 1 cell directly away if that cell is free (into hazards, out of cover, off the relic).' },
  },
  marksman: {
    id: 'marksman', name: 'Marksman', role: 'Long-range damage', slot: 2,
    callsign: { sol: 'Zenith', umb: 'Nadir' },
    hp: 80, move: 3, speed: 3, vision: 7,
    attack: { name: 'Rail Shot', damage: 24, range: 6, kind: 'ranged' },
    ability: { id: 'deadeye', name: 'Deadeye', cooldown: 3, target: 'enemy', range: 9, damage: 52, noMove: true,
      text: 'Stand still and fire a charged shot: 52 damage at range 9, ignores cover. Cannot move this turn.' },
    passive: { id: 'highground', name: 'High Ground',
      text: 'Any unit on high ground deals +20% ranged damage; the Marksman also gains +1 range there.' },
  },
  striker: {
    id: 'striker', name: 'Striker', role: 'Fast flanker', slot: 3,
    callsign: { sol: 'Flare', umb: 'Shade' },
    hp: 95, move: 5, speed: 4, vision: 5,
    attack: { name: 'Twin Blades', damage: 30, range: 1, kind: 'melee' },
    ability: { id: 'blink', name: 'Blink Strike', cooldown: 3, target: 'enemy', range: 6, damage: 42,
      text: 'Teleport to a free cell next to a visible enemy within 6 cells (walls do not matter) and strike for 42.' },
    passive: { id: 'flank', name: 'Flank',
      text: 'Melee attacks deal +40% damage if another ally stands adjacent to the target.' },
  },
  mender: {
    id: 'mender', name: 'Mender', role: 'Support / healer', slot: 4,
    callsign: { sol: 'Halo', umb: 'Veil' },
    hp: 85, move: 4, speed: 3, vision: 5,
    attack: { name: 'Arc Bolt', damage: 16, range: 4, kind: 'ranged' },
    ability: { id: 'mend', name: 'Mend', cooldown: 2, target: 'ally', range: 4, heal: 38,
      text: 'Heal an ally within 4 cells (or itself) for 38 HP. Needs line of sight.' },
    passive: { id: 'aura', name: 'Field Aura',
      text: 'At the start of each round, allies adjacent to the Mender regain 6 HP.' },
  },
};
export const CLASS_ORDER = ['vanguard', 'marksman', 'striker', 'mender'];
export const DEFAULT_ROSTER = ['vanguard', 'marksman', 'striker'];

// ---------------------------------------------------------------- armor (picked per side; changes look AND rules)
// Damage pipeline for one hit:
//   base x multipliers (flank, high ground, overcharge, cover, guard, bulwark, phase glance)  -> round
//   -> Bastion Plate flat reduction -> Aegis shield absorbs -> HP.  Thornmail reflects after that.
export const ARMORS = {
  bastion: {
    id: 'bastion', name: 'Bastion Plate', tagline: 'Heavy layered plate',
    text: 'Every hit against this unit is reduced by 6 (never below 1). Great against many small hits.',
    flatReduction: 6,
    look: 'Thick overlapping plates, huge pauldrons, tower-shield silhouettes, rivets and a tabard.',
  },
  aegis: {
    id: 'aegis', name: 'Aegis Field', tagline: 'Recharging energy shield',
    text: 'Each unit has a 28-point shield that soaks damage first. It fully recharges at the start of a round if the unit took no damage in the previous round.',
    shield: 28,
    look: 'Sleek fitted suit with emitter nodes; a faint hex-pattern energy bubble that flashes when hit and drops when broken.',
  },
  phase: {
    id: 'phase', name: 'Phase Weave', tagline: 'Flickering evasion cloth',
    text: 'The first hit against this unit each round only deals 66% damage (a glancing blow). Great against big single hits.',
    glance: 0.66,
    look: 'Light segmented armor with trailing ribbons, slightly translucent, leaves ghost after-images when it moves.',
  },
  thorn: {
    id: 'thorn', name: 'Thornmail', tagline: 'Spiked reactive armor',
    text: 'Attackers take 22% of the damage they deal to this unit straight back. Units also have +8% max HP.',
    reflect: 0.22, hpBonus: 0.08,
    look: 'Jagged spikes and molten cracks that glow brighter as the unit takes damage.',
  },
};
export const ARMOR_ORDER = ['bastion', 'aegis', 'phase', 'thorn'];

// ---------------------------------------------------------------- combat modifiers
export const RULES = {
  flankBonus: 0.40,          // striker passive
  highGroundBonus: 0.20,     // ranged attacker standing on ^ (target not on ^)
  coverReduction: 0.30,      // ranged damage vs target hugging a wall/barricade that faces the shooter
  guardReduction: 0.40,      // guard order
  bulwarkReduction: 0.50,    // vanguard ability
  overchargeBonus: 0.50,     // power core buff
  overchargeHits: 2,
  hazardDamage: 22,
  hazardPeriod: 3,           // hazards fire at the END of rounds 3, 6, 9...
  ringStartRound: 10,        // collapse ring: first shrink at end of round 10
  ringEvery: 2,              // then every 2 rounds
  ringDamage: 25,
  ringMaxInset: 5,
  dominionToWin: 5,          // relic points needed
  relicRadius: 1,            // 3x3 zone around the centre
  reconRadius: 3,
  reconCooldown: 2,
  maxRoundsDefault: 20,
};

// ---------------------------------------------------------------- arena items (the things you can leave in / take out)
// `char` is the layout character in shared/arenas.js. `toggle` is the config flag in config.items.
export const ITEMS = {
  shrines: {
    id: 'shrines', objectType: 'shrine', char: 'H', name: 'Mending Shrines',
    text: 'Interact from an adjacent cell to heal 35 HP. Recharges in 3 rounds.',
    heal: 35, recharge: 3,
  },
  cores: {
    id: 'cores', objectType: 'core', char: 'P', name: 'Overcharge Cores',
    text: 'Interact from an adjacent cell: that unit\'s next 2 attacks deal +50% damage. Recharges in 4 rounds.',
    recharge: 4,
  },
  barrels: {
    id: 'barrels', objectType: 'barrel', char: 'X', name: 'Volatile Canisters',
    text: 'Attack one to detonate it: 34 damage to everything within 1 cell. Explosions chain.',
    hp: 10, damage: 34, radius: 1,
  },
  turrets: {
    id: 'turrets', objectType: 'turret', char: 'T', name: 'Sentry Turrets',
    text: 'Neutral until a unit interacts from an adjacent cell to capture it. At the end of each round it fires at the nearest enemy of its owner within 5 cells (14 damage). Can be recaptured or destroyed (60 HP).',
    hp: 60, damage: 14, range: 5,
  },
  portals: {
    id: 'portals', objectType: 'portal', char: 'O', name: 'Rift Gates',
    text: 'Two linked gates. Interact with one from an adjacent cell to step out next to the other.',
  },
  barricades: {
    id: 'barricades', objectType: 'barricade', char: 'B', name: 'Barricades',
    text: 'Destructible cover (40 HP). Blocks movement and line of sight until destroyed.',
    hp: 40,
  },
  hazards: {
    id: 'hazards', objectType: null, char: '!', name: 'Arena Hazards',
    text: 'Marked cells erupt at the end of every 3rd round for 22 damage. The briefing always warns one round ahead.',
  },
  relic: {
    id: 'relic', objectType: 'relic', char: 'R', name: 'Eclipse Relic',
    text: 'At the end of a round, a side that alone holds the 3x3 centre zone scores 1 Dominion. 5 Dominion wins.',
  },
  ring: {
    id: 'ring', objectType: null, char: null, name: 'Collapse Ring',
    text: 'From round 10 the arena edge burns inward 1 cell every 2 rounds (25 damage per round outside). Forces a finish.',
  },
};
export const ITEM_ORDER = ['shrines', 'cores', 'barrels', 'turrets', 'portals', 'barricades', 'hazards', 'relic', 'ring'];

// ---------------------------------------------------------------- arenas (theme + flavour; layouts live in shared/arenas.js)
export const ARENAS = {
  coliseum: {
    id: 'coliseum', name: 'Sunken Coliseum', tagline: 'Golden-hour ruins half swallowed by sand',
    hazardName: 'Flame Grates', pitName: 'collapsed floor',
    theme: { sky: ['#ffb36b', '#ff7a59', '#3b1d4a'], ground: '#d9a05b', accent: '#ffd28a', fog: '#e8a36b', mood: 'warm sunset, long shadows, drifting dust motes' },
  },
  foundry: {
    id: 'foundry', name: 'Neon Foundry', tagline: 'A machine cathedral over rivers of slag',
    hazardName: 'Slag Vents', pitName: 'molten channel',
    theme: { sky: ['#0b0f1f', '#1b1033', '#ff3d6e'], ground: '#232838', accent: '#ff5a1f', fog: '#1a1026', mood: 'dark industrial, molten orange glow from below, neon signage, sparks' },
  },
  observatory: {
    id: 'observatory', name: 'Frost Observatory', tagline: 'Star-glass and blue ice under an aurora',
    hazardName: 'Cryo Geysers', pitName: 'ice crevasse',
    theme: { sky: ['#04122b', '#0e3a5c', '#7df9c8'], ground: '#b9d7ea', accent: '#8ef0ff', fog: '#0c2740', mood: 'cold night, aurora ribbons, falling snow, glowing crystal' },
  },
  sanctum: {
    id: 'sanctum', name: 'Bloom Sanctum', tagline: 'An overgrown reactor temple that glows at night',
    hazardName: 'Spore Blooms', pitName: 'glowing pool',
    theme: { sky: ['#06141a', '#0f3b33', '#c084fc'], ground: '#31523f', accent: '#7cffb2', fog: '#0b2a26', mood: 'bioluminescent jungle, fireflies, giant glowing flora, mist' },
  },
};
export const ARENA_ORDER = ['coliseum', 'foundry', 'observatory', 'sanctum'];

// ---------------------------------------------------------------- clocks (the fairness dial for speed)
export const CLOCKS = {
  sync: {
    id: 'sync', name: 'Equal Turns',
    text: 'A round resolves only when both commanders have answered. Thinking speed does not matter; a side that blows the deadline keeps its previous orders.',
  },
  metronome: {
    id: 'metronome', name: 'Metronome',
    text: 'A round resolves every N seconds no matter what. A slow thinker acts on old information; a fast one re-plans every round. Speed is part of the fight.',
  },
};

// ---------------------------------------------------------------- default match config (what POST /api/match accepts)
export const DEFAULT_CONFIG = {
  arena: 'coliseum',
  roster: DEFAULT_ROSTER,                    // same classes for both sides
  items: { shrines: true, cores: true, barrels: true, turrets: true, portals: true, barricades: true, hazards: true, relic: true, ring: true },
  fog: false,                                // fog of war
  memory: true,                              // commanders may keep a private note between rounds
  comms: true,                               // commanders may taunt each other (opponent reads it next round)
  clock: 'sync',                             // 'sync' | 'metronome'
  deadlineSec: 60,                           // sync: max wait per round. metronome: seconds per round.
  maxRounds: RULES.maxRoundsDefault,
  seed: 1,
  sides: {
    sol: { model: 'claude-sonnet-5-5', effort: 'low', armor: 'bastion', hpScale: 1, doctrine: '' },
    umb: { model: 'claude-haiku-5-5',  effort: 'low', armor: 'aegis',   hpScale: 1, doctrine: '' },
  },
};

// ---------------------------------------------------------------- tiny coordinate helpers (used everywhere)
export const cellName = (x, y) => `${COLS[x]}${y + 1}`;                 // (0,0) -> "A1", (7,7) -> "H8"
export function parseCell(name) {                                       // "h8" -> {x:7,y:7} | null
  if (typeof name !== 'string') return null;
  const m = /^\s*([A-Oa-o])\s*(\d{1,2})\s*$/.exec(name);
  if (!m) return null;
  const x = COLS.indexOf(m[1].toUpperCase());
  const y = parseInt(m[2], 10) - 1;
  if (x < 0 || y < 0 || y >= GRID) return null;
  return { x, y };
}
export const inBounds = (x, y) => x >= 0 && y >= 0 && x < GRID && y < GRID;
export const cheb = (ax, ay, bx, by) => Math.max(Math.abs(ax - bx), Math.abs(ay - by));
export const unitId = (side, cls) => `${SIDES[side].prefix}${CLASSES[cls].slot}`;   // sol vanguard -> "S1"
