// ECLIPSE PROTOCOL — tiny DOM helpers shared by setup.js and hud.js. (UI owner)
import { SIDES } from '/shared/data.js';

/**
 * h('button.ep-card.px1', { 'aria-pressed': 'true', onclick: fn, dataset: { id: 'x' } }, child, 'text', [more])
 * @returns {HTMLElement}
 */
export function h(spec, props, ...kids) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props && (props instanceof Node || typeof props !== 'object' || Array.isArray(props))) { kids.unshift(props); props = null; }
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className += (el.className ? ' ' : '') + v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids) {
    if (k == null || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Side colours come from shared/data.js; push them into CSS variables on a UI root. */
export function applySideTokens(root) {
  for (const [id, s] of Object.entries(SIDES)) {
    root.style.setProperty(`--${id}`, s.color);
    root.style.setProperty(`--${id}-deep`, s.colorDeep);
    root.style.setProperty(`--${id}-light`, s.colorLight);
    root.style.setProperty(`--${id}-glow`, s.emissive);
  }
}

export function money(usd) {
  if (!usd) return '$0.00';
  if (usd < 0.005) return '<$0.01';
  if (usd < 10) return `$${usd.toFixed(2)}`;
  return `$${usd.toFixed(1)}`;
}
export function compact(n) {
  n = Number(n) || 0;
  if (n < 1000) return String(Math.round(n));
  if (n < 10000) return `${(n / 1000).toFixed(1)}k`;
  if (n < 1e6) return `${Math.round(n / 1000)}k`;
  return `${(n / 1e6).toFixed(1)}M`;
}
export const secs = (ms) => `${(Math.max(0, ms) / 1000).toFixed(1)}s`;

/**
 * One tooltip per UI root. Any element with data-tip (body) and optional data-tip-title / data-tip-foot
 * shows it on hover and on keyboard focus. First one waits 350 ms; moving to a neighbour is instant.
 */
export function mountTooltip(root) {
  const tip = h('div.ep-tip.px1', { role: 'tooltip' });
  root.append(tip);
  let timer = 0, current = null, lastClose = 0;
  const show = (el) => {
    const body = el.dataset.tip;
    if (!body) return;
    tip.replaceChildren();
    if (el.dataset.tipTitle) tip.append(h('b', el.dataset.tipTitle));
    tip.append(body);
    if (el.dataset.tipFoot) tip.append(h('i', el.dataset.tipFoot));
    tip.classList.toggle('is-instant', performance.now() - lastClose < 300);
    const r = el.getBoundingClientRect();
    tip.style.transform = 'none';
    const tw = tip.offsetWidth, th = tip.offsetHeight, gap = 8;
    let x = r.left + r.width / 2 - tw / 2;
    x = clamp(x, 8, innerWidth - tw - 8);
    let y = r.top - th - gap;
    if (y < 8) y = r.bottom + gap;
    tip.style.transform = '';
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
    tip.classList.add('is-open');
  };
  const open = (el, instant) => {
    clearTimeout(timer);
    current = el;
    if (instant || performance.now() - lastClose < 300 || tip.classList.contains('is-open')) show(el);
    else timer = setTimeout(() => current === el && show(el), 350);
  };
  const close = () => {
    clearTimeout(timer);
    if (tip.classList.contains('is-open')) lastClose = performance.now();
    current = null;
    tip.classList.remove('is-open');
  };
  const find = (e) => (e.target instanceof Element ? e.target.closest('[data-tip]') : null);
  const over = (e) => { const el = find(e); if (el && el !== current) open(el, false); else if (!el && current) close(); };
  const focusin = (e) => { const el = find(e); if (el && el.matches(':focus-visible')) open(el, true); };
  root.addEventListener('pointerover', over);
  root.addEventListener('pointerleave', close);
  root.addEventListener('focusin', focusin);
  root.addEventListener('focusout', close);
  root.addEventListener('pointerdown', close);
  return {
    destroy() {
      clearTimeout(timer);
      root.removeEventListener('pointerover', over); root.removeEventListener('pointerleave', close);
      root.removeEventListener('focusin', focusin); root.removeEventListener('focusout', close);
      root.removeEventListener('pointerdown', close);
      tip.remove();
    },
  };
}
