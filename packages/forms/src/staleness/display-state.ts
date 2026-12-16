/**
 * The confidence & staleness display-state (FORM-05).
 *
 * Maps the four DESIGN_SYSTEM.md §"Confidence & staleness" rows to a pure computed state. Builders
 * (Plan 02) apply the VISUAL treatment; this function only derives the STATE:
 *   - confidence < 1                         → forecast    (dashed data line / texture + "forecast")
 *   - older than 2× expected cadence         → stale       (60% opacity + relative age chip)
 *   - source in error                        → error       (last known value still shown)
 *   - provisional baseline (< 7 observations)→ provisional (dotted envelope + "provisional")
 *
 * Determinism (D-06): `nowMs` is injected — the ambient clock is never read. The staleness boundary
 * is STRICTLY greater than 2× cadence: exactly 2× cadence is still current ("a stale number must
 * never render as if current" is the highest-severity defect class, so the threshold is explicit).
 */

import { formatAge } from '../format/age.js';

/** The minimum observation count before a baseline stops being provisional (cold-start rule). */
export const PROVISIONAL_OBS_THRESHOLD = 7;

export interface DisplayState {
  readonly staleness: 'current' | 'stale';
  readonly forecast: boolean; // confidence < 1
  readonly confidence: number; // the real 0..1 confidence — carried for the twin (WR-02)
  readonly provisional: boolean; // inSegmentObs < 7
  readonly error: boolean;
  readonly ageLabel: string | null;
}

export interface DisplayStateArgs {
  readonly observedAtMs: number;
  readonly cadenceMs: number;
  readonly confidence: number;
  readonly inSegmentObs: number;
  readonly nowMs: number; // injected — the ambient clock is never read
  readonly sourceError?: boolean;
}

export const computeDisplayState = (args: DisplayStateArgs): DisplayState => {
  const { observedAtMs, cadenceMs, confidence, inSegmentObs, nowMs, sourceError = false } = args;

  const ageMs = nowMs - observedAtMs;
  // Strictly greater than 2× cadence is stale; exactly 2× is still current.
  const isStale = ageMs > 2 * cadenceMs;

  return {
    staleness: isStale ? 'stale' : 'current',
    forecast: confidence < 1,
    confidence,
    provisional: inSegmentObs < PROVISIONAL_OBS_THRESHOLD,
    error: sourceError,
    // The age chip is shown when stale (and whenever a source error keeps a last-known value up).
    ageLabel: isStale || sourceError ? formatAge(observedAtMs, nowMs) : null,
  };
};
