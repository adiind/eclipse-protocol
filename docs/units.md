# Units and FX (client/src/units, client/src/fx)

Interfaces: docs/CONTRACT.md section 7. Showcase: /dev/units.html?view=lineup|armors|grid|duel|fx.

## Look
- Voxel fighters built from (side, class, armor) in parts.js, one merged mesh per rigid part (voxel.js).
- Palette is dark and saturated. Glow (emissive) only on eyes, visor slits, weapon edges, seams, emitter nodes
  (`glow` e=0.3, `glowHi` e=0.7). Do not raise these: the game has its own bloom (threshold 0.9).
- Figure is scaled to about 2.3 units tall (`FIG` in units.js, applied to object3D.scale; positions stay in cell space).
- Nameplate (nameplate.js): pixel billboard, 42 to 76 screen px tall, never smaller, so it reads from the broadcast camera.

## Armors (readable at game distance)
- bastion: oversized stepped shoulder plates, body 12 percent wider (`KX`).
- aegis: voxel-lattice bubble, appears when setStatus shield > 0, shatters at 0, regrows on recharge.
- phase: body opacity about 0.5 with random flicker, hurt flicker, after-image ghosts while moving.
- thorn: tall shoulder and back spikes with crack-channel glow; glow rises as HP falls, flares on hurt.

## Unit methods
All promises always resolve (also on dispose, die, interrupted walk or action). attack/cast resolve at the hit
or release moment. die() leaves a marker and the unit stays gone until setStatus({alive:true}). setStatus buffs
object: { guard, bulwark, overcharge }.

## Fx
projectile (side-coloured head and trail, styles rail/arc/turret/deadeye), slash, impact (hit/plate/shield/glance/thorn/
shieldbreak), explosion, heal, buff, blink, portal, reconPing, capture, deathBurst, dominion, floatText
(kinds damage/heal/shield/info/big, 38 to 96 px, big up to 130 px). Everything is pooled cubes (pool.js).

## Tuning knobs
FIG/KX in units.js, palette PAL and emissive amounts in parts.js, TEXT table and projectile `head` in fx.js.
