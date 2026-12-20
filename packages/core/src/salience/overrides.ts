/**
 * User-intent + anti-filter-bubble override layer (ENG-07 / ENG-08, ENGINE.md Stage 3+5). Pure,
 * zero-dep, deterministic — `now` is passed in, never read from a clock (DF-014 / ENG-06).
 *
 * Two distinct kinds of override live here and are deliberately kept apart (RESEARCH Pitfall 7):
 *
 *  - `affinityFloorApplies` is an ENGINE invariant (ENG-08 / D-03): when a widget is a genuine
 *    anomaly (`deviationSigma > 2.5σ`) or carries a T0/T1 alert, Affinity's NEGATIVE contribution is
 *    floored at 0 DURING scoring (consumed by `score.ts#scoreWidget`). This protects a real anomaly
 *    from being suppressed by the personalization term.
 *
 *  - `applyOverrides` is USER INTENT (ENG-07): pin/mute/snooze are direct manipulations that win over
 *    the engine score, applied AFTER scoring. The one carve-out is that a T0-attached widget is
 *    exempt from the mute shelf ceiling (a critical alert the user muted the *topic* of still must
 *    not be buried below the shelf, plan §5.2).
 */

import type { OverrideKind, WidgetScoringInput } from './types.js';
import { OVERRIDES } from './types.js';

/**
 * ENG-08 / D-03 anti-filter-bubble predicate. True when the widget is a genuine anomaly
 * (`deviationSigma > ANOMALY_SIGMA`, i.e. > 2.5σ) OR carries a T0/T1 alert. When true, `scoreWidget`
 * clamps a negative Affinity contribution to 0 so personalization can never hide the anomaly. Takes
 * only the two fields it needs (`Pick`) so callers can pass a partial input.
 */
export const affinityFloorApplies = (
  input: Pick<WidgetScoringInput, 'deviationSigma' | 'alertTier'>,
): boolean =>
  input.deviationSigma > OVERRIDES.ANOMALY_SIGMA ||
  input.alertTier === 'T0' ||
  input.alertTier === 'T1';

/**
 * The outcome of the ENG-07 override layer: the surfaced score plus, when an override actually
 * changed the value, which one did (WR-02). `applied` is absent when the score passed through.
 */
export interface OverrideResolution {
  readonly score: number;
  readonly applied?: OverrideKind;
}

/**
 * ENG-07 user-intent override, applied AFTER scoring to a base `score` in [0,1], reporting which rule
 * fired. The precedence is documented and property-tested (RESEARCH Pitfall 7) — it must not
 * silently regress:
 *
 *   1. SNOOZE (highest): if `snoozedUntil` is set and `now < snoozedUntil`, the widget is 0. The user
 *      said "not now" — this beats both the mute ceiling and the pin floor. Reported as 'snooze' even
 *      when the base was already 0, so the Why overlay can still say "Snoozed".
 *   2. MUTE CEILING: a muted widget is capped at the shelf ceiling (0.16), EXCEPT when a T0 alert is
 *      attached — a critical alert the user muted the *topic* of must still surface (plan §5.2). The
 *      carve-out is T0 only; T1–T3 do not exempt a muted widget. Reported only if it lowered the value.
 *   3. PIN FLOOR (lowest): a pinned widget is raised to at least `PIN_FLOOR[pinnedTier]` (defaulting
 *      to the compact tier if no `pinnedTier` is set). Reported only if it raised the value; when both
 *      mute and pin changed the value, the last rule to change it ('pin') is the one reported.
 *
 * Pure: a function only of (score, input, now). The anti-filter-bubble floor is NOT applied here — it
 * acts on Affinity's contribution DURING scoring (`scoreWidget`), so by the time this runs the
 * anomaly has already been protected inside the base `score`.
 */
export const resolveOverride = (
  score: number,
  input: WidgetScoringInput,
  now: number,
): OverrideResolution => {
  if (input.snoozedUntil !== undefined && now < input.snoozedUntil) {
    return { score: 0, applied: 'snooze' };
  }

  let result = score;
  let applied: OverrideKind | undefined;

  if (input.muted && input.alertTier !== 'T0') {
    const capped = Math.min(result, OVERRIDES.SHELF_CEILING);
    if (capped < result) {
      applied = 'mute';
    }
    result = capped;
  }

  if (input.pinned) {
    const floored = Math.max(result, OVERRIDES.PIN_FLOOR[input.pinnedTier ?? 'compact']);
    if (floored > result) {
      applied = 'pin';
    }
    result = floored;
  }

  return { score: result, ...(applied !== undefined ? { applied } : {}) };
};

/**
 * ENG-07 user-intent override as a bare score (the pre-WR-02 contract). Identical precedence and
 * behaviour to `resolveOverride` — it is defined as its `.score` so the two can never drift.
 */
export const applyOverrides = (score: number, input: WidgetScoringInput, now: number): number =>
  resolveOverride(score, input, now).score;
