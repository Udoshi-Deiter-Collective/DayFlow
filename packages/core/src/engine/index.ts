// engine/ — the pure tick-reducer contract (ENG-01 / RESEARCH A1) AND its Wave-4 implementation:
// the EngineState carry, TickInputs (injected now + Rng), TickResult (state + solved Layout +
// Why-overlay decompositions), the pure `tick` orchestrator that composes score → damp → focus-lock
// gate → solve in fixed stage order (ENG-06 determinism), and the ENG-10 cold-start schedule +
// board builder that guarantees Day 0 is never blank. Named exports only.

export type { ColdStartDay } from './cold-start.js';
export { coldStartBoard, coldStartWeights } from './cold-start.js';
export { tick } from './tick.js';
export type { EngineState, TickInputs, TickResult } from './types.js';
export { EMPTY_ENGINE_STATE } from './types.js';
export { MAX_WINDOW_MS, selectRollingWindow } from './window.js';
