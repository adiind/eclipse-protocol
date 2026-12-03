# ECLIPSE PROTOCOL — build contract

Read this whole file before writing code. It is the agreement between seven owner agents who are
building at the same time and cannot talk to each other. If the contract says a name, a shape or a
path, use it exactly. You may ADD fields/functions; never rename or remove one that is listed here.

## 1. What we are building

A browser game the user WATCHES. Two Claude models (Fable 5.2, Opus 5.5, Sonnet 5.5, Haiku 5.5, or a
free scripted bot) each command a squad in a 3D arena. The models play only through tool calls, and
every tool is a game mechanic (move, attack, ability, interact, guard, recon, taunt, remember).
The user picks: the model + thinking effort + armor for each side, the arena, which objects are left
in the arena, the squad, the clock, fog of war, memory, comms. Then presses Start and watches.

Two sides: **Solari** (id `sol`, warm sun-forged gold, spawns west) and **Umbra** (id `umb`, cold
void-tech cyan/violet, spawns east).

### Why it is a fair fight (these are product promises, keep them true)
1. Same eyes: both commanders get the same briefing format, with ranges / line of sight / reach already worked out.
2. Same hands: identical tool list; one order per unit per round.
3. Same clock: "Equal Turns" (speed irrelevant) or "Metronome" (speed matters, same beat for both).
4. No dice: combat is 100% deterministic. No hit chance, no crits, no random damage.
5. Mirror map: every arena is 180-degree rotationally symmetric; first-move priority alternates each round.
6. Clean slate: every model call is stateless. The only memory is a note the model writes itself.
7. Honest names: no fallback models. If a model refuses or errors, its units keep their previous orders and the HUD says so.

## 2. Art direction — "detailed voxel diorama" (the user must approve the look)

> **SPEED UPDATE (overrides anything below it conflicts with).** The user now says: "be faster, make it
> cartoonish if that makes it faster". So: SHIP FAST. A clean, bright, chunky CARTOON look is the target —
> bold flat colours, simple blocky/low-poly shapes, big readable silhouettes, a few glowing accents, soft
> shadows and bloom. Plain boxes, cylinders and cones are fine. Skip fine voxel detail, per-voxel noise,
> baked AO, pixel textures and elaborate rim scenery unless you already have them working. Working and
> charming beats detailed and late. Still required: side colours, readable grid, every interface in section 7.

The user asked for: a style like Minecraft, but detailed enough to look genuinely good. So:
an ORIGINAL high-detail voxel look. Do not copy any existing game's textures, characters, blocks,
UI or logo. Think premium voxel-art diorama with modern lighting.

- Everything in the 3D scene is made of cubes/boxes on a voxel grid. No spheres, no smooth curves
  (round things are stepped voxels). Particles, debris, projectiles, sparks: cubes too.
- Scale: 1 arena cell = 2 world units (`CELL_SIZE`). Y is up. Grid centre (cell H8) is the world origin.
  Cell (x,y) centre is at world X = (x-7)*2, Z = (y-7)*2. West (Solari) is -X, north (row 1) is -Z.
- Terrain voxel = 0.25 world units (8x8 voxels per cell). Terrain surfaces carry crisp pixel-art
  texture at 8 texels per world unit (texel 0.125), `NearestFilter`, no mipmap blur. Vary blocks
  (cracks, moss, inlays, trims) so no floor looks like one repeated tile.
- Characters are articulated voxel figures about 1.8 world units tall, built from small voxels
  (about 0.0625 units, so roughly 28 voxels tall): separate head / torso / arms / legs / weapon /
  armor pieces that animate as rigid parts. Chunky readable silhouettes; each class and each armor
  type must be recognisable from the default camera 25 units away.
- Lighting is modern, not retro: soft shadows, baked or screen-space ambient occlusion in corners,
  bloom on emissive voxels, depth fog, ACES tone mapping, a real sky. Emissive accents are small
  and bright (HDR > 1) so bloom makes them glow.
- The arena is a floating diorama: an island slab with visible layered underside, surrounded by
  sky / void and distant voxel scenery. It should look like a jewel on a desk.
