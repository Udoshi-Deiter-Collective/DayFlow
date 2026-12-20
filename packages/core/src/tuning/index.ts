// tuning/ — the TUNE-01 user-tuning contract: TuningProfile + bounded ±0.08 SalienceWeightOffsets,
// the resolver (the sole clamp authority), the three plain-language L1 sliders, the immutable
// append-only ledger with 1-click rollback, and the PII-stripped DF-TUNE-v1 shareable codec. Pure,
// zero runtime deps; Phase 5's Tuning Drawer/Studio drives these and 04-04/04-05 consume them.

export {
  AFFINITY_HALF_LIFE_DAYS,
  type InteractionEvent,
  type InteractionKind,
  isPositive,
  updateAffinity,
} from './affinity.js';
export {
  CALIBRATION_STEP,
  type CalibrationInput,
  type CalibrationProposal,
  heroPrecisionOnReplay,
  MAX_STEP_NUDGE,
  MIN_DAYS,
  MIN_HERO_VERDICTS,
  MIN_PRECISION_GAIN,
  proposeCalibration,
  type ReplayMetrics,
} from './calibrator.js';
export { detectChronotype, type PresetSwitch } from './chronotype.js';
export {
  type DecodeResult,
  DF_TUNE_V1_MAX_LEN,
  DF_TUNE_V1_PREFIX,
  decodeTuningCode,
  encodeTuningCode,
} from './codec.js';
export {
  describeTuningProfile,
  type TuningCard,
  type TuningCardId,
  type TuningDescription,
} from './describe.js';
export {
  applyRollback,
  diffProfiles,
  type LedgerEntryOptions,
  makeLedgerEntry,
} from './ledger.js';
export { clampOffset, type ResolvedWeights, resolveSalienceWeights } from './resolve.js';
export {
  compileBreakingEvergreen,
  compileQuietComplete,
  compileSurprisesDeadlines,
} from './sliders.js';
export type {
  AiAutonomyMode,
  AttentionTuning,
  BandwidthDepth,
  ChronotypeId,
  ChronotypeWindow,
  ContextDoorwayTrigger,
  ContextTriggerKind,
  CrossDomainRecipe,
  DensityMode,
  DisclosureLevel,
  HorizonLens,
  IntakeTuning,
  InterruptPreset,
  LockableKnobKey,
  RecipeAction,
  RecipeCondition,
  SalienceWeightOffsets,
  ScrollFrictionMode,
  SensoryMode,
  TuningActor,
  TuningChangeDiff,
  TuningLedgerEntry,
  TuningPresetId,
  TuningProfile,
} from './types.js';
export { BUILT_IN_PRESETS } from './types.js';
