/**
 * Signal-history export (D-11) — the replay-corpus capture format consumed by the Phase-6 replay
 * runner (QUAL-02). `formatVersion` is versioned: a breaking change to the envelope or export shape
 * bumps it, so a corpus captured today stays interpretable by a future runner. Signals are emitted
 * with full envelope fidelity (every field survives a round-trip through `isSignal`) in a stable
 * (observed_at, id) order so two exports of the same store are byte-identical.
 */

import type { Clock, Signal } from '@widgethub/core';
import type { Db } from '../db.js';
import { rowToSignal } from '../serialize.js';

/** The versioned export envelope. Bump `formatVersion` on any breaking change (D-11). */
export interface SignalHistoryExport {
  readonly formatVersion: 1;
  readonly exportedAt: number;
  readonly signals: Signal[];
}

/**
 * Export the full signal history as the Phase-6 replay-corpus capture format. `exportedAt` is taken
 * from the injected clock (determinism rule — no ambient `Date.now()`); signals are ordered by
 * (observed_at, id) for a stable, reproducible artifact.
 */
export const exportSignalHistory = (db: Db, clock: Clock): SignalHistoryExport => {
  const signals = db
    .prepare('SELECT * FROM signal ORDER BY observed_at ASC, id ASC')
    .all()
    .map(rowToSignal);
  return { formatVersion: 1, exportedAt: clock.now(), signals };
};