- Side colours are sacred: Solari = `#ffb23e` gold with `#c2410c` deep and `#ff8a1f` glow.
  Umbra = `#3ee6ff` cyan with `#5b21b6` deep violet and `#8b5cf6` glow. (See `SIDES` in shared/data.js.)
  A viewer must always know whose unit / turret / projectile it is by colour alone.
- UI (DOM overlay) matches: dark glass panels, pixel-stepped corners, crisp 1px borders, chunky
  display type (Chakra Petch from `/vendor/fonts/chakra-petch/`, JetBrains Mono for numbers from
  `/vendor/fonts/jetbrains-mono/`), side colours as accents. No emoji as icons — draw pixel icons.
- Target 60 fps on a MacBook at 1440x900. Merge voxels into few meshes (cull hidden faces),
  use instancing for repeated blocks. Do not create one Mesh per voxel.

### Generated images
When a painted image helps (key art, sky backdrops, emblems, card art, texture reference), make it with:

```bash
tools/img.sh client/assets/<your-area>/<name>.jpg "<prompt>" 1024
```

It calls the codex CLI's smallest model, takes about a minute, and resizes for you. Run several in
the background in parallel. Keep prompts in the same style ("detailed voxel art diorama, ...").
Generated images are soft, so use them for backdrops / key art / emblems, and keep block textures
procedural pixel art (canvas) so they stay crisp. Never put real people's names or anything private in a prompt.

## 3. Repository map and owners

```
shared/data.js        RULES + all names/numbers. Read it fully.        (orchestrator; do not edit — ask in your report)
shared/arenas.js      layouts + buildArena(arenaId, items)             (orchestrator)
tools/shot.mjs        headless screenshots of any page                  (orchestrator)
tools/img.sh          image generation                                  (orchestrator)
tools/static.mjs      static file serving + URL map                     (orchestrator)
server/engine/**      rules simulation, bot, tests                      ENGINE owner
server/*.js           Anthropic commanders, match runner, HTTP + SSE    COMMANDER owner
client/src/world/**   client/assets/world/**   client/dev/world.html    WORLD owner
client/src/units/**   client/src/fx/**   client/dev/units.html          UNITS+FX owner
client/src/ui/**      client/styles/**   client/assets/ui/**   client/dev/ui.html   UI owner
client/src/audio/**   client/dev/audio.html                             AUDIO owner
client/index.html     client/src/main.js   client/src/director/**       DIRECTOR owner (starts after the others land)
docs/<section>.md     each owner writes a SHORT api note for their section (exports, gotchas)
shots/                screenshots (git-ignored)
```

Hard rules for every owner:
- Touch only your own paths. If you need something from another section, code against this contract.
- Plain JavaScript ES modules, JSDoc types, no build step, no TypeScript, no bundler, no CDN (must work offline).
  Browser imports use the import map: `three` -> `/vendor/three/build/three.module.js`,
  `three/addons/` -> `/vendor/three/examples/jsm/`. Shared rules: `import {...} from '/shared/data.js'`.
- No new npm dependencies unless truly needed; if you add one, say so in your report.
- The project path contains spaces ("Application Support"). Quote every shell path.
- Do not start long-running servers on fixed ports (other agents are running too). To look at a page use
  `node tools/shot.mjs /dev/yourpage.html shots/name.png` — it serves the project on a private random port.
  The COMMANDER owner alone may run the real server, on port 4599.
- Look at your own work. For anything visual: take screenshots with tools/shot.mjs, open them with the
  Read tool, judge them honestly against section 2, and iterate until it is good. Check the console output
  the tool prints; zero page errors.
- Never print, log or read API keys. Never commit secrets.
- Finish with a report: what you built, what you verified and how, what is NOT done, and anything the
  DIRECTOR owner must know. Also write it to `docs/<section>.md` (keep it under 120 lines).

## 4. Game rules (the engine implements exactly this)

All numbers live in `shared/data.js` (`CLASSES`, `ARMORS`, `RULES`, `ITEMS`). Summary:

- Grid 15x15, cells named `A1`..`O15` (column letter west->east, row number north->south). Distance is
  Chebyshev (a diagonal step counts 1). Movement is 8-directional, no corner cutting through blocked cells.
