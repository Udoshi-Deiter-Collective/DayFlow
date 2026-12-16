/**
 * User-intent + anti-filter-bubble override layer (ENG-07 / ENG-08, ENGINE.md Stage 3+5). Pure,
 * zero-dep, deterministic — `now` is passed in, never read from a clock (WH-014 / ENG-06).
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

import type { WidgetScoringInput } from './types.js';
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
