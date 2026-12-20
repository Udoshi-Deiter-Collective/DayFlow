/**
 * News-desk ingest (BOARD-03, D-31): store the `/alpha/news` desk payload the workspace ALREADY
 * fetched as `feed.story` markers — no second network poll. There is deliberately no fetch here;
 * the workspace hands its parsed payload in (wired in 05-11).
 *
 * Provenance is honest: the desks are server-aggregated, so every signal carries
 * `fetchedVia: 'relay'` (set by `normalizeNewsDesk`) and hangs off a `news-desk` source row whose
 * status is `external` — the scheduler never polls it. The row also carries `config.external` so a
 * status flip (e.g. a resume from the inspector) cannot turn it into a polled source. No headline,
 * excerpt, image or URL is stored; the normalizer emits scalar n = 1 markers with `{desk,
 * publisher}` dimensions only. Normalizer caps (12 groups × 60 entries) and the store's idempotent
 * upsert bound the work per call (T-05-08-04).
 */

import { NEWS_DESK_MANIFEST, type NormalizeCtx, normalizeNewsDesk } from '@dayflow/connectors';
import type { Clock, Rng } from '@dayflow/core';
import { contentHash, createUlidFactory } from '@dayflow/core';
import type { DbClient } from './db-client.js';

/** The fixed id of the provenance row every desk story hangs off. */
export const NEWS_DESK_SOURCE_ID = 'news-desk';

/** The status that marks a source as fed from outside the scheduler (never polled). */
export const EXTERNAL_STATUS = 'external';

/** Statuses the user chose; ingest honours them instead of overriding back to `external`. */
const USER_HELD_STATUSES: ReadonlySet<string> = new Set(['paused', 'removed']);

export interface NewsIngestDeps {
  readonly db: Pick<DbClient, 'insert' | 'sourceExec' | 'sourceQuery'>;
  readonly clock: Clock;
  readonly rng: Rng;
}

const providerConfig = (): Record<string, unknown> => ({
  endpoint: NEWS_DESK_MANIFEST.defaultEndpoints[0] ?? '',
  conditionalRequests: false,
  userSupplied: false,
  external: true,
  fetchedVia: 'relay',
  // Tombstone anchor: a user "remove" flips the row to `removed` instead of deleting it, so the next
  // ingest sees the user's choice rather than silently re-creating the source (registry WR-06).
  defaultKey: 'external:news-desk',
});

/**
 * Make sure the provenance row exists and is `external`. Returns false when the user has paused or
 * removed the source, in which case nothing is ingested.
 */
const ensureSourceRow = async (deps: NewsIngestDeps): Promise<boolean> => {
  const rows = await deps.db.sourceQuery('SELECT id, status FROM source WHERE id = ?', [
    NEWS_DESK_SOURCE_ID,
  ]);
  const existing = rows[0];
  if (existing === undefined) {
    // ON CONFLICT keeps two overlapping first calls from failing on the primary key.
    await deps.db.sourceExec(
      'INSERT INTO source (id, connector, config_json, cadence_seconds, rate_budget, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING',
      [
        NEWS_DESK_SOURCE_ID,
        NEWS_DESK_MANIFEST.connector,
        JSON.stringify(providerConfig()),
        NEWS_DESK_MANIFEST.cadenceSeconds,
        NEWS_DESK_MANIFEST.rateBudget.perDay ?? null,
        EXTERNAL_STATUS,
        deps.clock.now(),
      ],
    );
    return true;
  }
  const status = String(existing['status']);
  if (USER_HELD_STATUSES.has(status)) return false;
  if (status !== EXTERNAL_STATUS) {
    await deps.db.sourceExec('UPDATE source SET status = ? WHERE id = ?', [
      EXTERNAL_STATUS,
      NEWS_DESK_SOURCE_ID,
    ]);
  }
  return true;
};

/**
 * Normalize an already-fetched `/alpha/news` payload into `feed.story` markers and insert them
 * (idempotent: re-ingesting the same 10-minute snapshot inserts zero rows). Never throws on a
 * malformed payload — the normalizer returns `[]`.
 */
export const ingestNewsGroups = async (
  deps: NewsIngestDeps,
  groups: unknown,
): Promise<{ inserted: number }> => {
  if (!(await ensureSourceRow(deps))) return { inserted: 0 };

  const nowMs = deps.clock.now();
  const ctx: NormalizeCtx = {
    sourceId: NEWS_DESK_SOURCE_ID,
    ulid: createUlidFactory(deps.clock, deps.rng),
    nowMs,
    fallbackObservedAtMs: nowMs,
    contentHash,
  };
  const signals = normalizeNewsDesk(groups, ctx);
  if (signals.length === 0) return { inserted: 0 };
  return deps.db.insert(signals);
};
