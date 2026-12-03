// fx showcase (?view=fx): fires every effect in a row, repeating.
import { createUnit } from '../units/units.js';
export async function runFxDemo({ THREE, scene, camera, fx, params, setCamera, dev }) {
  setCamera(params.get('cam') || '0,6.5,15,0,0.8,0,34');
  const P = (x, z = 0, y = 0.9) => new THREE.Vector3(x, y, z);
  const fire = () => {
    fx.projectile(P(-9.5, 3), P(-6.5, 3), { side: 'sol', style: 'rail' }); fx.projectile(P(-9.5, 1.6), P(-6.5, 1.6), { side: 'umb', style: 'arc' });
    fx.projectile(P(-9.5, 0.2), P(-6.5, 0.2), { side: 'sol', style: 'deadeye' }); fx.projectile(P(-9.5, -1.2), P(-6.5, -1.2), { side: 'umb', style: 'turret' });
    fx.slash(P(-4.6, 2.6), P(-6, 2.6), { side: 'sol', cross: true });
    ['hit', 'shield', 'plate', 'glance', 'thorn', 'shieldbreak'].forEach((k, i) => fx.impact(P(-4.2 + i * 1.0 - 0.4, -0.6 + (i % 2) * 1.2), { side: i % 2 ? 'umb' : 'sol', kind: k }));
    fx.explosion(P(2.5, -2.2, 0.6), 1.5); fx.heal(P(2, 2)); fx.buff(P(4, 2), 'bulwark', 'sol'); fx.buff(P(5.8, 2), 'overcharge', 'sol'); fx.buff(P(7.4, 2), 'guard', 'umb');
    fx.blink(P(5, -1), 'umb'); fx.portal(P(7, -2.5), P(8.8, -0.5)); fx.reconPing(P(0, 3.5, 0.05), 2, 'sol'); fx.capture(P(-1, -3.4, 0.05), 'umb');
    fx.deathBurst(P(9, 2.4), 'umb'); fx.dominion(P(0, 0, 0.05), 'sol');
    ['damage', 'heal', 'shield', 'info', 'big'].forEach((k, i) => fx.floatText(P(-3 + i * 1.7, -2.8, 1.4), k === 'big' ? 'CRITICAL' : (k === 'heal' ? '+38' : k === 'shield' ? '-12' : k === 'info' ? 'GUARD' : '-26'), { kind: k, side: 'sol' }));
  };
  fire(); setInterval(fire, 3200); dev.fire = fire;
}