- Terrain: `.` floor, `#` wall (blocks move + sight), `^` high ground (walkable, elevated), `~` pit
  (blocks move, not sight), `!` hazard cell (walkable).
- Solid objects block movement: shrine, core, barrel, turret, barricade, relic. Barricades and turrets also
  block line of sight (while alive). Portals do not block (a unit may stand on one).
- Units: `S1..S4` and `U1..U4` (`unitId(side, cls)`), classes vanguard / marksman / striker / mender.
  The roster (which classes) is the same for both sides.
- A ROUND: every living unit takes one TURN, in initiative order: class `speed` descending; ties go to the
  side with PRIORITY this round (priority alternates every round; round 1 priority = `sol` if seed is odd
  else `umb`); then by slot number.
- A TURN = one ORDER:
  - `move {to}`: walk up to `move` cells along the shortest path toward the cell (stops as close as it can).
  - `attack {target, from?}`: basic attack on an enemy unit or an attackable object (barrel, barricade, turret).
    If `from` is given and reachable this turn, walk there first. Otherwise, if not already in range with line
    of sight, auto-advance to the nearest reachable cell from which the attack works. If none is reachable
    this turn, move as close as possible and do not attack. If the target is dead/gone at execution, switch to
    the nearest visible enemy unit.
  - `ability {target?, from?}`: the class ability (see `CLASSES[cls].ability`). Same auto-advance logic
    (except Deadeye: no movement). On cooldown -> the order becomes a basic `attack` on the same target if
    that makes sense, else `guard`, and a `rejected` event explains.
  - `interact {object}`: walk next to the object (portal: next to or onto) and use it. Shrine heals the unit,
    core overcharges the unit, turret is captured for the unit's side, portal teleports the unit to a free
    cell next to the twin gate. If it cannot get adjacent this turn it just moves closer.
  - `guard {}`: do not move. Until this unit's next turn it takes 40% less damage, and it gets one OVERWATCH
    shot: the first enemy that ends a move (or blink / teleport) inside its basic attack range with line of
    sight is hit by a basic attack immediately.
  - No order for a unit this round (model was silent, late, or errored) = STANDING ORDER: if its last order
    targeted an enemy, attack that enemy (or the nearest visible enemy if it is dead); otherwise guard.
- Damage for one hit: `base x (1+flank) x (1+highGround) x (1+overcharge) x (1-cover) x (1-guard) x
  (1-bulwark) x (phase glance 0.66 if first hit this round)`, rounded, minimum 1; then Bastion Plate
  subtracts 6 (min 1); then Aegis shield absorbs; rest hits HP. Thornmail then reflects 22% of the
  post-mitigation damage (shield + HP) to the attacker as direct HP damage (ignores armor, can kill;
  turrets, explosions, hazards and the ring reflect nothing).
- Cover: a RANGED hit is reduced 30% if the target stands orthogonally adjacent to a wall or living barricade
  that lies on the attacker's side (the blocking cell is strictly closer to the attacker along that axis).
  Deadeye ignores cover. Melee ignores cover.
- High ground: ranged attacker on `^` and target not on `^` -> +20%. Marksman on `^` gets +1 basic range.
- Vanguard Shove: after a Maul hit that does not kill, push the target 1 cell directly away (dx,dy = sign of
  target - attacker) if that cell is in bounds, walkable and empty.
- Start of round (upkeep): cooldowns tick down, shrine/core recharge ticks, Mender aura heals adjacent allies
  6, Aegis shields refill if the unit took no damage last round, guard/bulwark from last round expire at the
  owner's turn start.
- End of round, in this order: (1) hazard eruption if `round % 3 === 0`: 22 damage to units standing on
  hazard cells; (2) captured turrets fire at the nearest enemy unit within 5 with line of sight (14 damage;
  ties -> lowest HP, then id); (3) Dominion: if exactly one side has living units inside the relic zone,
  that side gains 1; (4) Collapse ring: at end of rounds 10, 12, 14... inset grows by 1 (max 5); every round
  with inset > 0, units outside the safe square take 25; (5) win check.
