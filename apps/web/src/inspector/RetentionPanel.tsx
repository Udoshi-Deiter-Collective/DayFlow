/**
 * RetentionPanel (SIG-05 / D-04) — "Run GC now" triggers per-class retention and reports what it
 * collected. runRetention deletes at most a batch of expired signals and reports { deleted,
 * remaining }; a caller loops on idle until remaining === 0. The note documents the high-cadence
 * 35d→hourly rollup path and the 7-day text-retention class (PRD §13.8), so a human reading the
 * report understands why some signals age out sooner than others.
 */

import type { RetentionResult } from '@widgethub/store';
import type { JSX } from 'react';
import { useState } from 'react';
import type { StoreHostHook } from './useStoreHost.js';

export interface RetentionPanelProps {
  readonly host: StoreHostHook;
}

export function RetentionPanel({ host }: RetentionPanelProps): JSX.Element {
  const [result, setResult] = useState<RetentionResult | null>(null);
  const [busy, setBusy] = useState(false);

  const onRunGc = async (): Promise<void> => {
    setBusy(true);
    try {
      setResult(await host.runGc());
    } catch (err) {
      // Invoked as `void onRunGc()` — a rejection must surface in the hook's error state (WR-07).
      host.reportError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="inspector-section" aria-labelledby="inspector-retention-heading">
      <h2 id="inspector-retention-heading">Retention</h2>

      <button
        type="button"
        className="inspector-btn"
        onClick={() => void onRunGc()}
        disabled={busy}
        data-testid="run-gc-btn"
      >
        Run GC now
      </button>

      {result !== null && (
        <p className="inspector-note" role="status" data-testid="gc-result">
          Collected {result.deleted} expired signal{result.deleted === 1 ? '' : 's'};{' '}
          {result.remaining} expired row{result.remaining === 1 ? '' : 's'} still awaiting
          collection.
        </p>
      )}

      <p className="inspector-note">
        High-cadence signals roll up to hourly aggregates after 35 days (≈2% of raw size, baseline
        fidelity preserved); text signals retain for 7 days (PRD §13.8). GC runs incrementally in
        batches so a single pass never blocks on a large backlog.
      </p>
    </section>
  );
}
