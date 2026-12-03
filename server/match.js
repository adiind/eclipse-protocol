// ECLIPSE PROTOCOL — the match runner.
//
// Owns one match from match_start to match_end: asks both commanders for orders, feeds them to the engine,
// and publishes everything as an ordered log of messages (contract section 6). The HTTP layer only forwards
// that log; the CLI and the tests subscribe to it directly.
//
// Two clocks:
//   sync       "Equal Turns": a round resolves when BOTH commanders have answered. `deadlineSec` is the longest
//              the server waits; whoever blows it gets no new orders (its units keep their standing orders).
//   metronome  a round resolves every `deadlineSec` seconds no matter what, with whatever orders have landed.
//              A slow commander's answer is applied in the round in which it lands (stale information).
//
// Pacing: after round_result N the commanders start on round N+1 at once (their thinking overlaps the client's
// playback), but round_result N+1 is held back until the client acks round N or `ackTimeoutMs` (45 s) pass.
// In metronome mode the beat is the clock; the only extra wait is `playbackHintMs` of the previous round.

import { randomUUID } from 'node:crypto';
import { SIDE_IDS, otherSide } from '../shared/data.js';
import { createCommander } from './commander.js';

/** Load the rules engine. */
export async function loadEngine() {
  const [e, b] = await Promise.all([import('./engine/engine.js'), import('./engine/bot.js')]);
  return {
    createMatch: e.createMatch, resolveRound: e.resolveRound, publicState: e.publicState,
    viewFor: e.viewFor, describeEvent: e.describeEvent, botOrders: b.botOrders,
  };
}

export const DEFAULT_TIMING = {
  ackTimeoutMs: 45_000,      // longest wait for the client's ack of the previous round
  botDelayMs: 400,           // artificial bot "thinking" time
  beatMs: null,              // metronome beat override (tests); default config.deadlineSec * 1000
  deadlineMs: null,          // sync deadline override (tests); default config.deadlineSec * 1000
  metronomeCapMs: 120_000,   // a metronome call still running after this is abandoned
};

const now = () => performance.now();

/** How long the client will roughly need to play a round's events (ms). A hint, not a promise. */
export function playbackHint(events) {
  let ms = 600;
  for (const ev of events) {
    switch (ev.t) {
      case 'move': ms += 240 * Math.max(1, (ev.path?.length ?? 2) - 1); break;
      case 'attack': ms += 650; break;
      case 'ability': ms += 500; break;
      case 'blink': case 'teleport': ms += 450; break;
      case 'explode': ms += 800; break;
      case 'death': ms += 900; break;
      case 'hazard': ms += 900; break;
      case 'ring': ms += 800; break;
      case 'heal': case 'interact': case 'capture': ms += 400; break;
      case 'dominion': ms += 500; break;
      case 'say': ms += 1200; break;
      case 'end': ms += 1500; break;
      case 'turn': ms += 150; break;
      default:
    }
  }
  return Math.max(1500, Math.min(20_000, Math.round(ms)));
}

export class MatchRunner {
  /**
   * @param {object} config  validated match config (see normalizeConfig in server/config.js)
   * @param {object} deps
   * @param {object} deps.engine            { createMatch, resolveRound, publicState, viewFor, describeEvent, botOrders }
   * @param {object} [deps.client]          Anthropic client override (tests)
   * @param {object} [deps.timing]          overrides for DEFAULT_TIMING
   * @param {boolean} [deps.exposeBriefing] put briefing text on think/start (CLI --verbose)
   * @param {string} [deps.id]
   */
  constructor(config, deps) {
    this.id = deps.id || randomUUID().slice(0, 8);
    this.engine = deps.engine;
    this.timing = { ...DEFAULT_TIMING, ...(deps.timing || {}) };
    this.match = this.engine.createMatch(config);
    this.config = this.match.config || config;
    this.arena = this.match.arena;
    /** @type {{seq:number, event:string, data:object}[]} every message ever sent, in order */
    this.log = [];
    this.listeners = new Set();
    this.finished = false;
    this.stopped = false;
    this.startedAt = Date.now();
    this.finishedAt = null;
    this.acked = 0;                         // highest round the client has finished playing
    this.sent = new Map();                  // round -> { at, hint } of its round_result
    this.wake = new Set();                  // resolvers of whatever the loop is currently waiting on
    this.abort = new AbortController();     // aborted when the match stops or ends
    this.notes = { sol: '', umb: '' };
    this.taunts = { sol: null, umb: null }; // { text, round } of each side's latest taunt
    this.toolRejects = { sol: [], umb: [] };
    this.engineRejects = { sol: 0, umb: 0 };
    this.commanders = {};
    for (const side of SIDE_IDS) {
      this.commanders[side] = createCommander({
        side, config: this.config, arena: this.arena, engine: this.engine, client: deps.client,
        botDelayMs: this.timing.botDelayMs, exposeBriefing: !!deps.exposeBriefing,
        emit: (msg) => this.emit('think', msg),
      });
    }
    this.done = null;
  }

