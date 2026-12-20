/**
 * Cadence-driven polling scheduler with refresh-on-open backfill (D-10).
 *
 * Owns the poll loop: for each registered source, at its declared `cadenceSeconds`, fetch via the
 * conditional-request transport, gated by the circuit breaker, and hand the fetched body to an
 * INJECTED `ingest` callback. The scheduler NEVER imports `ingestPayload` — the ingest function is
 * a constructor dependency (see {@link IngestFn}), so there is no forward reference to the ingest
 * glue (Task 3). Task 3 supplies the concrete `IngestFn` when it assembles the host in `index.ts`.
 *
 * refresh-on-open (D-10): there is NO web background sync. The session is the lifetime. On app open
 * the host calls `refreshOnOpen()`, which polls every due source once immediately to catch up after
 * an absence. Because connectors stamp each signal's `observedAt` with its TRUE event time (not
 * fetch time, SIG-03), a catch-up backfill lands historical signals on their real dates — a
 * backfill does NOT register as a wall of new anomalies.
 *
 * HONEST FAILURE (D-08): a `blocked` / `rate-limited` / `error` transport result marks the source
 * `stalled` with a plain-language reason (via the registry) and records a breaker failure. Nothing
 * is routed through an intermediary server; a source that cannot be reached simply says so.
 */

import type { Clock } from '@dayflow/core';
import type { CircuitBreaker } from './circuit-breaker.js';
import type { FetchConditionalOpts, FetchResult } from './transport.js';
import { validateSourceUrl } from './url-guard.js';

/**
 * A source row as the scheduler needs it. A structural subset of the `source` table (the registry
 * owns the full row + persistence). `endpoint` is the resolved URL to fetch; `userSupplied` flags
 * the rows whose URL must pass the SSRF scheme guard before any fetch.
 */
export interface SourceRow {
  readonly id: string;
  readonly connector: string;
  readonly endpoint: string;
  readonly cadenceSeconds: number;
  readonly conditionalRequests: boolean;
  readonly status: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly lastPolledAtMs: number | null;
  /** True for user-pasted feed/ICS URLs — these go through validateSourceUrl (T-02-18). */
  readonly userSupplied: boolean;
  /** Plain-language reason a source is `stalled` (D-08), surfaced by the inspector (02-05). */
  readonly stalledReason?: string;
  /**
   * Per-source config from config_json (e.g. a local source's lat/lon). A LOCAL source (empty
   * endpoint, computed on-device — solar/lunar is the day-0 example) needs its parameters here so
   * the ingest glue can build the normalizer input without a network fetch (D-06).
   */
  readonly config?: Record<string, unknown>;
}

/** A source with no endpoint is computed locally (no network) — solar/lunar is the day-0 example. */
export const isLocalSource = (source: SourceRow): boolean => source.endpoint === '';

/**
 * The ingest-callback contract Task 3 implements. Defined and exported HERE so the scheduler depends
 * only on this signature, never on the concrete ingest glue — dependency injection, no forward
 * reference. The host wires `createScheduler({ ..., ingest: makeIngestFn(...) })` in `index.ts`.
 */
export type IngestFn = (
  source: SourceRow,
  body: unknown,
  meta: { etag?: string; lastModified?: string },
) => Promise<{ inserted: number }>;

/** The transport function the scheduler depends on (the real one is {@link fetchConditional}). */
export type TransportFn = (url: string, opts?: FetchConditionalOpts) => Promise<FetchResult>;

/**
 * The registry surface the scheduler needs: enumerate sources, persist updated conditional-request
 * validators after an `ok`, and flip a source to `stalled` with a reason on an honest failure.
 */
export interface SchedulerRegistry {
  listSources(): Promise<SourceRow[]>;
  recordPoll(
    sourceId: string,
    nowMs: number,
    etag: string | null,
    lastModified: string | null,
  ): Promise<void>;
  setSourceStatus(sourceId: string, status: string, reason?: string): Promise<void>;
}

