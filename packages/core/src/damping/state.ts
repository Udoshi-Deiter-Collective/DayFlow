/**
 * Immutable `EngineState` update helpers (ENG-03 / RESEARCH Pitfall 2). Every damping counter lives
 * in the explicit `EngineState` threaded tick-to-tick — NEVER module scope — so replaying an input
 * history is byte-identical (ENG-06, proven by the churn-storm double-replay). Each helper returns a
 * NEW state and copies the Map/array it touches; the input state is never mutated.
 *
 * No ambient clock, no entropy: `now` arrives as an argument (it is `TickInputs.now`, injected).
 */

import type { EngineState } from '../engine/types.js';
import type { SizeTier } from '../salience/types.js';

/** Return a new state with `widgetId`'s committed tier set to `tier` (copies the tier Map). */
export const withTier = (state: EngineState, widgetId: string, tier: SizeTier): EngineState => {
  const next = new Map(state.tierByWidget);
  next.set(widgetId, tier);
  return { ...state, tierByWidget: next };
};

/** Return a new state with `widgetId`'s dwell counter set to `n` (copies the dwell Map). */
export const withDwell = (state: EngineState, widgetId: string, n: number): EngineState => {
  const next = new Map(state.dwellByWidget);
  next.set(widgetId, n);
  return { ...state, dwellByWidget: next };
};

/**
 * Return a new state with `now` appended to the move window and every entry older than
 * `now - windowMs` pruned. `windowMs` is passed in (the budget module owns the constant) so this
 * state helper carries no budget dependency and the two modules stay acyclic. Pruning keeps the
 * window bounded so the ≤3/hr budget reads only live moves; the array is rebuilt, never mutated.
 */
export const pushMove = (state: EngineState, now: number, windowMs: number): EngineState => {
  const cutoff = now - windowMs;
  const kept = state.moveTimestamps.filter((t) => t > cutoff);
  return { ...state, moveTimestamps: [...kept, now] };
};

/** Return a new state stamping `now` as the most recent hero change (gates the ≤1/15-min clamp). */
export const withHeroChange = (state: EngineState, now: number): EngineState => ({
  ...state,
  lastHeroChangeAt: now,
});
