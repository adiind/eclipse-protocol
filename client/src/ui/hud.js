// ECLIPSE PROTOCOL — in-match HUD. (UI owner)
//
//   const hud = mountHud(root, { onSpeed, onCamera, onMute, onStop });
//   hud.start(matchStart); hud.setState(state); hud.setRound({...}); hud.think(msg); hud.log(text, kind);
//   hud.focusUnit(id); hud.banner(text, { kind, ms }); hud.say(side, text); hud.showResults(matchEnd, {...}); hud.destroy();
import { SIDES, SIDE_IDS, MODELS, ARMORS, ARENAS, CLASSES, RULES } from '/shared/data.js';
import { h, applySideTokens, mountTooltip, money, compact, secs } from './dom.js';
import { icon, portrait } from './icons.js';

const TOOL_ICON = { move: 'move', attack: 'attack', ability: 'ability', interact: 'interact', guard: 'guard', recon: 'recon', taunt: 'taunt', remember: 'remember' };
const SILENT_TOOLS = new Set(['taunt', 'remember']);
const LOG_MAX = 60;

/** @param {HTMLElement} root */
export function mountHud(root, cb = {}) {
  root.classList.add('ep-ui', 'ep-hud');
  applySideTokens(root);
  const tooltip = mountTooltip(root);
  let destroyed = false;
  let arenaId = 'coliseum', cfg = null, clock = 'sync', maxRounds = 20, dominionToWin = RULES.dominionToWin;
  let roundInfo = null, deadlineAt = 0, phase = 'thinking', lastState = null, focus = null;
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };

  // ------------------------------------------------------------------ top centre
  const roundNum = h('b.ep-num', '-'); const roundMax = h('span.ep-num', '/ -');
  const phaseChip = h('span.hd-phase', 'Waiting');
  const clockOut = h('span.hd-clock.ep-num', '--');
  const prio = h('span.hd-prio', 'Priority -');
  const pips = {};
  const pipRow = (side) => {
    const row = h('span.hd-pips', { dataset: { side } });
    pips[side] = { row, n: h('b.ep-num', '0') };
    return h('span.hd-dom', { dataset: { side } }, h('i', SIDES[side].name), row, pips[side].n);
  };
  const hazardChip = h('span.hd-chip.is-hazard', { hidden: true });
  const ringChip = h('span.hd-chip.is-ring', { hidden: true });
  const top = h('div.hd-top.ep-panel.px2',
    h('div.hd-top-main',
      h('span.hd-round', h('i', 'Round'), roundNum, roundMax),
      h('span.hd-sep'), phaseChip, clockOut, h('span.hd-sep'), prio),
    h('div.hd-top-dom', pipRow('sol'), h('span.hd-dom-title', icon('relic'), 'Dominion'), pipRow('umb')),
    h('div.hd-top-chips', hazardChip, ringChip));

  // ------------------------------------------------------------------ commander panels
  const C = {};
  function buildCommander(side) {
    const S = SIDES[side];
    const c = C[side] = { side, unitCards: new Map(), mindText: '', startedAt: 0, ticking: false, done: false, orders: [] };
    c.title = h('b', S.name); c.model = h('span.hd-model', '-'); c.meta = h('span.hd-meta', '-');
    c.status = h('div.hd-status', h('span.hd-dot'), h('span.hd-status-text', 'Waiting'));
    c.statusText = c.status.querySelector('.hd-status-text');
    c.mind = h('div.hd-mind-body'); c.mindLabel = h('span', 'Mind');
    c.mindBox = h('div.hd-mind', h('div.hd-mind-label', icon('eyes'), c.mindLabel), c.mind);
    c.orderRow = h('div.hd-orders');
    c.stats = {};
    const stat = (k, lbl) => { const v = h('b.ep-num', '0'); c.stats[k] = v; return h('span', { dataset: { stat: k } }, h('i', lbl), v); };
    c.statRow = h('div.hd-stats', stat('calls', 'Calls'), stat('lat', 'Avg'), stat('tok', 'Tokens'), stat('cost', 'Cost'));
    c.units = h('div.hd-units');
    c.el = h('section.hd-cmd.ep-panel.px2', { dataset: { side }, 'aria-label': `${S.name} commander` },
      h('header.hd-cmd-head',
        h('span.hd-emblem', h('img', { src: `/assets/ui/emblem-${side}.jpg`, alt: '', draggable: 'false' })),
        h('div.hd-cmd-title', c.title, c.model), c.meta),
      c.status, c.mindBox, c.orderRow, c.statRow, c.units);
    return c;
  }
  const left = buildCommander('sol'), right = buildCommander('umb');

  // ------------------------------------------------------------------ bottom: bubbles, log, controls
  const bubbles = h('div.hd-bubbles');
  const logEl = h('div.hd-log', { role: 'log', 'aria-live': 'off' });
  const seg = (items, onPick, initial) => {
    const el = h('div.ep-seg.px1', { role: 'radiogroup' });
    const btns = items.map(([v, label]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === initial),
      onclick: (e) => { btns.forEach((x) => x.setAttribute('aria-checked', String(x === e.currentTarget))); onPick(v); } }, label));
    el.append(...btns);
    return el;
  };
  const speedSeg = seg([[1, '1x'], [2, '2x'], [4, '4x']], (v) => cb.onSpeed && cb.onSpeed(v), 1);
  const camSeg = seg([['auto', 'Auto'], ['top', 'Top'], ['free', 'Free']], (v) => cb.onCamera && cb.onCamera(v), 'auto');
  let muted = false;
  const muteBtn = h('button.ep-btn.px1.hd-mute', { type: 'button', 'aria-pressed': 'false', 'aria-label': 'Mute', onclick: () => {
    muted = !muted; muteBtn.setAttribute('aria-pressed', String(muted)); muteBtn.replaceChildren(icon(muted ? 'mute' : 'speaker'), muted ? 'Muted' : 'Sound');
    cb.onMute && cb.onMute(muted); } }, icon('speaker'), 'Sound');
  let armed = 0;
  const stopBtn = h('button.ep-btn.is-danger.px1.hd-stop', { type: 'button', onclick: () => {
    if (!armed) { armed = later(() => { armed = 0; stopBtn.classList.remove('is-armed'); stopLbl.textContent = 'Stop'; }, 3000); stopBtn.classList.add('is-armed'); stopLbl.textContent = 'Sure?'; return; }
    clearTimeout(armed); armed = 0; stopBtn.classList.remove('is-armed'); stopLbl.textContent = 'Stop'; cb.onStop && cb.onStop(); } });
  const stopLbl = h('span', 'Stop'); stopBtn.append(icon('stop'), stopLbl);
  const controls = h('div.hd-controls', h('span.hd-ctl-lbl', 'Speed'), speedSeg, h('span.hd-ctl-lbl', icon('camera')), camSeg, muteBtn, stopBtn);
  const bottom = h('div.hd-bottom', bubbles, h('div.hd-log-wrap.ep-panel.px1', logEl), controls);

  const bannerEl = h('div.hd-banner', { 'aria-live': 'polite' });
  const resultsEl = h('div.hd-results-layer', { hidden: true });
  root.append(top, left.el, right.el, bottom, bannerEl, resultsEl);

  // ------------------------------------------------------------------ helpers
  const modelOf = (id) => MODELS.find((m) => m.id === id);
  function setStatus(c, kind, text) {
    c.status.dataset.kind = kind;
    c.statusText.textContent = text;
  }
  function tickStatus() {
    const now = performance.now();
    for (const c of Object.values(C)) if (c.ticking) setStatus(c, 'thinking', `Thinking ${((now - c.startedAt) / 1000).toFixed(1)}s`);
    if (deadlineAt) {
      const left = Math.max(0, (deadlineAt - Date.now()) / 1000);
      clockOut.textContent = phase !== 'thinking' ? '' : `${Math.ceil(left)}s`;
      clockOut.classList.toggle('is-low', phase === 'thinking' && left <= 10);
    }
  }
  const ticker = setInterval(tickStatus, 100);

  function renderPips(side, n) {
    const p = pips[side];
    if (p.row.childElementCount !== dominionToWin) { p.row.replaceChildren(...Array.from({ length: dominionToWin }, () => h('i'))); }
    [...p.row.children].forEach((el, i) => el.classList.toggle('is-on', i < n));
    p.n.textContent = String(n);
  }
  renderPips('sol', 0); renderPips('umb', 0);

  function renderUnits(state) {
    for (const side of SIDE_IDS) {
      const c = C[side];
      const us = state.units.filter((u) => u.side === side);
      const have = [...c.unitCards.keys()].join(',');
      if (have !== us.map((u) => u.id).join(',')) {
        c.unitCards.clear(); c.units.replaceChildren();
        for (const u of us) {
          const k = { u };
          k.hp = h('i'); k.sh = h('i'); k.hpTxt = h('b.ep-num'); k.cd = h('span.hd-cd'); k.buffs = h('span.hd-buffs');
          k.el = h('div.hd-unit', { dataset: { unit: u.id, tipTitle: `${u.name} the ${CLASSES[u.cls].name}`, tip: `${CLASSES[u.cls].role}. ${CLASSES[u.cls].ability.name}: ${CLASSES[u.cls].ability.text}` } },
            h('span.hd-unit-art', portrait(u.cls, 's32')),
            h('div.hd-unit-main',
              h('div.hd-unit-top', h('b.hd-unit-name', u.name), h('span.hd-unit-id', u.id), k.buffs, k.cd, k.hpTxt),
              h('div.hd-bar.is-hp', k.hp), h('div.hd-bar.is-sh', k.sh)));
          c.unitCards.set(u.id, k); c.units.append(k.el);
        }
      }
      for (const u of us) {
        const k = c.unitCards.get(u.id); k.u = u;
        k.hp.style.width = `${Math.max(0, (u.hp / u.maxHp) * 100)}%`;
        k.el.dataset.hp = u.hp / u.maxHp < 0.34 ? 'low' : u.hp / u.maxHp < 0.67 ? 'mid' : 'ok';
        k.sh.style.width = u.maxShield ? `${Math.max(0, (u.shield / u.maxShield) * 100)}%` : '0%';
        k.el.querySelector('.hd-bar.is-sh').style.display = u.maxShield ? '' : 'none';
        k.hpTxt.textContent = u.alive ? String(Math.ceil(u.hp)) : 'down';
        if (u.alive && u.maxShield) k.hpTxt.append(h('i.hd-sh-num', { title: 'Aegis shield points left (soaked before health)' }, ` +${Math.ceil(u.shield)}`));
        k.hpTxt.title = u.maxShield ? 'Health, then shield points' : 'Health';
        k.el.classList.toggle('is-dead', !u.alive);
        k.cd.textContent = u.alive && u.cooldown > 0 ? `CD ${u.cooldown}` : '';
        k.cd.hidden = !(u.alive && u.cooldown > 0);
        const b = u.buffs || {};
        k.buffs.replaceChildren(
          ...(b.guard ? [h('em.is-guard', { title: 'Guard' }, icon('guard'))] : []),
          ...(b.bulwark ? [h('em.is-bulwark', { title: 'Bulwark' }, icon('shield'))] : []),
          ...(b.overcharge ? [h('em.is-over', { title: 'Overcharge' }, icon('bolt'), String(b.overcharge))] : []));
        k.el.classList.toggle('is-focus', focus === u.id);
      }
    }
  }

  function refreshCommander(side, info) {
    const c = C[side];
    const m = modelOf(info.model);
    c.model.textContent = info.label || (m && m.label) || info.model;
    const a = ARMORS[info.armor];
    c.meta.replaceChildren(
      h('span.hd-tag', info.kind === 'bot' ? 'scripted' : `effort ${info.effort}`),
      h('span.hd-tag', icon(info.armor, 's16'), a ? a.name : info.armor));
  }

  // ------------------------------------------------------------------ public API
  const api = {
    start(ms) {
      if (destroyed) return;
      cfg = ms.config || {}; arenaId = cfg.arena || arenaId; clock = cfg.clock || 'sync'; maxRounds = cfg.maxRounds || maxRounds;
      dominionToWin = (ms.state && ms.state.dominionToWin) || RULES.dominionToWin;
      for (const side of SIDE_IDS) {
        const info = (ms.commanders && ms.commanders[side]) || { model: cfg.sides && cfg.sides[side] && cfg.sides[side].model, effort: cfg.sides && cfg.sides[side] && cfg.sides[side].effort, armor: cfg.sides && cfg.sides[side] && cfg.sides[side].armor };
        refreshCommander(side, info);
        const c = C[side];
        c.mind.replaceChildren(); c.orderRow.replaceChildren(); c.mindText = '';
        c.ticking = false; setStatus(c, 'idle', 'Waiting for round 1');
        Object.values(c.stats).forEach((v) => { v.textContent = '0'; }); c.stats.cost.textContent = '$0.00'; c.stats.lat.textContent = '-';
        renderPips(side, 0);
      }
      roundMax.textContent = `/ ${maxRounds}`;
      logEl.replaceChildren(); bubbles.replaceChildren(); resultsEl.hidden = true; resultsEl.replaceChildren();
      root.classList.add('is-live');
      if (ms.state) api.setState(ms.state);
    },
    setState(state) {
      if (destroyed || !state) return;
      lastState = state;
      dominionToWin = state.dominionToWin || dominionToWin;
      if (state.maxRounds) { maxRounds = state.maxRounds; roundMax.textContent = `/ ${maxRounds}`; }
      for (const side of SIDE_IDS) renderPips(side, (state.score && state.score[side] && state.score[side].dominion) || 0);
      renderUnits(state);
      const a = ARENAS[arenaId] || ARENAS.coliseum;
      const hz = state.hazard;
      if (hz && hz.cells && hz.cells.length) {
        hazardChip.hidden = false;
        const soon = hz.firesThisRound || hz.firesIn <= 1;
        hazardChip.classList.toggle('is-alert', !!soon);
        hazardChip.replaceChildren(icon('hazards'), soon ? `${a.hazardName} fire this round` : `${a.hazardName} in ${hz.firesIn}`);
      } else hazardChip.hidden = true;
      const rg = state.ring;
      if (rg && (!cfg || !cfg.items || cfg.items.ring !== false)) {
        ringChip.hidden = false;
        const soon = rg.nextShrinkRound != null && state.round >= rg.nextShrinkRound;
        ringChip.classList.toggle('is-alert', soon || rg.inset > 0);
        ringChip.replaceChildren(icon('ring'), rg.inset > 0 ? `Ring closed ${rg.inset}${rg.nextShrinkRound ? `, next R${rg.nextShrinkRound}` : ''}` : `Ring starts R${rg.nextShrinkRound ?? RULES.ringStartRound}`);
      } else ringChip.hidden = true;
    },
    setRound(r) {
      if (destroyed || !r) return;
      const prevRound = roundInfo && roundInfo.round;
      roundInfo = r; phase = r.phase || 'thinking';
      if (r.clock) clock = r.clock;
      if (r.maxRounds) { maxRounds = r.maxRounds; roundMax.textContent = `/ ${maxRounds}`; }
      roundNum.textContent = String(r.round);
      phaseChip.textContent = phase === 'resolving' ? 'Resolving' : 'Thinking';
      phaseChip.dataset.phase = phase;
      if (r.priority) { prio.replaceChildren(h('i', 'Moves first'), h('b', { dataset: { side: r.priority } }, SIDES[r.priority].name)); }
      if (r.deadlineMs) deadlineAt = r.deadlineMs > 1e12 ? r.deadlineMs : Date.now() + r.deadlineMs;
      else if (phase === 'resolving') deadlineAt = deadlineAt || 0;
      if (r.round !== prevRound && phase === 'thinking') {
        for (const c of Object.values(C)) { c.orderRow.replaceChildren(); c.mind.replaceChildren(); c.mindText = ''; c.done = false; c.mindLabel.textContent = 'Mind'; }
      }
      if (phase === 'resolving') {
        for (const c of Object.values(C)) if (c.ticking) { c.ticking = false; setStatus(c, 'late', 'Late: standing orders'); }
      }
      tickStatus();
    },
    think(m) {
      if (destroyed || !m || !C[m.side]) return;
      const c = C[m.side];
      switch (m.phase) {
        case 'start':
          c.startedAt = performance.now(); c.ticking = true; c.done = false;
          c.mind.replaceChildren(); c.mindText = ''; c.orderRow.replaceChildren();
          c.mindLabel.textContent = 'Mind: thinking';
          if (m.model) c.model.title = m.model;
          setStatus(c, 'thinking', 'Thinking 0.0s');
          break;
        case 'thought': case 'text': {
          const last = c.mind.lastElementChild;
          if (last && last.dataset.kind === m.phase) last.textContent += m.text || '';
          else c.mind.append(h(`p.is-${m.phase}`, { dataset: { kind: m.phase } }, m.text || ''));
          while (c.mind.childElementCount > 12) c.mind.firstElementChild.remove();
          c.mind.scrollTop = c.mind.scrollHeight;
          break;
        }
        case 'order': {
          const rejected = !!m.rejected || (m.order == null && !SILENT_TOOLS.has(m.tool));
          const chip = h('span.hd-order.px1', { class: rejected ? 'is-rejected' : '', dataset: { tool: m.tool, tip: rejected ? `Rejected: ${m.reason || 'the engine could not use this order'}` : '', tipTitle: m.tool } },
            icon(TOOL_ICON[m.tool] || 'ability'), h('span', m.summary || m.tool));
          c.orderRow.append(chip);
          break;
        }
        case 'done': {
          c.ticking = false; c.done = true;
          const t = m.totals || {};
          const missing = (m.missing && m.missing.length) ? ` (${m.missing.length} unit${m.missing.length > 1 ? 's' : ''} no order)` : '';
          setStatus(c, m.warning || missing ? 'warn' : 'done', m.warning ? m.warning : `Answered in ${secs(m.ms || 0)}${missing}`);
          c.mindLabel.textContent = 'Mind';
          c.stats.calls.textContent = String(t.calls ?? 0);
          c.stats.lat.textContent = t.calls ? secs(t.ms / t.calls) : '-';
          c.stats.tok.textContent = compact((t.input || 0) + (t.output || 0));
          c.stats.cost.textContent = money(t.cost || 0);
          break;
        }
        case 'error':
          c.ticking = false; setStatus(c, 'error', m.message || 'Error: standing orders');
          c.mindLabel.textContent = 'Mind';
          c.mind.append(h('p.is-error', m.message || 'Error'));
          c.mind.scrollTop = c.mind.scrollHeight;
          break;
        default: break;
      }
    },
    log(text, kind = 'info') {
      if (destroyed) return;
      const row = h('div.hd-log-row', { dataset: { kind } }, h('i'), text);
      logEl.append(row);
      while (logEl.childElementCount > LOG_MAX) logEl.firstElementChild.remove();
      logEl.scrollTop = logEl.scrollHeight;
    },
    focusUnit(id) {
      focus = id || null;
      for (const c of Object.values(C)) for (const [uid, k] of c.unitCards) k.el.classList.toggle('is-focus', uid === focus);
    },
    banner(text, opts = {}) {
      if (destroyed) return;
      const el = h('div.hd-banner-item', { dataset: { kind: opts.kind || 'info' } }, h('span', text));
      bannerEl.replaceChildren(el);
      el.getBoundingClientRect();
      el.classList.add('is-in');
      later(() => { el.classList.remove('is-in'); el.classList.add('is-out'); later(() => el.remove(), 400); }, opts.ms || 1800);
    },
    say(side, text) {
      if (destroyed || !SIDES[side]) return;
      const b = h('div.hd-bubble.px1', { dataset: { side } }, h('b', SIDES[side].name), h('span', text));
      bubbles.append(b);
      while (bubbles.childElementCount > 3) bubbles.firstElementChild.remove();
      later(() => { b.classList.add('is-out'); later(() => b.remove(), 300); }, Math.min(9000, 3500 + String(text).length * 45));
    },
    showResults(me, handlers = {}) {
      phase = 'over'; phaseChip.textContent = 'Match over'; phaseChip.dataset.phase = 'over'; clockOut.textContent = '';
      if (destroyed) return;
      const w = me.winner;
      const S = SIDES[w];
      const rows = [
        ['Damage dealt', 'damage'], ['Kills by fighters', 'kills'], ['Healing', 'healing'], ['Dominion', 'dominion'],
        ['Orders issued', 'ordersIssued'], ['Orders rejected', 'ordersRejected'], ['Avg decision time', 'avgMs', (v) => secs(v || 0)],
        ['Tokens', 'tokens', null, (s) => (s.tokensIn || 0) + (s.tokensOut || 0), compact], ['Cost (USD)', 'cost', (v) => money(v || 0)],
      ];
      const st = me.stats || {};
      const cell = (side, [, key, fmt, get, fmt2]) => {
        const s = st[side] || {};
        const v = get ? get(s) : s[key];
        return h('td.ep-num', fmt ? fmt(v) : fmt2 ? fmt2(v) : String(v ?? 0));
      };
      const better = (r, side) => { const [, key, , get] = r; const a = st.sol || {}, b = st.umb || {}; const va = get ? get(a) : a[key], vb = get ? get(b) : b[key];
        if (va === vb || ['ordersRejected', 'avgMs', 'cost'].includes(key)) return false; return side === 'sol' ? va > vb : vb > va; };
      const tbl = h('table.hd-table',
        h('thead', h('tr', h('th'), h('th', { dataset: { side: 'sol' } }, SIDES.sol.name), h('th', { dataset: { side: 'umb' } }, SIDES.umb.name))),
        h('tbody', rows.map((r) => {
          const a = cell('sol', r), b = cell('umb', r);
          if (better(r, 'sol')) a.classList.add('is-best'); if (better(r, 'umb')) b.classList.add('is-best');
          return h('tr', h('th', r[0]), a, b);
        })),
        h('tfoot', h('tr', h('th', 'Commander'), h('td', (st.sol && (st.sol.label || (modelOf(st.sol.model) || {}).label || st.sol.model)) || '-'), h('td', (st.umb && (st.umb.label || (modelOf(st.umb.model) || {}).label || st.umb.model)) || '-'))));
      const btn = (label, ic, fn, cls = '') => h(`button.ep-btn.px1.${cls || 'x'}`, { type: 'button', onclick: () => fn && fn() }, icon(ic), label);
      const card = h('div.hd-results.ep-panel.px2', { dataset: { side: S ? w : '' } },
        h('div.hd-res-head',
          h('p.hd-res-kicker', w === 'draw' || !S ? 'Stalemate' : 'Victory'),
          h('h2', w === 'draw' || !S ? 'Draw' : `${S.name} wins`),
          h('p.hd-res-reason', me.reason || '')),
        tbl,
        h('div.hd-res-actions', btn('Rematch', 'play', handlers.onRematch, 'is-on'), btn('Swap sides', 'swap', handlers.onSwapSides), btn('New setup', 'expand', handlers.onNewSetup)));
      resultsEl.replaceChildren(card); resultsEl.hidden = false;
      requestAnimationFrame(() => resultsEl.classList.add('is-in'));
      for (const c of Object.values(C)) { c.ticking = false; }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearInterval(ticker);
      timers.forEach(clearTimeout); timers.clear();
      tooltip.destroy();
      root.replaceChildren();
      root.classList.remove('ep-ui', 'ep-hud', 'is-live');
    },
  };
  return api;
}
