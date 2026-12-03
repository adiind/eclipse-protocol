// The stage: owns the fighters on the board and replays a round's events as choreography.
// It never simulates rules. Every number shown comes from the events / the server state.
import { CLASSES, ARENAS, SIDES } from '/shared/data.js';
import { createUnit } from '/src/units/units.js';
import { describe, attackKind } from './describe.js';

const PROJECTILE = { marksman: 'rail', mender: 'arc' };

export function createStage({ world, fx, audio, hud, rig, clock }) {
  /** @type {Map<string, any>} */ const units = new Map();
  let live = null;            // mirror of publicState, patched from events
  let arenaId = 'coliseum';
  let firstBlood = false;
  const sfx = (name, opts) => { try { audio?.play(name, opts); } catch { /* audio never breaks a match */ } };
  const safe = (fn) => { try { return fn(); } catch (e) { console.warn('[stage]', e); return undefined; } };
  /** Await something that should finish, but never let a stuck animation stall the match. */
  const settle = (p, ms = 2500) => Promise.race([Promise.resolve(p).catch((e) => console.warn('[stage]', e)), clock.wait(ms)]);

  const U = (id) => units.get(id);
  const L = (id) => live?.units.find((u) => u.id === id);
  const who = (id) => { const u = L(id); return u ? `${u.id} ${u.name}` : String(id); };
  const cell = (p) => world.cellPos(p[0], p[1]);
  const sideOfProp = (id) => live?.objects.find((o) => o.id === id)?.owner || null;
  const pan = (pos) => Math.max(-1, Math.min(1, (pos?.x || 0) / 14));

  function pushHud() { if (live && hud) safe(() => hud.setState(live)); }
  function statusOf(u) {
    return { hp: u.hp, maxHp: u.maxHp, shield: u.shield, maxShield: u.maxShield, cooldown: u.cooldown, buffs: u.buffs, alive: u.alive };
  }
  function applyStatus(id) { const u = L(id), v = U(id); if (u && v) safe(() => v.setStatus(statusOf(u))); }

  function clearUnits() {
    for (const v of units.values()) { safe(() => world.scene.remove(v.object3D)); safe(() => v.dispose()); }
    units.clear();
  }

  /** Create the fighters for a state (match start, or the setup-screen preview). */
  function spawn(state, armors) {
    clearUnits();
    live = structuredClone(state);
    firstBlood = false;
    for (const u of state.units) {
      const v = safe(() => createUnit({ id: u.id, side: u.side, cls: u.cls, armor: armors[u.side], name: u.name }));
      if (!v) continue;
      units.set(u.id, v);
      world.scene.add(v.object3D);
      const enemySide = u.side === 'sol' ? 1 : -1;
      const p = world.cellPos(u.x, u.y);
      safe(() => v.place(p, p.clone().setX(p.x + enemySide * 4)));
      safe(() => v.setStatus(statusOf(u)));
    }
    pushHud();
  }

  /** Hard-sync everything to a server snapshot (after a round, or on reconnect). */
  function syncState(state) {
    live = structuredClone(state);
    for (const u of state.units) {
      const v = U(u.id); if (!v) continue;
      const p = world.cellPos(u.x, u.y);
      if (u.alive && v.object3D.position.distanceToSquared(p) > 0.04) safe(() => v.place(p));
      safe(() => v.setStatus(statusOf(u)));
      safe(() => v.setActive(false));
    }
    for (const o of state.objects) safe(() => world.prop(o.id)?.setState(o));
    safe(() => world.setRing(state.ring.inset, false));
    safe(() => world.setHazard({ warning: !!state.hazard.firesThisRound && !state.over, active: false }));
    pushHud();
  }

  function setArena(id) { arenaId = id; }

  // ------------------------------------------------------------------ event choreography
  const handlers = {
    async round(ev) {
      safe(() => hud.setRound({ round: ev.round, maxRounds: live.maxRounds, priority: ev.priority, phase: 'resolving', clock: null, deadlineMs: 0 }));
      safe(() => hud.banner(`Round ${ev.round}`, { kind: 'round', ms: 900 }));
      safe(() => audio?.stinger('round'));
      safe(() => audio?.setIntensity(0.85));
      rig.overview();
      await clock.wait(450);
    },
    async upkeep(ev) {
      for (const r of ev.regen || []) {
        const u = L(r.unit), v = U(r.unit); if (!u || !v) continue;
        u.hp = r.hp; applyStatus(r.unit);
        safe(() => fx.heal(v.chest())); safe(() => fx.floatText(v.head(), `+${r.amount}`, { kind: 'heal', side: u.side }));
      }
      for (const s of ev.shields || []) { const u = L(s.unit); if (u) { u.shield = s.shield; applyStatus(s.unit); } }
      for (const o of ev.objects || []) {
        const lo = live.objects.find((x) => x.id === o.object); if (lo) { lo.ready = o.ready; if (o.ready) lo.cooldown = 0; }
        safe(() => world.prop(o.object)?.setState({ ...lo, ready: o.ready }));
      }
      // cooldowns tick in upkeep; the snapshot at the end of the round re-syncs the exact values
      pushHud();
      if ((ev.regen || []).length) await clock.wait(350);
    },
    async turn(ev) {
      for (const v of units.values()) safe(() => v.setActive(false));
      const v = U(ev.unit); if (!v) return;
      safe(() => v.setActive(true));
      safe(() => hud.focusUnit(ev.unit));
      rig.lookAt(v.object3D.position);
      await clock.wait(220);
    },
    async rejected() { sfx('ui_click', { gain: 0.5 }); },
    async move(ev) {
      const v = U(ev.unit), u = L(ev.unit); if (!v || !u || !ev.path || ev.path.length < 2) return;
      const pts = ev.path.slice(1).map(cell);
      const end = ev.path[ev.path.length - 1];
      rig.lookAt(pts[pts.length - 1]);
      const stepper = setInterval(() => sfx('step', { side: u.side, pan: pan(v.object3D.position), gain: 0.6 }), 230);
      await settle(v.walk(pts, 230), 400 + pts.length * 420);
      clearInterval(stepper);
      u.x = end[0]; u.y = end[1];
    },
    async attack(ev) {
      const to = cell(ev.to);
      const target = ev.targetKind === 'unit' ? U(ev.target) : null;
      const aim = target ? target.chest() : (safe(() => world.prop(ev.target)?.top()) || to.clone().setY(to.y + 1));
      if (ev.style === 'turret') {
        const prop = world.prop(ev.object); if (!prop) return;
        const side = sideOfProp(ev.object);
        rig.lookAt(prop.pos, to);
        safe(() => prop.pulse('fire')); sfx('turret', { side, pan: pan(prop.pos) });
        await settle(fx.projectile(prop.top(), aim, { side, style: 'turret' }), 1500);
        return;
      }
      const v = U(ev.unit), u = L(ev.unit); if (!v || !u) return;
      rig.lookAt(v.object3D.position, to, true);
      safe(() => v.face(to));
      const ranged = ev.style === 'ranged' || ev.style === 'deadeye' || (ev.style === 'overwatch' && attackKind(u.cls) === 'ranged');
      if (ev.style === 'overwatch') safe(() => fx.floatText(v.head(), 'OVERWATCH', { kind: 'info', side: u.side }));
      if (ranged) {
        const style = ev.style === 'deadeye' ? 'deadeye' : (PROJECTILE[u.cls] || 'rail');
        await settle(v.attack(ev.style === 'deadeye' ? 'deadeye' : 'ranged', aim), 2200);
        sfx(style, { side: u.side, pan: pan(v.object3D.position) });
        await settle(fx.projectile(v.muzzle(), aim, { side: u.side, style }), 1500);
      } else {
        await settle(v.attack('melee', aim), 1800);
        sfx('melee', { side: u.side, pan: pan(to) });
        safe(() => fx.slash(aim, v.object3D.position, { side: u.side }));
      }
    },
    async damage(ev) {
      const u = L(ev.target), v = U(ev.target); if (!u || !v) return;
      u.hp = ev.hp; u.shield = ev.shield;
      const tags = ev.tags || [];
      const kind = tags.includes('shieldbreak') ? 'shieldbreak' : ev.source === 'thorn' ? 'thorn'
        : ev.shieldAbsorbed > 0 && ev.shieldAbsorbed >= ev.amount ? 'shield' : tags.includes('glance') ? 'glance' : tags.includes('plate') ? 'plate' : 'hit';
      const from = U(ev.source)?.object3D.position || safe(() => world.prop(ev.source)?.pos) || null;
      safe(() => v.hurt({ amount: ev.amount, shieldAbsorbed: ev.shieldAbsorbed, tags, from, lethal: ev.lethal }));
      safe(() => fx.impact(v.chest(), { side: u.side, kind }));
      const big = ev.amount >= 40;
      safe(() => fx.floatText(v.head(), `-${ev.amount}`, { kind: big ? 'big' : ev.shieldAbsorbed >= ev.amount ? 'shield' : 'damage', side: u.side }));
      sfx(kind === 'hit' ? 'hit' : kind, { side: u.side, pan: pan(v.object3D.position) });
      rig.addShake(big ? 0.5 : 0.22);
      applyStatus(ev.target); pushHud();
      const src = L(ev.source); if (src) live.score[src.side].damage += ev.amount;
      await clock.wait(big ? 420 : 300);
    },
    async objectDamage(ev) {
      const lo = live.objects.find((o) => o.id === ev.object); if (lo) { lo.hp = ev.hp; lo.destroyed = ev.destroyed; }
      const prop = world.prop(ev.object); if (!prop) return;
      safe(() => prop.pulse('hit')); safe(() => prop.setState({ ...lo, hp: ev.hp, destroyed: ev.destroyed }));
      safe(() => fx.impact(prop.top(), { side: null, kind: 'hit' }));
      sfx('hit', { pan: pan(prop.pos) });
      await clock.wait(200);
    },
    async explode(ev) {
      const at = cell(ev.at);
      rig.lookAt(at, null, true); rig.addShake(0.9);
      safe(() => world.prop(ev.object)?.pulse('explode'));
      safe(() => world.flash('#ffb060', 140));
      sfx('explode', { pan: pan(at) });
      await settle(fx.explosion(at, ev.radius), 1600);
    },
    async push(ev) {
      const v = U(ev.unit), u = L(ev.unit); if (!v || !u) return;
      sfx('push', { pan: pan(v.object3D.position) });
      await settle(v.shove(cell(ev.to)), 900);
      u.x = ev.to[0]; u.y = ev.to[1];
    },
    async ability(ev) {
      const v = U(ev.unit), u = L(ev.unit); if (!v || !u) return;
      const name = CLASSES[u.cls].ability.name;
      safe(() => fx.floatText(v.head(), name.toUpperCase(), { kind: 'info', side: u.side }));
      u.cooldown = CLASSES[u.cls].ability.cooldown;
      const t = ev.target ? U(ev.target) : null;
      if (ev.ability === 'bulwark' || ev.ability === 'mend') {
        if (t) safe(() => v.face(t.object3D.position));
        await settle(v.cast(ev.ability, t ? t.chest() : null), 1800);
        sfx(ev.ability === 'mend' ? 'heal' : 'bulwark', { side: u.side, pan: pan(v.object3D.position) });
      } else {
        await clock.wait(250);       // deadeye / blink animate through the attack / blink events that follow
      }
      applyStatus(ev.unit); pushHud();
    },
    async blink(ev) {
      const v = U(ev.unit), u = L(ev.unit); if (!v || !u) return;
      const from = cell(ev.from), to = cell(ev.to);
      sfx('blink', { side: u.side, pan: pan(from) });
      safe(() => fx.blink(from, u.side));
      await settle(v.vanish(), 700);
      rig.lookAt(to, null, true);
      safe(() => fx.blink(to, u.side));
      await settle(v.appear(to), 700);
      u.x = ev.to[0]; u.y = ev.to[1];
    },
    async heal(ev) {
      const u = L(ev.target), v = U(ev.target); if (!u || !v) return;
      u.hp = ev.hp;
      const src = L(ev.source); if (src) live.score[src.side].healing += ev.amount;
      safe(() => fx.heal(v.chest())); safe(() => fx.floatText(v.head(), `+${ev.amount}`, { kind: 'heal', side: u.side }));
      sfx('heal', { side: u.side, pan: pan(v.object3D.position) });
      applyStatus(ev.target); pushHud();
      await clock.wait(380);
    },
    async buff(ev) {
      const u = L(ev.unit), v = U(ev.unit); if (!u || !v) return;
      if (ev.buff === 'overcharge') u.buffs.overcharge = ev.on ? Math.max(u.buffs.overcharge || 0, 2) : 0; else u.buffs[ev.buff] = !!ev.on;
      if (ev.on) { safe(() => fx.buff(v.object3D.position, ev.buff, u.side)); sfx(ev.buff === 'guard' ? 'guard' : ev.buff === 'bulwark' ? 'bulwark' : 'core', { side: u.side, pan: pan(v.object3D.position) }); }
      applyStatus(ev.unit); pushHud();
      if (ev.on) await clock.wait(260);
    },
    async interact(ev) {
      const v = U(ev.unit), u = L(ev.unit), prop = world.prop(ev.object); if (!v || !u || !prop) return;
      rig.lookAt(v.object3D.position, prop.pos, true);
      safe(() => v.face(prop.pos)); safe(() => prop.pulse('use'));
      sfx(ev.kind === 'turret' ? 'capture' : ev.kind, { side: u.side, pan: pan(prop.pos) });
      await clock.wait(420);
    },
    async capture(ev) {
      const lo = live.objects.find((o) => o.id === ev.object); if (lo) lo.owner = ev.owner;
      const prop = world.prop(ev.object); if (!prop) return;
      safe(() => prop.setState({ ...lo, owner: ev.owner })); safe(() => prop.pulse('capture')); safe(() => fx.capture(prop.top(), ev.owner));
      await clock.wait(350);
    },
    async teleport(ev) {
      const v = U(ev.unit), u = L(ev.unit); if (!v || !u) return;
      const from = cell(ev.from), to = cell(ev.to);
      for (const id of ev.via || []) safe(() => world.prop(id)?.pulse('teleport'));
      sfx('portal', { side: u.side, pan: pan(from) });
      safe(() => fx.portal(from, to));
      await settle(v.vanish(), 700);
      rig.lookAt(to, null, true);
      await settle(v.appear(to), 700);
      u.x = ev.to[0]; u.y = ev.to[1];
    },
    async objectState(ev) {
      const lo = live.objects.find((o) => o.id === ev.object); if (lo) { lo.ready = ev.ready; lo.cooldown = ev.cooldown; }
      safe(() => world.prop(ev.object)?.setState({ ...lo, ready: ev.ready, cooldown: ev.cooldown }));
    },
    async death(ev) {
      const v = U(ev.unit), u = L(ev.unit); if (!v || !u) return;
      u.alive = false; u.hp = 0;
      const killer = L(ev.by); if (killer) live.score[killer.side].kills += 1;
      rig.lookAt(v.object3D.position, null, true); rig.addShake(0.6);
      sfx('death', { side: u.side, pan: pan(v.object3D.position) });
      safe(() => fx.deathBurst(v.chest(), u.side));
      if (!firstBlood) { firstBlood = true; safe(() => hud.banner('First blood', { kind: 'kill', ms: 1300 })); safe(() => audio?.stinger('firstblood')); }
      else safe(() => hud.banner(`${u.name} is down`, { kind: 'kill', ms: 1000 }));
      applyStatus(ev.unit); pushHud();
      await settle(v.die(), 2200);
    },
    async hazard() {
      safe(() => hud.banner(`${ARENAS[arenaId]?.hazardName || 'Hazards'} erupt`, { kind: 'warn', ms: 1100 }));
      rig.overview(); rig.addShake(0.5);
      sfx('hazard');
      await settle(world.eruptHazards(), 1500);
    },
    async dominion(ev) {
      live.score.sol.dominion = ev.score.sol; live.score.umb.dominion = ev.score.umb;
      safe(() => world.setZone(ev.side));
      if (ev.side) {
        safe(() => fx.dominion(world.cellPos(7, 7), ev.side));
        safe(() => audio?.stinger('dominion'));
        rig.overview();
      }
      pushHud();
      if (ev.side) await clock.wait(500);
    },
    async ring(ev) {
      live.ring.inset = ev.inset;
      safe(() => hud.banner('The ring closes in', { kind: 'warn', ms: 1200 }));
      sfx('ring'); rig.overview();
      safe(() => world.setRing(ev.inset, true));
      pushHud();
      await clock.wait(900);
    },
    async recon(ev) { safe(() => fx.reconPing(cell(ev.at), ev.radius, ev.side)); sfx('recon'); await clock.wait(400); },
    async say(ev) { safe(() => hud.say(ev.side, ev.text)); },
    async end() { for (const v of units.values()) safe(() => v.setActive(false)); safe(() => hud.focusUnit(null)); },
  };

  /** Replay one round. Resolves when the choreography is finished and the board matches `stateAfter`. */
  async function playRound(events, stateAfter) {
    for (const ev of events) {
      const line = safe(() => describe(ev, who, { arenaId }));
      if (line) safe(() => hud.log(line.text, line.kind));
      const h = handlers[ev.t];
      if (h) { try { await h(ev); } catch (e) { console.warn('[stage] event failed', ev.t, e); } }
    }
    for (const v of units.values()) safe(() => v.setActive(false));
    safe(() => hud.focusUnit(null));
    syncState(stateAfter);
    rig.overview();
    safe(() => audio?.setIntensity(0.25));
  }

  function update(dt, t) { for (const v of units.values()) safe(() => v.update(dt, t)); }

  return { spawn, syncState, setArena, playRound, update, clearUnits, units, get live() { return live; } };
}
