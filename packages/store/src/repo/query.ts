/**
 * Read paths over the append-only `signal` table — and the one place `ingested_at` is the correct
 * clock (PRD §6.3): all analytics window on `observed_at` (the true event time), and only the
 * "what's new since I last looked" diff ribbon reads `ingested_at`. Splitting these is what stops a
 * 48h-late signal from forging a phantom anomaly (SIG-03).
 */

import type { Signal } from '@widgethub/core';
import type { Db } from '../db.js';
import { rowToSignal } from '../serialize.js';

/**
 * Signals for a stream whose `observed_at` falls in `[fromMs, toMs]`, oldest-first. Uses
 * `signal_window_ix (stream_key, observed_at)`. This is the analytics window — ALWAYS `observed_at`.
 */
export const signalsByObservedWindow = (
  db: Db,
  streamKey: string,
  fromMs: number,
  toMs: number,
): Signal[] =>
  db
    .prepare(
      `SELECT * FROM signal
         WHERE stream_key = ? AND observed_at >= ? AND observed_at <= ?
         ORDER BY observed_at ASC, id ASC`,
    )
    .all(streamKey, fromMs, toMs)
    .map(rowToSignal);

/**
 * Signals ingested at or after `sinceMs`, newest-arrival-first — the diff ribbon. Uses
 * `signal_arrival_ix (ingested_at)`. This is the ONLY query that reads `ingested_at`: a late signal
 * correctly surfaces here as newly arrived even though its `observed_at` is in the past (SIG-03).
 */
export const signalsSinceIngested = (db: Db, sinceMs: number): Signal[] =>
  db
    .prepare(`SELECT * FROM signal WHERE ingested_at >= ? ORDER BY ingested_at DESC, id ASC`)
    .all(sinceMs)
    .map(rowToSignal);
