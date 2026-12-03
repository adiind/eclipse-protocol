# Engine notes (server/engine/)

Spec is `docs/CONTRACT.md` sections 4 and 5. This file records what the code guarantees beyond that.
Tests: `node --test "server/engine/*.test.js"`. Balance: `node server/engine/sim.js [--fog]`.

## Exports
- `engine.js`: `createMatch(config)`, `resolveRound(match, {sol, umb})`, `publicState(match)`, `viewFor(match, side)`
  (re-exported from view.js), `describeEvent(match, ev)`, `applyUpkeep(m, c)` (internal, used by view.js).
- `bot.js`: `botOrders(match, side)` (reads only `viewFor`). `sim.js`: `playBotMatch(config)`, `runBalance({seeds, fog})`.
- `rules.js`: `K` (shared data + `balance.js`), `hitCalc`. `grid.js`: `mkGrid`, `bfs`, `los`.
- `balance.js`: overrides on top of `shared/data.js` (same shape as `CLASSES`, `ARMORS`, `RULES`, `ITEMS`).
- Extra fields beyond the contract (additive): `publicState.winKind`, unit `armor`/`overwatch`, `end.kind`,
  `ability.cooldown`, `upkeep.cooldowns`, `damage.style`, `objectDamage.source`, `buff.hits`.

## viewFor().map legend (15 rows of 15 chars, north row 1 first)
`.` floor `#` wall `^` high ground `~` pit `!` hazard cell | `H` shrine `P` core `X` barrel `B` barricade
`O` portal `R` relic | `T` neutral turret, `t` yours, `E` enemy | digits `1-4` your units (vanguard, marksman,
striker, mender) | letters `a-d` visible enemies (same order). Destroyed objects vanish; fog hides unseen enemies.

## Event ordering guarantees (per `resolveRound`)
1. `round`, then `upkeep` (always both, in that order, even when nothing regenerates).
2. `rejected` (validation) and `recon` events, then one block per living unit in initiative order. A block starts
   with `turn` (plus `rejected` for fall-backs), then `buff` (guard/bulwark expiry), `move`, then the action events.
3. End phase, in order: `hazard` (+ `damage`), turret `attack`/`damage`, `dominion` (every round when a relic exists),
   `ring` (+ `damage`), then `end` if the match finished. `end` is always the last event of the last round.
4. Every state change carries its result: `damage` (hp, shield), `heal` (hp), `upkeep.regen[].hp`, `upkeep.shields`,
   `move.path` end, `blink.to`, `push.to`, `teleport.to`, `death`, `objectDamage.hp`, `capture`, `objectState`.
   A test replays only these and reproduces `publicState` exactly, on all arenas, with and without fog.
5. Rounds are deterministic: no randomness at all. `seed` only decides round-1 priority (odd = Solari).
6. A finished match returns `[]` from `resolveRound`; `publicState().round` stays on the final round.

## Fixes made in this pass
- Line of sight depended on rounding direction, so mirrored squads saw different things (Umbra turrets missed shots
  Solari turrets made). Rounding ties now check both cells; a line is blocked only if all candidates are opaque.
- The bot picked objects by id, so Solari always took the lower-numbered core/shrine/turret. Now nearest first, then
  side-relative cell order. A mirrored match (sides and priority swapped) is now a perfect mirror image (tested).
- An ability on cooldown with no enemy target now becomes `guard` (contract) instead of the standing order.

## Balance (bot vs bot, 256 matches: 4 arenas x 2 priorities x 3/4-unit rosters x 16 armor pairings)
Solari win % by armor (rows Solari, columns Umbra):

| | bastion | aegis | phase | thorn | vs field |
|---|---|---|---|---|---|
| bastion | 50 | 44 | 50 | 38 | 46.9% |
| aegis | 50 | 50 | 50 | 56 | 53.9% |
| phase | 44 | 44 | 44 | 50 | 48.4% |
| thorn | 63 | 38 | 50 | 44 | 50.8% |

Solari 47.7% / Umbra 47.7% / draw 4.7% (equal by construction: decisive games split 50/50). Rounds: median 10, p10 8,
p90 13. Ends: elimination 88%, Dominion 7%, mutual KO 5%. With fog: aegis 59%, phase 41% (bots play fog badly;
LLM commanders will differ). Cells hold only 16 matches, so +-10 points per cell is noise; the field column is the signal.
Tuned only via `balance.js`: `armors.phase.glance = 0.66`.

## Proposed changes to shared/data.js (not applied; engine reads balance.js on top)
- `ARMORS.phase.glance` 0.4 -> 0.66 (and update its text to "reduced by a third"). At 0.4 Phase Weave won 78% of
  all matches; every unit's first hit each round is 60% off, which also makes Deadeye openers nearly useless.
- Maybe: `ARMORS.aegis.shield` 28 -> 24 if Aegis stays on top once real models play.

## Not done
- Fog balance not tuned (bots handle recon poorly); no 1-2 unit roster balance; the bot never uses portals.
