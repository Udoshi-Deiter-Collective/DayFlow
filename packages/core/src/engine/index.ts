// engine/ — the pure tick-reducer contract (ENG-01 / RESEARCH A1): EngineState carry, TickInputs
// (injected now + Rng), and TickResult (state + solved Layout + Why-overlay decompositions). Type-
// only; the reducer implementation lands in Wave 2. Named exports only.

export type { EngineState, TickInputs, TickResult } from './types.js';
export { EMPTY_ENGINE_STATE } from './types.js';
