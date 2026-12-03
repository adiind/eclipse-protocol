// The words of the pre-match briefing. Used by the browser (captions + voice) and by tools/tts-warm.mjs (which makes the
// announcer clips ahead of time). Each step is cut into parts so that a sentence that does not depend on the chosen
// models, armor or arena is the same text every time and its recorded clip can be reused.
import { MODELS, ARMORS, ARENAS, RULES } from './data.js';

const label = (id) => MODELS.find((m) => m.id === id)?.label || id;
const ARMOR_SHORT = {
  bastion: 'heavy plate that takes 6 off every hit',
  aegis: 'an energy shield that soaks 28 damage and recharges when left alone',
  phase: 'phase cloth that turns the first hit each round into a glancing blow',
  thorn: 'spiked armor that throws part of every hit back at the attacker',
};
const CLASS_SHORT = { vanguard: 'the Vanguard is the tank', marksman: 'the Marksman shoots from far away', striker: 'the Striker is the fast flanker', mender: 'the Mender heals' };

/** The steps for this exact match. Each: { title, parts: string[], say, look } where look is 'west' | 'east' | 'centre' | 'all'. */
export function briefingSteps(cfg) {
  const a = ARENAS[cfg.arena];
  const n = cfg.roster.length;
  const classes = cfg.roster.map((c) => CLASS_SHORT[c]).join(', ');
  const armor = (side) => `They wear ${ARMORS[cfg.sides[side].armor].name}: ${ARMOR_SHORT[cfg.sides[side].armor]}.`;
  const steps = [
    { title: 'Two AI models. You just watch.', look: 'all',
      parts: [`Welcome to Eclipse Protocol. Two A I models are about to fight in the ${a.name}. You do not play. You watch.`] },
    { title: `Solari: ${label(cfg.sides.sol.model)}`, look: 'west',
      parts: [`On the west side, in gold, the Solari. Their commander is ${label(cfg.sides.sol.model)}.`, armor('sol')] },
    { title: `Umbra: ${label(cfg.sides.umb.model)}`, look: 'east',
      parts: [`On the east side, in cyan, the Umbra. Their commander is ${label(cfg.sides.umb.model)}.`, armor('umb')] },
    { title: `${n} fighter${n > 1 ? 's' : ''} each`, look: 'all',
      parts: [`Each side has ${n} fighter${n > 1 ? 's' : ''}: ${classes}. Both sides get the same squad.`] },
    { title: 'Models play with tools', look: 'all',
      parts: [
        'Every round, each model reads the same battlefield report, then gives one order to each fighter by calling a tool: move, attack, ability, interact, or guard.',
        cfg.clock === 'metronome' ? `A round fires every ${cfg.deadlineSec} seconds, so a slow thinker falls behind.` : 'A round only plays when both have answered, so thinking speed does not matter.',
        'There are no dice. The same hit always does the same damage.',
      ] },
  ];
  const win = [cfg.items.relic !== false
    ? `To win, destroy every enemy fighter, or hold the glowing relic in the centre alone for ${RULES.dominionToWin} rounds.`
    : 'To win, destroy every enemy fighter.'];
  if (cfg.items.hazards !== false) win.push(`Watch the marked floor cells: the ${a.hazardName} erupt every third round.`);
  if (cfg.items.ring !== false) win.push(`From round ${RULES.ringStartRound}, the edge of the arena burns inward.`);
  steps.push({ title: 'How to win', look: 'centre', parts: win });
  steps.push({ title: 'Where to look', look: 'all',
    parts: ['The side panels show what each model is thinking, the orders it gives, and what it costs. The bar at the bottom is the combat log. Here we go.'] });
  for (const s of steps) s.say = s.parts.join(' ');
  return steps;
}
