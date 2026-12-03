# Eclipse Protocol QA (headless, bot matches only). Most severe first.

1. Abandoned matches stay "live" and block new ones (server/index.js ~L115, MAX_LIVE_MATCHES=6).
   Did: ran several headless demo matches in a row (page closed mid-match or at the end). Saw: next
   page load shows only "Could not start: Error: 6 matches are already running. Stop one first." in the
   console, no match, `window.__game` undefined; took 2+ minutes to clear. Expected: closing the tab / dropping
   the SSE stream stops (or times out) the match; and a visible on-screen error with a Retry button (currently
   console-only, the user sees a dead setup/blank). Shots: none (blank state); log output above.
2. Stream loss leaves the match frozen with no recovery. Observatory run: events stream died
   (ERR_INCOMPLETE_CHUNKED_ENCODING, server was restarted meanwhile). Saw: log line "Lost the connection to the
   match server", round stuck at 2, SPEED/STOP still shown, no reconnect or "Back to setup" prompt.
   Expected: auto-reconnect (server replays events) or a clear error banner. Shot: shots/qa-observatory-2.png.
3. Nameplates collide and hide fighters when units cluster (all arenas, worst in the fights at centre).
   Saw: ZENITH/SHADE/DAWN plates stacked on top of each other, "SHADE"/"DAWN" half covered, damage number
   (-14, -7) printed over a plate; fighters hidden behind plates. Expected: plates de-overlap/offset or shrink
   when crowded. Shots: shots/qa-coliseum-1.png, shots/qa-sanctum-2.png, shots/qa-observatory-3.png.
4. Setup screen: arena tagline unreadable. "Golden-hour ruins half swallowed by sand" under SUNKEN COLISEUM
   sits on the bright 3D preview with no backing, looks struck-through (1280/1440/1920). Expected: text shadow or
   panel. Shots: shots/qa-setup-1280x720.png, qa-setup-1920x1080.png.
5. Setup screen: preset buttons (top right) have their second line clipped/overlapped by the next button:
   "Speed vs brains", "Same mind, born sides", "No API key needed" cut at all three sizes; at 1440 the
   Fog duel subtitle is cut off entirely. Expected: full text or no subtitle. Shots: shots/qa-setup-1440x900.png.
6. Setup screen at 1440x900 and 1280x720: squad stat rows overlap ("HP 150 MOV 3 DMG 26" cut by card edge,
   "DMG 2" truncated at 1440), arena-feature labels wrap awkwardly ("Mending / Shrines"). Also "$0.1 / $0.5" and
   "$2 / $10" touch the card border. Shot: shots/qa-setup-1440x900.png.
7. Setup preview nameplates (NADIR, SHADE, DUSK; FLARE cut off the left at x=330) sit behind/over the setup panels
   and overlap each other, so the preview looks messy. Expected: hide plates on setup. Shots: shots/qa-res2.png, qa-setup-1280x720.png.
8. Foundry "Slag Vents erupt" round: huge white bloom washes out the whole centre of the board while the banner
   is up, units not readable for the beat. Expected: toned-down bloom. Shot: shots/qa-foundry-1.png.
9. Panel HP formatting is unclear: "150+28", "56+0", "95+14", "0+0" with no legend (shield after plus). Shade shows
   "0+0" while still listed as alive/selected at the same moment its plate shows a sliver. Shots: shots/qa-observatory-2.png, qa-sanctum-2.png.
10. Results screen: "Kills" Umbra 1 vs Solari 2 though Solari lost Zenith and Umbra lost all 3; turret/hazard kills
   are not attributed and not explained, so the totals look off. Shot: shots/qa-coliseum-3.png.
11. Briefing: "BRIEFING . 1 OF 7  GEMINI VOICE" label is low-contrast over the bright preview; shows "Gemini voice"
   badge even though no audio plays headless (may be intended). Shot: shots/qa-brief.png.
12. Favicon 404 on every load (console error). Minor.

## Looks fine
- Setup screen has a live 3D preview behind panels at all three sizes; layout does not overflow the viewport.
- Bot matches ran to the results screen (coliseum: round 6, SOLARI WINS); round counter advanced, dead units greyed
  and "down" in side panels, nameplate HP bars agree with side panels, banners readable in coliseum/foundry.
- Four arenas have distinct looks; observatory and sanctum play correctly until the connection drop (#2).
- Briefing overlay (#briefing) appears after START with Back / Next / "Skip, start the match" and Skip-next-time
  checkbox; Skip starts the match.
- Results buttons: Rematch starts a fresh match at round 1, Swap sides restarts at round 1, New setup returns to
  the setup screen; no console errors.
- Coverage gaps: did not verify fighter foot positions vs walls/pits numerically; foundry/sanctum finished-match
  results screens were not captured (time lost to #1).
