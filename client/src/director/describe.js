// One short combat-log line per event (client side; the server only sends raw events).
import { CLASSES, ARENAS, cellName } from '/shared/data.js';

const TAG_WORDS = { flank: 'flank', highground: 'high ground', overcharge: 'overcharged', cover: 'cover', guard: 'guarding',
  bulwark: 'bulwark', glance: 'glancing', plate: 'plate', shieldbreak: 'shield broken', reflect: 'reflected' };
const ABILITY = { bulwark: 'raises Bulwark', blink: 'Blink Strikes', deadeye: 'lines up Deadeye', mend: 'Mends' };

/**
 * @param ev      engine event
 * @param who     (unitId) => "S1 Dawn"
 * @param ctx     { arenaId }
 * @returns {{text:string, kind:string}|null}
 */
export function describe(ev, who, ctx = {}) {
  const c = (p) => (p ? cellName(p[0], p[1]) : '?');
  switch (ev.t) {
    case 'rejected': return { text: `${ev.unit ? who(ev.unit) + ': ' : ''}order rejected — ${ev.reason}`, kind: 'warn' };
    case 'move': return ev.path?.length > 1 ? { text: `${who(ev.unit)} moves to ${c(ev.path[ev.path.length - 1])}`, kind: 'info' } : null;
    case 'ability': return { text: `${who(ev.unit)} ${ABILITY[ev.ability] || ev.ability}${ev.target ? ' ' + who(ev.target) : ''}`, kind: 'info' };
    case 'damage': {
      const tags = (ev.tags || []).map((t) => TAG_WORDS[t] || t).join(', ');
      const src = ev.source === 'hazard' ? (ARENAS[ctx.arenaId]?.hazardName || 'hazard') : ev.source === 'ring' ? 'the ring'
        : ev.source === 'explosion' ? 'an explosion' : ev.source === 'thorn' ? 'thorns' : who(ev.source);
      return { text: `${src} hits ${who(ev.target)} for ${ev.amount}${tags ? ` (${tags})` : ''} — ${ev.hp} HP left`, kind: ev.lethal ? 'kill' : 'hit' };
    }
    case 'death': return { text: `${who(ev.unit)} is down`, kind: 'kill' };
    case 'heal': return { text: `${who(ev.target)} heals ${ev.amount}`, kind: 'heal' };
    case 'push': return { text: `${who(ev.unit)} is shoved to ${c(ev.to)}`, kind: 'info' };
    case 'capture': return { text: `${ev.object} captured by ${ev.owner === 'sol' ? 'Solari' : 'Umbra'}`, kind: 'score' };
    case 'teleport': return { text: `${who(ev.unit)} steps through the rift to ${c(ev.to)}`, kind: 'info' };
    case 'interact': return ev.kind === 'core' ? { text: `${who(ev.unit)} overcharges at ${ev.object}`, kind: 'info' } : null;
    case 'explode': return { text: `${ev.object} detonates at ${c(ev.at)}`, kind: 'warn' };
    case 'objectDamage': return ev.destroyed ? { text: `${ev.object} is destroyed`, kind: 'info' } : null;
    case 'hazard': return { text: `${ARENAS[ctx.arenaId]?.hazardName || 'Hazards'} erupt`, kind: 'warn' };
    case 'dominion': return ev.side ? { text: `${ev.side === 'sol' ? 'Solari' : 'Umbra'} holds the relic — Dominion ${ev.score.sol} : ${ev.score.umb}`, kind: 'score' } : null;
    case 'ring': return { text: `The collapse ring closes in (${ev.inset})`, kind: 'warn' };
    case 'recon': return { text: `${ev.side === 'sol' ? 'Solari' : 'Umbra'} recon ping at ${c(ev.at)}`, kind: 'info' };
    default: return null;
  }
}

export const attackKind = (cls) => CLASSES[cls]?.attack.kind || 'melee';
