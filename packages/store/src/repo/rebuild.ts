/**
 * Byte-identical rebuild of the derived caches (SIG-01). `metric_sample` and `baseline` are caches,
 * not truth: a rebuild drops them and recomputes from `signal` alone, and recomputing twice yields
 * the SAME digest. The digest is a canonical hash over `observed_at`-ordered derived rows — stable
 * across runs and independent of signal insertion order (Pitfall 3) — and it EXCLUDES
 * `baseline.computed_at`, which is injected-clock wall-time, not a derived value.
 *
 * The real D-01 math lives in core (`deriveMetricSamples` + `computeBaselines`); the store calls it,
 * never reimplements it. The inspector (02-05) compares `rebuildDigest` pre-drop vs the value
 * `rebuildDerived` returns to render the visible hash-match verdict (D-04).
 */

import {
  type Baseline,
  type Clock,
  canonicalJson,
  computeBaselines,
  contentHash,
  DEFAULT_METRIC_DEFS,
  deriveMetricSamples,
  type MetricDef,
  type MetricSample,
} from '@widgethub/core';
import type { Db } from '../db.js';
import { DERIVED_SQL } from '../schema/v1.js';
import { rowToSignal } from '../serialize.js';

/** Drop both derived caches (used by rebuild and by corruption recovery). */
const dropDerived = (db: Db): void => {
  db.exec('DROP TABLE IF EXISTS metric_sample');
  db.exec('DROP TABLE IF EXISTS baseline');
};

/**
 * Read all signals in a deterministic order — (stream_key, observed_at, id) — so derivation input is
 * identical regardless of how rows were inserted. Core's derive/compute re-sort their outputs, so
 * this is belt-and-suspenders, but it keeps the whole pipeline order-independent.
 */
const allSignalsOrdered = (db: Db): ReturnType<typeof rowToSignal>[] =>
  db
    .prepare('SELECT * FROM signal ORDER BY stream_key ASC, observed_at ASC, id ASC')
    .all()
    .map(rowToSignal);

/**
 * Compute the canonical digest of the CURRENT derived tables. Reads `metric_sample` ordered by
 * (metric, observed_at, signal_id) and `baseline` ordered by (metric, segment), hashes a canonical
 * serialization of both, and deliberately omits `baseline.computed_at`. Both `rebuildDerived` and
 * the inspector's pre-drop snapshot call this, so the two sides of the hash-match verdict are
 * computed by identical code.
 */
export const rebuildDigest = (db: Db): string => {
  const samples = db
    .prepare(
      'SELECT metric, observed_at, value, signal_id FROM metric_sample ORDER BY metric ASC, observed_at ASC, signal_id ASC',
    )
    .all()
    .map((r) => ({
      metric: String(r['metric']),
      observed_at: Number(r['observed_at']),
      value: Number(r['value']),
      signal_id: String(r['signal_id']),
    }));
  const baselines = db
    .prepare(
      'SELECT metric, segment, median, mad, p25, p75, n, provisional FROM baseline ORDER BY metric ASC, segment ASC',
    )
    .all()
    .map((r) => ({
      metric: String(r['metric']),
      segment: String(r['segment']),
      median: Number(r['median']),
      mad: Number(r['mad']),
      p25: Number(r['p25']),
      p75: Number(r['p75']),
      n: Number(r['n']),
      provisional: Number(r['provisional']),
    }));
  return contentHash([canonicalJson(samples), canonicalJson(baselines)]);
};

/**
 * Drop and rebuild `metric_sample` + `baseline` from `signal` alone, stamping `baseline.computed_at`
 * from the injected `clock`. Returns the canonical digest of the rebuilt tables (computed by
 * `rebuildDigest`, so it is independent of `computed_at`). Running this twice on the same signal set
 * returns an equal digest — the SIG-01 guarantee.
 */
export const rebuildDerived = (
  db: Db,
  clock: Clock,
  defs: readonly MetricDef[] = DEFAULT_METRIC_DEFS,
): string => {
  dropDerived(db);
  db.exec(DERIVED_SQL);

  const signals = allSignalsOrdered(db);
  const samples: MetricSample[] = deriveMetricSamples(signals, defs);
  const baselines: Baseline[] = computeBaselines(samples, defs);

  const computedAt = clock.now();

  const sampleStmt = db.prepare(
    'INSERT INTO metric_sample (metric, observed_at, value, signal_id) VALUES (?, ?, ?, ?)',
  );
  for (const s of samples) {
    sampleStmt.run(s.metric, s.observedAt, s.value, s.signalId);
  }

  const baselineStmt = db.prepare(
    `INSERT INTO baseline (metric, segment, median, mad, p25, p75, n, provisional, computed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const b of baselines) {
    baselineStmt.run(
      b.metric,
      b.segment,
      b.median,
      b.mad,
      b.p25,
      b.p75,
      b.n,
      b.provisional ? 1 : 0,
      computedAt,
    );
  }

  return rebuildDigest(db);
};
