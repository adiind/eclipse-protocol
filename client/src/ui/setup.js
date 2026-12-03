// ECLIPSE PROTOCOL — pre-match setup screen ("versus poster"). (UI owner)
//
//   const setup = mountSetup(root, { meta, config, onStart, onPreview?, keyArt?, fresh? });
//   setup.setBusy(true); setup.showError('Server said no'); setup.getConfig(); setup.destroy();
//
// Everything shown comes from shared/data.js. onStart(config) receives exactly the DEFAULT_CONFIG shape.
import {
  GAME_NAME, SIDES, SIDE_IDS, MODELS, EFFORTS, CLASSES, CLASS_ORDER, ARMORS, ARMOR_ORDER, ITEMS, ITEM_ORDER,
  ARENAS, ARENA_ORDER, CLOCKS, RULES, DEFAULT_CONFIG,
} from '/shared/data.js';
import { h, clamp, applySideTokens, mountTooltip, money } from './dom.js';
import { icon, portrait, armorArt } from './icons.js';
import { drawMinimap, itemCounts, ITEM_COLOR } from './minimap.js';

const STORE_KEY = 'eclipse-protocol.setup.v1';
const DEADLINES = { sync: [20, 30, 45, 60, 90, 120], metronome: [5, 8, 10, 15, 20, 30, 45] };
const DEADLINE_DEFAULT = { sync: 60, metronome: 15 };
const ROUND_STEPS = [8, 10, 12, 16, 20, 24, 30];

/** The seven promises from the contract, section 1. */
export const FAIRNESS = [
  { icon: 'eyes', name: 'Same eyes', text: 'Both commanders get the same briefing format, with ranges, line of sight and reach already worked out.' },
  { icon: 'hands', name: 'Same hands', text: 'Identical tool list. One order per unit per round.' },
  { icon: 'clock', name: 'Same clock', text: 'Equal Turns makes speed irrelevant. Metronome makes speed matter, on the same beat for both.' },
  { icon: 'nodice', name: 'No dice', text: 'Combat is 100% deterministic. No hit chance, no crits, no random damage.' },
  { icon: 'mirror', name: 'Mirror map', text: 'Every arena is 180-degree rotationally symmetric, and first-move priority alternates each round.' },
  { icon: 'slate', name: 'Clean slate', text: 'Every model call is stateless. The only memory is a note the model writes itself.' },
  { icon: 'names', name: 'Honest names', text: 'No fallback models. If a model refuses or errors, its units keep their previous orders and the HUD says so.' },
];

// What each armor is good against (the rule numbers themselves are read from ARMORS).
const ARMOR_VS = { bastion: 'Many small hits', aegis: 'Hit-and-run pokes', phase: 'Big single hits', thorn: 'Fragile heavy hitters' };
const armorStat = (a) => {
  if (a.flatReduction) return [`-${a.flatReduction}`, 'every hit'];
  if (a.shield) return [`${a.shield}`, 'shield'];
  if (a.glance) return [`${Math.round(a.glance * 100)}%`, 'first hit'];
  if (a.reflect) return [`${Math.round(a.reflect * 100)}%`, 'reflected'];
  return ['', ''];
};

// Rough token use per commander call, used ONLY for the cost hint. It is an estimate, labelled as one.
const EST = { inTokens: 4200, outBase: 350, think: { low: 400, medium: 1400, high: 3600 } };
/** @returns {{ sol: number, umb: number, total: number, rounds: number }} USD for a match that goes the full distance */
export function estimateCost(config, models = MODELS) {
  const per = (side) => {
    const s = config.sides[side];
    const m = models.find((x) => x.id === s.model);
    if (!m || m.kind !== 'api') return 0;
    const out = EST.outBase + (EST.think[s.effort] ?? EST.think.low);
    return config.maxRounds * (EST.inTokens * m.price.in + out * m.price.out) / 1e6;
  };
  const sol = per('sol'), umb = per('umb');
  return { sol, umb, total: sol + umb, rounds: config.maxRounds };
}

const clone = (o) => JSON.parse(JSON.stringify(o));

