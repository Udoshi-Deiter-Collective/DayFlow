// salience/ — the ENG-01 scoring contract plus its Wave-2 implementation: seven terms in fixed
// summation order, the v1 weight profile (D-02), per-widget scoring inputs, size tiers, tier-override
// constants, the pure scorer (scoreWidget/scoreBoard), the component normalizers (clamp01/
// deviationFromZ), the user-intent + anti-filter-bubble override layer (applyOverrides/
// resolveOverride/affinityFloorApplies), and the D-28 Watch → scoring-input adapter
// (watchScoringInput/watchEvidence, Time-Horizon Lens windows). Named exports only, grouped so
// Biome's export sorter stays stable.

export { clamp01, deviationFromZ } from './components.js';
export type { OverrideResolution } from './overrides.js';
export { affinityFloorApplies, applyOverrides, resolveOverride } from './overrides.js';
export { scoreBoard, scoreWidget } from './score.js';
export type {
  OverrideConstants,
  OverrideKind,
  SalienceProfile,
  ScoreDecomposition,
  ScoreTerm,
  SizeTier,
  WidgetScore,
  WidgetScoringInput,
} from './types.js';
export { OVERRIDES, SALIENCE_TERM_ORDER, V1_GLOBAL_WEIGHTS } from './types.js';
export type {
  WatchEvidence,
  WatchInputContext,
  WatchInputKind,
  WatchScoringParams,
} from './watch-inputs.js';
export {
  DEEP_LINK_ACTIONABILITY,
  HORIZON_WINDOWS,
  PROVISIONAL_MIN_DAYS,
  STORY_MAD_FLOOR,
  watchEvidence,
  watchScoringInput,
} from './watch-inputs.js';
