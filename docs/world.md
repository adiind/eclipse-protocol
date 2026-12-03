# WORLD (client/src/world)

Interface unchanged, see docs/CONTRACT.md section 7: `createWorld(canvas, {quality})` returns
`{ scene, camera, renderer, setArena, cellPos, prop, setHazard, eruptHazards, setRing, setZone, flash, update, render, resize, dispose }`.

Files
- world.js: renderer, composer (bloom + OutputPass), lights, shadows, hazards, ring, zone, particles.
- theme.js: the four per-arena palettes (coliseum, foundry, observatory, sanctum). Everything arena-specific lives here.
- sky.js: gradient dome shader (horizon glow, sun/moon disc, stars, aurora) + blocky cube clouds. build.js / builder.js / props.js / util.js: island, props, voxel builder.

Heights (world units, cell = 2): floor y = 0, high ground `^` y = 1, wall `#` top y = 2, pit `~` liquid y = -1.2..-2.3.
`cellPos(x, y)` returns the standing surface centre (cell centre at cw(i)); units stand on it.

Look notes
- Floors are deliberately neutral/cool (coliseum is grey-cream stone, observatory mid ice-blue) so gold Solari and cyan Umbra read.
- Fog colour = sky horizon colour; fog far is large so the cloud sea is not washed out.
- Shadows: PCFShadowMap, 4096 map, radius 5 (radius has limited effect on PCF in r187; edges stay slightly crisp by design).
- Exposure per arena in theme.js `light.exposure` (coliseum 0.92, foundry 1.1, observatory 0.95, sanctum 1.1).

For the integrator
- `setHazard({warning:true})` pulses and brightens hazard cells; `eruptHazards()` also fires a voxel burst and screen flash (about 900 ms).
- `setRing(inset)`: inset in cells, 1 cell per ~0.8 s when animated. `setZone('sol'|'umb'|'contested'|null)` tints the relic floor marker.
- The sky follows the camera position; the camera far plane is 900.
- The server caps live matches at 6, so repeated screenshots may need retries.
