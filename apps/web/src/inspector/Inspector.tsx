/**
 * Inspector (D-03..D-05, D-11) — the dev-grade visibility surface, composed from the panels under a
 * single <main> with a heading. It is the phase's human-checkable proof surface and the permanent
 * debug surface for Phases 3-5: streams table (D-03), source manager (D-05), drop-and-rebuild
 * hash-match verdict + migration-failure rollback (SIG-01/SIG-04/D-04), GC (SIG-05), and the
 * replay-corpus JSON export (D-11). It inherits the theme from the ThemeSwitcher and is reached
 * beside the Phase-1 sentinel via `?view=inspector`.
 *
 * All colour is from `--wh-*` tokens via inspector.css; no nine-forms dependency, no charting lib.
 */

import type { JSX } from 'react';
import { ThemeSwitcher } from '../sentinel/ThemeSwitcher.js';
import { ExportPanel } from './ExportPanel.js';
import { RebuildPanel } from './RebuildPanel.js';
import { RetentionPanel } from './RetentionPanel.js';
import { SourceManager } from './SourceManager.js';
import { StreamsTable } from './StreamsTable.js';
import { useStoreHost } from './useStoreHost.js';

export function Inspector(): JSX.Element {
  const host = useStoreHost();

  return (
    <main className="inspector" data-testid="inspector">
      <h1>WidgetHub — signals inspector</h1>
      <p className="inspector__lede">
        The dev-grade visibility surface for the Phase-2 signal substrate: streams, sources, the
        drop-and-rebuild hash-match verdict, GC, and the replay-corpus export. Every colour is a{' '}
        <code>--wh-*</code> token.
      </p>

      <nav className="inspector-nav">
        <a href="?view=sentinel">← Token sheet (sentinel)</a>
      </nav>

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
    </main>
  );
}
