/**
 * Loop 1 deterministic local background calibrator (TUNE-02, plan §6.1 #2 & #4 / D-07 / D-08). This
 * is the product getting smarter from Week 2 with ZERO cloud AI, ZERO network, 100% reproducibility:
 * once the user has ≥ 14 days of data and ≥ 10 hero verdicts, a tiny deterministic coordinate search
 * evaluates bounded candidate salience-weight offsets against the user's OWN labeled replay history
 * and proposes a nudge ONLY when it measurably helps — then hands the proposal to the Phase-6 Tuning
 * Proposal gate / `tuning_proposal` table. It NEVER mutates the profile and NEVER applies a change.
 *
 * Four invariants, each threat-registered and tested:
 *
 *  - BOUNDED (T-04-16): the search step is 0.01, each proposed term is ≤ ±0.03 (per-term nudge) and
 *    clamped cumulative to ±0.08 via `clampOffset` (reused from 04-03). A hostile/noisy corpus can
 *    never drift the engine into a degenerate state.
 *  - REPLAY-GATED (D-08): a candidate is accepted ONLY if it lifts hero precision by ≥ +0.03 on the
 *    user's labeled history AND does not regress T0/T1/>2.5σ anomaly recall.
 *  - LOCKED-KNOB IMMUNE (D-07 / T-04-17): if `profile.lockedKnobs` contains `'salienceOffsets'`,
 *    the calibrator proposes NO weight change at all (every term is locked together). Property-tested.
 *  - ANTI-FILTER-BUBBLE IMMUNE (ENG-08 / T-04-18): `heroPrecisionOnReplay` measures anomaly recall by
 *    reusing `affinityFloorApplies`; a candidate that would suppress a >2.5σ / T1+ widget below the
 *    shelf is rejected by the zero-recall-regression gate. Property-tested.
 *
 * Determinism (ENG-06 / T-04-20): the coordinate search walks a FIXED term order (D,H,A,V,F,N,Q) with
 * a fixed step schedule and accepts the FIRST qualifying candidate — it does NOT consult the injected
 * `rng` for the result (the `rng`/`mint` ports exist for proposal-id symmetry and future use). The
 * same corpus + profile yields the same `offsetDelta` every time.
 */

import type { VerdictCorpus } from '../__fixtures__/verdicts.js';
import { affinityFloorApplies, scoreBoard } from '../salience/index.js';
import type {
  SalienceProfile,
  SizeTier,
  WidgetScore,
  WidgetScoringInput,
} from '../salience/types.js';
import type { Rng } from '../time/clock.js';
import { clampOffset } from './resolve.js';
import type { SalienceWeightOffsets, TuningActor, TuningProfile } from './types.js';

/** The coordinate-search step size (plan §6.1 #2). */
export const CALIBRATION_STEP = 0.01;
/** The maximum magnitude a single term may be nudged in one proposal (per-step nudge bound). */
export const MAX_STEP_NUDGE = 0.03;
/** Minimum days of data before the calibrator will propose anything (D-08). */
export const MIN_DAYS = 14;
/** Minimum hero verdicts before the calibrator will propose anything (D-08). */
export const MIN_HERO_VERDICTS = 10;
/** Minimum hero-precision gain (3 pp) a candidate must deliver to be proposed (D-08). */
export const MIN_PRECISION_GAIN = 0.03;

/** The seven offset terms in the fixed summation/search order (matches SALIENCE_TERM_ORDER). */
const OFFSET_TERMS: readonly (keyof SalienceWeightOffsets)[] = [
  'wD',
  'wH',
  'wA',
  'wV',
  'wF',
  'wN',
  'wQ',
];

export interface CalibrationInput {
  readonly profile: TuningProfile;
  readonly base: SalienceProfile;
  readonly corpus: VerdictCorpus;
  readonly rng: Rng;
  readonly mint: () => string;
}

export interface CalibrationProposal {
  readonly id: string;
  readonly actor: TuningActor;
  readonly offsetDelta: Partial<SalienceWeightOffsets>;
  readonly precisionBefore: number;
  readonly precisionAfter: number;
  readonly reason: string;
}

