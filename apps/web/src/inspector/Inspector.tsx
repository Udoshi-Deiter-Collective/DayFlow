/**
 * Inspector (D-03..D-05, D-11) — the signals substrate surface, wrapped in the Emberline Shell.
 * Streams table, source manager, drop-and-rebuild hash-match verdict, GC, and replay-corpus export.
 */

import type { JSX } from 'react';
import { ThemeSwitcher } from '../sentinel/ThemeSwitcher.js';
import { Shell } from '../ui/Shell.js';
import { ExportPanel } from './ExportPanel.js';
import { RebuildPanel } from './RebuildPanel.js';
import { RetentionPanel } from './RetentionPanel.js';
import { SourceManager } from './SourceManager.js';
import { StreamsTable } from './StreamsTable.js';
import { useStoreHost } from './useStoreHost.js';

export function Inspector(): JSX.Element {
  const host = useStoreHost();

  return (
    <Shell activeView="inspector" mainClassName="inspector" mainTestId="inspector">
      <div className="wh-page__header">
        <div className="wh-page__intro">
          <h1>WidgetHub — signals inspector</h1>
          <p className="wh-page__lede">
            Inspect local signal streams, manage keyless device-direct sources, verify deterministic
            rebuilds, run retention GC, and export replay snapshots.
          </p>
        </div>
      </div>

      <ThemeSwitcher />

      {host.error !== null && (
        <p
          className="inspector-verdict inspector-verdict--critical"
          role="alert"
          data-testid="inspector-error"
        >
          <span className="inspector-verdict__dot" aria-hidden="true" />
          {host.error}
        </p>
      )}

      <section className="inspector-section" aria-labelledby="inspector-streams-heading">
        <h2 id="inspector-streams-heading">Streams</h2>
        {host.loading ? (
          <p className="inspector-empty" data-testid="streams-loading">
            Starting the store and fetching day-0 defaults…
          </p>
        ) : (
          <StreamsTable streams={host.streams} nowMs={host.nowMs} />
        )}
      </section>

      <div className="inspector-section">
        <SourceManager sources={host.sources} host={host} />
      </div>

      <RebuildPanel host={host} />
      <RetentionPanel host={host} />
      <ExportPanel host={host} />
    </Shell>
  );
}
