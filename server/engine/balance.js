// Balance overrides applied ON TOP of shared/data.js by the engine. Same shape as the shared exports,
// only the keys listed here change. shared/data.js stays untouched; proposed edits are listed in docs/engine.md.
export const BALANCE = {
  classes: {},   // e.g. { striker: { attack: { damage: 28 } } }
  // Phase Weave glance 0.4 -> 0.66 (it won 78% against the field at 0.4) now lives in shared/data.js, so the models are told the real number.
  armors: {},
  rules: {},     // e.g. { hazardDamage: 20 }
  items: {},     // e.g. { barrels: { damage: 30 } }
};