/** The replay-measured outcome of a candidate offset: hero precision + anomaly recall. */
export interface ReplayMetrics {
  readonly precision: number;
  readonly t0t1Recall: number;
}

/** Apply an offset vector to the base weights, each term clamped to the ±0.08 band (T-04-09). */
const applyOffsets = (base: SalienceProfile, offsets: SalienceWeightOffsets): SalienceProfile => ({
  wD: base.wD + clampOffset(offsets.wD),
  wH: base.wH + clampOffset(offsets.wH),
  wA: base.wA + clampOffset(offsets.wA),
  wV: base.wV + clampOffset(offsets.wV),
  wF: base.wF + clampOffset(offsets.wF),
  wN: base.wN + clampOffset(offsets.wN),
  wQ: base.wQ + clampOffset(offsets.wQ),
});

/**
 * The calibrator replays historical board-days with a FIXED injected epoch so snooze/override timing
 * is deterministic across the whole corpus — the corpus carries no per-day `now`, so a single
 * canonical value keeps every day's `scoreBoard(..., now)` reproducible. The live per-day `now`
 * (days-since-launch from the injected clock) arrives in Phase 6's runner; here the fixed epoch is
 * the right choice because a candidate weight set is judged on scoring, not on snooze expiry.
 */
const REPLAY_NOW = 1_700_000_000_000;

/** The hero (top-salience widget) on one scored board; `scoreBoard` already sorts it first. */
const heroOf = (scored: readonly WidgetScore[]): WidgetScore | undefined => scored[0];

/** A widget is "visible" (not calm-shelved) when its scored tier is above the bottom shelf. */
const isVisible = (tier: SizeTier): boolean => tier !== 'shelved';

/**
 * Replay a candidate offset against the labeled corpus and return its hero precision and its
 * T0/T1/>2.5σ anomaly recall:
 *
 *  - PRECISION: for each hero verdict, score that day's board with the candidate weights; the hero is
 *    the top-scored widget. The verdict counts as correct when the candidate's hero is the widget the
 *    user labeled 👍 (`heroWidgetId` with `thumb === 'up'`). Precision = correct / total verdicts.
 *  - t0t1Recall: across ALL board-days, the fraction of anti-filter-bubble-protected widgets
 *    (`affinityFloorApplies` — >2.5σ or T0/T1) that remain VISIBLE (not shelved) under the candidate
 *    weights. A candidate that suppresses such a widget drops this below the baseline and is rejected.
 *
 * Pure: a function only of (base, offsets, corpus) — reuses the REAL scorer so a candidate is judged
 * exactly as the engine would score it.
 */
export const heroPrecisionOnReplay = (
  base: SalienceProfile,
  offsets: SalienceWeightOffsets,
  corpus: VerdictCorpus,
): ReplayMetrics => {
  const profile = applyOffsets(base, offsets);

  // Index verdicts by day for O(1) lookup while scoring.
  const verdictByDay = new Map<number, { heroWidgetId: string; thumb: 'up' | 'down' }>();
  for (const v of corpus.verdicts) {
    verdictByDay.set(v.dayIndex, { heroWidgetId: v.heroWidgetId, thumb: v.thumb });
  }

  let correct = 0;
  let protectedTotal = 0;
  let protectedVisible = 0;

  for (let day = 0; day < corpus.boardByDay.length; day++) {
    const board = corpus.boardByDay[day] as readonly WidgetScoringInput[];
    const scored = scoreBoard(board, profile, REPLAY_NOW);

    // Anomaly recall: every protected widget must stay visible.
    const tierById = new Map<string, SizeTier>();
    for (const s of scored) {
      tierById.set(s.widgetId, s.tier);
    }
    for (const w of board) {
      if (affinityFloorApplies(w)) {
        protectedTotal += 1;
        const tier = tierById.get(w.widgetId);
        if (tier !== undefined && isVisible(tier)) {
          protectedVisible += 1;
        }
      }
    }

    // Hero precision: only days that carry a verdict contribute.
    const verdict = verdictByDay.get(day);
    if (verdict !== undefined) {
      const hero = heroOf(scored);
      if (hero !== undefined && hero.widgetId === verdict.heroWidgetId && verdict.thumb === 'up') {
        correct += 1;
      }
    }
  }

  const precision = corpus.verdicts.length === 0 ? 0 : correct / corpus.verdicts.length;
  const t0t1Recall = protectedTotal === 0 ? 1 : protectedVisible / protectedTotal;
  return { precision, t0t1Recall };
};

