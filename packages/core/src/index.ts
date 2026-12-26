// Public surface of @dayflow/core. Exports are grouped by module and kept in the order Biome's
// export sorter enforces (by module path), so this file stays lint-stable as modules are added.

// __fixtures__/ — deterministic, seed-driven test support (60-widget board + churn-storm sequence)
// shared by the Phase-4 engine plans. Exported from the surface so 04-06's node benchmark (outside
// vitest) can import them. Seed-only entropy; byte-stable for a fixed seed.
export {
  BOARD_60_SEED,
  BOARD_60_SIZE,
  buildBoard60,
  buildChurnStorm,
  CHURN_STORM_SEED,
} from './__fixtures__/index.js';
// baseline/ — robust-statistics primitives and the per-(metric, cycle segment) baseline computation
// (D-01 / ENG-02): median + MAD, robust-z, quantiles, and the provisional-<7 cold-start rule.
export type { Baseline } from './baseline/index.js';
export { computeBaselines, mad, median, quantile, robustZ } from './baseline/index.js';
// damping/ — ENGINE.md Stage-4 damping (ENG-03/04): hysteresis (δ=0.06), 2/10-tick dwell, move
// budget (≤3/hr + ≤1 hero/15min, T0-exempt), focus lock, and the immutable EngineState helpers.
// All counters live in the threaded EngineState (ENG-06 determinism). Composed tick order:
// hysteresis → dwell → budget → focus-lock gate.
export type { FocusLockFlags } from './damping/index.js';
export {
  applyDwell,
  applyMoveBudget,
  FOREGROUND_LOCK_MS,
  HERO_CHANGE_WINDOW_MS,
  HYSTERESIS_DELTA,
  heroChangeAllowed,
  isFocusLocked,
  MOVE_BUDGET_PER_HOUR,
  MOVE_WINDOW_MS,
  pushMove,
  requiredDwell,
  resolveTierWithHysteresis,
  SCROLL_LOCK_MS,
  STILL_MOVE_BUDGET_PER_HOUR,
  withDwell,
  withHeroChange,
  withTier,
} from './damping/index.js';
// engine/ — the pure tick-reducer contract (ENG-01) + its Wave-4 implementation: the EngineState
// carry, injected now/Rng inputs, solved-layout result, the `tick` orchestrator (score → damp →
// focus-lock gate → solve, ENG-06 determinism), and the ENG-10 cold-start schedule + board builder
// (Day 0 never blank).
export type { ColdStartDay, EngineState, TickInputs, TickResult } from './engine/index.js';
export {
  coldStartBoard,
  coldStartWeights,
  EMPTY_ENGINE_STATE,
  MAX_WINDOW_MS,
  selectRollingWindow,
  tick,
} from './engine/index.js';
// layout/ — the Stage-5 layout contract + solver: tier specs + responsive breakpoints +
// placement/Layout shapes, and the greedy bin-packer (solveLayout) enforcing C1–C6 across all five
// breakpoints from one salience ordering. Salience order is the DOM/a11y order (C2); index 0 is
// always the hero (C1).
export type {
  Breakpoint,
  BreakpointLayout,
  Layout,
  PinnedCoord,
  PlacedWidget,
  TierSpec,
} from './layout/index.js';
export {
  BREAKPOINTS,
  classifyTier,
  colsForWidth,
  scaleSpan,
  solveLayout,
  specForTier,
  TIER_SPECS,
  tierCap,
} from './layout/index.js';
// metrics/ — signal → metric_sample derivation (windowing on observedAt, SIG-03) and the broad
// default metric set spanning all five connector-emittable SignalValue kinds (D-02).
export type { MetricDef, MetricSample } from './metrics/index.js';
export {
  DEFAULT_METRIC_DEFS,
  deriveMetricSamples,
  HIGH_CADENCE_STREAM_KEYS,
} from './metrics/index.js';
// rules/ — the pure declarative cross-domain recipe evaluator (D-09 / PRD F2): IF/THEN projections
// over a pre-computed RecipeContext, each fired recipe bounded (<=0.15 boost) and named for the Why
// overlay. 04-06 is the single writer of this top-level re-export (04-05 left it to keep Wave 3
// conflict-free). Zero runtime deps; never auto-applied, never an LLM.
export type { FiredRecipe, RecipeContext } from './rules/index.js';
export { evaluateRecipes, MAX_RECIPE_BOOST } from './rules/index.js';
// salience/ — the ENG-01 scoring contract + its Wave-2 scorer: seven terms in fixed summation order
// (D,H,A,V,F,N,-Q), the v1 weight profile (D-02), per-widget scoring inputs, size tiers, override
// constants, the pure scorer (scoreBoard/scoreWidget), the component normalizers (clamp01/
// deviationFromZ), and the user-intent + anti-filter-bubble override layer (applyOverrides/
// affinityFloorApplies), and the D-28 Watch adapter (watchScoringInput/watchEvidence + lens
// windows).
export type {
  OverrideConstants,
  OverrideKind,
  OverrideResolution,
  SalienceProfile,
  ScoreDecomposition,
  ScoreTerm,
  SizeTier,
  WatchEvidence,
  WatchInputContext,
  WatchInputKind,
  WatchScoringParams,
  WidgetScore,
  WidgetScoringInput,
} from './salience/index.js';
export {
  affinityFloorApplies,
  applyOverrides,
  clamp01,
  DEEP_LINK_ACTIONABILITY,
  deviationFromZ,
  HORIZON_WINDOWS,
  OVERRIDES,
  PROVISIONAL_MIN_DAYS,
  resolveOverride,
  SALIENCE_TERM_ORDER,
  STORY_MAD_FLOOR,
  scoreBoard,
  scoreWidget,
  V1_GLOBAL_WEIGHTS,
  watchEvidence,
  watchScoringInput,
} from './salience/index.js';
// signals/ — the Signal envelope contract (PRD §6.3), hand-rolled validation guards, and the
// deterministic canonical-JSON + content-hash used for idempotency and byte-identical rebuild.
export type {
  DataClass,
  Signal,
  SignalValue,
  SignalValueKind,
  StreamKey,
  Unit,
} from './signals/index.js';
export {
  canonicalJson,
  contentHash,
  isSignal,
  isSignalValue,
  SIGNAL_VALUE_KINDS,
  STREAM_KEYS,
} from './signals/index.js';
export type { MessengerState } from './signals/messenger.js';
export { parseMessengerState } from './signals/messenger.js';
// time/clock — the injected Clock/Rng ports (existing).
export type { Clock, Rng } from './time/clock.js';
export { advanceBy, fixedClock, nextInt, seededRng } from './time/clock.js';
// time/cycle-segments — per-(metric, cycle segment) key derivation for baselines.
export type { SegmentStrategy } from './time/cycle-segments.js';
export { segmentKey } from './time/cycle-segments.js';
// time/ephemeris — local, zero-network solar/lunar math (the always-available day-0 source).
export type { SunTimes } from './time/ephemeris.js';
export { moonPhase, sunTimes } from './time/ephemeris.js';
// time/ulid — monotonic, sortable ULID generation from the injected ports.
export { createUlidFactory } from './time/ulid.js';
// tuning/ — the TUNE-01 user-tuning contract: bounded ±0.08 offsets + resolver (the sole clamp
// authority), the three plain-language L1 sliders, the immutable append-only ledger with 1-click
// rollback, the PII-stripped DF-TUNE-v1 shareable codec, and describeTuningProfile (plain-language
// tune cards). Pure; Phase 5 drives it, 04-04/05 read it.
// updateAffinity (TUNE-02) is exported so the app can learn the F term from local interactions.
export type {
  AiAutonomyMode,
  AttentionTuning,
  BandwidthDepth,
  ChronotypeId,
  ChronotypeWindow,
  ContextDoorwayTrigger,
  ContextTriggerKind,
  CrossDomainRecipe,
  DecodeResult,
  DensityMode,
  DisclosureLevel,
  HorizonLens,
  IntakeTuning,
  InteractionEvent,
  InteractionKind,
  InterruptPreset,
  LedgerEntryOptions,
  LockableKnobKey,
  RecipeAction,
  RecipeCondition,
  ResolvedWeights,
  SalienceWeightOffsets,
  ScrollFrictionMode,
  SensoryMode,
  TuningActor,
  TuningCard,
  TuningCardId,
  TuningChangeDiff,
  TuningDescription,
  TuningLedgerEntry,
  TuningPresetId,
  TuningProfile,
} from './tuning/index.js';
export {
  AFFINITY_HALF_LIFE_DAYS,
  applyRollback,
  BUILT_IN_PRESETS,
  clampOffset,
  compileBreakingEvergreen,
  compileQuietComplete,
  compileSurprisesDeadlines,
  DF_TUNE_V1_MAX_LEN,
  DF_TUNE_V1_PREFIX,
  decodeTuningCode,
  describeTuningProfile,
  diffProfiles,
  encodeTuningCode,
  makeLedgerEntry,
  resolveSalienceWeights,
  updateAffinity,
} from './tuning/index.js';
