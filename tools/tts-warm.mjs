// Makes every announcer clip the briefing can need ahead of time, so the first briefing starts with the Gemini voice at once.
// Reads GEMINI_API_KEY from the environment. Clips already on disk are skipped.   node tools/tts-warm.mjs
import { briefingSteps } from '../shared/briefing-text.js';
import { MODELS, ARMORS, ARENAS, CLASS_ORDER, DEFAULT_CONFIG } from '../shared/data.js';
import { speak } from '../server/tts.js';

const texts = new Set();
const add = (patch) => { const cfg = structuredClone(DEFAULT_CONFIG); patch(cfg); for (const s of briefingSteps(cfg)) for (const p of s.parts) texts.add(p); };
for (const arena of Object.keys(ARENAS)) add((c) => { c.arena = arena; });
for (const m of MODELS) add((c) => { c.sides.sol.model = m.id; c.sides.umb.model = m.id; });
for (const a of Object.keys(ARMORS)) add((c) => { c.sides.sol.armor = a; c.sides.umb.armor = a; });
for (let mask = 1; mask < 16; mask++) add((c) => { c.roster = CLASS_ORDER.filter((_, i) => mask & (1 << i)); });
for (const sec of [30, 45, 60, 90]) add((c) => { c.clock = 'metronome'; c.deadlineSec = sec; });
add((c) => { c.items.relic = false; c.items.hazards = false; c.items.ring = false; });

let made = 0, cached = 0, failed = 0;
await Promise.all([...texts].map(async (t) => {
  try { const r = await speak(t); r.cached ? cached++ : made++; }
  catch (err) { failed++; console.log(`failed ${err.status || ''}: ${String(err.message).slice(0, 120)} | ${t.slice(0, 50)}`); }
}));
console.log(`${texts.size} sentences: ${made} made, ${cached} already on disk, ${failed} failed`);