- Win: all enemies dead (both dead on the same round = draw) / Dominion reaches 5 / after `maxRounds`:
  higher Dominion, then higher total HP%, then higher damage dealt, else draw.
- Fog of war (config.fog): a side sees an enemy if any of its living units has it within that unit's
  `vision` with line of sight, or it is within 5 of a turret that side owns, or inside an active recon area.
  `recon {cell}` (commander-level order, cooldown 2 rounds): during the NEXT round's briefing that side also
  sees everything within 3 cells of that cell. With fog off everything is visible and recon is not offered.
  Orders may only target enemies; if the target is not visible at execution the unit moves toward the last
  known cell instead. Spectators (the client) always see everything.

## 5. Engine API (`server/engine/engine.js`, ENGINE owner)

```js
import { createMatch, resolveRound, publicState, viewFor, describeEvent } from './engine/engine.js';
import { botOrders } from './engine/bot.js';

const match = createMatch(config);          // config: see DEFAULT_CONFIG in shared/data.js (validate + fill defaults)
match.config; match.arena;                  // arena = buildArena(config.arena, config.items)
const events = resolveRound(match, { sol: Order[], umb: Order[] });   // mutates match; advances match.state.round
const state  = publicState(match);          // JSON snapshot for the client (shape below)
const view   = viewFor(match, 'sol');       // fog-filtered structured view for briefings and bots (shape below)
const line   = describeEvent(match, ev);    // one human sentence for the combat log, or null to skip
const orders = botOrders(match, 'umb');     // scripted commander; must only use viewFor(match, side)
```

Everything is synchronous, deterministic and JSON-serialisable. No timers, no randomness except a seeded
PRNG from `config.seed` (and prefer not to need it).

### Order
```js
{ unit: 'S1', type: 'move', to: 'F7' }
{ unit: 'S2', type: 'attack', target: 'U1' /* or object id like 'barrel2' */, from: 'E6' /* optional */ }
{ unit: 'S3', type: 'ability', target: 'U2' /* enemy, ally, or omitted — per class */, from: 'E6' /* optional */ }
{ unit: 'S1', type: 'interact', object: 'shrine1' }
{ unit: 'S1', type: 'guard' }
{ type: 'recon', cell: 'J8' }               // commander-level
```
Bad orders never throw: emit a `rejected` event with a plain-English reason and fall back to the standing
order. Later orders for the same unit in one round replace earlier ones.

### publicState(match)
```js
{
  round,            // the round ABOUT to be played (1-based). After the last resolve it stays at the final round.
  maxRounds, priority: 'sol'|'umb', over: boolean, winner: null|'sol'|'umb'|'draw', winReason: string|null,
  units: [{ id, side, cls, name /*callsign*/, x, y, cell, hp, maxHp, shield, maxShield, alive, cooldown /*0=ready*/,
            buffs: { guard: bool, bulwark: bool, overcharge: number /*hits left*/ }, onHigh: bool, seenByEnemy: bool }],
  objects: [{ id, type, x, y, cell, hp?, maxHp?, owner? /*turret*/, ready? /*shrine,core*/, cooldown?, destroyed?, twin? }],
  hazard: { cells: [{x,y}], firesThisRound: bool, firesIn: number },
  ring: { inset: number, nextShrinkRound: number|null },
  score: { sol: { dominion, damage, kills, healing }, umb: { ... } }, dominionToWin,
}
```

