// salience/ — the ENG-01 scoring contract: seven terms in fixed summation order, the v1 weight
// profile (D-02), per-widget scoring inputs, size tiers, and tier-override constants. Type-only;
// implementation lands in Wave 2. Named exports only, grouped so Biome's export sorter stays stable.

export type {
  OverrideConstants,
  SalienceProfile,
  ScoreDecomposition,
  ScoreTerm,
  SizeTier,
  WidgetScore,
  WidgetScoringInput,
} from './types.js';
export { OVERRIDES, SALIENCE_TERM_ORDER, V1_GLOBAL_WEIGHTS } from './types.js';
