/**
 * Move budget (ENG-03 / ENGINE.md Stage 4 §4). The board may commit ≤ 3 position changes per
 * trailing hour and ≤ 1 hero change per 15 minutes. Exhaustion DEFERS the lower-ranked move (the
 * caller keeps it pending for the next window) — it is never silently dropped. T0 promotions are
 * EXEMPT and UNCHARGED: they commit regardless of budget, do not push to the move window, and do not
 * reset the hero-change window.
 *
 * Pure and state-threaded: the move window is `EngineState.moveTimestamps`, the last hero change is
 * `EngineState.lastHeroChangeAt`. `now` is the injected epoch-ms (from TickInputs, never an ambient
 * clock). `applyMoveBudget` returns the next state plus an `allowed` flag; it never mutates the input.
 */

import type { EngineState } from '../engine/types.js';
import { pushMove, withHeroChange } from './state.js';

/** At most 3 position changes per trailing hour (ENGINE.md Stage 4 §4). */
export const MOVE_BUDGET_PER_HOUR = 3;

/**
 * Keep-still (sensoryStill) caps the board at 1 position change per trailing hour. Mirrors
 * `tuning/resolve.ts`'s `moveBudgetPerHour` for a still user; `tick` uses it when no resolved budget
 * is passed in.
 */
export const STILL_MOVE_BUDGET_PER_HOUR = 1;

/** At most 1 hero change per 15 minutes (ENGINE.md Stage 4 §4). */
export const HERO_CHANGE_WINDOW_MS = 900_000;

/** The trailing window the ≤3/hr budget reads (1 hour). */
export const MOVE_WINDOW_MS = 3_600_000;

/**
 * Decide whether a move may commit this tick.
 *
 * - `isT0 === true`: always allowed; the state is returned UNCHANGED (uncharged — no window push, no
 *   hero stamp), so T0 safety promotions never consume the user's calm budget.
 * - a hero change additionally requires `now - lastHeroChangeAt >= HERO_CHANGE_WINDOW_MS`.
 * - any move requires fewer than `budgetPerHour` live moves in the trailing `MOVE_WINDOW_MS`
 *   (default `MOVE_BUDGET_PER_HOUR`; Keep-still passes `STILL_MOVE_BUDGET_PER_HOUR`).
 *
 * On an allowed non-T0 move the window is pushed (and, for a hero change, `lastHeroChangeAt`
 * stamped). On a denied move the state is returned unchanged and the caller defers the move.
 */
export const applyMoveBudget = (
  state: EngineState,
  now: number,
  isHeroChange: boolean,
  isT0: boolean,
  budgetPerHour: number = MOVE_BUDGET_PER_HOUR,
): { readonly state: EngineState; readonly allowed: boolean } => {
  if (isT0) {
    return { state, allowed: true };
  }

  const cutoff = now - MOVE_WINDOW_MS;
  const liveMoves = state.moveTimestamps.filter((t) => t > cutoff).length;
  if (liveMoves >= budgetPerHour) {
    return { state, allowed: false };
  }

  // A hero change defers only if a PRIOR hero change is still inside the 15-min window.
  // `EMPTY_ENGINE_STATE.lastHeroChangeAt` is 0 ("no hero change yet"); in production `now` is wall-
  // clock epoch-ms (~1.7e12), so the very first change always clears the window by a wide margin.
  // The clamp fires only once a real stamp sits within HERO_CHANGE_WINDOW_MS of `now`.
  if (isHeroChange && now - state.lastHeroChangeAt < HERO_CHANGE_WINDOW_MS) {
    return { state, allowed: false };
  }

  let next = pushMove(state, now, MOVE_WINDOW_MS);
  if (isHeroChange) {
    next = withHeroChange(next, now);
  }
  return { state: next, allowed: true };
};

/**
 * Board-level hero window (WR-01): true iff the last rendered hero change is at least
 * `HERO_CHANGE_WINDOW_MS` old. `tick` compares the next hero against the PREVIOUSLY RENDERED hero
 * (`lastLayout.heroId`) and consults this — it no longer guesses a hero from committed tiers.
 */
export const heroChangeAllowed = (state: EngineState, now: number): boolean =>
  now - state.lastHeroChangeAt >= HERO_CHANGE_WINDOW_MS;
