/**
 * Source registry (D-05) — add / remove / pause / resume / list sources, persisted to the `source`
 * table via the DB worker. This is the EXACT path Phase-8 onboarding will drive: a source added here
 * is a real row the scheduler polls, not a mock.
 *
 * User-supplied URLs (rss user feeds, ics) pass {@link validateSourceUrl} before any write — the
 * SSRF scheme guard (T-02-18). Built-in defaults skip the guard: their endpoints are curated
 * constants in {@link ./default-sources.ts}, never user input.
 *
 * The registry does not talk to the network. It owns the `source` table only; the scheduler owns
 * polling, the transport owns fetch. A source whose fetch is blocked is flipped to `stalled` here by
 * `setSourceStatus` (called by the scheduler), never proxied (D-08).
 */

import type { Clock, Rng } from '@dayflow/core';
import { createUlidFactory } from '@dayflow/core';
import type { SourceRow } from './scheduler.js';
import { validateSourceUrl } from './url-guard.js';

/** The registry's view of the DB worker — just the message shapes it needs. */
export interface RegistryDbClient {
  /** Run a parameterized write/read against the `source` table in the worker. */
  sourceExec(sql: string, params: readonly (string | number | null)[]): Promise<void>;
  sourceQuery(
    sql: string,
    params: readonly (string | number | null)[],
  ): Promise<Record<string, string | number | null>[]>;
}

/** What a caller supplies to register a source. */
export interface AddSourceSpec {
  readonly connector: string;
  readonly endpoint: string;
  readonly cadenceSeconds: number;
  readonly conditionalRequests: boolean;
  /** True for user-pasted feed/ICS URLs — validated by the SSRF scheme guard. */
  readonly userSupplied: boolean;
  /** Extra per-source config (e.g. the chosen city's lat/lon) persisted as config_json. */
  readonly config?: Record<string, unknown>;
  readonly rateBudget?: number | null;
}

/** Result of an add attempt — a rejected user URL returns the plain reason, never throws. */
export type AddSourceResult =
  { readonly ok: true; readonly id: string } | { readonly ok: false; readonly reason: string };

/** Result of a retarget attempt — a refused endpoint returns the plain reason, never throws. */
export type RetargetResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Construction deps — the DB client plus the injected clock/entropy for the source-id ULID. */
export interface RegistryDeps {
  readonly db: RegistryDbClient;
  readonly clock: Clock;
  readonly rng: Rng;
}

/** The registry surface. */
export interface Registry {
  addSource(spec: AddSourceSpec): Promise<AddSourceResult>;
  removeSource(id: string): Promise<void>;
  pauseSource(id: string): Promise<void>;
  resumeSource(id: string): Promise<void>;
  listSources(): Promise<SourceRow[]>;
  setSourceStatus(id: string, status: string, reason?: string): Promise<void>;
  recordPoll(
    id: string,
    nowMs: number,
    etag: string | null,
    lastModified: string | null,
  ): Promise<void>;
  /**
   * Point an existing source at a new place (locale sync, Pitfall 12). `endpoint` (when non-null)
   * must pass {@link validateSourceUrl} — https only — before anything is written (T-05-08-03);
   * `null` keeps the current endpoint (a local source like solar/lunar has none). `configPatch` is
   * MERGED into the current config_json; `defaultKey` can never be changed or dropped through it.
   * The conditional-request validators are cleared because they belong to the old URL.
   */
  retargetSource(
    id: string,
    endpoint: string | null,
    configPatch: Record<string, unknown>,
  ): Promise<RetargetResult>;
}

/** Turn a persisted `source` row + its config_json into the scheduler's SourceRow view. */
const toSourceRow = (row: Record<string, string | number | null>): SourceRow => {
  const config = parseConfig(row['config_json']);
  const endpoint = typeof config['endpoint'] === 'string' ? config['endpoint'] : '';
  const conditionalRequests = config['conditionalRequests'] === true;
  const userSupplied = config['userSupplied'] === true;
  const lastPolledAtMs =
    typeof config['lastPolledAtMs'] === 'number' ? config['lastPolledAtMs'] : null;
  const stalledReason =
    typeof config['stalledReason'] === 'string' ? config['stalledReason'] : undefined;
  return {
    id: String(row['id']),
    connector: String(row['connector']),
    endpoint,
    cadenceSeconds: typeof row['cadence_seconds'] === 'number' ? row['cadence_seconds'] : 0,
    conditionalRequests,
    status: String(row['status']),
    etag: row['etag'] === null || row['etag'] === undefined ? null : String(row['etag']),
    lastModified:
      row['last_modified'] === null || row['last_modified'] === undefined
        ? null
        : String(row['last_modified']),
    lastPolledAtMs,
    userSupplied,
    // Only present when stalled with a reason; exactOptionalPropertyTypes → omit when absent.
    ...(stalledReason !== undefined ? { stalledReason } : {}),
    // The full config (lat/lon for a local source, etc.) so the ingest glue can build a local
    // normalizer input without a network fetch (D-06 solar/lunar).
    config,
  };
};

