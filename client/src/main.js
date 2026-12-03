// ECLIPSE PROTOCOL — the director. Wires the world, fighters, effects, HUD, sound and the match server together.
//   setup screen (live 3D preview)  ->  POST /api/match  ->  SSE stream  ->  playback  ->  results
import { DEFAULT_CONFIG, CLASSES, CLASS_ORDER, SIDE_IDS, unitId, cellName } from '/shared/data.js';
import { buildArena, SPAWNS } from '/shared/arenas.js';
import { createWorld } from '/src/world/world.js';
import { createFx } from '/src/fx/fx.js';
import { mountSetup } from '/src/ui/setup.js';
import { mountHud } from '/src/ui/hud.js';
import { createCameraRig } from '/src/director/camera.js';
import { createStage } from '/src/director/playback.js';
import { runBriefing, briefingEnabled, prefetchBriefing } from '/src/director/briefing.js';

const canvas = document.getElementById('stage');
const uiRoot = document.getElementById('ui-root');
const boot = document.getElementById('boot');
const fatalBox = document.getElementById('fatal');
const fatal = (msg) => { fatalBox.style.display = 'block'; fatalBox.textContent = String(msg); console.error(msg); };
window.addEventListener('error', (e) => console.error('[page]', e.message));

// ---------------------------------------------------------------- scaled clock (playback speed)
const clock = {
  speed: 1, boost: 1, now: 0, waiters: [],
  wait(ms) { return new Promise((resolve) => this.waiters.push({ at: this.now + ms, resolve })); },
  tick(dtMs) {
    this.now += dtMs;
    if (!this.waiters.length) return;
    const due = this.waiters.filter((w) => w.at <= this.now);
    if (due.length) { this.waiters = this.waiters.filter((w) => w.at > this.now); due.forEach((w) => w.resolve()); }
  },
};