/** Construction dependencies — every port injected (no ambient clock, no ambient transport). */
export interface SchedulerDeps {
  readonly breaker: CircuitBreaker;
  readonly transport: TransportFn;
  readonly clock: Clock;
  readonly registry: SchedulerRegistry;
  readonly ingest: IngestFn;
  /**
   * Resolve a time-derived endpoint at POLL time (WR-11) — e.g. the holidays URL embeds a year
   * that must come from the injected clock, not from the URL persisted at registration. Absent →
   * the persisted `source.endpoint` is fetched as-is.
   */
  readonly resolveEndpoint?: (source: SourceRow, nowMs: number) => string;
}

/** The scheduler surface the host drives. */
export interface Scheduler {
  /**
   * Poll a single source now. By default it respects cadence (polls only if due); pass
   * `{ force: true }` for a user-initiated "Fetch now" from the inspector, which polls regardless of
   * cadence (the breaker still gates it — a user cannot hammer a flapping source past its backoff).
   */
  pollSource(sourceId: string, opts?: { force?: boolean }): Promise<PollOutcome>;
  /** Poll every source that is due at `clock.now()`. */
  pollAllDue(): Promise<PollOutcome[]>;
  /** Catch-up on app open: poll all due sources once immediately (D-10 backfill). */
  refreshOnOpen(): Promise<PollOutcome[]>;
  /** Tear down any pending timers (no background sync persists past the session). */
  stop(): void;
}

/** What a single poll resolved to — surfaced for logging/inspection and asserted in tests. */
export type PollOutcome =
  | { readonly sourceId: string; readonly result: 'ingested'; readonly inserted: number }
  | { readonly sourceId: string; readonly result: 'not-modified' }
  | { readonly sourceId: string; readonly result: 'skipped-backoff' }
  | { readonly sourceId: string; readonly result: 'skipped-paused' }
  | { readonly sourceId: string; readonly result: 'skipped-removed' }
  | { readonly sourceId: string; readonly result: 'skipped-external' }
  | { readonly sourceId: string; readonly result: 'not-due' }
  | { readonly sourceId: string; readonly result: 'stalled'; readonly reason: string };

/** A source is due when it has never been polled, or its cadence has elapsed since the last poll. */
const isDue = (source: SourceRow, nowMs: number): boolean => {
  if (source.lastPolledAtMs === null) return true;
  return nowMs - source.lastPolledAtMs >= source.cadenceSeconds * 1000;
};

