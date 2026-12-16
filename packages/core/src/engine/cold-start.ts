/**
 * Cold-start weight schedule + board builder (ENG-10 / ENGINE.md "Cold start" table). The thesis of
 * WidgetHub only holds if a brand-new user NEVER faces a blank board: Day 0 must render a populated
 * one-hero board from KEYLESS public data (weather / solar / lunar / holiday — all of which land via
 * the Phase-2 connectors) using only the two terms that need no personal history: Horizon (H) and
 * Actionability (A). Deviation (D) needs a baseline that does not exist yet, and Quietude (Q) would
 * push a board the user cannot yet calibrate toward calm, so both are disabled at day 0 and warm in
 * over the first two weeks.
 *
 * The schedule, verbatim from ENGINE.md:
 *   Day 0      → wD = 0, wQ = 0; the removed Deviation weight is REDISTRIBUTED into Horizon +
 *                Actionability (half each) so the score still spans [0,1] and is not systematically
 *                low. Horizon + Actionability only.
 *   Days 1–6   → wD = 0, wQ = 0 (Deviation + Quietude still disabled; no redistribution — the board
 *                is accruing its first observations).
 *   Days 7–13  → wD = 0.5 · base.wD (Deviation warms in at half weight; the CALLER additionally gates
 *                a metric's Deviation on ≥ 7 in-segment observations — ENG-02 — so a still-sparse
 *                segment contributes nothing). wQ stays 0.
 *   Day 14+    → full base profile, unchanged.
 *
 * Determinism (WH-014 / ENG-06): a pure function of `(day, base)` — no ambient clock, no entropy. The
 * `day` is computed by the caller from the injected clock (days since first launch) and passed in.
 */

import { solveLayout } from '../layout/solve.js';
import type { Layout } from '../layout/types.js';
import { scoreBoard } from '../salience/score.js';
import type { SalienceProfile, WidgetScoringInput } from '../salience/types.js';

/** A day index since the board was first created (0 = the very first day). */
export type ColdStartDay = number;

/** The day the Deviation term begins warming in (half weight). */
const DEVIATION_WARMUP_DAY = 7;

/** The day the full model takes over, with every term at its base weight. */
const FULL_MODEL_DAY = 14;

/** Deviation runs at this fraction of its base weight during the 7–13 warm-up window. */
const DEVIATION_WARMUP_FACTOR = 0.5;

/**
 * Resolve the salience weights for a cold-start `day` from the base profile. Returns a NEW profile
 * (never mutates `base`). See the module header for the exact schedule.
 *
 * Day 0 redistribution: the disabled wD is split evenly into wH and wA (`+0.5·wD` each). This keeps
 * the achievable score range intact so a day-0 board is not uniformly dim — the eleven-second glance
 * still lands on a clear hero.
 */
export const coldStartWeights = (day: number, base: SalienceProfile): SalienceProfile => {
  if (day >= FULL_MODEL_DAY) {
    return base;
  }

  if (day >= DEVIATION_WARMUP_DAY) {
    // Days 7–13: Deviation at half weight; Quietude still disabled.
    return { ...base, wD: DEVIATION_WARMUP_FACTOR * base.wD, wQ: 0 };
  }

  if (day <= 0) {
    // Day 0: Deviation + Quietude disabled; wD redistributed evenly into Horizon + Actionability so
    // the keyless board (Horizon + Actionability only) still spans a usable score range.
    const half = base.wD / 2;
    return {
      ...base,
      wD: 0,
      wH: base.wH + half,
      wA: base.wA + half,
      wQ: 0,
    };
  }

  // Days 1–6: Deviation + Quietude disabled, no redistribution (the board is accruing observations).
  return { ...base, wD: 0, wQ: 0 };
};

/**
 * Build a cold-start board layout for `day` from the keyless scoring inputs and a base profile.
 * Applies the cold-start weights, scores the board (which total-orders by salience, C2, and applies
 * the ENG-07 user-intent overrides against the injected `now`), and solves the layout (which forces
 * exactly one hero, C1). Given ≥ 1 keyless input the result is NEVER an empty board — the ENG-10 /
 * T-04-23 blank-board guarantee.
 *
 * Pure: a function only of `(day, scoringInputs, base, now)`; `now` is the injected epoch-ms (never
 * `Date.now`) that `scoreBoard` threads to the snooze/override check. The Rng is not needed because
 * the scorer and solver are themselves deterministic with id-tiebreak total orders.
 */
export const coldStartBoard = (
  day: number,
  scoringInputs: readonly WidgetScoringInput[],
  base: SalienceProfile,
  now: number,
): Layout => {
  const weights = coldStartWeights(day, base);
  const scored = scoreBoard(scoringInputs, weights, now);
  return solveLayout(scored);
};
