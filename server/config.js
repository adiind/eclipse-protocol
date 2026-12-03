// ECLIPSE PROTOCOL — match config validation (used by the HTTP server and the CLI).
// Unknown arena / model / armor / class is an error the person can read. Everything else is clamped.

import {
  DEFAULT_CONFIG, ARENAS, ARENA_ORDER, MODELS, ARMORS, ARMOR_ORDER, EFFORTS, CLASSES, CLASS_ORDER,
  CLOCKS, ITEM_ORDER, SIDE_IDS, SIDES,
} from '../shared/data.js';

export class ConfigError extends Error {
  constructor(message) { super(message); this.name = 'ConfigError'; this.status = 400; }
}

export const LIMITS = {
  maxRounds: [1, 40],
  deadlineSec: { sync: [5, 300], metronome: [2, 120] },
  hpScale: [0.25, 3],
  doctrine: 600,
};

const clamp = (v, [lo, hi], fallback) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};
const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);
const list = (ids) => ids.join(', ');

/** True if the server can call the Anthropic API. */
export const hasApiKey = (env = process.env) => !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);

/**
 * @param {any} input   whatever the client posted as `config` (may be partial)
 * @param {{hasKey?: boolean}} [opts]
 * @returns {object} a complete config in the shape of DEFAULT_CONFIG (+ optional `autoAck`)
 * @throws {ConfigError}
 */
export function normalizeConfig(input, { hasKey = hasApiKey() } = {}) {
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const d = DEFAULT_CONFIG;
  const out = {};

  out.arena = src.arena ?? d.arena;
  if (!ARENAS[out.arena]) throw new ConfigError(`Unknown arena "${out.arena}". Pick one of: ${list(ARENA_ORDER)}.`);

  const roster = src.roster ?? d.roster;
  if (!Array.isArray(roster) || roster.length === 0) throw new ConfigError(`The roster must be a list of 1 to ${CLASS_ORDER.length} classes: ${list(CLASS_ORDER)}.`);
  for (const cls of roster) if (!CLASSES[cls]) throw new ConfigError(`Unknown class "${cls}" in the roster. Pick from: ${list(CLASS_ORDER)}.`);
  out.roster = CLASS_ORDER.filter((c) => roster.includes(c));           // unique, in slot order

  out.items = {};
  for (const key of ITEM_ORDER) out.items[key] = bool(src.items?.[key], d.items[key]);

  out.fog = bool(src.fog, d.fog);
  out.memory = bool(src.memory, d.memory);
  out.comms = bool(src.comms, d.comms);
  out.clock = CLOCKS[src.clock] ? src.clock : d.clock;
  out.deadlineSec = Math.round(clamp(src.deadlineSec, LIMITS.deadlineSec[out.clock], d.deadlineSec));
  out.maxRounds = Math.round(clamp(src.maxRounds, LIMITS.maxRounds, d.maxRounds));
  out.seed = Number.isFinite(Number(src.seed)) ? Math.trunc(Number(src.seed)) : d.seed;
  if (src.autoAck === true) out.autoAck = true;                          // headless runs: do not wait for client acks

  out.sides = {};
  for (const side of SIDE_IDS) {
    const s = src.sides?.[side] && typeof src.sides[side] === 'object' ? src.sides[side] : {};
    const def = d.sides[side];
    const model = s.model ?? def.model;
    const info = MODELS.find((m) => m.id === model);
    if (!info) throw new ConfigError(`Unknown model "${model}" for ${SIDES[side].name}. Pick one of: ${list(MODELS.map((m) => m.id))}.`);
    if (info.kind === 'api' && !hasKey) {
      throw new ConfigError(`${info.label} needs an Anthropic API key, and the server has none (ANTHROPIC_API_KEY is missing). Start the server with the key set, or pick "bot-drill" for ${SIDES[side].name}.`);
    }
    const armor = s.armor ?? def.armor;
    if (!ARMORS[armor]) throw new ConfigError(`Unknown armor "${armor}" for ${SIDES[side].name}. Pick one of: ${list(ARMOR_ORDER)}.`);
    out.sides[side] = {
      model,
      effort: EFFORTS.includes(s.effort) ? s.effort : def.effort,
      armor,
      hpScale: clamp(s.hpScale, LIMITS.hpScale, def.hpScale),
      doctrine: typeof s.doctrine === 'string' ? s.doctrine.trim().slice(0, LIMITS.doctrine) : '',
    };
  }
  return out;
}