function normalise(input, models) {
  const d = clone(DEFAULT_CONFIG);
  const c = input && typeof input === 'object' ? input : {};
  const cfg = {
    arena: ARENAS[c.arena] ? c.arena : d.arena,
    roster: CLASS_ORDER.filter((k) => (Array.isArray(c.roster) ? c.roster : d.roster).includes(k)),
    items: {},
    fog: typeof c.fog === 'boolean' ? c.fog : d.fog,
    memory: typeof c.memory === 'boolean' ? c.memory : d.memory,
    comms: typeof c.comms === 'boolean' ? c.comms : d.comms,
    clock: CLOCKS[c.clock] ? c.clock : d.clock,
    deadlineSec: clamp(Math.round(Number(c.deadlineSec) || d.deadlineSec), 3, 300),
    maxRounds: clamp(Math.round(Number(c.maxRounds) || d.maxRounds), 4, 60),
    seed: Number.isFinite(Number(c.seed)) ? Math.round(Number(c.seed)) : d.seed,
    sides: {},
  };
  if (!cfg.roster.length) cfg.roster = [...d.roster];
  for (const k of ITEM_ORDER) cfg.items[k] = c.items && typeof c.items[k] === 'boolean' ? c.items[k] : d.items[k];
  for (const side of SIDE_IDS) {
    const s = (c.sides && c.sides[side]) || {};
    const ds = d.sides[side];
    let model = models.some((m) => m.id === s.model) ? s.model : ds.model;
    if (!usable(models.find((m) => m.id === model))) model = (models.find((m) => usable(m)) || { id: model }).id;
    cfg.sides[side] = {
      model,
      effort: EFFORTS.includes(s.effort) ? s.effort : ds.effort,
      armor: ARMORS[s.armor] ? s.armor : ds.armor,
      hpScale: clamp(Math.round((Number(s.hpScale) || 1) * 20) / 20, 0.5, 1.5),
      doctrine: typeof s.doctrine === 'string' ? s.doctrine.slice(0, 400) : '',
    };
  }
  return cfg;
}
const usable = (m) => !!m && m.available !== false;

/**
 * @param {HTMLElement} root
 * @param {{ meta?: object, config?: object, onStart?: (config: object) => void, onPreview?: (config: object) => void,
 *           keyArt?: boolean, fresh?: boolean }} opts
 *   keyArt: paint the key-art image behind the panels (use when no 3D preview is running). Default false.
 *   fresh:  ignore the config remembered in localStorage and start from opts.config.
 */
