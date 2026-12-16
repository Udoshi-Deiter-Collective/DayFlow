/**
 * Rolling baseline-window selection (ENG-02 / RESEARCH Pitfall 3, resolved open Q2). Before the
 * engine baselines a metric it selects a TRAILING per-metric window by `observedAt` — the true event
 * time, NEVER `ingestedAt`. The window is a 90-day CAP, per-metric configurable (a `MetricDef` may
 * declare a shorter `windowDays`); `computeBaselines` itself stays window-agnostic (it baselines
 * exactly the samples it is handed).
 *
 * The SIG-03 guarantee this preserves: a signal that arrives 48 h late is derived onto its TRUE
 * `observedAt` segment (done already in `deriveMetricSamples`), and because the window is measured
 * from a reference `now` against each sample's `observedAt`, a 48h-late signal lands inside the window
 * on the segment of when the fact was true — it is NOT treated as a brand-new anomaly at ingest time.
 *
 * Determinism (WH-014 / ENG-06): a pure function of `(samples, now, defs)`; `now` is injected (the
 * engine passes `TickInputs.now`), never read from an ambient clock. No mutation — a fresh filtered
 * array is returned.
 */

import type { MetricDef, MetricSample } from '../metrics/derive.js';

/** The hard cap on a baseline window: 90 days in milliseconds (ENG-02). */
export const MAX_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

/** Milliseconds per day, for converting a `MetricDef.windowDays` to a span. */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A MetricDef may OPTIONALLY declare a shorter trailing window via `windowDays`; absent or larger
 * than the 90-day cap, the cap applies. This reads the field structurally so the base `MetricDef`
 * (which does not require it) stays compatible.
 */
const windowMsFor = (def: MetricDef | undefined): number => {
  const declared = (def as { readonly windowDays?: number } | undefined)?.windowDays;
  if (declared === undefined || !Number.isFinite(declared) || declared <= 0) {
    return MAX_WINDOW_MS;
  }
  return Math.min(declared * DAY_MS, MAX_WINDOW_MS);
};

/**
 * Select the trailing-window samples the baseline should see. For each sample, look up its metric's
 * declared window (defaulting to the 90-day cap) and KEEP it iff its `observedAt` is within that
 * window of `now` (`now - observedAt <= windowMs`). Samples with no matching def are dropped (they
 * have no declared segmentation, matching `computeBaselines`). Future-dated observations (observedAt
 * > now, e.g. a stored forecast) are kept — they are inside any trailing window by construction.
 */
export const selectRollingWindow = (
  samples: readonly MetricSample[],
  now: number,
  defs: readonly MetricDef[],
): MetricSample[] => {
  const windowByMetric = new Map<string, number>();
  for (const def of defs) {
    windowByMetric.set(def.metric, windowMsFor(def));
  }
  return samples.filter((s) => {
    const windowMs = windowByMetric.get(s.metric);
    if (windowMs === undefined) {
      return false; // no declared def → not baselined (parity with computeBaselines).
    }
    const age = now - s.observedAt;
    return age <= windowMs; // keep in-window and future-dated (age < 0) samples.
  });
};
