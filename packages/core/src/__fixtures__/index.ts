// __fixtures__/ — deterministic, seed-driven test fixtures shared by the Wave-2/3/4 engine plans
// (damping 04-04, calibrator 04-05, replay/benchmark 04-06). Exported from the package surface so
// 04-06's node benchmark (which runs outside vitest) can import them. All entropy is injected via
// seededRng; no Math.random, no Date.now. Named exports only.

export { BOARD_60_SEED, BOARD_60_SIZE, buildBoard60 } from './board-60.js';
export { buildChurnStorm, CHURN_STORM_SEED } from './churn-storm.js';
export {
  buildVerdictCorpus,
  type HeroVerdict,
  VERDICT_CORPUS_SEED,
  type VerdictCorpus,
} from './verdicts.js';
