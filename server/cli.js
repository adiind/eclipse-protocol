#!/usr/bin/env node
// ECLIPSE PROTOCOL — watch a match in the terminal.
//   node server/cli.js --sol claude-haiku-5-5 --umb bot-drill --rounds 6 [--verbose]
// Options: --sol/--umb <model>  --sol-effort/--umb-effort low|medium|high  --sol-armor/--umb-armor <armor>
//          --arena <id>  --rounds N  --clock sync|metronome  --deadline SEC  --fog  --no-memory  --no-comms  --verbose
import { normalizeConfig, ConfigError } from './config.js';
import { MatchRunner, loadEngine } from './match.js';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback; };
const flag = (name) => args.includes(`--${name}`);
const verbose = flag('verbose');

const sides = {};
for (const s of ['sol', 'umb']) {
  sides[s] = {
    ...(opt(s) ? { model: opt(s) } : {}),
    ...(opt(`${s}-effort`) ? { effort: opt(`${s}-effort`) } : {}),
    ...(opt(`${s}-armor`) ? { armor: opt(`${s}-armor`) } : {}),
  };
}
let config;
try {
  config = normalizeConfig({
    sides, autoAck: true,
    ...(opt('arena') ? { arena: opt('arena') } : {}),
    ...(opt('rounds') ? { maxRounds: Number(opt('rounds')) } : {}),
    ...(opt('clock') ? { clock: opt('clock') } : {}),
    ...(opt('deadline') ? { deadlineSec: Number(opt('deadline')) } : {}),
    ...(flag('fog') ? { fog: true } : {}),
    ...(flag('no-memory') ? { memory: false } : {}),
    ...(flag('no-comms') ? { comms: false } : {}),
  });
} catch (err) {
  console.error(err instanceof ConfigError ? err.message : err);
  process.exit(2);
}

const engine = await loadEngine();
const runner = new MatchRunner(config, { engine, exposeBriefing: verbose, timing: { botDelayMs: 0 } });
const thoughtBuf = { sol: '', umb: '' };
const textBuf = { sol: '', umb: '' };
const tag = (s) => (s === 'sol' ? 'SOL' : 'UMB');
const clip = (t, n = 600) => (t.length > n ? `${t.slice(0, n)}...` : t);
let thoughtShown = {};
function flushText(side) { if (textBuf[side].trim()) console.log(`[${tag(side)}] says: ${clip(textBuf[side].replace(/\s+/g, ' ').trim(), 300)}`); textBuf[side] = ''; }

runner.subscribe(({ event, data }) => {
  if (event === 'match_start') {
    console.log(`MATCH ${data.matchId}: ${data.commanders.sol.label} (${data.commanders.sol.effort}, ${data.commanders.sol.armor}) vs ${data.commanders.umb.label} (${data.commanders.umb.effort}, ${data.commanders.umb.armor}) on ${data.arena.name}`);
  } else if (event === 'round_begin') {
    console.log(`\n=== ROUND ${data.round} (priority ${data.state.priority}) ===`);
    thoughtShown = {};
  } else if (event === 'think') {
    const t = tag(data.side);
    if (data.phase === 'start' && verbose) {
      if (data.system) console.log(`--- SYSTEM PROMPT (${t}) ---\n${data.system}\n--- end ---`);
      if (data.briefing) console.log(`--- BRIEFING (${t}) ---\n${data.briefing}\n--- end ---`);
    } else if (data.phase === 'thought') thoughtBuf[data.side] += data.text;
    else if (data.phase === 'text') textBuf[data.side] += data.text;
    else if (data.phase === 'order') { flushText(data.side); console.log(`[${t}] ${data.order ? 'order' : ['taunt', 'remember'].includes(data.tool) && !data.summary.includes('REJECTED') ? 'extra' : 'IGNORED'}: ${data.summary}`); }
    else if (data.phase === 'error') console.log(`[${t}] ERROR: ${data.message}`);
    else if (data.phase === 'done') {
      flushText(data.side);
      if (thoughtBuf[data.side] && !thoughtShown[data.side]) { console.log(`[${t}] thought: ${clip(thoughtBuf[data.side].replace(/\s+/g, ' ').trim())}`); }
      thoughtBuf[data.side] = ''; thoughtShown[data.side] = true;
      console.log(`[${t}] done in ${data.ms} ms (first token ${data.firstMs ?? '-'} ms), stop=${data.stopReason}, tokens in ${data.usage.input}+${data.usage.cacheRead} cached/${data.usage.cacheWrite} written, out ${data.usage.output}, $${data.cost.toFixed(4)}${data.missing?.length ? `, NO ORDER for ${data.missing.join(',')}` : ''}`);
    }
  } else if (event === 'round_result') {
    for (const ev of data.events) {
      if (ev.t === 'say') console.log(`  ${tag(ev.side)} TAUNT: "${ev.text}"`);
      else if (ev.t === 'rejected') console.log(`  REJECTED (${ev.side} ${ev.unit ?? ''}): ${ev.reason}`);
      else { const line = engine.describeEvent(runner.match, ev); if (line) console.log(`  ${line}`); }
    }
    const u = data.state.units.filter((x) => x.alive).map((x) => `${x.id}@${x.cell} ${x.hp}/${x.maxHp}`).join('  ');
    console.log(`  alive: ${u}`);
  } else if (event === 'match_end') {
    console.log(`\nRESULT: winner ${data.winner ?? 'none'} (${data.reason})`);
    for (const s of ['sol', 'umb']) {
      const x = data.stats[s];
      console.log(`${tag(s)} ${x.label}: calls ${x.calls}, avg ${x.avgMs} ms, tokens ${x.tokensIn}/${x.tokensOut} (cache read ${x.cacheRead}), cost $${x.cost.toFixed(4)}, orders ${x.ordersIssued}, rejected ${x.ordersRejected}, unordered units ${x.unitsUnordered}, damage ${x.damage}, kills ${x.kills}, errors ${x.errors}, timeouts ${x.timeouts}`);
    }
  }
});

process.on('SIGINT', () => runner.stop());
await runner.start();
