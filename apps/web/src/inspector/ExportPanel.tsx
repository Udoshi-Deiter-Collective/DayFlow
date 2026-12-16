/**
 * ExportPanel (D-11) — download the full signal history as the versioned replay-corpus capture
 * format. `exportHistory` returns `{ formatVersion, exportedAt, signals }` with full envelope
 * fidelity in a stable order; the panel serialises it, builds a Blob, and triggers a browser
 * download via a transient `<a download>`. This starts the calendar-gated replay-corpus clock with a
 * real artifact — the exact JSON shape the Phase-6 replay runner (QUAL-02) consumes. `formatVersion`
 * is versioned, so a corpus captured today stays interpretable by a future runner.
 */

import type { JSX } from 'react';
import { useState } from 'react';
import type { StoreHostHook } from './useStoreHost.js';

export interface ExportPanelProps {
  readonly host: StoreHostHook;
}

export function ExportPanel({ host }: ExportPanelProps): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const onExport = async (): Promise<void> => {
    setBusy(true);
    try {
      const data = await host.exportHistory();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `widgethub-signals-v${data.formatVersion}-${data.exportedAt}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNote(
        `Exported ${data.signals.length} signal${data.signals.length === 1 ? '' : 's'} (formatVersion ${data.formatVersion}).`,
      );
    } catch (err) {
      // Invoked as `void onExport()` — a rejection must surface in the hook's error state (WR-07).
      host.reportError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="inspector-section" aria-labelledby="inspector-export-heading">
      <h2 id="inspector-export-heading">Export</h2>

      <button
        type="button"
        className="inspector-btn"
        onClick={() => void onExport()}
        disabled={busy}
        data-testid="export-btn"
      >
        Export signal history (JSON)
      </button>

      {note !== null && (
        <p className="inspector-note" role="status" data-testid="export-note">
          {note}
        </p>
      )}

      <p className="inspector-note">
        Replay-corpus capture format (formatVersion 1) — the versioned JSON the Phase-6 replay
        runner consumes (D-11). Every signal exports with full envelope fidelity in a stable order.
      </p>
    </section>
  );
}
