// Public surface of @widgethub/core. Exports are grouped by module and kept in the order Biome's
// export sorter enforces (by module path), so this file stays lint-stable as modules are added.

// signals/ — the Signal envelope contract (PRD §6.3), hand-rolled validation guards, and the
// deterministic canonical-JSON + content-hash used for idempotency and byte-identical rebuild.
export type {
  DataClass,
  Signal,
  SignalValue,
  SignalValueKind,
  Unit,
} from './signals/index.js';
export {
  canonicalJson,
  contentHash,
  isSignal,
  isSignalValue,
  SIGNAL_VALUE_KINDS,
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