  // ------------------------------------------------------------------ pub/sub
  emit(event, payload) {
    if (this.finished) return;                         // nothing is ever published after match_end
    const seq = this.log.length + 1;
    const entry = { seq, event, data: { seq, ...payload } };
    this.log.push(entry);
    for (const fn of this.listeners) { try { fn(entry); } catch { /* a broken listener must not hurt the match */ } }
  }

  /**
   * Replays every message with seq > afterSeq, then streams live ones.
   * @param {(entry:{seq:number,event:string,data:object})=>void} fn
   * @returns {()=>void} unsubscribe
   */
  subscribe(fn, afterSeq = 0) {
    for (const entry of this.log) if (entry.seq > afterSeq) fn(entry);
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Client says "finished playing round N". */
  ack(round) {
    const n = Number(round);
    if (!Number.isFinite(n)) return;
    if (n > this.acked) this.acked = n;
    this.#wakeAll();
  }

  stop() {
    if (this.finished || this.stopped) return;
    this.stopped = true;
    this.abort.abort('stopped');
    this.#wakeAll();
  }

  start() {
    if (!this.done) this.done = this.#run();
    return this.done;
  }

  // ------------------------------------------------------------------ waiting helpers
  #wakeAll() { for (const r of [...this.wake]) r(); }

  /** Resolves after `ms`, or earlier when something calls #wakeAll (ack / stop). */
  #wait(ms) {
    return new Promise((resolve) => {
      const finish = () => { clearTimeout(t); this.wake.delete(finish); resolve(); };
      const t = setTimeout(finish, Math.max(0, ms));
      this.wake.add(finish);
    });
  }

