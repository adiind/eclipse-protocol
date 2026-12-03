import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from './config.js';
import { MatchRunner, loadEngine } from './match.js';
import { createCommander } from './commander.js';

const engine = await loadEngine();
const bots = (o = {}) => normalizeConfig({ sides: { sol: { model: 'bot-drill' }, umb: { model: 'bot-drill', armor: 'aegis' } }, maxRounds: 4, seed: 3, ...o }, { hasKey: false });
const collect = (runner) => { const msgs = []; runner.subscribe((e) => msgs.push(e)); return msgs; };

test('bot vs bot: a full match runs through the runner with ordered, replayable messages', async () => {
  const r = new MatchRunner(bots({ autoAck: true }), { engine, timing: { botDelayMs: 0 } });
  const live = collect(r);
  const end = await r.start();
  assert.equal(live[0].event, 'match_start');
  assert.equal(live.at(-1).event, 'match_end');
  assert.deepEqual(live.map((e) => e.seq), live.map((_, i) => i + 1));
  const rounds = live.filter((e) => e.event === 'round_result');
  assert.ok(rounds.length >= 1 && rounds.length <= 4);
  assert.equal(live.filter((e) => e.event === 'round_begin').length, rounds.length);
  for (const e of live.filter((x) => x.event === 'think' && x.data.phase === 'done')) assert.equal(e.data.stopReason, 'bot');
  assert.ok(end.stats.sol.ordersIssued > 0 && end.stats.umb.calls === rounds.length);
  const late = []; r.subscribe((e) => late.push(e));            // a late SSE client gets everything
  assert.equal(late.length, live.length);
  const resumed = []; r.subscribe((e) => resumed.push(e), 3);   // reconnect after seq 3
  assert.equal(resumed.length, live.length - 3);
});

test('ack pacing: round N+1 result is held back until round N is acked', async () => {
  const r = new MatchRunner(bots({ maxRounds: 3 }), { engine, timing: { botDelayMs: 0, ackTimeoutMs: 5_000 } });
  const msgs = collect(r);
  r.start();
  const count = (ev) => msgs.filter((m) => m.event === ev).length;
  const until = async (fn) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((x) => setTimeout(x, 10)); };
  await until(() => count('round_result') >= 1);
  await new Promise((x) => setTimeout(x, 200));
  assert.equal(count('round_result'), 1, 'waits for the ack');
  assert.equal(count('round_begin'), 2, 'but round 2 thinking already started');
  r.ack(1);
  await until(() => count('round_result') >= 2);
  assert.equal(count('round_result'), 2);
  await new Promise((x) => setTimeout(x, 150));
  assert.equal(count('round_result'), 2, 'round 3 waits for ack 2');
  r.stop();
  await r.done;
});

test('ack timeout releases the gate', async () => {
  const r = new MatchRunner(bots({ maxRounds: 2 }), { engine, timing: { botDelayMs: 0, ackTimeoutMs: 150 } });
  const msgs = collect(r);
  await r.start();
  assert.equal(msgs.filter((m) => m.event === 'round_result').length, 2);
});

test('metronome: resolves on the beat with whatever orders arrived (slow commander is stale)', async () => {
  const config = bots({ clock: 'metronome', maxRounds: 3, autoAck: true });
  const r = new MatchRunner(config, { engine, timing: { botDelayMs: 0, beatMs: 120 } });
  // make umb slower than a beat: its decision lands ~after 1.5 beats
  const slow = r.commanders.umb.decide;
  r.commanders.umb.decide = async (ctx) => { await new Promise((x) => setTimeout(x, 180)); return slow(ctx); };
  const msgs = collect(r);
  const t0 = performance.now();
  await r.start();
  const results = msgs.filter((m) => m.event === 'round_result');
  assert.equal(results.length, 3);
  assert.ok(performance.now() - t0 >= 3 * 120 - 20, 'one round per beat');
  assert.ok(msgs.filter((m) => m.event === 'round_begin').every((m) => m.data.clock === 'metronome'));
});

test('stop ends the match with match_end reason "stopped" and nothing after it', async () => {
  const r = new MatchRunner(bots({ maxRounds: 20 }), { engine, timing: { botDelayMs: 0, ackTimeoutMs: 60_000 } });
  const msgs = collect(r);
  r.start();
  await new Promise((x) => setTimeout(x, 100));
  r.stop();
  const end = await r.done;
  assert.equal(end.reason, 'stopped');
  assert.equal(msgs.at(-1).event, 'match_end');
  await new Promise((x) => setTimeout(x, 50));
  assert.equal(msgs.filter((m) => m.event === 'match_end').length, 1);
});

test('API commander: fake stream -> orders, cost, taunt, note; errors never throw', async () => {
  const config = normalizeConfig({ sides: { sol: { model: 'claude-haiku-5-5' }, umb: { model: 'bot-drill' } }, maxRounds: 2 }, { hasKey: true });
  const m = engine.createMatch(config);
  const events = [];
  const mk = (stream) => createCommander({ side: 'sol', config, arena: m.arena, engine, emit: (x) => events.push(x), client: { messages: { stream } } });
  const fakeStream = (blocks, stop = 'tool_use') => () => {
    const evs = [{ type: 'message_start', message: { usage: { input_tokens: 100, cache_creation_input_tokens: 50, cache_read_input_tokens: 0 } } }];
    blocks.forEach((b, i) => {
      evs.push({ type: 'content_block_start', index: i, content_block: { type: 'tool_use', name: b.name } });
      evs.push({ type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: b.json ?? JSON.stringify(b.input) } });
      evs.push({ type: 'content_block_stop', index: i });
    });
    evs.push({ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 30 } });
    return Object.assign((async function* () { yield* evs; })(), { finalMessage: async () => ({ stop_reason: stop, usage: { input_tokens: 100, output_tokens: 30, cache_creation_input_tokens: 50, cache_read_input_tokens: 0 } }) });
  };
  const ok = mk(fakeStream([
    { name: 'move', input: { unit: 'S1', to: 'F7' } }, { name: 'guard', input: { unit: 'S2' } }, { name: 'attack', input: { unit: 'S3', target: 'U1' } },
    { name: 'taunt', input: { text: 'Come get it.' } }, { name: 'remember', input: { note: 'hold centre' } },
    { name: 'move', json: '{"unit":"S1","to":"F' }, // cut off
  ], 'max_tokens'));
  const d = await ok.decide({ match: m, round: 1, signal: new AbortController().signal });
  assert.equal(d.orders.length, 3); assert.equal(d.taunt, 'Come get it.'); assert.equal(d.note, 'hold centre');
  assert.equal(d.toolRejects.length, 1);
  assert.ok(d.cost > 0); assert.equal(events.at(-1).phase, 'done'); assert.equal(events.at(-1).stopReason, 'max_tokens');

  events.length = 0;
  const refuse = await mk(fakeStream([{ name: 'guard', input: { unit: 'S1' } }], 'refusal')).decide({ match: m, round: 1, signal: new AbortController().signal });
  assert.deepEqual(refuse.orders, []); assert.ok(events.some((e) => e.phase === 'error'));

  const boom = await mk(() => { throw new Error('socket exploded'); }).decide({ match: m, round: 1, signal: new AbortController().signal });
  assert.equal(boom.ok, false); assert.deepEqual(boom.orders, []);
});
