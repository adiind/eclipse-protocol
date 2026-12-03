// ECLIPSE PROTOCOL — commanders. One decision = one stateless call.
//
//   createCommander({ side, config, arena, engine, emit, ... }).decide(ctx) -> Decision
//
// An API commander makes exactly one streaming Messages API request per decision: fixed tools + fixed system
// prompt (cached), one user message with this round's briefing, no conversation history. The model answers
// with parallel tool calls; nothing is ever sent back to it. A bot commander asks the engine's scripted bot.
// Both kinds emit the same `think` messages (contract section 6) through `emit`.
//
// decide() never throws: an API error, a refusal or a blown deadline just means "no new orders this round".

import Anthropic from '@anthropic-ai/sdk';
import { MODELS, EFFORTS } from '../shared/data.js';
import { buildToolbelt, describeOrder, orderToCall } from './tools.js';
import { buildSystemPrompt, buildRoundMessage } from './brief.js';

/** Thinking tokens count toward max_tokens; a 4v4 answer is ~600 output tokens plus the reasoning. */
export const MAX_TOKENS = 8000;
const REQUEST_TIMEOUT_MS = 180_000;
const CACHE_WRITE_MULTIPLIER = 1.25;         // 5-minute cache write = 1.25x the input price
const DELTA_FLUSH_MS = 60;                   // thinking / text deltas are batched this long before they are emitted

export const modelInfo = (id) => MODELS.find((m) => m.id === id) || null;

/**
 * USD cost of one call.
 * @param {string} modelId
 * @param {{input:number, output:number, cacheRead:number, cacheWrite:number}} usage  token counts
 */
export function costOf(modelId, usage) {
  const p = modelInfo(modelId)?.price;
  if (!p) return 0;
  const usd = (usage.input * p.in
    + usage.cacheWrite * p.in * CACHE_WRITE_MULTIPLIER
    + usage.cacheRead * p.cacheRead
    + usage.output * p.out) / 1e6;
  return Math.round(usd * 1e6) / 1e6;
}

let sharedClient = null;
/** One SDK client per process. `new Anthropic()` reads ANTHROPIC_API_KEY from the environment. */
export function getClient() {
  if (!sharedClient) sharedClient = new Anthropic();
  return sharedClient;
}

export const emptyTotals = () => ({
  calls: 0, ms: 0, input: 0, output: 0, cost: 0, cacheRead: 0, cacheWrite: 0,
  ordersIssued: 0, toolRejects: 0, errors: 0, timeouts: 0, refusals: 0, unitsUnordered: 0,
});

const sleep = (ms, signal) => new Promise((resolve) => {
  if (ms <= 0 || signal?.aborted) return resolve();
  const t = setTimeout(done, ms);
  function done() { clearTimeout(t); signal?.removeEventListener('abort', done); resolve(); }
  signal?.addEventListener('abort', done, { once: true });
});

const scrub = (s) => String(s ?? '').replace(/sk-ant-[A-Za-z0-9_-]+/g, '[key removed]').slice(0, 400);

/** Later orders for the same unit replace earlier ones; only one recon counts. Order of first appearance is kept. */
export function dedupeOrders(orders) {
  const byKey = new Map();
  for (const o of orders) byKey.set(o.type === 'recon' ? 'recon' : o.unit, o);
  return [...byKey.values()];
}

/**
 * @typedef {object} Decision
 * @property {'sol'|'umb'} side
 * @property {number} round          round whose briefing was answered
 * @property {object[]} orders       contract Orders, at most one per unit (+ at most one recon)
 * @property {string|null} taunt
 * @property {string|null} note      new private note, or null if it was not rewritten
 * @property {{unit:string|null, reason:string}[]} toolRejects  tool calls that could not become an order
 * @property {boolean} ok            false on API error / refusal / timeout
 * @property {string|null} error
 * @property {boolean} timedOut
 * @property {number} ms
 */

/**
 * @param {object} o
 * @param {'sol'|'umb'} o.side
 * @param {object} o.config   validated match config
 * @param {object} o.arena    buildArena() output
 * @param {object} o.engine   { viewFor, botOrders }
 * @param {(msg:object)=>void} o.emit   receives think payloads without `seq` ({ side, round, phase, ... })
 * @param {object} [o.client]           Anthropic client (tests inject a fake)
 * @param {number} [o.botDelayMs]       artificial bot "thinking" time, default 400
 * @param {boolean} [o.exposeBriefing]  put the briefing text on the `start` message (CLI --verbose)
 */