export const createScheduler = (deps: SchedulerDeps): Scheduler => {
  const { breaker, transport, clock, registry, ingest, resolveEndpoint } = deps;

  const pollOne = async (source: SourceRow, nowMs: number): Promise<PollOutcome> => {
    if (source.status === 'paused') return { sourceId: source.id, result: 'skipped-paused' };
    // A tombstoned default (WR-06): the row survives as a re-seed marker but is never polled.
    if (source.status === 'removed') return { sourceId: source.id, result: 'skipped-removed' };
    // An EXTERNAL source (the news-desk provenance row, 05-08) is fed by a payload the workspace
    // already fetched; polling it would be a second network request for the same data. The config
    // flag survives a status flip (e.g. an inspector resume), so it is never polled either way.
    if (source.status === 'external' || source.config?.['external'] === true) {
      return { sourceId: source.id, result: 'skipped-external' };
    }
    if (!breaker.shouldAttempt(source.id, nowMs)) {
      return { sourceId: source.id, result: 'skipped-backoff' };
    }

    // LOCAL source (solar/lunar, D-06): computed on-device, NO network. Skip the transport entirely
    // and hand the ingest glue a null body — ingestPayload builds the normalizer input from the
    // source config (lat/lon + the current date). This is the always-available day-0 source that
    // populates the board even fully offline; it can never `stall` on a network failure.
    if (isLocalSource(source)) {
      const { inserted } = await ingest(source, null, {});
      breaker.recordSuccess(source.id);
      await registry.recordPoll(source.id, nowMs, source.etag, source.lastModified);
      return { sourceId: source.id, result: 'ingested', inserted };
    }

    // Time-derived endpoints (the holidays URL embeds a year) resolve at POLL time from the
    // injected clock, so a registration-time URL never goes stale across a year boundary (WR-11).
    const endpoint =
      resolveEndpoint === undefined ? source.endpoint : resolveEndpoint(source, nowMs);

    // SSRF scheme guard for user-supplied URLs (T-02-18). A bad URL is an honest stall, not a crash.
    if (source.userSupplied) {
      const guard = validateSourceUrl(endpoint);
      if (!guard.ok) {
        await registry.setSourceStatus(source.id, 'stalled', guard.reason);
        breaker.recordFailure(source.id, nowMs);
        return { sourceId: source.id, result: 'stalled', reason: guard.reason };
      }
    }

    const fetchOpts: FetchConditionalOpts = {
      ...(source.conditionalRequests && source.etag !== null ? { etag: source.etag } : {}),
      ...(source.conditionalRequests && source.lastModified !== null
        ? { lastModified: source.lastModified }
        : {}),
    };
    const result = await transport(endpoint, fetchOpts);

    switch (result.status) {
      case 'ok': {
        const { inserted } = await ingest(source, result.body, {
          ...(result.etag !== undefined ? { etag: result.etag } : {}),
          ...(result.lastModified !== undefined ? { lastModified: result.lastModified } : {}),
        });
        breaker.recordSuccess(source.id);
        await registry.recordPoll(
          source.id,
          nowMs,
          result.etag ?? source.etag,
          result.lastModified ?? source.lastModified,
        );
        return { sourceId: source.id, result: 'ingested', inserted };
      }
      case 'not-modified': {
        breaker.recordSuccess(source.id);
        // Still a successful poll — advance lastPolledAt so cadence is honoured; validators unchanged.
        await registry.recordPoll(source.id, nowMs, source.etag, source.lastModified);
        return { sourceId: source.id, result: 'not-modified' };
      }
      case 'blocked': {
        await registry.setSourceStatus(source.id, 'stalled', result.reason);
        breaker.recordFailure(source.id, nowMs);
        return { sourceId: source.id, result: 'stalled', reason: result.reason };
      }
      case 'rate-limited': {
        const reason = 'this feed asked us to slow down; it will retry after a backoff';
        await registry.setSourceStatus(source.id, 'stalled', reason);
        breaker.recordFailure(source.id, nowMs);
        return { sourceId: source.id, result: 'stalled', reason };
      }
      default: {
        // result.status === 'error'
        const reason = `this feed could not be read (${result.code})`;
        await registry.setSourceStatus(source.id, 'stalled', reason);
        breaker.recordFailure(source.id, nowMs);
        return { sourceId: source.id, result: 'stalled', reason };
      }
    }
  };

  const pollDueSet = async (): Promise<PollOutcome[]> => {
    const nowMs = clock.now();
    const sources = await registry.listSources();
    const outcomes: PollOutcome[] = [];
    for (const source of sources) {
      if (!isDue(source, nowMs)) {
        outcomes.push({ sourceId: source.id, result: 'not-due' });
        continue;
      }
      outcomes.push(await pollOne(source, nowMs));
    }
    return outcomes;
  };

  return {
    async pollSource(sourceId: string, opts?: { force?: boolean }): Promise<PollOutcome> {
      const nowMs = clock.now();
      const sources = await registry.listSources();
      const source = sources.find((s) => s.id === sourceId);
      if (source === undefined) return { sourceId, result: 'not-due' };
      // A user-initiated "Fetch now" forces a poll past the cadence gate (the breaker still applies).
      if (opts?.force !== true && !isDue(source, nowMs)) return { sourceId, result: 'not-due' };
      return pollOne(source, nowMs);
    },
    pollAllDue: pollDueSet,
    refreshOnOpen: pollDueSet,
    stop(): void {
      // No setInterval is created (D-10: no background sync). stop() is a no-op hook kept for the
      // host surface symmetry — a future session-timer lives here if one is ever added.
    },
  };
};
