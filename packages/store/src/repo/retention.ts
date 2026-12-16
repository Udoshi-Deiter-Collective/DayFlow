/**
 * Per-class retention + incremental GC + the 35-day→hourly rollup (SIG-05, PRD §13.8).
 *
 * Retention windows by data class:
 *   - text/content : 7 days  (the most sensitive class — minimized aggressively)
 *   - low-cadence  : 400 days (year-over-year comparators with margin)
 *   - high-cadence : 35 days raw, then collapsed to hourly rollups (~2% size, baseline-faithful)
 *   - derived      : indefinite (rebuildable caches; GC never touches them)
 *
 * GC is driven off an `expires_at` stamp written at insert time, so deletion is an index scan on
 * `signal_expiry_ix`, not a per-row classify. It is incremental (a `LIMIT batchSize` per call,
 * interruptible on idle) and never calls `VACUUM` inline — the host schedules `VACUUM` off the UI
 * thread (PRD §13.8: "a VACUUM never blocks the UI thread").
 */

import type { DataClass, Signal } from '@widgethub/core';
import { HIGH_CADENCE_STREAM_KEYS } from '@widgethub/core';
import type { Db } from '../db.js';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Retention horizon in days per class; `derived` is indefinite (null = never GC'd). */
export const RETENTION_DAYS: Record<DataClass, number | null> = {
  text: 7,
  'low-cadence': 400,
  'high-cadence': 35,
  derived: null,
};

/**
 * Stream keys the project treats as high-cadence (sensor-like, dense sampling). Single-sourced from
 * core's metric declarations (WR-01) so this set can never drift from the keys the connectors
 * actually emit — currently `weather.temperature` from the Open-Meteo connector.
 */
const HIGH_CADENCE_STREAMS = new Set<string>(HIGH_CADENCE_STREAM_KEYS);

/**
 * Map a signal to its retention `DataClass`. Text/ref value kinds and text-ish streams are the
 * sensitive `text` class; declared high-cadence streams are `high-cadence`; everything else is
 * `low-cadence` (events/transactions). `derived` is never assigned to a raw signal — it is the class
 * of the rebuildable caches.
 */
export const classFor = (signal: Signal): DataClass => {
  const kind = signal.value.kind;
  if (kind === 'text' || kind === 'ref') {
    return 'text';
  }
  if (HIGH_CADENCE_STREAMS.has(signal.streamKey)) {
    return 'high-cadence';
  }
  return 'low-cadence';
};

/**
 * Compute the `expires_at` epoch-ms for a signal: an explicit `ttlSeconds` wins; otherwise the
 * class window is applied relative to `observedAt`. High-cadence and derived classes return `null`
 * (high-cadence aging is handled by rollup, not deletion; derived is indefinite).
 */
export const expiresAtFor = (signal: Signal): number | null => {
  const observedMs = new Date(signal.observedAt).getTime();
  if (signal.ttlSeconds !== null) {
    return observedMs + signal.ttlSeconds * 1000;
  }
  const dataClass = classFor(signal);
  // Only delete-on-expiry classes get a stamp; high-cadence is rolled up, not GC-deleted.
  if (dataClass === 'text' || dataClass === 'low-cadence') {
    const days = RETENTION_DAYS[dataClass];
    return days === null ? null : observedMs + days * DAY_MS;
  }
  return null;
};

/** Incremental GC result: how many rows this call deleted and how many remain expired. */
export interface RetentionResult {
  readonly deleted: number;
  readonly remaining: number;
}

/**
 * Delete at most `batchSize` expired signals (`expires_at < nowMs`), most-expired first, and report
 * how many remain so a caller can loop on idle until `remaining === 0`. An index scan on
 * `signal_expiry_ix`; never a full-table classify, never an inline VACUUM.
 */
export const runRetention = (
  db: Db,
  nowMs: number,
  opts: { batchSize?: number } = {},
): RetentionResult => {
  const batchSize = opts.batchSize ?? 500;
  // SQLite's DELETE ... LIMIT is a compile-time option; use a subquery on the ROWID instead so this
  // works on the stock node:sqlite / sqlite-wasm builds.
  const { changes } = db
    .prepare(
      `DELETE FROM signal WHERE rowid IN (
         SELECT rowid FROM signal
           WHERE expires_at IS NOT NULL AND expires_at < ?
           ORDER BY expires_at ASC
           LIMIT ?
       )`,
    )
    .run(nowMs, batchSize);

  const remaining = Number(
    db
      .prepare('SELECT COUNT(*) AS c FROM signal WHERE expires_at IS NOT NULL AND expires_at < ?')
      .get(nowMs)?.['c'] ?? 0,
  );
  return { deleted: changes, remaining };
};

/** Rollup result: how many raw high-cadence rows were collapsed into hourly aggregates. */
export interface RollupResult {
  readonly rolledUp: number;
}

/**
 * Collapse raw high-cadence signals older than 35 days into one representative hourly row per
 * (stream_key, hour bucket). The aggregate keeps the median value (baseline-faithful), the hour's
 * earliest id/observed_at, and marks itself rolled-up in `dimensions` so a rebuild treats it as one
 * observation. Raw rows in the bucket are deleted and replaced by the single aggregate — ~2% of the
 * original size while preserving the baseline (PRD §13.8).
 */
/** The high-cadence raw window in days — always a number for this class (never null). */
const HIGH_CADENCE_DAYS = RETENTION_DAYS['high-cadence'] ?? 35;

export const rollupHighCadence = (db: Db, nowMs: number): RollupResult => {
  // Align the cutoff DOWN to the hour so only fully-elapsed hour buckets are eligible (WR-04):
  // without the alignment, the bucket straddling the raw cutoff would absorb rows YOUNGER than 35
  // days into the aggregate (the per-bucket reads/deletes cover the full [lo, hi) hour).
  const cutoff = nowMs - HIGH_CADENCE_DAYS * DAY_MS;
  const alignedCutoff = Math.floor(cutoff / HOUR_MS) * HOUR_MS;
  const streams = [...HIGH_CADENCE_STREAMS];
  let rolledUp = 0;

  for (const streamKey of streams) {
    // Gather raw (not already rolled-up) rows older than the aligned cutoff, in hour buckets.
    const buckets = db
      .prepare(
        `SELECT CAST(observed_at / ${HOUR_MS} AS INTEGER) AS bucket,
                COUNT(*) AS n,
                MIN(id) AS keep_id,
                MIN(observed_at) AS bucket_observed,
                MIN(ingested_at) AS bucket_ingested,
                MIN(source_id) AS source_id
           FROM signal
          WHERE stream_key = ? AND observed_at < ?
            AND value_num IS NOT NULL
            AND dimensions NOT LIKE '%"rolledUp":"1"%'
          GROUP BY bucket
          HAVING n > 1`,
      )
      .all(streamKey, alignedCutoff);

    for (const b of buckets) {
      const bucket = Number(b['bucket']);
      const lo = bucket * HOUR_MS;
      const hi = lo + HOUR_MS;
      // Median of the bucket's numeric values (even-count -> lower-middle for determinism). The
      // `observed_at < alignedCutoff` predicate is repeated here and on the DELETE (belt and
      // suspenders with the aligned bucket selection) so no row younger than the raw window can
      // ever be read into, or deleted for, an aggregate.
      const values = db
        .prepare(
          `SELECT value_num AS v FROM signal
             WHERE stream_key = ? AND observed_at >= ? AND observed_at < ? AND observed_at < ?
               AND value_num IS NOT NULL
               AND dimensions NOT LIKE '%"rolledUp":"1"%'
             ORDER BY value_num ASC`,
        )
        .all(streamKey, lo, hi, alignedCutoff)
        .map((r) => Number(r['v']));
      if (values.length <= 1) {
        continue;
      }
      // Lower-middle element of the ascending values — deterministic for even counts.
      const midIndex = Math.floor((values.length - 1) / 2);
      const mid = values[midIndex];
      if (mid === undefined) {
        continue;
      }

      // Delete the raw rows in this bucket and insert the single rolled-up aggregate ATOMICALLY
      // (WR-04): `signal` is the only source-of-truth table, so a crash between the DELETE and the
      // INSERT must not lose the bucket's raw rows. Each bucket is its own transaction.
      db.exec('BEGIN');
      try {
        const { changes: deleted } = db
          .prepare(
            `DELETE FROM signal
               WHERE stream_key = ? AND observed_at >= ? AND observed_at < ? AND observed_at < ?
                 AND value_num IS NOT NULL AND dimensions NOT LIKE '%"rolledUp":"1"%'`,
          )
          .run(streamKey, lo, hi, alignedCutoff);

        db.prepare(
          `INSERT INTO signal
             (id, source_id, stream_key, observed_at, ingested_at, value_kind, value_num,
              dimensions, confidence, provenance, upstream_id, expires_at, schema_version)
           VALUES (?, ?, ?, ?, ?, 'scalar', ?, '{"rolledUp":"1"}', 1.0, ?, ?, NULL, 1)`,
        ).run(
          String(b['keep_id']),
          String(b['source_id']),
          streamKey,
          Number(b['bucket_observed']),
          Number(b['bucket_ingested']),
          mid,
          JSON.stringify({ connector: 'rollup', connectorVersion: '1', fetchedVia: 'derived' }),
          `rollup-${streamKey}-${bucket}`,
        );
        db.exec('COMMIT');
        // Count the rows the DELETE actually removed, not the pre-read bucket size (WR-04).
        rolledUp += deleted;
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // The transaction may already be aborted; the raw rows are intact either way.
        }
        throw err;
      }
    }
  }
  return { rolledUp };
};