### viewFor(match, side)
```js
{
  side, round, maxRounds, hasPriority: bool,
  map: string[],                  // 15 text rows as this side sees it (terrain + objects + units; legend in docs/engine.md)
  own: [{ id, cls, name, cell, hp, maxHp, shield, maxShield, cooldown, buffs: string[], onHigh, move,
          standingOrder: string,                         // what it will do if given no order
          targets: [{ id, dist, lineOfSight, inRangeNow, reachableThisTurn /*can basic-attack it this turn after moving*/,
                      abilityReachable, inCover, estDamage /*basic attack, after their armor/cover, from best cell*/ }],
          objectsInReach: [{ id, type, dist, canUseThisTurn }] }],
  enemies: [{ id, cls, name, cell, hp, maxHp, shield, maxShield, cooldown, buffs: string[], onHigh, armor }],   // visible only
  lastSeen: [{ id, cls, cell, roundsAgo }],              // fog only: enemies not currently visible
  objects: [{ id, type, cell, status: string, owner? }], // status e.g. "ready", "recharging 2", "hp 40/40", "neutral", "yours"
  hazard: { cells: string[], firesThisRound, firesIn }, ring: { inset, safeFrom: 'A1', safeTo: 'O15', shrinksIn },
  score: { own: {...}, enemy: {...}, dominionToWin }, relicZone: string[],
  armor: { own: 'bastion', enemy: 'aegis' },
  reconReady: bool,
  lastRound: { log: string[] /*describeEvent lines this side could see*/, rejected: [{ unit, reason }] },
}
```

### Events (returned by resolveRound, replayed in order by the client)
Every event has `t`. Positions are `[x, y]` cell pairs. Any event that changes a unit carries the
resulting `hp` / `shield`, so the client never has to simulate.
```js
{ t:'round', round, priority, hazardFiresThisRound }
{ t:'upkeep', regen:[{unit,amount,hp}], shields:[{unit,shield}], objects:[{object,ready}] }
{ t:'turn', unit, order:{type,...} /*as executed*/, standing: bool }
{ t:'rejected', side, unit|null, reason }
{ t:'move', unit, path:[[x,y],...] /*includes start*/ }
{ t:'attack', unit|null, object|null /*turret shooter*/, target, targetKind:'unit'|'object',
    style:'melee'|'ranged'|'deadeye'|'blink'|'overwatch'|'turret', from:[x,y], to:[x,y] }
{ t:'damage', target, amount /*total dealt*/, shieldAbsorbed, hp, shield, source /*unit id|object id|'hazard'|'ring'|'explosion'|'thorn'*/,
    tags:[ 'flank'|'highground'|'overcharge'|'cover'|'guard'|'bulwark'|'glance'|'plate'|'shieldbreak'|'reflect' ], lethal: bool }
{ t:'objectDamage', object, amount, hp, destroyed }
{ t:'explode', object, at:[x,y], radius }
{ t:'push', unit, from:[x,y], to:[x,y], by }
{ t:'ability', unit, ability:'bulwark'|'blink'|'deadeye'|'mend', target|null }
{ t:'blink', unit, from:[x,y], to:[x,y] }
{ t:'heal', target, amount, hp, source /*unit id|object id|'aura'*/ }
{ t:'buff', unit, buff:'guard'|'bulwark'|'overcharge', on: bool }
{ t:'interact', unit, object, kind:'shrine'|'core'|'turret'|'portal' }
{ t:'capture', object, owner }
{ t:'teleport', unit, from:[x,y], to:[x,y], via:[objectId, twinId] }
{ t:'objectState', object, ready, cooldown }
{ t:'death', unit, by }
{ t:'hazard', cells:[[x,y],...] }                    // eruption (damage events follow)
{ t:'dominion', side|null /*who scored*/, score:{sol,umb} }
{ t:'ring', inset }                                  // ring moved (damage events may follow, source 'ring')
{ t:'recon', side, at:[x,y], radius }
{ t:'end', winner, reason }
```
The match runner (not the engine) may insert `{ t:'say', side, text }` at the start of a round's events.

## 6. Server protocol (`server/`, COMMANDER owner)

`npm start` -> `node server/index.js`, binds 127.0.0.1 only, port `process.env.PORT || 4599`, serves static
files with `serveStatic` from tools/static.mjs. The API key comes from `process.env.ANTHROPIC_API_KEY`
(npm start loads `~/.config/secrets/anthropic.env`). No key -> API models are reported unavailable, bots still work.

