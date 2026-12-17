/**
 * SourceManager (D-05) — add / remove / pause / resume / fetch-now, persisted to the real `source`
 * table through the registry. This is the exact source-registration path Phase-8 onboarding drives;
 * a source added here is a real row the scheduler polls, not a mock.
 *
 * The add form validates a user-supplied feed/ICS URL via `validateSourceUrl` (the SSRF scheme guard,
 * T-02-18/T-02-25) BEFORE any write, showing the rejection reason inline — an `http://` URL is
 * rejected with the real reason, no fetch is attempted. Signal text is rendered by React (escaped,
 * never dangerouslySetInnerHTML) so a hostile feed title cannot inject markup (T-02-26).
 *
 * All colour is from `--df-*` tokens via inspector.css; the status dot mirrors the sentinel pattern.
 */

import type { JSX } from 'react';
import { useState } from 'react';
import type { SourceRow } from '../store-host/index.js';
import { validateSourceUrl } from '../store-host/index.js';
import type { StoreHostHook } from './useStoreHost.js';

/** Connectors a user can add from the inspector. open-meteo/holidays/solar-lunar are day-0 defaults. */
const USER_CONNECTORS = [
  { id: 'rss', label: 'RSS / Atom feed', needsUrl: true, cadenceSeconds: 1800 },
  { id: 'ics', label: 'ICS calendar', needsUrl: true, cadenceSeconds: 3600 },
] as const;

type ConnectorId = (typeof USER_CONNECTORS)[number]['id'];

const statusClass = (status: string): string => {
  switch (status) {
    case 'active':
      return 'inspector-source--good';
    case 'paused':
      return 'inspector-source--warning';
    case 'stalled':
      return 'inspector-source--critical';
    default:
      return 'inspector-source--serious';
  }
};

export interface SourceManagerProps {
  readonly sources: readonly SourceRow[];
  readonly host: StoreHostHook;
}

export function SourceManager({ sources, host }: SourceManagerProps): JSX.Element {
  const [connector, setConnector] = useState<ConnectorId>('rss');
  const [url, setUrl] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [fetchNote, setFetchNote] = useState<Record<string, string>>({});

  const connectorDef = USER_CONNECTORS.find((c) => c.id === connector) ?? USER_CONNECTORS[0];

  const onAdd = async (): Promise<void> => {
    setUrlError(null);
    // Validate inline BEFORE any write — an http:// URL is rejected with the plain reason (T-02-25).
    const guard = validateSourceUrl(url);
    if (!guard.ok) {
      setUrlError(guard.reason);
      return;
    }
    try {
      const result = await host.addSource({
        connector: connectorDef.id,
        endpoint: url,
        cadenceSeconds: connectorDef.cadenceSeconds,
        conditionalRequests: true,
        userSupplied: true,
      });
      if (!result.ok) {
        setUrlError(result.reason);
        return;
      }
      setUrl('');
    } catch (err) {
      // Invoked as `void onAdd()` from the form submit — a worker/registry failure must surface,
      // never become an unhandled rejection (WR-07).
      host.reportError(err instanceof Error ? err.message : String(err));
    }
  };

  const onFetchNow = async (id: string): Promise<void> => {
    try {
      const outcome = await host.fetchNow(id);
      const note =
        outcome.stalledReason !== undefined
          ? outcome.stalledReason
          : outcome.inserted > 0
            ? `fetched ${outcome.inserted} new signal${outcome.inserted === 1 ? '' : 's'}`
            : 'no new signals';
      setFetchNote((prev) => ({ ...prev, [id]: note }));
    } catch (err) {
      host.reportError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <section className="inspector-sources" aria-labelledby="inspector-sources-heading">
      <h2 id="inspector-sources-heading">Sources</h2>

      <form
        className="inspector-addform"
        onSubmit={(e) => {
          e.preventDefault();
          void onAdd();
        }}
      >
        <label className="inspector-addform__field">
          <span>Connector</span>
          <select
            value={connector}
            onChange={(e) => setConnector(e.target.value as ConnectorId)}
            data-testid="add-connector"
          >
            {USER_CONNECTORS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="inspector-addform__field inspector-addform__field--grow">
          <span>Feed URL (https only)</span>
          <input
            type="text"
            inputMode="url"
            value={url}
            placeholder="https://example.com/feed.xml"
            onChange={(e) => setUrl(e.target.value)}
            aria-invalid={urlError !== null}
            aria-describedby={urlError !== null ? 'add-url-error' : undefined}
            data-testid="add-url"
          />
        </label>
        <button type="submit" className="inspector-btn" data-testid="add-submit">
          Add source
        </button>
        {urlError !== null && (
          <p
            id="add-url-error"
            className="inspector-addform__error"
            role="alert"
            data-testid="add-url-error"
          >
            {urlError}
          </p>
        )}
      </form>

      {sources.length === 0 ? (
        <p className="inspector-empty">No sources yet.</p>
      ) : (
        <ul className="inspector-source-list" data-testid="source-list">
          {sources.map((s) => (
            <li key={s.id} className={`inspector-source ${statusClass(s.status)}`}>
              <span className="inspector-source__dot" aria-hidden="true" />
              <div className="inspector-source__body">
                <span className="inspector-source__name">
                  {s.connector}
                  {s.endpoint !== '' ? ` — ${s.endpoint}` : ' (local)'}
                </span>
                <span className="inspector-source__status">
                  {s.status}
                  {s.status === 'stalled' && s.stalledReason !== undefined
                    ? ` — ${s.stalledReason}`
                    : ''}
                  {fetchNote[s.id] !== undefined ? ` · ${fetchNote[s.id]}` : ''}
                </span>
              </div>
              <div className="inspector-source__controls">
                <button
                  type="button"
                  className="inspector-btn inspector-btn--small"
                  onClick={() => void onFetchNow(s.id)}
                  data-testid={`fetch-${s.id}`}
                >
                  Fetch now
                </button>
                {s.status === 'paused' ? (
                  <button
                    type="button"
                    className="inspector-btn inspector-btn--small"
                    onClick={() => void host.resumeSource(s.id)}
                  >
                    Resume
                  </button>
                ) : (
                  <button
                    type="button"
                    className="inspector-btn inspector-btn--small"
                    onClick={() => void host.pauseSource(s.id)}
                  >
                    Pause
                  </button>
                )}
                <button
                  type="button"
                  className="inspector-btn inspector-btn--small inspector-btn--danger"
                  onClick={() => void host.removeSource(s.id)}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
