/**
 * Dwell requirement (ENG-03 / ENGINE.md Stage 4 §3 + §5). A tier change must hold for N consecutive
 * ticks before it commits: N = 2 by default, 10 when the user is in a calm mode (`sensoryStill` =
 * reduced-motion / "keep my layout still", or `essentialOnly`). EXCEPTION: a T0-bearing widget
 * promotes immediately (safety overrides calm), bypassing dwell.
 *
 * Pure and state-threaded: the per-widget dwell counter lives in `EngineState.dwellByWidget`, never
 * module scope. `applyDwell` returns the next state plus a `commit` flag; it never mutates the input.
 */

import type { EngineState } from '../engine/types.js';
import type { SizeTier } from '../salience/types.js';
import { withDwell } from './state.js';

/** How many consecutive ticks a tier change must hold: 10 in a calm mode, else 2 (ENGINE.md §3/§5). */
export const requiredDwell = (opts: {
  readonly sensoryStill: boolean;
  readonly essentialOnly: boolean;
}): number => (opts.sensoryStill || opts.essentialOnly ? 10 : 2);

/**
 * Apply the dwell rule for one widget on one tick.
 *
 * - `isT0 === true`: commit immediately, reset the counter to 0 (safety bypasses calm).
 * - `proposedTier === currentTier` (no change this tick): reset the counter to 0, no commit.
 * - otherwise: increment the counter; commit iff it reaches `dwellNeeded`, resetting it to 0 on
 *   commit so the next change starts fresh.
 */
export const applyDwell = (
  state: EngineState,
  widgetId: string,
  proposedTier: SizeTier,
  currentTier: SizeTier | undefined,
  isT0: boolean,
  dwellNeeded: number,
): { readonly state: EngineState; readonly commit: boolean } => {
  if (isT0) {
    return { state: withDwell(state, widgetId, 0), commit: true };
  }
  if (proposedTier === currentTier) {
    return { state: withDwell(state, widgetId, 0), commit: false };
  }
  const held = (state.dwellByWidget.get(widgetId) ?? 0) + 1;
  if (held >= dwellNeeded) {
    return { state: withDwell(state, widgetId, 0), commit: true };
  }
  return { state: withDwell(state, widgetId, held), commit: false };
};