  /** Sync pacing: hold until the client acked `round` or ackTimeoutMs passed since its round_result. */
  async #ackGate(round) {
    const sent = this.sent.get(round);
    if (!sent || this.config.autoAck) return;
    while (!this.stopped && this.acked < round) {
      const left = sent.at + this.timing.ackTimeoutMs - now();
      if (left <= 0) break;
      await this.#wait(left);
    }
  }

  /** Metronome pacing: hold until the previous round had `playbackHintMs` to play (an ack ends the wait early). */
  async #playbackGate(round) {
    const sent = this.sent.get(round);
    if (!sent || this.config.autoAck) return;
    while (!this.stopped && this.acked < round) {
      const left = sent.at + sent.hint - now();
      if (left <= 0) break;
      await this.#wait(left);
    }
  }

  // ------------------------------------------------------------------ the match
  #decideCtx(side, round, signal) {
    const said = this.taunts[otherSide(side)];
    return {
      match: this.match, round, signal,
      note: this.notes[side],
      enemyTaunt: said && said.round >= round - 1 ? said.text : '',
      toolRejects: this.toolRejects[side],
    };
  }

  /** Abort signal that fires on match stop/end, or with reason 'deadline' after `ms`. */
  #deadlineSignal(ms) {
    const ac = new AbortController();
    const onStop = () => ac.abort(this.abort.signal.reason || 'stopped');
    if (this.abort.signal.aborted) onStop(); else this.abort.signal.addEventListener('abort', onStop, { once: true });
    const timer = setTimeout(() => ac.abort('deadline'), ms);
    const clear = () => { clearTimeout(timer); this.abort.signal.removeEventListener('abort', onStop); };
    return { signal: ac.signal, clear };
  }

  #resolve(round, decisions) {
    const orders = { sol: [], umb: [] };
    const says = [];
    for (const side of SIDE_IDS) {
      const d = decisions[side];
      if (!d) continue;
      orders[side] = d.orders || [];
      this.toolRejects[side] = d.toolRejects || [];
      if (d.note != null && this.config.memory) this.notes[side] = d.note;
      if (d.taunt && this.config.comms) {
        this.taunts[side] = { text: d.taunt, round };
        says.push({ t: 'say', side, text: d.taunt });
      }
    }
    const produced = this.engine.resolveRound(this.match, orders) || [];
    for (const ev of produced) if (ev.t === 'rejected' && this.engineRejects[ev.side] !== undefined) this.engineRejects[ev.side] += 1;
    const events = [...says, ...produced];                 // taunts go first: the audience reads them as the round plays
    const state = this.engine.publicState(this.match);
    const playbackHintMs = playbackHint(events);
    this.emit('round_result', { round, events, state, playbackHintMs });
    this.sent.set(round, { at: now(), hint: playbackHintMs });
    return state;
  }

  async #runSync() {
    const deadlineMs = this.timing.deadlineMs ?? this.config.deadlineSec * 1000;
    let guard = 0;
    for (;;) {
      const state = this.engine.publicState(this.match);
      if (state.over || this.stopped || guard++ > this.config.maxRounds + 5) return state;
      const round = state.round;
      this.emit('round_begin', { round, state, clock: 'sync', deadlineMs });
      const { signal, clear } = this.#deadlineSignal(deadlineMs);
      const [sol, umb] = await Promise.all(SIDE_IDS.map((side) => this.commanders[side].decide(this.#decideCtx(side, round, signal))));
      clear();
      if (this.stopped) return this.engine.publicState(this.match);
      await this.#ackGate(round - 1);
      if (this.stopped) return this.engine.publicState(this.match);
      this.#resolve(round, { sol, umb });
    }
  }

  async #runMetronome() {
    const beat = this.timing.beatMs ?? this.config.deadlineSec * 1000;
    const cap = Math.max(this.timing.metronomeCapMs, beat * 3);
    const inflight = { sol: null, umb: null };
    const inbox = { sol: null, umb: null };            // latest landed answer that has not been applied yet
    let guard = 0;
    for (;;) {
      const state = this.engine.publicState(this.match);
      if (state.over || this.stopped || guard++ > this.config.maxRounds + 5) return state;
      const round = state.round;
      this.emit('round_begin', { round, state, clock: 'metronome', deadlineMs: beat });
      const beatEnds = now() + beat;
      for (const side of SIDE_IDS) {
        if (inflight[side]) continue;                   // still thinking about an older round: it will land late
        const { signal, clear } = this.#deadlineSignal(cap);
        inflight[side] = this.commanders[side].decide(this.#decideCtx(side, round, signal)).then((d) => {
          clear();
          inflight[side] = null;
          if (!this.finished && !this.stopped) inbox[side] = d;
        });
      }
      while (!this.stopped && now() < beatEnds) await this.#wait(beatEnds - now());
      await this.#playbackGate(round - 1);
      if (this.stopped) return this.engine.publicState(this.match);
      const decisions = { sol: inbox.sol, umb: inbox.umb };
      inbox.sol = null; inbox.umb = null;
      this.#resolve(round, decisions);
    }
  }

  stats(state) {
    const out = {};
    for (const side of SIDE_IDS) {
      const c = this.commanders[side];
      const t = c.totals;
      const score = state?.score?.[side] || {};
      out[side] = {
        model: c.model, label: c.label, effort: c.effort,
        calls: t.calls, avgMs: t.calls ? Math.round(t.ms / t.calls) : 0,
        tokensIn: t.input, tokensOut: t.output, cacheRead: t.cacheRead, cacheWrite: t.cacheWrite,
        cost: Math.round(t.cost * 1e6) / 1e6,
        ordersIssued: t.ordersIssued, ordersRejected: this.engineRejects[side] + t.toolRejects, unitsUnordered: t.unitsUnordered,
        damage: score.damage ?? 0, kills: score.kills ?? 0, healing: score.healing ?? 0, dominion: score.dominion ?? 0,
        timeouts: t.timeouts, errors: t.errors, refusals: t.refusals,
      };
    }
    return out;
  }

  async #run() {
    let state = this.engine.publicState(this.match);
    const commanders = {};
    for (const side of SIDE_IDS) {
      const c = this.commanders[side];
      commanders[side] = { model: c.model, label: c.label, kind: c.kind, effort: c.effort, armor: c.armor };
    }
    this.emit('match_start', {
      matchId: this.id, config: this.config, arena: this.arena, state, commanders,
      tools: this.commanders.sol.toolbelt.summaries,
    });
    let failure = null;
    try {
      state = this.config.clock === 'metronome' ? await this.#runMetronome() : await this.#runSync();
    } catch (err) {
      failure = `server error: ${String(err?.message || err).slice(0, 200)}`;
      try { state = this.engine.publicState(this.match); } catch { /* keep the last good state */ }
    }
    const stopped = this.stopped && !state.over;
    this.emit('match_end', {
      winner: failure || stopped ? null : state.winner ?? null,
      reason: failure || (stopped ? 'stopped' : state.winReason ?? null),
      state, stats: this.stats(state),
    });
    this.finished = true;
    this.finishedAt = Date.now();
    this.abort.abort('ended');                          // drops any call still in flight (metronome)
    this.#wakeAll();
    return this.log.at(-1).data;
  }
}

/** Convenience: build and start a runner. */
export function startMatch(config, deps) {
  const runner = new MatchRunner(config, deps);
  runner.start();
  return runner;
}
