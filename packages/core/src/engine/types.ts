/**
 * The pure tick-reducer contract (ENG-01 / RESEARCH A1). Type-only. The engine is a pure function
 * `tick(state, inputs) -> result`: no ambient clock, no ambient entropy — both the current time and
 * the Rng arrive as `TickInputs` fields so identical inputs produce a byte-identical layout across
 * platforms (DF-014 / ENG-06).
 *
 * The reducer threads a small, fully-immutable `EngineState` from tick to tick. That state carries
 * only what the damping mechanisms (Wave 2) need to enforce hysteresis, dwell minimums, the
 * ≤3-moves/hour move budget, and the ≤1-hero-change/15-min clamp — nothing derivable from `scored`
 * is stored, so the reducer stays a pure projection.
 */

import type { Layout } from '../layout/types.js';
import type { SizeTier, WidgetScore } from '../salience/types.js';
import type { Rng } from '../time/clock.js';

/**
 * Immutable per-tick carry state. `tierByWidget` / `dwellByWidget` back the hysteresis + minimum-
 * dwell rules; `moveTimestamps` is the sliding window the ≤3-moves/hour budget reads; `lastHeroChangeAt`
 * gates the ≤1-hero-change/15-min clamp; `pendingReflow` marks a deferred reflow a future tick owes.
 * All collections are `readonly` — the reducer returns a NEW state, never mutates the input.
 */
export interface EngineState {
  readonly tierByWidget: ReadonlyMap<string, SizeTier>;
  readonly dwellByWidget: ReadonlyMap<string, number>;
  readonly moveTimestamps: readonly number[];
  readonly lastHeroChangeAt: number;
  readonly pendingReflow: boolean;
  // lastLayout is the most recent UNLOCKED solved layout, returned verbatim under focus lock so the
  // board never reorders under the user's pointer (ENG-04 / CR-02); null until the first unlocked tick.
  readonly lastLayout: Layout | null;
}

/** The cold-start state: no tiers assigned, no dwell, empty move window, no reflow owed. */
export const EMPTY_ENGINE_STATE: EngineState = {
  tierByWidget: new Map(),
  dwellByWidget: new Map(),
  moveTimestamps: [],
  lastHeroChangeAt: 0,
  pendingReflow: false,
  lastLayout: null,
};

/**
 * Everything one tick consumes. `scored` is the already-scored board; `focusLocked` suppresses
 * reordering while the user is reading a widget; `now` is the injected epoch-ms (never Date.now);
 * `rng` is the injected entropy port used only for deterministic tie-breaks; `sensoryStill` and
 * `essentialOnly` are the reduced-motion / calm-mode flags that damp or suppress movement;
 * `intentIds` and `moveBudgetPerHour` are optional (present-or-absent, exactOptionalPropertyTypes).
 */
export interface TickInputs {
  readonly scored: readonly WidgetScore[];
  readonly focusLocked: boolean;
  readonly now: number;
  readonly rng: Rng;
  readonly sensoryStill: boolean;
  readonly essentialOnly: boolean;
  /**
   * Widgets the user just acted on (pin, snooze, shelve, mute); they bypass focus lock, dwell and
   * budget for THIS tick only, uncharged, like T0. No other widget moves because of an intent.
   */
  readonly intentIds?: ReadonlySet<string>;
  /** Resolved `ResolvedWeights.moveBudgetPerHour`; absent → 1 when sensoryStill else 3. */
  readonly moveBudgetPerHour?: number;
}

/**
 * The reducer output: the next `EngineState`, the solved `Layout` for this tick, and the full
 * per-widget `decompositions` (carried through verbatim so the Why overlay reads the real numbers,
 * DF-009).
 */
export interface TickResult {
  readonly state: EngineState;
  readonly layout: Layout;
  readonly decompositions: readonly WidgetScore[];
}
