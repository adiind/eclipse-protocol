#!/usr/bin/env node
// Headless bot-vs-bot balance table.  node server/engine/sim.js [--seeds=1,2,3,4] [--fog] [--quiet]
import { ARMOR_ORDER, ARENA_ORDER, DEFAULT_ROSTER } from '../../shared/data.js';
import { createMatch, resolveRound, publicState } from './engine.js';
import { botOrders } from './bot.js';

export function playBotMatch(config) {
  const m = createMatch(config);
  let guard = 0;
  while (!m.state.over && guard++ < 200) resolveRound(m, { sol: botOrders(m, 'sol'), umb: botOrders(m, 'umb') });
  return publicState(m);
}

export function runBalance({ seeds = [1, 2], fog = false } = {}) {
  const rosters = [DEFAULT_ROSTER, [...DEFAULT_ROSTER, 'mender']];
  const pair = {}, armorTot = {}, kinds = {}, rounds = [];
  let sol = 0, umb = 0, draw = 0, n = 0;
  for (const a of ARMOR_ORDER) { armorTot[a] = { w: 0, l: 0, d: 0 }; for (const b of ARMOR_ORDER) pair[`${a}|${b}`] = { w: 0, l: 0, d: 0 }; }
  for (const a of ARMOR_ORDER) for (const b of ARMOR_ORDER) for (const arena of ARENA_ORDER) for (const seed of seeds) for (const roster of rosters) {
    const s = playBotMatch({ arena, seed, roster, fog, sides: { sol: { armor: a }, umb: { armor: b } } });
    n++; rounds.push(s.round); kinds[s.winKind] = (kinds[s.winKind] || 0) + 1;
    const p = pair[`${a}|${b}`];
    if (s.winner === 'sol') { sol++; p.w++; armorTot[a].w++; armorTot[b].l++; }
    else if (s.winner === 'umb') { umb++; p.l++; armorTot[a].l++; armorTot[b].w++; }
    else { draw++; p.d++; armorTot[a].d++; armorTot[b].d++; }
  }
  return { n, sol, umb, draw, pair, armorTot, kinds, rounds };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('sim.js')) {
  const arg = (k) => (process.argv.find((x) => x.startsWith(`--${k}=`)) || '').split('=')[1];
  const seeds = (arg('seeds') || '1,2').split(',').map(Number);
  const fog = process.argv.includes('--fog');
  const t0 = Date.now();
  const r = runBalance({ seeds, fog });
  const pct = (x, d) => (d ? `${(100 * x / d).toFixed(0)}%`.padStart(4) : '  - ');
  console.log(`Eclipse Protocol balance: ${r.n} bot-vs-bot matches (4 arenas x seeds ${seeds.join(',')} x 3/4-unit rosters${fog ? ', fog' : ''}) in ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);
  console.log('Solari win % by armor (rows = Solari armor, columns = Umbra armor; draws count half elsewhere):');
  console.log('          ' + ARMOR_ORDER.map((b) => b.padStart(8)).join(''));
  for (const a of ARMOR_ORDER) console.log(a.padEnd(10) + ARMOR_ORDER.map((b) => { const p = r.pair[`${a}|${b}`]; return pct(p.w, p.w + p.l + p.d).padStart(8); }).join(''));
  console.log('\nArmor win rate against the field (either side; draws = half):');
  for (const a of ARMOR_ORDER) { const t = r.armorTot[a], tot = t.w + t.l + t.d; console.log(`  ${a.padEnd(8)} ${(100 * (t.w + t.d / 2) / tot).toFixed(1)}%  (W${t.w} L${t.l} D${t.d})`); }
  console.log(`\nSolari ${(100 * r.sol / r.n).toFixed(1)}%  Umbra ${(100 * r.umb / r.n).toFixed(1)}%  Draw ${(100 * r.draw / r.n).toFixed(1)}%`);
  const sorted = r.rounds.slice().sort((a, b) => a - b);
  console.log(`Rounds: avg ${(r.rounds.reduce((a, b) => a + b, 0) / r.n).toFixed(1)}, median ${sorted[sorted.length >> 1]}, p10 ${sorted[Math.floor(r.n * 0.1)]}, p90 ${sorted[Math.floor(r.n * 0.9)]}`);
  console.log('How matches end: ' + Object.entries(r.kinds).map(([k, v]) => `${k} ${(100 * v / r.n).toFixed(0)}%`).join(', '));
}
