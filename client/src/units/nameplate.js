// In-world pixel nameplate: callsign, class pip, HP bar (with damage lag), shield bar, cooldown pip, buff pips.
import * as THREE from 'three';
import { createBillboard, createPixelCanvas } from '../fx/billboard.js';
import { drawText } from '../fx/pixelfont.js';
import { SIDES } from '/shared/data.js';

const W = 62, H = 22;
const PIPS = {
  vanguard: ['0111110', '1111111', '1111111', '1111111', '0111110', '0011100', '0001000'],
  marksman: ['0001000', '0001000', '1100011', '1111111', '1100011', '0001000', '0001000'],
  striker: ['0000011', '0000110', '0001100', '1011000', '0110000', '1111000', '1000000'],
  mender: ['0011100', '0011100', '1111111', '1111111', '1111111', '0011100', '0011100'],
};
const hex = (c) => '#' + new THREE.Color(c).getHexString();

export function createNameplate(spec) {
  const side = SIDES[spec.side];
  const { canvas, ctx, texture } = createPixelCanvas(W, H, 4);
  const bb = createBillboard({ texture, worldHeight: 0.8, aspect: W / H, minPx: 42, maxPx: 76, anchor: 0 });
  const st = { hp: 1, maxHp: 1, shield: 0, maxShield: 0, cooldown: 0, buffs: {}, alive: true, lag: 1 };
  let lagHold = 0, dirty = true, lastLag = 1;
  const col = side.color, deep = side.colorDeep;

  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(8,10,18,0.86)'; ctx.fillRect(1, 0, W - 2, H); ctx.fillRect(0, 1, W, H - 2);
    ctx.fillStyle = col; ctx.fillRect(1, 0, W - 2, 1); ctx.fillRect(0, 1, 1, H - 2); ctx.fillRect(W - 1, 1, 1, H - 2);
    ctx.fillStyle = deep; ctx.fillRect(1, H - 1, W - 2, 1);
    // class pip
    const g = PIPS[spec.cls] || PIPS.vanguard;
    ctx.fillStyle = col;
    for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) if (g[r][c] === '1') ctx.fillRect(3 + c, 3 + r, 1, 1);
    drawText(ctx, (spec.name || spec.id).slice(0, 7), 13, 3, { scale: 1, color: '#ffffff', shadow: '#000000' });
    // cooldown pip (right): lit = ready
    const ready = !st.cooldown;
    ctx.fillStyle = ready ? col : '#303648'; ctx.fillRect(W - 9, 3, 6, 6);
    ctx.fillStyle = ready ? '#ffffff' : '#0a0c14'; ctx.fillRect(W - 7, 5, 2, 2);
    if (!ready) drawText(ctx, String(st.cooldown), W - 8, 3, { scale: 1, color: '#9aa3bd', font: '3x5', outline: null });
    // HP bar
    const bx = 3, bw = W - 6, by = 12;
    ctx.fillStyle = '#1b1f2e'; ctx.fillRect(bx - 1, by - 1, bw + 2, 6);
    const f = st.maxHp ? Math.max(0, Math.min(1, st.hp / st.maxHp)) : 0, fl = Math.max(f, Math.min(1, st.lag));
    ctx.fillStyle = '#ffffff'; ctx.fillRect(bx, by, Math.round(bw * fl), 4);
    ctx.fillStyle = f > 0.5 ? '#7bdc5a' : f > 0.25 ? '#ffc63d' : '#ff4a3d'; ctx.fillRect(bx, by, Math.round(bw * f), 4);
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(bx, by, Math.round(bw * f), 1);
    for (let x = bx + 8; x < bx + bw; x += 8) { ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(x, by, 1, 4); }
    // shield bar
    if (st.maxShield > 0) {
      ctx.fillStyle = '#1b1f2e'; ctx.fillRect(bx - 1, 17, bw + 2, 3);
      ctx.fillStyle = '#6ff0ff'; ctx.fillRect(bx, 18, Math.round(bw * Math.max(0, Math.min(1, st.shield / st.maxShield))), 1);
    }
    // buff pips
    let px = W - 5;
    const b = st.buffs || {};
    for (const [on, c] of [[b.guard, '#5ea8ff'], [b.bulwark, '#ffd24a'], [b.overcharge, '#ff7a1f']]) {
      if (!on) continue; ctx.fillStyle = c; ctx.fillRect(px, 18, 3, 3); ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.fillRect(px, 18, 3, 1); px -= 4;
    }
    texture.needsUpdate = true;
  }
  draw();
  return {
    mesh: bb.mesh,
    set(s) {
      if (s.hp != null && s.hp < st.hp) lagHold = 0.45;
      if (s.hp != null && s.hp > st.hp) st.lag = Math.max(st.lag, 0);
      Object.assign(st, s); dirty = true;
      if (s.hp != null && s.maxHp) { const f = st.hp / st.maxHp; if (st.lag < f) st.lag = f; }
    },
    update(dt) {
      const f = st.maxHp ? st.hp / st.maxHp : 0;
      if (st.lag > f) { if (lagHold > 0) lagHold -= dt; else { st.lag = Math.max(f, st.lag - dt * 0.7); dirty = true; } }
      if (dirty) { dirty = false; draw(); }
    },
    setVisible(v) { bb.mesh.visible = v; },
    dispose() { bb.dispose(); texture.dispose(); },
  };
}
