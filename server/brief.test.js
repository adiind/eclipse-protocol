import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from './config.js';
import { buildSystemPrompt, buildRoundMessage, roughTokens } from './brief.js';
import { loadEngine } from './match.js';
import { buildArena } from '../shared/arenas.js';

const engine = await loadEngine();
const cfg = (o = {}) => normalizeConfig({ sides: { sol: { model: 'bot-drill', armor: 'bastion' }, umb: { model: 'bot-drill', armor: 'thorn' } }, ...o });
// the shape of a briefing: its section headings and table header rows (names, ids and numbers differ per side)
const skeleton = (text) => text.split('\n').filter((l) => /^(ROUND|MAP|YOUR UNITS|ENEMY UNITS|TARGETS|OBJECTS|STATUS|LAST ROUND|Legend|id |unit |Rejected|Enemy commander|Your note|Give your orders)/.test(l))
  .map((l) => l.replace(/\d+/g, '#').replace(/(Solari|Umbra)/g, 'SIDE').replace(/\s+/g, ' ').split(/[:(]/)[0].trim());

test('system prompt: same sections for both sides, armors and enabled items only', () => {
  const config = cfg({ items: { turrets: false, portals: false }, fog: true });
  const arena = buildArena(config.arena, config.items);
  const a = buildSystemPrompt(config, 'sol', arena);
  const b = buildSystemPrompt(config, 'umb', arena);
  const heads = (t) => t.split('\n').filter((l) => l.startsWith('# '));
  assert.deepEqual(heads(a), heads(b));
  assert.match(a, /Bastion Plate/); assert.match(a, /Thornmail/);
  assert.match(a, /Fog of war/);
  assert.doesNotMatch(a, /Sentry Turrets|Rift Gates/);
  assert.match(a, /Mending Shrines/);
  assert.match(a, /ONE response/);
  assert.equal(buildSystemPrompt(config, 'sol', arena), a, 'deterministic (cache prefix)');
});

test('system prompt: doctrine goes in a marked Coach\'s note, only for its side', () => {
  const config = cfg({ sides: { sol: { model: 'bot-drill', doctrine: 'Rush the relic.' }, umb: { model: 'bot-drill' } } });
  const arena = buildArena(config.arena, config.items);
  assert.match(buildSystemPrompt(config, 'sol', arena), /# Coach's note\n[^\n]*\nRush the relic\./);
  assert.doesNotMatch(buildSystemPrompt(config, 'umb', arena), /Coach/);
});

test('round message: identical structure for both sides, under budget for 3v3', () => {
  const config = cfg();
  const m = engine.createMatch(config);
  const extra = { memory: true, comms: true, note: 'plan: hold the centre', enemyTaunt: 'You are slow.' };
  const sol = buildRoundMessage(engine.viewFor(m, 'sol'), extra);
  const umb = buildRoundMessage(engine.viewFor(m, 'umb'), extra);
  assert.deepEqual(skeleton(sol), skeleton(umb));
  for (const section of ['MAP', 'YOUR UNITS', 'ENEMY UNITS', 'TARGETS', 'OBJECTS', 'STATUS', 'LAST ROUND', 'Your note: plan: hold the centre', 'Enemy commander said: "You are slow."']) {
    assert.ok(sol.includes(section) && umb.includes(section), section);
  }
  assert.ok(roughTokens(sol) < 1300, `round message ~${roughTokens(sol)} tokens`);
});
