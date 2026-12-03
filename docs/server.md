# Server (COMMANDER owner)

## Run
- `npm start` -> http://127.0.0.1:4599/ (127.0.0.1 only, `PORT` overrides). Loads `~/.config/secrets/anthropic.env` if present; no key = bots only.
- Watch a match in the terminal: `set -a; . ~/.config/secrets/anthropic.env; set +a; node server/cli.js --sol claude-haiku-5-5 --umb bot-drill --rounds 6 [--verbose]`
  (also `--sol-effort/--umb-effort`, `--sol-armor/--umb-armor`, `--arena`, `--clock`, `--deadline`, `--fog`, `--no-memory`, `--no-comms`; `--verbose` prints the system prompt and every briefing).
- Tests: `node --test "server/*.test.js"` (15 tests; no network, no key needed). Note: `node --test server/` runs nothing on Node 24, use the glob.

## Files
`config.js` validate/clamp config (400 with readable text) | `tools.js` the 5-8 tools + `parse()` tool_use -> Order | `brief.js` system prompt + per-round message | `commander.js` one stateless streaming call per decision (or bot) | `match.js` MatchRunner (clocks, acks, log) | `index.js` HTTP+SSE | `cli.js`.
`match.js` `loadEngine()` imports `server/engine/engine.js` + `bot.js` (the stand-in engine has been removed).

## Endpoints (contract section 6)
- `GET /api/meta` -> `{hasKey, models:[...+available], defaults, tools}`
- `POST /api/match {config}` -> `{matchId}`. 400 `{error}` for unknown arena/model/armor/class or an API model with no key ("... needs an Anthropic API key, and the server has none ...").
  Extra config key: `autoAck:true` (headless, never wait for acks).
- `GET /api/match/:id/events` SSE, replays everything then live. `?close=1` ends after match_end (curl). Reconnect with `Last-Event-ID` / `?after=N`.
- `POST /api/match/:id/ack {round}`, `POST /api/match/:id/stop`. Finished matches stay replayable 10 min; max 6 live matches.
- Requests with a foreign Origin/Host get 403 (a web page elsewhere cannot start paid matches).

## Real messages (from a run)
```
event: think  data: {"seq":5,"side":"sol","round":1,"phase":"order","tool":"attack","input":{"unit":"S1","target":"U1"},"order":{"unit":"S1","type":"attack","target":"U1"},"summary":"S1 Dawn: attack U1"}
event: think  data: {"side":"sol","round":2,"phase":"done","ms":6269,"firstMs":631,"usage":{"input":1474,"output":941,"cacheRead":6305,"cacheWrite":0},"cost":0.0007,"totals":{...},"stopReason":"tool_use","orders":3,"missing":[],"thinking":true}
event: think  data: {"side":"umb","round":3,"phase":"error","message":"Rate limited by the API (429): no new orders this round.","kind":"api"}
```
Extra fields beyond the contract: `think.start` has `model` (and `briefing`/`system` only with `exposeBriefing`); `done` has `firstMs`, `orders`, `missing` (unit ids left without an order), `warning`; `order` for taunt/remember has `order:null` and summary `taunt: "..."` / `note saved (N chars)`. Taunts additionally arrive as `{t:'say', side, text}` at the start of that round's `round_result.events`. `match_end.stats.*` also has `cacheRead`, `cacheWrite`, `unitsOrdered`-style `unitsUnordered`, `errors`, `refusals`, `label`, `effort`.

## Request shape (verified against the live API on all four models)
Tools + system (cached, `cache_control: ephemeral`) + one user message; `thinking: {type:'adaptive', display:'summarized'}`; `output_config.effort`; `tool_choice: auto`; max_tokens 8000; tools `strict:true` + `eager_input_streaming:true` (accepted together); inputs validated by `parse()`. No `fallbacks` on purpose. A 400 with thinking sent triggers one retry without it, remembered for the match (never triggered on the four models).
A decision returns N parallel tool calls (one per living unit) + optional taunt/remember; nothing is ever sent back.

## Measured (round 1, 3v3, effort low, stand-in engine; real engine briefing size may differ)
| model | wall time | first token | out tokens | cost of the call (cold cache) |
|---|---|---|---|---|
| Haiku 5.5 | 5-11 s | 1.7-3.4 s | 0.5-1.6k | $0.0017 (warm rounds ~$0.0007) |
| Sonnet 5.5 | 7.2 s | 5.6 s | 255 | $0.020 |
| Opus 5.5 | 7.8 s | 1.7 s | 632 | $0.048 |
| Fable 5.2 | 11.6 s | 1.9 s | 937 | $0.108 |
Prompt prefix (tools + system) ~5.9k tokens, per-round message ~1.4-1.6k. Cache reads work from round 2 (6.3k read). Haiku vs Haiku, 5 rounds, both sides: $0.0086 total, 0 rejected orders, 0 unordered units.
Warm-cache rounds are much cheaper than the first; the cache lives 5 minutes, so a match with slow rounds can pay the write again.

## Known limits
- The real engine (`server/engine/*`) was not on disk when this was written: all runs above used the stand-in. Re-run `node server/cli.js ... --rounds 5` against the real engine and read the rejected-order count.
- Models rarely use `remember` unless nudged; the prompt nudges them, Haiku does use it now.
- Metronome: a slow answer is applied to the round in which it lands (stale); one call per side in flight at a time; a call older than max(120 s, 3 beats) is abandoned.
- If a stream breaks mid-answer, orders already complete and valid are kept; cut-off tool inputs are dropped.
- Cost = MODELS price table; cache write 1.25x input. Thinking tokens are billed as output.
- `fallbacks` is deliberately never sent: a refusal means no orders and the HUD says so.