/** True when the user has locked the salience offsets — the calibrator must propose no weight change. */
const salienceLocked = (profile: TuningProfile): boolean =>
  profile.lockedKnobs.includes('salienceOffsets');

/**
 * Propose a bounded salience-weight calibration, or `null` when nothing qualifies.
 *
 * Gate → baseline → deterministic coordinate search → accept first qualifying candidate:
 *
 *  1. GATE (D-08): return null if < MIN_DAYS of boards OR < MIN_HERO_VERDICTS, or if salienceOffsets
 *     is locked (D-07 — every weight term is immune at once).
 *  2. BASELINE: measure precision + anomaly recall at the current (zero-delta) offsets.
 *  3. SEARCH: for each term in the FIXED order (D,H,A,V,F,N,Q), try nudges ±CALIBRATION_STEP,
 *     ±2·step, ±3·step (up to MAX_STEP_NUDGE), each clamped cumulative to ±0.08 via `clampOffset`.
 *     Candidates are tried in a fixed schedule (positive nudges ascending, then negative nudges
 *     ascending) so the FIRST qualifying candidate is deterministic and never rng-dependent.
 *  4. ACCEPT the first candidate whose replay precision beats baseline by ≥ MIN_PRECISION_GAIN with
 *     zero T0/T1 recall regression. Return a `CalibrationProposal` (minted id, deterministic_calibrator
 *     actor); otherwise null.
 *
 * NEVER mutates the profile and NEVER applies the offset — acceptance/persistence is Phase 6.
 */
export const proposeCalibration = (input: CalibrationInput): CalibrationProposal | null => {
  const { profile, base, corpus, mint } = input;

  // (1) Gate.
  if (corpus.boardByDay.length < MIN_DAYS) {
    return null;
  }
  if (corpus.verdicts.length < MIN_HERO_VERDICTS) {
    return null;
  }
  if (salienceLocked(profile)) {
    return null;
  }

  // (2) Baseline at the current zero-delta.
  const zero: SalienceWeightOffsets = { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 };
  const baseline = heroPrecisionOnReplay(base, zero, corpus);

  // (3)+(4) Deterministic single-term coordinate search.
  const maxSteps = Math.round(MAX_STEP_NUDGE / CALIBRATION_STEP); // 3 steps
  // Fixed candidate schedule per term: +step, +2step, +3step, then -step, -2step, -3step.
  const nudgeSchedule: number[] = [];
  for (let s = 1; s <= maxSteps; s++) {
    nudgeSchedule.push(s * CALIBRATION_STEP);
  }
  for (let s = 1; s <= maxSteps; s++) {
    nudgeSchedule.push(-s * CALIBRATION_STEP);
  }

  for (const term of OFFSET_TERMS) {
    for (const nudge of nudgeSchedule) {
      const bounded = clampOffset(nudge);
      const candidate: SalienceWeightOffsets = { ...zero, [term]: bounded };
      const metrics = heroPrecisionOnReplay(base, candidate, corpus);

      const gain = metrics.precision - baseline.precision;
      const recallHeld = metrics.t0t1Recall >= baseline.t0t1Recall - 1e-9;
      if (gain >= MIN_PRECISION_GAIN - 1e-9 && recallHeld) {
        return {
          id: mint(),
          actor: 'deterministic_calibrator',
          offsetDelta: { [term]: bounded },
          precisionBefore: baseline.precision,
          precisionAfter: metrics.precision,
          reason: `Raising ${term} improved hero precision from ${baseline.precision.toFixed(
            2,
          )} to ${metrics.precision.toFixed(2)} on your own history with no anomaly-recall loss.`,
        };
      }
    }
  }

  return null;
};
