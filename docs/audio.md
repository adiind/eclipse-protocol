# Audio (client/src/audio/)

All sound is WebAudio synthesis, no files. `import { createAudio } from './audio/audio.js'`.

## API
`createAudio()` -> `{ unlock, setMuted, setArena, setIntensity, play, stinger, dispose }`
- `unlock()` must run inside a user gesture (the Start press). Before it, everything is a silent no-op. Safe to call repeatedly.
- `setArena('coliseum'|'foundry'|'observatory'|'sanctum')`: crossfades the music key/tempo and the ambience bed. Anything else = silence.
- `setIntensity(0..1)`: music layers fade in vertically: pad always, bass from ~0.15, arp from ~0.4, drums from ~0.6.
- `play(name, { side:'sol'|'umb', gain, pan })`: one-shot. `side` gives the warm-brass (sol) or cold-glass (umb) flavour. Unknown names are ignored.
- `stinger(name)`: `round victory draw firstblood dominion`; they play in the current arena's key and dip the music.
- `dispose()`: stops everything. Nothing here ever throws, including after dispose.

## Sound names
step melee rail arc deadeye turret hit shield plate glance thorn shieldbreak explode heal blink bulwark guard
portal capture core shrine hazard ring death order think_tick ui_click ui_hover push recon.
Each has a voice limit and retrigger gap, so spamming `step`/`hit` is safe. `hazard` changes with the arena.

## When to call what
- Match start: `unlock()` (Start click), `setArena(id)`, `setIntensity(0.2)`, `stinger('round')`.
- While models think: intensity 0.2, `play('think_tick')` per tool call, `play('order')` when an order lands.
- Round resolves: intensity 0.8; play the events in order (`step`, weapons, `hit`/`shield`/`plate`/`glance`, `death`, `explode`);
  back to 0.3 when the round ends, then `stinger('round')` for the next one.
- First kill of the match `stinger('firstblood')`, dominion point `stinger('dominion')`, end `stinger('victory'|'draw')` (intensity 0.1).
- UI: `ui_click`, `ui_hover`. Pass `pan` (-1..1) from screen x for positional feel.

## Measured (client/dev/audio.html, `window.__selftest()`, 94 offline renders)
Soundboard: `/dev/audio.html`. Result: 0 silent, 0 clipping, 0 over their length budget, 0 page errors.
Sound peaks span -35.6 to -3.2 dBFS through the master limiter; music at intensity 1 peaks -4 to -3 dB (rms -14 dB);
ambience beds -25 to -11 dB peak. The table is rendered on the page and returned as rows `{name, peakDb, rmsDb, durationMs, flags}`.
