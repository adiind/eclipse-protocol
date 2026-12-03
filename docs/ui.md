# UI (client/src/ui, client/styles, client/assets/ui)

Plain DOM + CSS + ES modules. Harness: `/dev/ui.html?screen=setup|hud|results` (`window.setup`, `window.hud`; `&units=1..4`, `&key=0`, `&art=0`).

## Exports
- `setup.js`: `mountSetup(root, { meta, config, onStart(config), onPreview?(config), keyArt?, fresh? }) -> { setBusy(bool), showError(text), getConfig(), setConfig(cfg), destroy() }`.
  `onStart` gets exactly the DEFAULT_CONFIG shape (copy). `onPreview` fires on mount and whenever arena / items / armor / roster / swap / presets change.
  Last config is remembered in localStorage (`eclipse-protocol.setup.v1`; `fresh:true` ignores it). `keyArt:true` paints keyart.jpg behind (use only when no 3D preview runs).
  Also exports `estimateCost(config, models)` and `FAIRNESS`.
- `hud.js`: `mountHud(root, { onSpeed(1|2|4), onCamera('auto'|'top'|'free'), onMute(bool), onStop() }) -> Hud`
  - `start(matchStart)` reads `config`, `commanders`, `state`. `setState(publicState)`. `setRound({round,maxRounds,priority,phase,deadlineMs,clock})`
    (`deadlineMs` = duration in ms, or an epoch ms if > 1e12; phase `resolving` marks a still-thinking side "Late: standing orders").
  - `think(msg)`: SSE think payload as-is (`start|thought|text|order|done|error`). An order chip is marked rejected if `msg.rejected` or `order:null` for a tool other than taunt/remember.
  - `log(text, 'hit'|'kill'|'heal'|'info'|'warn'|'score')`, `focusUnit(id|null)`, `banner(text,{kind:'info'|'sol'|'umb'|'warn'|'kill'|'score', ms})`, `say(side,text)`,
    `showResults(matchEnd,{onRematch,onSwapSides,onNewSetup})`, `destroy()`.
- Also: `dom.js` (`h`, formatters, tooltip), `icons.js` (`icon`, `portrait`, `armorArt`), `minimap.js` (`drawMinimap`).

## Page requirements
- Link in order: `/styles/tokens.css`, `/styles/components.css`, `/styles/setup.css`, `/styles/hud.css` (fonts load from /vendor/fonts via tokens.css).
- DOM roots: any `position:fixed; inset:0` element above the canvas. Use one root for setup and one for the HUD (e.g. `#ui-setup`, `#ui-hud`); both set `pointer-events` themselves (HUD root is click-through except its panels).
- Whole UI is rem-sized; `:root` font-size scales with the window (13px at 1280x720, 16px at 1440x880, 26px at 2560x1440). Do not override it.
- Images: `/assets/ui/arena-*.jpg`, `emblem-sol|umb.jpg`, `keyart.jpg`.

## z-index plan (tokens.css)
canvas 0 < HUD 10 < bubbles 12 < banner 20 < results 30 < setup 40 < tooltip 60.

## Not done
No gamepad nav; HUD does not show recon / object states; rejected-order marking depends on the server sending `order:null` (or `rejected`) on the order message.
