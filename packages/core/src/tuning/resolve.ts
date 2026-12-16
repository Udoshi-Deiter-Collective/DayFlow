/**
 * The resolver (TUNE-01) — the SOLE authority that turns a user `TuningProfile` into the effective
 * engine inputs, applying the one hard safety bound of this phase: every salience-weight offset is
 * clamped to [-0.08, +0.08] (PRD §7.2 / T-04-09) before it reaches the base weights, so no stored,
 * calibrated, or pasted-code offset can drift the engine into a degenerate filter-bubble state.
 *
 * This module also EXPOSES the resolved damping flags that the §5.2 attention/protection knobs imply
 * (`dwellTicks`, `moveBudgetPerHour`, `displayFloor`, `quietudeHalfLifeHours`). It does NOT implement
 * the damping itself — 04-04 (Stage-4 damping) and 04-05 consume these resolved values. Pure: no
 * ambient clock or entropy (ENG-06); same (base, tuning) always yields a deep-equal result.
 */

import type { SalienceProfile } from '../salience/types.js';
import type { TuningProfile } from './types.js';

/**
 * Hard-bound a single weight offset to the ±0.08 band (T-04-09). The explicit two-sided ternary is
 * the plan's normative clamp form (`x < -0.08 ? -0.08 : x > 0.08 ? 0.08 : x`); infinities clamp to
 * the edges. The trailing `+ 0` normalizes a negative zero (`-0.06 * 0 === -0`) to `+0` so offsets
 * stay canonical for `Object.is`/ledger-diff equality and byte-stable JSON serialization.
 */
export const clampOffset = (x: number): number => {
  const bounded = x < -0.08 ? -0.08 : x > 0.08 ? 0.08 : x;
  return bounded + 0;
};

/**
 * The resolved engine inputs for one tick. `profile` is the clamped, offset-applied weight vector the
 * scorer multiplies by; the remaining fields are §5.2 resolved flags the damping/solver stages read.
 */
export interface ResolvedWeights {
  readonly profile: SalienceProfile;
  /** The Quietude decay denominator (hours) — `intake.halfLifeHours`, surfaced for the Q term. */
  readonly quietudeHalfLifeHours: number;
  /** The calm-shelf display floor threshold (default 0.16; Quiet↔Complete nudges it to [0.12,0.22]). */
  readonly displayFloor: number;
  /** Stage-4 dwell before a widget may move tiers (default 2; `still`/`essential` → 10). */
  readonly dwellTicks: number;
  /** Stage-4 move budget per hour (default 3; `still` → 1). */
  readonly moveBudgetPerHour: number;
}

const DEFAULT_DWELL_TICKS = 2;
const STILL_DWELL_TICKS = 10;
const DEFAULT_MOVE_BUDGET_PER_HOUR = 3;
const STILL_MOVE_BUDGET_PER_HOUR = 1;
const DEFAULT_DISPLAY_FLOOR = 0.16;

/**
 * Resolve the effective weights and §5.2 flags. Each of the seven terms is `base.wX +
 * clampOffset(tuning.salienceOffsets.wX)`; the Quietude half-life passes through from intake; the
 * damping flags follow the §5.2 overrides (`sensory === 'still'` → dwell 10 / budget 1;
 * `essentialOnlyActive` → dwell 10). The display floor is the default here — the Quiet↔Complete
 * slider computes its own floor via `compileQuietComplete` at the L1 compile step.
 */
export const resolveSalienceWeights = (
  base: SalienceProfile,
  tuning: TuningProfile,
): ResolvedWeights => {
  const o = tuning.salienceOffsets;
  const profile: SalienceProfile = {
    wD: base.wD + clampOffset(o.wD),
    wH: base.wH + clampOffset(o.wH),
    wA: base.wA + clampOffset(o.wA),
    wV: base.wV + clampOffset(o.wV),
    wF: base.wF + clampOffset(o.wF),
    wN: base.wN + clampOffset(o.wN),
    wQ: base.wQ + clampOffset(o.wQ),
  };

  const still = tuning.attention.sensory === 'still';
  const essential = tuning.attention.essentialOnlyActive;
  const dwellTicks = still || essential ? STILL_DWELL_TICKS : DEFAULT_DWELL_TICKS;
  const moveBudgetPerHour = still ? STILL_MOVE_BUDGET_PER_HOUR : DEFAULT_MOVE_BUDGET_PER_HOUR;

  return {
    profile,
    quietudeHalfLifeHours: tuning.intake.halfLifeHours,
    displayFloor: DEFAULT_DISPLAY_FLOOR,
    dwellTicks,
    moveBudgetPerHour,
  };
};
