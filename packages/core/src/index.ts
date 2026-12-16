// Public surface of @widgethub/core. Exports are grouped by module and kept in the order Biome's
// export sorter enforces (by module path), so this file stays lint-stable as modules are added.

// baseline/ — robust-statistics primitives and the per-(metric, cycle segment) baseline computation
// (D-01 / ENG-02): median + MAD, robust-z, quantiles, and the provisional-<7 cold-start rule.
export type { Baseline } from './baseline/index.js';
export { computeBaselines, mad, median, quantile, robustZ } from './baseline/index.js';
// metrics/ — signal → metric_sample derivation (windowing on observedAt, SIG-03) and the broad
// default metric set spanning all five connector-emittable SignalValue kinds (D-02).
export type { MetricDef, MetricSample } from './metrics/index.js';
export {
  DEFAULT_METRIC_DEFS,
  deriveMetricSamples,
  HIGH_CADENCE_STREAM_KEYS,
} from './metrics/index.js';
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
