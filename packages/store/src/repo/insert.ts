/**
 * Idempotent signal ingest (SIG-02). Writes through
 * `INSERT ... ON CONFLICT (source_id, stream_key, upstream_id) WHERE upstream_id IS NOT NULL
 * DO NOTHING`, so re-fetching a provider window adds zero rows.
 *
 * The conflict target MUST repeat the partial index's `WHERE upstream_id IS NOT NULL` predicate —
 * SQLite will not match a partial unique index from the column list alone. A signal whose
 * `upstream_id` is NULL is excluded from the index and therefore inserted unconditionally (re-poll
 * dedup for those feeds is the connector's content-hash job, done upstream in core).
 */

import type { Signal } from '@widgethub/core';
import type { Db } from '../db.js';
import { rowToParams, SIGNAL_COLUMNS, signalToRow } from '../serialize.js';
import { expiresAtFor } from './retention.js';

const PLACEHOLDERS = SIGNAL_COLUMNS.map(() => '?').join(', ');
const COLUMN_LIST = SIGNAL_COLUMNS.join(', ');

const INSERT_SQL = `INSERT INTO signal (${COLUMN_LIST}) VALUES (${PLACEHOLDERS})
  ON CONFLICT (source_id, stream_key, upstream_id) WHERE upstream_id IS NOT NULL DO NOTHING`;

/**
 * Insert signals idempotently, returning the number of rows actually written (conflicts count 0).
 * Each signal is serialized through `signalToRow`, then `expires_at` is stamped from the signal's
 * `ttlSeconds` or its retention class (SIG-05) so GC is a later index scan rather than a per-row
 * classify. The stamp is applied on the already-serialized row, keeping this the single INSERT path.
 */
export const insertSignals = (db: Db, signals: readonly Signal[]): number => {
  const stmt = db.prepare(INSERT_SQL);
  let inserted = 0;
  for (const signal of signals) {
    const row = { ...signalToRow(signal), expires_at: expiresAtFor(signal) };
    const { changes } = stmt.run(...rowToParams(row));
    inserted += changes;
  }
  return inserted;
};
