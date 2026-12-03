// Scripted exchange for the showcase page (?demo=duel): attacks, abilities, hurt reactions per armor, shove, death.
import { ARMOR_ORDER, CLASSES, ARMORS } from '/shared/data.js';

export function runDuel({ THREE, scene, camera, fx, params, setCamera, dev, spawn, clearUnits }) {
  setCamera(params.get('cam') || 'duel');
  const V = (x, z) => new THREE.Vector3(x, 0, z);
  const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
  let stop = false;
  const hit = (unit, from, amount, kind, text, tags = []) => {
    const a = ARMORS[unit.armor], sa = a.shield ? Math.min(amount, a.shield) : 0;
    unit.hurt({ amount, shieldAbsorbed: sa, tags, from, lethal: false });
    fx.impact(unit.chest(), { side: unit.side, kind });
    fx.floatText(unit.head().add(new THREE.Vector3(0, 0.3, 0)), '-' + amount, { kind: 'damage', side: unit.side });
  };
  const setHp = (u, hp) => { u.__st.hp = hp; u.setStatus(u.__st); };
  async function round(armor) {
    clearUnits();
    const T = spawn('umb', 'vanguard', armor, 3.2, 0, 0, -Math.PI / 2);
    const M = spawn('sol', 'marksman', 'bastion', -7, -2.5, 0, Math.PI / 2);
    const S = spawn('sol', 'striker', 'phase', -5, 2.5, 0, Math.PI / 2);
    const H = spawn('sol', 'mender', 'aegis', -7.5, 2.8, 0, Math.PI / 2);
    const E = spawn('umb', 'marksman', 'thorn', 7, -2, 0, -Math.PI / 2);
    dev.info = dev.info; const kind = { bastion: 'plate', aegis: 'shield', phase: 'glance', thorn: 'thorn' }[armor];
    const dmg = { bastion: 20, aegis: 24, phase: 10, thorn: 24 }[armor];
    T.setActive(true); await sleep(0.8); if (stop) return;
    // 1. ranged
    await M.attack('ranged', T.chest()); await fx.projectile(M.muzzle(), T.chest(), { side: 'sol', style: 'rail' });
    hit(T, M.object3D.position, dmg, kind, '', kind === 'glance' ? ['glance'] : []);
    if (armor === 'aegis') { T.__st.shield = 4; T.setStatus(T.__st); }
    await sleep(0.6);
    // 2. melee striker + shove
    await S.walk([V(-3, 1.5), V(0.4, 0.6)], 240);
    await S.attack('melee', T.chest()); fx.slash(T.chest(), S.object3D.position, { side: 'sol', cross: true });
    hit(T, S.object3D.position, 30, kind, '', []); if (armor === 'aegis') { T.__st.shield = 0; T.setStatus(T.__st); }
    setHp(T, 70); await sleep(0.5);
    // 3. deadeye
    await M.cast('deadeye', T.chest()); await fx.projectile(M.muzzle(), T.chest(), { side: 'sol', style: 'deadeye' });
    hit(T, M.object3D.position, 52, kind === 'shield' ? 'hit' : kind); setHp(T, 35); await sleep(0.6);
    // 4. T retaliates: bulwark, guard, shove, melee on S
    await T.cast('bulwark'); T.__st.buffs.bulwark = true; fx.buff(T.chest(), 'bulwark', 'umb'); T.setStatus(T.__st); await sleep(0.5);
    T.__st.buffs.guard = true; T.__st.buffs.bulwark = false; T.setStatus(T.__st); fx.buff(T.chest(), 'guard', 'umb'); await sleep(0.7);
    T.__st.buffs.guard = false; T.setStatus(T.__st);
    await T.attack('melee', S.chest()); fx.slash(S.chest(), T.object3D.position, { side: 'umb' }); hit(S, T.object3D.position, 26, 'hit');
    await S.shove(S.object3D.position.clone().add(V(-2, 0))); await sleep(0.3);
    // 5. mender
    await H.cast('mend', M.chest()); fx.heal(M.chest()); fx.floatText(M.head(), '+38', { kind: 'heal', side: 'sol' });
    await H.attack('ranged', T.chest()); await fx.projectile(H.muzzle(), T.chest(), { side: 'sol', style: 'arc' }); hit(T, H.object3D.position, 16, kind);
    // 6. blink
    await S.cast('blink'); await S.vanish(); fx.blink(S.chest(), 'sol'); await sleep(0.15);
    await S.appear(V(1.4, -1.4)); S.face(T.object3D.position); fx.blink(S.chest(), 'sol'); await sleep(0.2);
    S.__st.buffs.overcharge = 2; S.setStatus(S.__st);
    await S.attack('melee', T.chest()); fx.slash(T.chest(), S.object3D.position, { side: 'sol', cross: true }); hit(T, S.object3D.position, 42, kind);
    // 7. enemy marksman shoots back, thorn reflect on E, explosion, death
    await E.attack('ranged', M.chest()); await fx.projectile(E.muzzle(), M.chest(), { side: 'umb', style: 'turret' }); hit(M, E.object3D.position, 14, 'plate'); await sleep(0.4);
    fx.explosion(V(5, 0).setY(0.6), 1.2); await sleep(0.5);
    setHp(T, 6); await sleep(0.6);
    await T.die(); fx.deathBurst(V(3.2, 0).setY(1), 'umb'); fx.floatText(V(3.2, 0).setY(2), 'DOWN', { kind: 'big', side: 'umb' });
    await sleep(2.2);
  }
  (async () => {
    const only = params.get('armor'); const list = only && ARMOR_ORDER.includes(only) ? [only] : ARMOR_ORDER;
    while (!stop) for (const a of list) { if (stop) break; try { await round(a); } catch (e) { console.error('duel step failed', e); await sleep(1); } }
  })();
  return { update() {}, stop() { stop = true; } };
}