export function mountSetup(root, opts = {}) {
  const { meta = {}, onStart, onPreview } = opts;
  const hasKey = !!meta.hasKey;
  const models = (Array.isArray(meta.models) && meta.models.length ? meta.models : MODELS).map((m) => ({
    ...m, available: m.kind === 'bot' ? true : hasKey && m.available !== false,
  }));
  const model = (id) => models.find((m) => m.id === id);

  let stored = null;
  if (!opts.fresh) { try { stored = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch { stored = null; } }
  let cfg = normalise(stored || opts.config || meta.defaults || DEFAULT_CONFIG, models);
  let busy = false, destroyed = false;
  const syncers = [];
  const counts = Object.fromEntries(ARENA_ORDER.map((id) => [id, itemCounts(id)]));

  root.classList.add('ep-ui', 'ep-setup');
  if (opts.keyArt) root.classList.add('has-keyart');
  applySideTokens(root);
  const tooltip = mountTooltip(root);

  const save = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(cfg)); } catch { /* private mode */ } };
  const preview = () => { if (typeof onPreview === 'function') { try { onPreview(clone(cfg)); } catch (e) { console.error(e); } } };
  /** apply a change, then refresh everything. `visual` = the 3D preview should follow. */
  const change = (fn, visual = false) => {
    if (busy) return;
    fn(cfg);
    cfg = normalise(cfg, models);
    hideError();
    sync();
    save();
    if (visual) preview();
  };
  const sync = () => { for (const f of syncers) f(); };
  const label = (text, extra) => h('div.ep-label', text, extra || null);

  // ------------------------------------------------------------------ side column
  function buildSide(side) {
    const S = SIDES[side];
    const get = () => cfg.sides[side];

    const modelBtns = models.map((m) => {
      const off = !usable(m);
      const priceTop = m.kind === 'bot' ? 'FREE' : `$${m.price.in} / $${m.price.out}`;
      const btn = h('button.ep-card.px1.su-model', {
        type: 'button', role: 'radio', disabled: off, dataset: { model: m.id,
          tipTitle: m.label, tip: m.kind === 'bot' ? 'A scripted commander. No API calls, answers instantly, costs nothing.'
            : `${m.tier}. $${m.price.in} per 1M input tokens, $${m.price.out} per 1M output tokens.`,
          tipFoot: off ? (hasKey ? 'This model is not available on the server.' : 'Needs an Anthropic API key on the server. Drill Bot works without one.') : '' },
        onclick: () => change((c) => { c.sides[side].model = m.id; }),
      },
        h('span.su-model-sigil', icon(m.id, 's24')),
        h('span.su-model-text', h('b', m.label), h('small', m.tier)),
        off
          ? h('span.su-tag-lock', icon('lock'), hasKey ? 'Unavailable' : 'No API key')
          : h('span.su-model-price', h('b.ep-num', priceTop), h('small', m.kind === 'bot' ? 'no tokens' : 'per 1M in / out')),
      );
      return btn;
    });
    const modelList = h('div.su-models', { role: 'radiogroup', 'aria-label': `${S.name} commander model` }, modelBtns);

    const effortBtns = EFFORTS.map((e, i) => h('button', {
      type: 'button', role: 'radio', dataset: { effort: e },
      onclick: () => change((c) => { c.sides[side].effort = e; }),
    }, h('span.su-bars', { dataset: { n: i + 1 } }, h('i'), h('i'), h('i')), e));
    const effortSeg = h('div.ep-seg.px1.su-effort', { role: 'radiogroup', 'aria-label': `${S.name} thinking effort` }, effortBtns);
    const effortNote = h('span.ep-label-val');

    const armorDetail = h('p.su-armor-detail');
    const armorBtns = ARMOR_ORDER.map((id) => {
      const a = ARMORS[id];
      const [big, unit] = armorStat(a);
      return h('button.ep-card.px1.su-armor', {
        type: 'button', role: 'radio', dataset: { armor: id },
        onclick: () => change((c) => { c.sides[side].armor = id; }, true),
        onpointerenter: () => showArmor(id), onpointerleave: () => showArmor(null),
        onfocus: () => showArmor(id), onblur: () => showArmor(null),
      },
        h('span.su-armor-art', armorArt(id, 's40')),
        h('span.su-armor-text',
          h('b', a.name),
          h('span.su-armor-stat', h('em.ep-num', big), unit),
          h('small', h('i', 'Good vs '), ARMOR_VS[id]),
        ),
      );
    });
    const armorGrid = h('div.su-armors', { role: 'radiogroup', 'aria-label': `${S.name} armor` }, armorBtns);
    function showArmor(hoverId) {
      const a = ARMORS[hoverId || get().armor];
      armorDetail.replaceChildren(h('b', a.tagline + '. '), a.text);
    }

    // advanced: handicap + coach's note
    const hpOut = h('output.ep-num');
    const hpRange = h('input.su-range', {
      type: 'range', min: 50, max: 150, step: 5, 'aria-label': `${S.name} health handicap in percent`,
      oninput: (e) => change((c) => { c.sides[side].hpScale = Number(e.target.value) / 100; }),
    });
    const note = h('textarea.su-note', {
      rows: 3, maxlength: 280, spellcheck: 'false', placeholder: 'e.g. Hold the relic. Keep the Mender behind the Vanguard.',
      'aria-label': `${S.name} coach's note`,
      oninput: (e) => { if (busy) return; cfg.sides[side].doctrine = e.target.value; save(); },
    });
    const advBody = h('div.su-adv-body', { hidden: true },
      h('div.su-adv-row', h('span.su-adv-name', 'Handicap', h('small', 'Squad health')), hpRange, hpOut),
      h('div.su-adv-row.is-note', h('span.su-adv-name', "Coach's note", h('small', 'Sent to this commander every round')), note),
    );
    const advFlag = h('span.su-adv-flag');
    const advBtn = h('button.su-adv-btn', {
      type: 'button', 'aria-expanded': 'false',
      onclick: () => {
        const open = advBtn.getAttribute('aria-expanded') !== 'true';
        advBtn.setAttribute('aria-expanded', String(open));
        advBody.hidden = !open;
        el.classList.toggle('is-adv', open);
      },
    }, icon('expand'), 'Advanced', advFlag);

    const el = h('section.su-side.ep-panel.px2', { dataset: { side }, 'aria-label': `${S.name} setup` },
      h('header.su-side-head',
        h('span.su-emblem', h('img', { src: `/assets/ui/emblem-${side}.jpg`, alt: '', draggable: 'false' })),
        h('div.su-side-title', h('h2', S.name), h('p', S.motto)),
        h('span.su-side-edge', `${S.spawnEdge} spawn`),
      ),
      h('div.su-side-body',
        h('div.su-group', label('Commander'), modelList),
        h('div.su-group', label('Thinking effort', effortNote), effortSeg),
        h('div.su-group.is-armor', label('Armor'), armorGrid, armorDetail),
        h('div.su-group.su-adv', advBtn, advBody),
      ),
    );

    syncers.push(() => {
      const s = get();
      const m = model(s.model);
      for (const b of modelBtns) b.setAttribute('aria-checked', String(b.dataset.model === s.model));
      const isBot = m && m.kind === 'bot';
      for (const b of effortBtns) { b.setAttribute('aria-checked', String(!isBot && b.dataset.effort === s.effort)); b.disabled = isBot; }
      effortNote.textContent = isBot ? 'Scripted: no thinking' : '';
      for (const b of armorBtns) b.setAttribute('aria-checked', String(b.dataset.armor === s.armor));
      showArmor(null);
      const pct = Math.round(s.hpScale * 100);
      hpRange.value = String(pct);
      hpRange.style.setProperty('--fill', `${pct - 50}%`);
      hpOut.textContent = `${pct}%`;
      if (document.activeElement !== note) note.value = s.doctrine;
      const flags = [];
      if (pct !== 100) flags.push(`HP ${pct}%`);
      if (s.doctrine.trim()) flags.push('note set');
      advFlag.textContent = flags.join(' · ');
    });
    return el;
  }

  // ------------------------------------------------------------------ top: logo + presets
  const needKey = (ids) => ids.some((id) => !usable(model(id)));
  const PRESETS = [
    { id: 'speed', icon: 'bolt', title: 'Haiku vs Fable', sub: 'Speed vs brains', needs: ['claude-haiku-5-5', 'claude-fable-5-2'],
      apply: (c) => { c.sides.sol.model = 'claude-haiku-5-5'; c.sides.sol.effort = 'low'; c.sides.umb.model = 'claude-fable-5-2'; c.sides.umb.effort = 'high';
        c.clock = 'metronome'; c.deadlineSec = 20; } },
    { id: 'mirror', icon: 'mirror', title: 'Mirror match', sub: 'Same mind, both sides', needs: [],
      apply: (c) => { c.sides.umb.model = c.sides.sol.model; c.sides.umb.effort = c.sides.sol.effort; c.sides.umb.armor = c.sides.sol.armor;
        c.sides.umb.hpScale = c.sides.sol.hpScale = 1; } },
    { id: 'demo', icon: 'bot-drill', title: 'Free demo: Bot vs Bot', sub: 'No API key needed', needs: [],
      apply: (c) => { c.sides.sol.model = 'bot-drill'; c.sides.umb.model = 'bot-drill'; c.clock = 'sync'; c.deadlineSec = 60; } },
    { id: 'fog', icon: 'fog', title: 'Fog duel', sub: 'Scouting matters', needs: [],
      apply: (c) => { c.fog = true; c.memory = true; c.items.turrets = true; c.items.portals = true; } },
  ];
  const presetBtns = PRESETS.map((p) => h('button.ep-card.px1.su-preset', {
    type: 'button', dataset: { preset: p.id, tip: needKey(p.needs) ? 'Needs an API key on the server.' : `Sets up "${p.title}" in one click. You can still change anything after.` },
    disabled: needKey(p.needs),
    onclick: () => change(p.apply, true),
  }, icon(p.icon, 's16'), h('span', h('b', p.title), h('small', p.sub))));
  const swapBtn = h('button.ep-btn.px1.su-swap', {
    type: 'button', dataset: { act: 'swap', tip: 'Solari and Umbra trade commander, effort, armor, handicap and note.' },
    onclick: () => change((c) => { const t = c.sides.sol; c.sides.sol = c.sides.umb; c.sides.umb = t; }, true),
  }, icon('swap'), 'Swap sides');

  const [w1, w2] = GAME_NAME.split(' ');
  const top = h('header.su-top',
    h('h1.su-logo', { 'aria-label': GAME_NAME },
      h('span.su-logo-a', w1),
      h('span.su-logo-disc', { 'aria-hidden': 'true' }),
      h('span.su-logo-b', w2 || ''),
    ),
    h('p.su-strap', 'Two minds', h('i'), 'One arena', h('i'), 'No dice'),
    h('div.su-presets', { role: 'group', 'aria-label': 'Quick presets' }, presetBtns, swapBtn),
  );

  // ------------------------------------------------------------------ stage (the open window onto the 3D preview)
  const stageName = h('h2');
  const stageTag = h('p');
  const stageVs = h('div.su-vs');
  const stage = h('div.su-stage', stageVs, h('div.su-stage-plate', stageName, stageTag));
  syncers.push(() => {
    const a = ARENAS[cfg.arena];
    stageName.textContent = a.name; stageTag.textContent = a.tagline;
    const ms = model(cfg.sides.sol.model), mu = model(cfg.sides.umb.model);
    stageVs.replaceChildren(
      h('span', { dataset: { side: 'sol' } }, ms ? ms.label : '?'),
      h('em', 'VS'),
      h('span', { dataset: { side: 'umb' } }, mu ? mu.label : '?'),
    );
  });

  // ------------------------------------------------------------------ dock: arena / squad / items / rules
  const arenaMaps = {};
  const arenaBtns = ARENA_ORDER.map((id) => {
    const a = ARENAS[id];
    const cv = h('canvas.su-arena-map', { 'aria-hidden': 'true' });
    arenaMaps[id] = cv;
    return h('button.ep-card.px1.su-arena', {
      type: 'button', role: 'radio', dataset: { arena: id, tipTitle: a.name, tip: `${a.tagline}. Hazard: ${a.hazardName}. Pits: ${a.pitName}.` },
      style: { '--accent': a.theme.accent },
      onclick: () => change((c) => { c.arena = id; }, true),
    },
      h('img', { src: `/assets/ui/arena-${id}.jpg`, alt: '', draggable: 'false', loading: 'eager' }),
      h('span.su-arena-shade'),
      h('span.su-arena-mapwrap', cv),
      h('span.su-arena-name', h('b', a.name), h('small', a.hazardName)),
      h('span.su-pick', icon('check')),
    );
  });
  const arenaRow = h('div.su-arenas', { role: 'radiogroup', 'aria-label': 'Arena' }, arenaBtns);

  const squadCount = h('span.ep-label-val');
  const classBtns = CLASS_ORDER.map((id) => {
    const c = CLASSES[id];
    return h('button.ep-card.px1.su-class', {
      type: 'button', 'aria-pressed': 'false', dataset: { cls: id, tipTitle: `${c.name} — ${c.role}`,
        tip: `${c.attack.name}: ${c.attack.damage} damage, range ${c.attack.range}. ${c.ability.name}: ${c.ability.text} ${c.passive.name}: ${c.passive.text}` },
      onclick: () => change((cf) => {
        const on = cf.roster.includes(id);
        if (on && cf.roster.length === 1) { bump(classBtns.find((b) => b.dataset.cls === id)); return; }
        cf.roster = on ? cf.roster.filter((k) => k !== id) : [...cf.roster, id];
      }, true),
    },
      h('span.su-class-art', portrait(id, 's32')),
      h('span.su-class-text',
        h('b', c.name), h('small', c.role),
        h('span.su-stats',
          h('span', h('i', 'HP'), h('em.ep-num', c.hp)),
          h('span', h('i', 'MOV'), h('em.ep-num', c.move)),
          h('span', h('i', 'DMG'), h('em.ep-num', c.attack.damage)),
          h('span', h('i', 'RNG'), h('em.ep-num', c.attack.range)),
        ),
      ),
      h('span.su-pick', icon('check')),
    );
  });
  const squadGrid = h('div.su-classes', { role: 'group', 'aria-label': 'Squad (same for both sides)' }, classBtns);
  function bump(el) {
    if (!el || !el.animate) return;
    el.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'translateX(0)' }], { duration: 180 });
  }

  const liveMap = h('canvas.su-livemap', { role: 'img', 'aria-label': 'Arena layout preview' });
  const itemDetail = h('p.su-item-detail');
  const itemBtns = ITEM_ORDER.map((id) => {
    const it = ITEMS[id];
    const n = h('em.ep-num');
    const btn = h('button.ep-card.px1.su-item', {
      type: 'button', 'aria-pressed': 'false', dataset: { item: id, tipTitle: it.name, tip: it.text }, style: { '--accent': ITEM_COLOR[id] },
      onclick: () => change((c) => { c.items[id] = !c.items[id]; }, true),
    }, h('span.su-item-ico', icon(id, 's16')), h('span.su-item-name', it.name), n);
    btn._n = n;
    return btn;
  });
  const itemsGrid = h('div.su-items', { role: 'group', 'aria-label': "What's in the arena" }, itemBtns);
  const itemsCount = h('span.ep-label-val');

  // rules
  const clockBtns = Object.values(CLOCKS).map((c) => h('button', {
    type: 'button', role: 'radio', dataset: { clock: c.id, tipTitle: c.name, tip: c.text },
    onclick: () => change((cf) => { if (cf.clock !== c.id) { cf.clock = c.id; cf.deadlineSec = DEADLINE_DEFAULT[c.id]; } }),
  }, icon(c.id === 'sync' ? 'mirror' : 'clock'), c.name));
  const clockSeg = h('div.ep-seg.px1.su-clock', { role: 'radiogroup', 'aria-label': 'Clock', style: { '--accent': '#fff' } }, clockBtns);
  const clockLine = h('p.su-clock-line');
  const stepper = (lbl, getV, steps, setV, fmt) => {
    const out = h('output');
    const dec = h('button', { type: 'button', 'aria-label': `Less: ${lbl}`, onclick: () => move(-1) }, '-');
    const inc = h('button', { type: 'button', 'aria-label': `More: ${lbl}`, onclick: () => move(1) }, '+');
    const list = () => (typeof steps === 'function' ? steps() : steps);
    const idx = () => { const l = list(), v = getV(); let best = 0; l.forEach((s, i) => { if (Math.abs(s - v) < Math.abs(l[best] - v)) best = i; }); return best; };
    function move(d) { const l = list(); const i = clamp(idx() + d, 0, l.length - 1); change((c) => setV(c, l[i])); }
    const el = h('div.ep-step.px1', { role: 'group', 'aria-label': lbl }, dec, out, inc);
    syncers.push(() => { const l = list(), i = idx(); out.textContent = fmt(getV()); dec.disabled = i <= 0; inc.disabled = i >= l.length - 1; });
    return el;
  };
  const secStep = stepper('Seconds per round', () => cfg.deadlineSec, () => DEADLINES[cfg.clock], (c, v) => { c.deadlineSec = v; }, (v) => `${v}s`);
  const roundStep = stepper('Max rounds', () => cfg.maxRounds, ROUND_STEPS, (c, v) => { c.maxRounds = v; }, (v) => `${v}`);
  const TOGGLES = [
    { key: 'fog', icon: 'fog', name: 'Fog of war', tip: 'Each side only sees enemies its own units (or its turrets) can see. Commanders get a Recon tool. You always see everything.' },
    { key: 'memory', icon: 'remember', name: 'Memory', tip: 'Commanders may keep one private note between rounds. Everything else is forgotten.' },
    { key: 'comms', icon: 'taunt', name: 'Taunts', tip: 'Commanders may send a short message. The opponent reads it next round.' },
  ];
  const toggleBtns = TOGGLES.map((t) => h('button.ep-card.px1.su-toggle', {
    type: 'button', 'aria-pressed': 'false', dataset: { toggle: t.key, tipTitle: t.name, tip: t.tip }, style: { '--accent': '#fff' },
    onclick: () => change((c) => { c[t.key] = !c[t.key]; }),
  }, icon(t.icon), h('span', t.name), h('span.ep-switch')));

  const dock = h('div.su-dock.ep-panel.px2',
    h('div.su-row',
      h('div.su-col.is-arena', label('Arena'), arenaRow),
    ),
    h('div.su-row.is-mid',
      h('div.su-col.is-squad', label('Squad', squadCount), squadGrid),
      h('div.su-col.is-items', label("What's in the arena", itemsCount), h('div.su-items-wrap', h('div.su-livemap-wrap.px1', liveMap), itemsGrid)),
    ),
    h('div.su-row.is-rules',
      h('div.su-col', label('Clock'), h('div.su-rule-line', clockSeg, secStep)),
      h('div.su-col', label('Rules of engagement'), h('div.su-rule-line', toggleBtns)),
      h('div.su-col', label('Max rounds'), h('div.su-rule-line', roundStep)),
    ),
    clockLine,
  );
  syncers.push(() => {
    for (const b of arenaBtns) b.setAttribute('aria-checked', String(b.dataset.arena === cfg.arena));
    for (const id of ARENA_ORDER) drawMinimap(arenaMaps[id], id, cfg.items, { cell: 4, roster: cfg.roster });
    drawMinimap(liveMap, cfg.arena, cfg.items, { cell: 12, roster: cfg.roster });
    for (const b of classBtns) b.setAttribute('aria-pressed', String(cfg.roster.includes(b.dataset.cls)));
    squadCount.textContent = `${cfg.roster.length} v ${cfg.roster.length} · same both sides`;
    let on = 0;
    for (const b of itemBtns) {
      const id = b.dataset.item, isOn = !!cfg.items[id];
      if (isOn) on++;
      b.setAttribute('aria-pressed', String(isOn));
      const n = counts[cfg.arena][id];
      b._n.textContent = id === 'ring' ? `R${RULES.ringStartRound}` : id === 'relic' ? `${RULES.dominionToWin}pt` : `x${n}`;
    }
    itemsCount.textContent = `${on} of ${ITEM_ORDER.length} on`;
    for (const b of clockBtns) b.setAttribute('aria-checked', String(b.dataset.clock === cfg.clock));
    const first = CLOCKS[cfg.clock].text.split('. ')[0].replace(/every N seconds/, `every ${cfg.deadlineSec} seconds`);
    clockLine.replaceChildren(h('b', CLOCKS[cfg.clock].name + ': '), first + '.', cfg.clock === 'sync' ? ` Deadline ${cfg.deadlineSec}s.` : '');
    for (const b of toggleBtns) b.setAttribute('aria-pressed', String(!!cfg[b.dataset.toggle]));
  });

  // ------------------------------------------------------------------ bottom bar: fairness + cost + start
  const fair = h('div.su-fair', { role: 'list', 'aria-label': 'Why this is a fair fight' },
    FAIRNESS.map((f) => h('span.ep-chip.px1.su-fair-chip', { role: 'listitem', tabindex: '0', dataset: { tipTitle: f.name, tip: f.text } }, icon(f.icon), f.name)));
  const costTotal = h('b.ep-num');
  const costSplit = h('span.su-cost-split');
  const costNote = h('small');
  const cost = h('div.su-cost', { dataset: { tipTitle: 'Estimated cost', tip: `A rough guess, not a bill: about ${EST.inTokens.toLocaleString()} tokens in and ${EST.outBase + EST.think.low}-${EST.outBase + EST.think.high} tokens out per commander per round, at each model's list price, if the match runs every round. Short matches cost less. The real cost is shown live in the match.` }, tabindex: '0' },
    h('span.su-cost-top', icon('coin'), 'Estimated cost', h('em', 'estimate')),
    h('span.su-cost-main', costTotal, costSplit),
    costNote,
  );
  const errorBox = h('div.su-error.px1', { role: 'alert', hidden: true });
  const startLabel = h('span.su-start-label', 'Start match');
  const startBtn = h('button.su-start.px2', { type: 'button', dataset: { act: 'start' }, onclick: start },
    h('span.su-start-sheen'), icon('play', 's18'), startLabel);
  const bar = h('footer.su-bar.ep-panel.px2',
    h('div.su-bar-fair', h('div.ep-label.is-plain', 'Why this is a fair fight'), fair),
    cost,
    startBtn,
  );
  syncers.push(() => {
    const e = estimateCost(cfg, models);
    costTotal.textContent = e.total ? `up to ~${money(e.total)}` : 'FREE';
    costSplit.replaceChildren(
      h('span', { dataset: { side: 'sol' } }, e.sol ? money(e.sol) : 'free'),
      h('i', '+'),
      h('span', { dataset: { side: 'umb' } }, e.umb ? money(e.umb) : 'free'),
    );
    costNote.textContent = e.total ? `if all ${e.rounds} rounds are played` : 'no API calls in this match';
  });

  function hideError() { errorBox.hidden = true; errorBox.textContent = ''; }
  function start() {
    if (busy || destroyed) return;
    cfg = normalise(cfg, models);
    save();
    if (typeof onStart === 'function') onStart(clone(cfg));
  }

  // radiogroup arrow keys
  const onKey = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const t = e.target instanceof Element ? e.target : null;
    const group = t && t.closest('[role=radiogroup]');
    if (!group || t.getAttribute('role') !== 'radio') return;
    const radios = [...group.querySelectorAll('[role=radio]:not(:disabled)')];
    const i = radios.indexOf(t);
    if (i < 0) return;
    e.preventDefault();
    const next = radios[(i + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + radios.length) % radios.length];
    next.focus(); next.click();
  };
  root.addEventListener('keydown', onKey);

  const sideSol = buildSide('sol'), sideUmb = buildSide('umb');
  const backdrop = h('div.su-backdrop', { 'aria-hidden': 'true' });
  const noKey = !hasKey ? h('div.su-nokey.px1', icon('lock'), h('span', h('b', 'No API key on the server.'), ' Drill Bot matches are free and work right now. Add a key to unlock the Claude commanders.')) : null;
  root.append(backdrop, top, sideSol, stage, sideUmb, dock, bar, errorBox);
  if (noKey) stage.prepend(noKey);

  sync();
  preview();
  requestAnimationFrame(() => { if (!destroyed) { root.classList.add('is-in'); startBtn.focus({ preventScroll: true }); } });

  return {
    setBusy(on) {
      if (destroyed) return;
      busy = !!on;
      root.classList.toggle('is-busy', busy);
      startBtn.disabled = busy;
      startLabel.textContent = busy ? 'Starting' : 'Start match';
      root.toggleAttribute('aria-busy', busy);
    },
    showError(text) {
      if (destroyed) return;
      errorBox.replaceChildren(icon('warn'), h('span', String(text || 'Something went wrong.')));
      errorBox.hidden = !text;
    },
    /** current config (a copy) — handy for tests and for the director */
    getConfig: () => clone(cfg),
    /** replace the config from outside (e.g. after "Swap sides and rematch") */
    setConfig(next) { if (destroyed) return; cfg = normalise(next, models); sync(); save(); preview(); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      root.removeEventListener('keydown', onKey);
      tooltip.destroy();
      root.replaceChildren();
      root.classList.remove('ep-ui', 'ep-setup', 'has-keyart', 'is-in', 'is-busy');
      root.removeAttribute('aria-busy');
    },
  };
}
