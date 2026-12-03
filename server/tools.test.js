import test from 'node:test';
import assert from 'node:assert/strict';
import { buildArena } from '../shared/arenas.js';
import { normalizeConfig, ConfigError } from './config.js';
import { buildToolbelt } from './tools.js';

const cfg = (o = {}) => normalizeConfig({ sides: { sol: { model: 'bot-drill' }, umb: { model: 'bot-drill' } }, ...o });
const belt = (config = cfg(), side = 'sol') => buildToolbelt(config, side, buildArena(config.arena, config.items));
const call = (b, name, input) => b.parse({ name, input });

test('tool list: names, order, strict schemas, optional tools gated by config', () => {
  const names = (c) => belt(c).tools.map((t) => t.name);
  assert.deepEqual(names(cfg({ fog: false, comms: false, memory: false })), ['move', 'attack', 'ability', 'interact', 'guard']);
  assert.deepEqual(names(cfg({ fog: true, comms: true, memory: true })), ['move', 'attack', 'ability', 'interact', 'guard', 'recon', 'taunt', 'remember']);
  for (const t of belt(cfg({ fog: true })).tools) {
    assert.equal(t.strict, true);
    assert.equal(t.input_schema.additionalProperties, false);
    for (const r of t.input_schema.required) assert.ok(r in t.input_schema.properties);
  }
  assert.equal(JSON.stringify(belt().tools), JSON.stringify(belt().tools), 'deterministic');
});

test('unit ids are enums per side', () => {
  const sol = belt(cfg(), 'sol').tools[0].input_schema.properties.unit.enum;
  const umb = belt(cfg(), 'umb').tools[0].input_schema.properties.unit.enum;
  assert.deepEqual(sol, ['S1', 'S2', 'S3']);
  assert.deepEqual(umb, ['U1', 'U2', 'U3']);
});

test('valid tool calls become contract orders', () => {
  const b = belt();
  assert.deepEqual(call(b, 'move', { unit: 'S1', to: 'f7' }).order, { unit: 'S1', type: 'move', to: 'F7' });
  assert.deepEqual(call(b, 'attack', { unit: 'S2', target: 'U1', from: 'E6' }).order, { unit: 'S2', type: 'attack', target: 'U1', from: 'E6' });
  assert.deepEqual(call(b, 'attack', { unit: 'S2', target: 'barrel1' }).order, { unit: 'S2', type: 'attack', target: 'barrel1' });
  assert.deepEqual(call(b, 'ability', { unit: 'S2', target: 'U3' }).order, { unit: 'S2', type: 'ability', target: 'U3' });
  assert.deepEqual(call(b, 'ability', { unit: 'S1', target: 'U1' }).order, { unit: 'S1', type: 'ability' }, 'bulwark drops a stray target');
  assert.deepEqual(call(b, 'interact', { unit: 'S3', object: 'shrine1' }).order, { unit: 'S3', type: 'interact', object: 'shrine1' });
  assert.deepEqual(call(b, 'guard', { unit: 'S3' }).order, { unit: 'S3', type: 'guard' });
});

test('bad inputs are rejected with a reason and never throw', () => {
  const b = belt(cfg({ fog: true }));
  const bad = [
    ['move', { unit: 'U1', to: 'F7' }], ['move', { unit: 'S1', to: 'Z99' }], ['move', { unit: 'S1' }],
    ['attack', { unit: 'S1', target: 'S2' }], ['attack', { unit: 'S1', target: 'shrine1' }], ['attack', { unit: 'S1', target: 'U1', from: 'bogus' }],
    ['ability', { unit: 'S2' }], ['ability', { unit: 'S2', target: 'S1' }],
    ['interact', { unit: 'S1', object: 'barrel1' }], ['interact', { unit: 'S1', object: 'nope' }],
    ['recon', { cell: 'P1' }], ['teleport', { unit: 'S1' }], ['move', null], ['move', []], ['guard', { unit: 42 }],
  ];
  for (const [name, input] of bad) {
    const r = b.parse({ name, input });
    assert.equal(r.kind, 'rejected', `${name} ${JSON.stringify(input)}`);
    assert.ok(r.reason.length > 5);
  }
  assert.equal(b.parse({ name: 'move', input: { unit: 'S1', to: 'F7' } }, { alive: ['S2'] }).kind, 'rejected', 'dead unit');
});

test('taunt and remember are cleaned and clamped; recon maps to a commander order', () => {
  const b = belt(cfg({ fog: true, comms: true, memory: true }));
  const t = call(b, 'taunt', { text: `  hello\n\nthere ${'x'.repeat(300)}` });
  assert.equal(t.kind, 'taunt'); assert.ok(t.text.length <= 140); assert.ok(!t.text.includes('\n'));
  const n = call(b, 'remember', { note: 'n'.repeat(900) });
  assert.equal(n.kind, 'note'); assert.ok(n.text.length <= 600);
  assert.equal(call(b, 'taunt', { text: '   ' }).kind, 'rejected');
  assert.deepEqual(call(b, 'recon', { cell: 'j8' }).order, { type: 'recon', cell: 'J8' });
  const off = belt(cfg({ comms: false, memory: false, fog: false }));
  assert.equal(call(off, 'taunt', { text: 'hi' }).kind, 'rejected');
});

test('config validation: readable errors', () => {
  assert.throws(() => normalizeConfig({ arena: 'moon' }, { hasKey: true }), (e) => e instanceof ConfigError && /Unknown arena/.test(e.message));
  assert.throws(() => normalizeConfig({ sides: { sol: { model: 'gpt-9' } } }, { hasKey: true }), /Unknown model/);
  assert.throws(() => normalizeConfig({ sides: { sol: { armor: 'wood' } } }, { hasKey: true }), /Unknown armor/);
  assert.throws(() => normalizeConfig({}, { hasKey: false }), /key/i);
  assert.equal(normalizeConfig({ sides: { sol: { model: 'bot-drill' }, umb: { model: 'bot-drill' } }, maxRounds: 9999 }, { hasKey: false }).maxRounds, 40);
});