export function createCommander({ side, config, arena, engine, emit, client, botDelayMs = 400, exposeBriefing = false }) {
  const cfg = config.sides[side];
  const info = modelInfo(cfg.model);
  if (!info) throw new Error(`unknown model ${cfg.model}`);
  const effort = EFFORTS.includes(cfg.effort) ? cfg.effort : 'low';
  const toolbelt = buildToolbelt(config, side, arena);
  const totals = emptyTotals();
  const base = { side, model: info.id, label: info.label, kind: info.kind, effort, armor: cfg.armor, totals, toolbelt };

  const publicTotals = () => ({ calls: totals.calls, ms: totals.ms, input: totals.input, output: totals.output, cost: Math.round(totals.cost * 1e6) / 1e6 });

  // ------------------------------------------------------------------ scripted bot
  async function decideBot(ctx) {
    const { round, signal } = ctx;
    const started = performance.now();
    let orders = [];
    let error = null;
    try {
      orders = dedupeOrders(engine.botOrders(ctx.match, side) || []);     // the one snapshot: taken right now
    } catch (err) {
      error = `bot failed: ${scrub(err?.message)}`;
    }
    emit({ side, round, phase: 'start', model: info.id });
    await sleep(botDelayMs * 0.4, signal);
    const step = orders.length ? (botDelayMs * 0.6) / orders.length : 0;
    for (const order of orders) {
      if (signal?.aborted) break;
      const call = orderToCall(order);
      emit({ side, round, phase: 'order', tool: call.tool, input: call.input, order, summary: describeOrder(order, toolbelt.names) });
      await sleep(step, signal);
    }
    const ms = Math.round(performance.now() - started);
    const silent = signal?.aborted && signal.reason !== 'deadline';
    totals.calls += 1; totals.ms += ms; totals.ordersIssued += orders.length;
    if (error) { totals.errors += 1; if (!silent) emit({ side, round, phase: 'error', message: error }); }
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    if (!silent) emit({ side, round, phase: 'done', ms, usage, cost: 0, totals: publicTotals(), stopReason: 'bot', orders: orders.length, missing: [] });
    return { side, round, orders, taunt: null, note: null, toolRejects: [], ok: !error, error, timedOut: false, ms, usage, cost: 0, stopReason: 'bot' };
  }

  // ------------------------------------------------------------------ Claude via the Messages API
  const system = info.kind === 'api' ? buildSystemPrompt(config, side, arena) : '';
  let sendThinking = true;          // flipped off for the rest of the match if the model rejects the thinking field

  function buildParams(userText) {
    const params = {
      model: info.id,
      max_tokens: MAX_TOKENS,
      output_config: { effort },
      // tools + system are identical for every call of this side in this match -> one cached prefix.
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      tools: toolbelt.tools,
      tool_choice: { type: 'auto' },                 // forced tool choice is a 400 on these models: steer in the prompt
      messages: [{ role: 'user', content: userText }],
      // Deliberately NO `fallbacks` parameter: this is a model-vs-model arena, so another model must never answer under a fighter's name.
    };
    // Adaptive thinking with a readable summary so the audience can watch the reasoning. Never `disabled`, never `budget_tokens`.
    if (sendThinking) params.thinking = { type: 'adaptive', display: 'summarized' };
    return params;
  }

  async function decideApi(ctx) {
    const { round, signal } = ctx;
    const api = client || getClient();
    const started = performance.now();
    const view = engine.viewFor(ctx.match, side);                         // the one snapshot: taken right now
    const alive = (view.own || []).filter((u) => u.alive !== false && u.hp > 0).map((u) => u.id);
    const userText = buildRoundMessage(view, {
      note: ctx.note, enemyTaunt: ctx.enemyTaunt, toolRejects: ctx.toolRejects,
      memory: !!config.memory, comms: !!config.comms, fog: !!config.fog,
    });

    // batched delta emitter (keeps the SSE log small and the order of messages intact)
    let pending = null; let flushTimer = null;
    const flush = () => {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      if (pending) { const p = pending; pending = null; emit({ side, round, phase: p.phase, text: p.text }); }
    };
    const delta = (phase, text) => {
      if (!text) return;
      if (pending && pending.phase !== phase) flush();
      if (!pending) pending = { phase, text: '' };
      pending.text += text;
      if (!flushTimer) flushTimer = setTimeout(flush, DELTA_FLUSH_MS);
    };
    const send = (msg) => { flush(); emit({ side, round, ...msg }); };

    send(exposeBriefing ? { phase: 'start', model: info.id, briefing: userText, system: totals.calls === 0 ? system : undefined } : { phase: 'start', model: info.id });

    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const calls = [];                 // parsed tool calls in arrival order
    let stopReason = null;
    let stopDetails = null;
    let firstMs = null;
    let error = null;
    let kind = null;                  // 'timeout' | 'stopped' | 'refusal' | 'api' | 'stream'

    const readUsage = (u) => {
      if (!u) return;
      if (typeof u.input_tokens === 'number') usage.input = u.input_tokens;
      if (typeof u.output_tokens === 'number') usage.output = u.output_tokens;
      if (typeof u.cache_read_input_tokens === 'number') usage.cacheRead = u.cache_read_input_tokens;
      if (typeof u.cache_creation_input_tokens === 'number') usage.cacheWrite = u.cache_creation_input_tokens;
    };

    async function runOnce() {
      const blocks = new Map();       // content block index -> { name, json }
      const stream = api.messages.stream(buildParams(userText), { signal, timeout: REQUEST_TIMEOUT_MS });
      for await (const event of stream) {
        if (firstMs === null && event.type === 'content_block_start') firstMs = Math.round(performance.now() - started);
        switch (event.type) {
          case 'message_start':
            readUsage(event.message?.usage);
            break;
          case 'content_block_start':
            if (event.content_block.type === 'tool_use') blocks.set(event.index, { name: event.content_block.name, json: '' });
            break;
          case 'content_block_delta':
            if (event.delta.type === 'thinking_delta') delta('thought', event.delta.thinking);
            else if (event.delta.type === 'text_delta') delta('text', event.delta.text);
            else if (event.delta.type === 'input_json_delta') { const b = blocks.get(event.index); if (b) b.json += event.delta.partial_json; }
            break;
          case 'content_block_stop': {
            const b = blocks.get(event.index);
            if (!b) break;
            blocks.delete(event.index);
            // Eager input streaming: the API did not validate this input. Parse the raw text strictly (a tolerant
            // parser would turn a cut-off input into a valid-looking shorter one), then validate every field.
            let parsed;
            try {
              const input = JSON.parse(b.json === '' ? '{}' : b.json);
              parsed = toolbelt.parse({ name: b.name, input }, { alive });
            } catch {
              parsed = { kind: 'rejected', unit: null, reason: `the ${b.name} call was cut off or was not valid JSON`, summary: `${b.name}: REJECTED, input was cut off or not valid JSON`, tool: b.name, input: null };
            }
            calls.push(parsed);
            const input = parsed.kind === 'rejected' ? parsed.input : safeJson(b.json);
            send({ phase: 'order', tool: b.name, input, order: parsed.kind === 'order' ? parsed.order : null, summary: parsed.summary });
            break;
          }
          case 'message_delta':
            if (event.delta?.stop_reason) stopReason = event.delta.stop_reason;
            readUsage(event.usage);
            break;
          default:
        }
      }
      const message = await stream.finalMessage();
      stopReason = message.stop_reason;                 // check stop_reason before trusting any content
      stopDetails = message.stop_details ?? null;
      readUsage(message.usage);
    }

    try {
      try {
        await runOnce();
      } catch (err) {
        // Some models may not take the thinking field: retry once without it and remember that for the match.
        if (err instanceof Anthropic.BadRequestError && sendThinking && !signal?.aborted) {
          sendThinking = false;
          calls.length = 0;
          try {
            await runOnce();
          } catch (err2) {
            sendThinking = true;                         // the thinking field was not the problem
            throw err2;
          }
        } else {
          throw err;
        }
      }
    } catch (err) {
      if (signal?.aborted || err instanceof Anthropic.APIUserAbortError) {
        kind = signal?.reason === 'deadline' ? 'timeout' : 'stopped';
        error = kind === 'timeout' ? `${info.label} ran out of time (${Math.round((performance.now() - started) / 1000)} s): its units keep their standing orders.` : 'Stopped.';
      } else if (err instanceof Anthropic.RateLimitError) {
        kind = 'api'; error = 'Rate limited by the API (429): no new orders this round.';
      } else if (err instanceof Anthropic.AuthenticationError) {
        kind = 'api'; error = 'The API key was rejected (401). Check ANTHROPIC_API_KEY.';
      } else if (err instanceof Anthropic.BadRequestError) {
        kind = 'api'; error = `The API rejected the request (400): ${scrub(err.message)}`;
      } else if (err instanceof Anthropic.NotFoundError) {
        kind = 'api'; error = `${info.id} is not available to this API key (404).`;
      } else if (err instanceof Anthropic.APIConnectionError) {
        kind = 'api'; error = 'Could not reach the API (network problem or timeout).';
      } else if (err instanceof Anthropic.APIError) {
        kind = 'api'; error = `API error ${err.status ?? ''}: ${scrub(err.message)}`.trim();
      } else {
        // Not an API error: the stream broke or a tool input was unparseable. Orders that already validated are kept.
        kind = 'stream'; error = `The answer stream broke (${scrub(err?.message)}): keeping the ${calls.filter((c) => c.kind === 'order').length} orders that arrived intact.`;
      }
    }

    if (!error && stopReason === 'refusal') {
      kind = 'refusal';
      error = `${info.label} declined to answer this round${stopDetails?.category ? ` (${stopDetails.category})` : ''}: its units keep their standing orders.`;
    }

    // What survives: nothing on API error / refusal / timeout. On max_tokens (and broken streams) only calls whose
    // JSON closed properly and validated are in `calls`, so truncated inputs are already gone.
    const keep = !error || kind === 'stream';
    const orders = keep ? dedupeOrders(calls.filter((c) => c.kind === 'order').map((c) => c.order)) : [];
    const toolRejects = keep ? calls.filter((c) => c.kind === 'rejected').map((c) => ({ unit: c.unit, reason: c.reason })) : [];
    const taunt = keep ? (calls.filter((c) => c.kind === 'taunt').at(-1)?.text ?? null) : null;
    const note = keep ? (calls.filter((c) => c.kind === 'note').at(-1)?.text ?? null) : null;
    const ordered = new Set(orders.map((o) => o.unit));
    const missing = keep ? alive.filter((id) => !ordered.has(id)) : alive;

    const ms = Math.round(performance.now() - started);
    const cost = costOf(info.id, usage);
    totals.calls += 1; totals.ms += ms; totals.cost += cost;
    totals.input += usage.input + usage.cacheRead + usage.cacheWrite;
    totals.output += usage.output; totals.cacheRead += usage.cacheRead; totals.cacheWrite += usage.cacheWrite;
    totals.ordersIssued += orders.filter((o) => o.unit).length;
    totals.toolRejects += toolRejects.length;
    totals.unitsUnordered += missing.length;
    if (kind === 'timeout') totals.timeouts += 1;
    else if (kind === 'refusal') totals.refusals += 1;
    else if (error && kind !== 'stopped') totals.errors += 1;

    if (kind !== 'stopped') {
      if (error) send({ phase: 'error', message: error, kind });
      send({
        phase: 'done', ms, firstMs, usage, cost, totals: publicTotals(), stopReason: stopReason ?? (kind || 'unknown'),
        orders: orders.filter((o) => o.unit).length, missing, thinking: sendThinking,
        ...(stopReason === 'max_tokens' ? { warning: 'The answer hit the token limit; only complete orders were kept.' } : {}),
      });
    } else {
      flush();
    }
    return { side, round, orders, taunt, note, toolRejects, ok: !error, error, timedOut: kind === 'timeout', ms, firstMs, usage, cost, stopReason, missing };
  }

  return { ...base, system, decide: (ctx) => (info.kind === 'bot' ? decideBot(ctx) : decideApi(ctx)) };
}

function safeJson(text) {
  try { return JSON.parse(text === '' ? '{}' : text); } catch { return null; }
}