const api = async (path, body) => {
  const res = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${path} failed (${res.status})`);
  return data;
};

/** A state-shaped object for the setup preview: both squads standing at their spawn cells. */
function previewState(config) {
  const units = [];
  for (const side of SIDE_IDS) for (const cls of CLASS_ORDER) {
    if (!config.roster.includes(cls)) continue;
    const p = SPAWNS[side][cls], c = CLASSES[cls];
    units.push({ id: unitId(side, cls), side, cls, name: c.callsign[side], x: p.x, y: p.y, cell: cellName(p.x, p.y), hp: c.hp, maxHp: c.hp,
      shield: 0, maxShield: 0, alive: true, cooldown: 0, buffs: { guard: false, bulwark: false, overcharge: 0 }, onHigh: false, seenByEnemy: true });
  }
  return { round: 1, maxRounds: config.maxRounds, priority: 'sol', over: false, winner: null, winReason: null, units, objects: [],
    hazard: { cells: [], firesThisRound: false, firesIn: 3 }, ring: { inset: 0, nextShrinkRound: null },
    score: { sol: { dominion: 0, damage: 0, kills: 0, healing: 0 }, umb: { dominion: 0, damage: 0, kills: 0, healing: 0 } }, dominionToWin: 5 };
}

async function main() {
  const world = await createWorld(canvas, { quality: new URLSearchParams(location.search).get('quality') || 'high' });
  const fx = createFx(world.scene);
  const rig = createCameraRig(world.camera, canvas);
  let audio = null;
  try { audio = (await import('/src/audio/audio.js')).createAudio(); } catch (e) { console.warn('audio unavailable', e); }
  const unlock = () => { try { audio?.unlock(); } catch { /* ignore */ } };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });

  let hud = null, setup = null, source = null, matchId = null;
  let config = structuredClone(DEFAULT_CONFIG);
  let meta0 = null;
  let arenaKey = '';
  let stage = createStage({ world, fx, audio, hud: null, rig, clock });

  // ---- render loop
  const resize = () => { const w = innerWidth, h = innerHeight; world.resize(w, h); };
  addEventListener('resize', resize); resize();
  let last = performance.now(), elapsed = 0;
  function frame(nowMs) {
    const raw = Math.min(0.1, (nowMs - last) / 1000); last = nowMs;
    const dt = raw * clock.speed * clock.boost;
    elapsed += dt;
    clock.tick(dt * 1000);
    try {
      world.update(dt, elapsed); stage.update(dt, elapsed); fx.update(dt, elapsed); rig.update(raw); world.render();
    } catch (e) { fatal(`render loop: ${e.stack || e}`); return; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  async function showArena(cfg, state) {
    const key = JSON.stringify([cfg.arena, cfg.items]);
    if (key !== arenaKey) {
      arenaKey = key;
      stage.clearUnits();
      await world.setArena(buildArena(cfg.arena, cfg.items));
      try { audio?.setArena(cfg.arena); } catch { /* ignore */ }
    }
    stage.setArena(cfg.arena);
    world.setRing(0, false); world.setZone(null); world.setHazard({ warning: false, active: false });
    stage.spawn(state, { sol: cfg.sides.sol.armor, umb: cfg.sides.umb.armor });
  }

  // ---- setup screen
  let previewTimer = 0, voiceTimer = 0;
  // make the announcer clips for the chosen setup once it has stopped changing for 2 seconds (cached clips cost nothing)
  const warmVoice = (cfg) => { clearTimeout(voiceTimer); if (meta0?.voice && briefingEnabled()) voiceTimer = setTimeout(() => prefetchBriefing(cfg), 2000); };
  async function openSetup(meta) {
    closeStream();
    hud?.destroy(); hud = null;
    stage.clearUnits();                       // the old stage's fighters must leave the scene with it
    stage = createStage({ world, fx, audio, hud: null, rig, clock });
    clock.speed = 1; clock.boost = 1;
    rig.setMode('auto'); rig.setDrift(0.08); rig.overview();
    try { audio?.setIntensity(0.15); } catch { /* ignore */ }
    await showArena(config, previewState(config));
    warmVoice(config);
    setup = mountSetup(uiRoot, {
      meta, config,
      onPreview: (cfg) => { clearTimeout(previewTimer); previewTimer = setTimeout(() => { config = cfg; showArena(cfg, previewState(cfg)).catch(fatal); }, 180); warmVoice(cfg); },
      onStart: async (cfg) => {
        config = cfg; unlock();
        clearTimeout(previewTimer);
        await showArena(cfg, previewState(cfg)).catch(() => {});
        // spoken briefing first (the Start click is the user gesture the browser needs to allow speech)
        if (briefingEnabled() || new URLSearchParams(location.search).get('briefing')) {
          uiRoot.style.display = 'none';
          await runBriefing(cfg, { rig, world });
          uiRoot.style.display = '';
        }
        setup.setBusy(true);
        try { const { matchId: id } = await api('/api/match', { config: cfg }); setup.destroy(); setup = null; startMatch(id, meta); }
        catch (e) { setup.setBusy(false); setup.showError(e.message); }
      },
    });
    // the setup screen remembers the last setup: show that arena and squad, not the defaults
    try { const saved = setup.getConfig(); if (JSON.stringify(saved) !== JSON.stringify(config)) { config = saved; await showArena(config, previewState(config)); warmVoice(config); } } catch { /* ignore */ }
  }

  // ---- match
  function closeStream() { if (source) { source.close(); source = null; } matchId = null; }

  function startMatch(id, meta) {
    matchId = id;
    rig.setDrift(0.03);
    hud = mountHud(uiRoot, {
      onSpeed: (m) => { clock.speed = m; },
      onCamera: (m) => rig.setMode(m),
      onMute: (m) => { try { audio?.setMuted(m); } catch { /* ignore */ } },
      onStop: () => api(`/api/match/${id}/stop`, {}).catch(() => {}),
    });
    stage.clearUnits();                       // remove the setup preview's fighters (else every fighter shows twice)
    stage = createStage({ world, fx, audio, hud, rig, clock });

    const queue = [];           // round_result / match_end, played strictly in order
    let playing = false, started = false, ended = false;
    async function pump() {
      if (playing) return; playing = true;
      while (queue.length && matchId === id) {
        clock.boost = queue.length > 2 ? 2.5 : queue.length > 1 ? 1.6 : 1;      // catch up if the server is ahead (metronome)
        const item = queue.shift();
        if (item.type === 'round') {
          await stage.playRound(item.msg.events, item.msg.state);
          api(`/api/match/${id}/ack`, { round: item.msg.round }).catch(() => {});
        } else if (item.type === 'end') {
          const m = item.msg;
          try { audio?.stinger(m.winner === 'draw' ? 'draw' : 'victory'); audio?.setIntensity(0.1); } catch { /* ignore */ }
          rig.setDrift(0.12); rig.overview();
          hud.showResults(m, {
            onRematch: () => rematch(config, meta),
            onSwapSides: () => rematch({ ...config, sides: { sol: config.sides.umb, umb: config.sides.sol } }, meta),
            onNewSetup: () => openSetup(meta).catch(fatal),
          });
        }
      }
      clock.boost = 1; playing = false;
    }

    source = new EventSource(`/api/match/${id}/events`);
    let ready; const whenReady = new Promise((r) => { ready = r; });      // everything waits for match_start to finish building
    const listen = (name, fn) => source.addEventListener(name, (e) => { if (matchId !== id) return; try { fn(JSON.parse(e.data)); } catch (err) { console.error(name, err); } });
    const on = (name, fn) => listen(name, (m) => whenReady.then(() => { if (matchId === id) { try { fn(m); } catch (err) { console.error(name, err); } } }));
    listen('match_start', async (m) => {
      if (started) return; started = true;
      config = m.config;
      try { await showArena(m.config, m.state); stage.syncState(m.state); hud.start(m); hud.setState(m.state); }
      catch (err) { fatal(`match_start: ${err.stack || err}`); }
      ready();
    });
    on('round_begin', (m) => {
      if (queue.length || playing) return;      // still showing an earlier round: the HUD catches up after playback
      hud.setRound({ round: m.round, maxRounds: m.state.maxRounds, priority: m.state.priority, phase: 'thinking', deadlineMs: m.deadlineMs, clock: m.clock });
      world.setHazard({ warning: !!m.state.hazard.firesThisRound, active: false });
    });
    on('think', (m) => {
      hud.think(m);
      if (m.phase === 'order') { try { audio?.play('order', { side: m.side, gain: 0.5 }); } catch { /* ignore */ } }
    });
    on('round_result', (m) => { queue.push({ type: 'round', msg: m }); pump(); });
    on('match_end', (m) => { ended = true; queue.push({ type: 'end', msg: m }); pump(); source?.close(); });
    // the browser retries by itself; CLOSED means the server no longer knows this match (it was restarted): go back to setup and say so
    source.onerror = () => {
      if (!source || source.readyState !== EventSource.CLOSED || matchId !== id) return;
      setTimeout(() => { if (matchId !== id || ended) return; openSetup(meta).then(() => setup?.showError('The match server lost this match (it was restarted or stopped). Start a new one.')).catch(fatal); }, 1500);
    };
  }

  async function rematch(cfg, meta) {
    closeStream(); hud?.destroy(); hud = null;
    config = cfg;
    try { const { matchId: id } = await api('/api/match', { config: cfg }); startMatch(id, meta); }
    catch (e) { await openSetup(meta); setup?.showError(e.message); }
  }

  // ---- go
  const meta = await api('/api/meta');
  meta0 = meta;
  config = { ...structuredClone(meta.defaults || DEFAULT_CONFIG) };
  // ?demo=1 starts a free bot-vs-bot match immediately (used for automated checks)
  const q = new URLSearchParams(location.search);
  if (q.get('demo')) {
    config.sides.sol.model = 'bot-drill'; config.sides.umb.model = 'bot-drill';
    if (q.get('arena')) config.arena = q.get('arena');
    const { matchId: id } = await api('/api/match', { config });
    startMatch(id, meta);
  } else {
    await openSetup(meta);
  }
  boot.classList.add('gone');
  window.__game = { world, fx, rig, clock, get stage() { return stage; }, get hud() { return hud; }, get config() { return config; } };
}

main().catch((e) => { boot.classList.add('gone'); fatal(`Could not start: ${e.stack || e}`); });