```
GET  /api/meta                 -> { hasKey: bool, models: MODELS + {available}, defaults: DEFAULT_CONFIG, tools: [{name, summary}] }
POST /api/match   {config}     -> { matchId }                      (starts the match immediately)
GET  /api/match/:id/events     -> text/event-stream. On connect it replays every message so far, then streams live.
POST /api/match/:id/ack  {round}  -> {}    client says "finished playing round N" (pacing, see below)
POST /api/match/:id/stop       -> {}
```
SSE messages (`event: <name>`, `data: <json>`), all carry `seq` (increasing):
```js
match_start  { matchId, config, arena /*buildArena output*/, state /*publicState*/,
               commanders: { sol: { model, label, kind, effort, armor }, umb: {...} }, tools: [{ name, summary }] }
round_begin  { round, state, clock, deadlineMs }
think        { side, round, phase, ... }
   phase 'start'                 commander began deciding
   phase 'thought' { text }      a chunk of the model's summarised thinking (append)
   phase 'text'    { text }      a chunk of the model's visible words (append)
   phase 'order'   { tool, input, order|null, summary }   one tool call arrived, e.g. summary "S2 Zenith: attack U1 from E6"
   phase 'done'    { ms, usage: { input, output, cacheRead, cacheWrite }, cost /*USD this call*/, totals: { calls, ms, input, output, cost }, stopReason }
   phase 'error'   { message }   API error / refusal / timeout -> units keep standing orders this round
round_result { round, events, state /*after*/, playbackHintMs }
match_end    { winner, reason, state, stats: { sol: { model, calls, avgMs, tokensIn, tokensOut, cost, ordersIssued, ordersRejected, damage, kills, healing, dominion, timeouts }, umb: {...} } }
```
Pacing: after sending `round_result` N the server immediately starts the commanders on round N+1 (their
thinking overlaps the client's playback), but does not send `round_result` N+1 until the client acks round N
(or 45 s pass). In Metronome mode the beat is the clock; no waiting for acks beyond a minimum of `playbackHintMs`.

## 7. Client module interfaces

One page, one WebGL canvas, DOM HUD on top. The DIRECTOR owner wires these together; each owner must
export exactly these names. All positions are `THREE.Vector3` in world space. Promises resolve when the
described moment happens; nothing may throw if called twice or after `dispose()`.

### WORLD — `client/src/world/world.js`
```js
export async function createWorld(canvas, opts = { quality: 'high' }) -> World
World = {
  scene, camera /*PerspectiveCamera, moved by the director*/, renderer,
  async setArena(arena),            // arena = buildArena() output; builds island, terrain, props, sky, lights, ambience. Disposes the previous one.
  cellPos(x, y) -> Vector3,         // centre of the cell's standing surface (y = 0 on floor, raised on high ground)
  prop(id) -> Prop | undefined,     // by object id ("shrine1", "turret2", "relic", ...)
  setHazard({ warning, active }),   // warning: cells glow / rumble because they fire at the end of this round
  eruptHazards() -> Promise,        // themed eruption on every hazard cell (about 900 ms)
  setRing(inset, animate = true),   // collapse ring wall + burnt outer cells
  setZone(owner),                   // relic zone tint: 'sol' | 'umb' | 'contested' | null
  flash(color, ms), 
  update(dt, t), render(), resize(w, h), dispose(),
}
Prop = { id, type, object3D, pos /*Vector3 base*/, top() -> Vector3 /*where beams/shots hit or leave*/,
         setState({ ready, cooldown, owner, hp, maxHp, destroyed }),   // persistent look (lit/dim, owner colours, damage, rubble)
         pulse(kind) }               // one-shot: 'use' | 'capture' | 'fire' | 'hit' | 'explode' | 'teleport'
```
World owns: renderer settings, post-processing (bloom etc.), lights, shadows, sky, fog, ambient particles.
`render()` draws the frame through the composer. Units and fx add themselves to `world.scene`.

### UNITS — `client/src/units/units.js`
```js
export function createUnit(spec) -> Unit        // spec: { id, side, cls, armor, name }
Unit = {
  id, side, cls, object3D /*Group, origin at feet*/,
  place(pos, lookAt?), face(pos),
  walk(points /*Vector3[] cell centres, start excluded*/, msPerCell = 240) -> Promise,   // resolves on arrival
  attack(style, targetPos) -> Promise,     // 'melee'|'ranged'|'deadeye'|'overwatch': resolves at the HIT / RELEASE moment; the swing finishes by itself
  cast(ability, targetPos?) -> Promise,    // 'bulwark'|'blink'|'deadeye'|'mend': resolves at the release moment
  vanish() -> Promise, appear(pos) -> Promise,                 // blink / portal travel
  hurt({ amount, shieldAbsorbed, tags, from /*Vector3|null*/, lethal }),   // flinch + armor reaction (shield flash, plate spark, phase flicker, thorn flare)
  shove(toPos) -> Promise,                 // knocked back to a new cell
  setStatus({ hp, maxHp, shield, maxShield, cooldown, buffs, alive }),     // nameplate + persistent visuals (shield bubble, guard stance, bulwark dome, overcharge glow)
  die() -> Promise,                        // voxel shatter, leaves a small marker
  setActive(on),                           // "it is this unit's turn" ring
  muzzle() -> Vector3, chest() -> Vector3, head() -> Vector3,
  update(dt, t), dispose(),
}
```
Each unit carries an in-world billboard nameplate: callsign, class pip, HP bar, shield bar, cooldown pip, buff pips.

### FX — `client/src/fx/fx.js`
```js
export function createFx(scene) -> Fx
Fx = {
  projectile(from, to, { side, style /*'rail'|'arc'|'deadeye'|'turret'*/ }) -> Promise,   // resolves on arrival
  slash(at, towards, { side }), impact(at, { side, kind /*'hit'|'shield'|'plate'|'glance'|'thorn'|'shieldbreak'*/ }),
  explosion(at, radiusCells) -> Promise, heal(at), buff(at, kind /*'guard'|'bulwark'|'overcharge'*/, side),
  blink(at, side), portal(from, to), reconPing(at, radiusCells, side), capture(at, side),
  floatText(at, text, { kind /*'damage'|'heal'|'shield'|'info'|'big'*/, side }),
  deathBurst(at, side), dominion(at, side),
  update(dt, t), dispose(),
}
```

### UI — `client/src/ui/setup.js`, `client/src/ui/hud.js`, `client/styles/*.css`
```js
export function mountSetup(root, { meta /*GET /api/meta*/, config /*initial*/, onStart(config) }) -> { setBusy(bool), showError(text), destroy() }
export function mountHud(root, { onSpeed(mult), onCamera(mode /*'auto'|'top'|'free'*/), onMute(bool), onStop() }) -> Hud
Hud = {
  start(matchStart), setState(state), setRound({ round, maxRounds, priority, phase /*'thinking'|'resolving'*/, deadlineMs, clock }),
  think(msg /*the SSE think payload*/), log(text, kind /*'hit'|'kill'|'heal'|'info'|'warn'|'score'*/),
  focusUnit(id | null), banner(text, { kind, ms }), say(side, text),
  showResults(matchEnd, { onRematch, onSwapSides, onNewSetup }), destroy(),
}
```

### AUDIO — `client/src/audio/audio.js`
```js
export function createAudio() -> { unlock() /*call inside a user gesture*/, setMuted(bool), setArena(arenaId), setIntensity(0..1),
                                   play(name, { side, gain, pan }), stinger(name /*'round'|'victory'|'draw'|'firstblood'|'dominion'*/), dispose() }
// play() names: step melee rail arc deadeye turret hit shield plate glance thorn shieldbreak explode heal blink bulwark guard
//               portal capture core shrine hazard ring death order think_tick ui_click ui_hover push recon
```
All sound is synthesised with WebAudio (no audio files). Unknown names are ignored silently.

## 8. Tools you can use

- `node tools/shot.mjs <urlPath> <out.png> [--size WxH] [--wait ms] [--eval js] [--frames n --every ms] [--click css]`
  then Read the PNG. Run `node tools/shot.mjs` with no args for help.
- `tools/img.sh <out.jpg> "<prompt>" [maxPx]` for painted images (section 2).
- Skills worth loading with the Skill tool if they exist for you: `threejs-scene-setup`, `threejs-materials-lighting`,
  `shader-programming`, `game-feel`, `camera-systems`, `game-ui-ux`, `ui-ux-pro-max`, `frontend-design`, `animate`,
  `audio-design`, `game-ai`, `claude-api` (COMMANDER owner: mandatory).