const parseConfig = (raw: unknown): Record<string, unknown> => {
  if (typeof raw !== 'string' || raw.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export const createRegistry = (deps: RegistryDeps): Registry => {
  const ulid = createUlidFactory(deps.clock, deps.rng);
  const { db } = deps;

  const readConfig = async (id: string): Promise<Record<string, unknown>> => {
    const rows = await db.sourceQuery('SELECT config_json FROM source WHERE id = ?', [id]);
    return parseConfig(rows[0]?.['config_json']);
  };

  const writeConfig = async (id: string, config: Record<string, unknown>): Promise<void> => {
    await db.sourceExec('UPDATE source SET config_json = ? WHERE id = ?', [
      JSON.stringify(config),
      id,
    ]);
  };

  return {
    async addSource(spec: AddSourceSpec): Promise<AddSourceResult> {
      if (spec.userSupplied) {
        const guard = validateSourceUrl(spec.endpoint);
        if (!guard.ok) return { ok: false, reason: guard.reason };
      }
      const id = ulid();
      const config: Record<string, unknown> = {
        endpoint: spec.endpoint,
        conditionalRequests: spec.conditionalRequests,
        userSupplied: spec.userSupplied,
        ...(spec.config ?? {}),
      };
      await db.sourceExec(
        'INSERT INTO source (id, connector, config_json, cadence_seconds, rate_budget, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [
          id,
          spec.connector,
          JSON.stringify(config),
          spec.cadenceSeconds,
          spec.rateBudget ?? null,
          'active',
          deps.clock.now(),
        ],
      );
      return { ok: true, id };
    },

    async removeSource(id: string): Promise<void> {
      // A curated default (its config carries a stable defaultKey) is TOMBSTONED, not deleted
      // (WR-06): the row flips to status 'removed' so seedDefaultSources sees the key on the next
      // app open and never resurrects the source. The scheduler skips 'removed' rows and the UI
      // hides them; already-ingested signals age out through normal retention. User-added sources
      // hard-delete — ON DELETE CASCADE removes their signals (schema FK).
      const config = await readConfig(id);
      if (typeof config['defaultKey'] === 'string') {
        await db.sourceExec('UPDATE source SET status = ? WHERE id = ?', ['removed', id]);
        return;
      }
      await db.sourceExec('DELETE FROM source WHERE id = ?', [id]);
    },

    async pauseSource(id: string): Promise<void> {
      await db.sourceExec('UPDATE source SET status = ? WHERE id = ?', ['paused', id]);
    },

    async resumeSource(id: string): Promise<void> {
      await db.sourceExec('UPDATE source SET status = ? WHERE id = ?', ['active', id]);
    },

    async listSources(): Promise<SourceRow[]> {
      const rows = await db.sourceQuery(
        'SELECT id, connector, config_json, cadence_seconds, rate_budget, status, etag, last_modified, created_at FROM source ORDER BY created_at ASC, id ASC',
        [],
      );
      return rows.map(toSourceRow);
    },

    async setSourceStatus(id: string, status: string, reason?: string): Promise<void> {
      await db.sourceExec('UPDATE source SET status = ? WHERE id = ?', [status, id]);
      if (reason !== undefined) {
        const config = await readConfig(id);
        await writeConfig(id, { ...config, stalledReason: reason });
      }
    },

    async recordPoll(
      id: string,
      nowMs: number,
      etag: string | null,
      lastModified: string | null,
    ): Promise<void> {
      await db.sourceExec(
        'UPDATE source SET etag = ?, last_modified = ?, status = ? WHERE id = ?',
        [etag, lastModified, 'active', id],
      );
      const config = await readConfig(id);
      await writeConfig(id, { ...config, lastPolledAtMs: nowMs });
    },

    async retargetSource(
      id: string,
      endpoint: string | null,
      configPatch: Record<string, unknown>,
    ): Promise<RetargetResult> {
      if (endpoint !== null) {
        const guard = validateSourceUrl(endpoint);
        if (!guard.ok) return { ok: false, reason: guard.reason };
      }
      const current = await readConfig(id);
      const next: Record<string, unknown> = {
        ...current,
        ...configPatch,
        endpoint: endpoint ?? current['endpoint'] ?? '',
        // The idempotency/tombstone anchor (WR-06) is owned by seeding, never by a retarget.
        defaultKey: current['defaultKey'],
      };
      await db.sourceExec(
        'UPDATE source SET config_json = ?, etag = NULL, last_modified = NULL WHERE id = ?',
        [JSON.stringify(next), id],
      );
      return { ok: true };
    },
  };
};
