/**
 * The main-thread DB client — a typed request/response bridge to the DB worker.
 *
 * NO SQL runs on the main thread. The client posts `{ id, type, payload }` to the worker and awaits
 * the matching `{ id, result }` / `{ id, error }`, correlating by a monotonic request id. The worker
 * (db-worker.ts) is the single writer; this client is the only thing that talks to it. The scheduler
 * and registry call these promise-returning methods, never the worker directly.
 */

import type { Signal, TuningLedgerEntry, TuningProfile } from '@dayflow/core';
import type {
  BoardActionEntry,
  MutedTopic,
  PublisherMixRow,
  RetentionResult,
  SignalHistoryExport,
  StoredInteractionEvent,
  TopicVolumeRow,
} from '@dayflow/store';

/** The promise-returning surface the host (scheduler, registry, ingest) depends on. */
export interface DbClient {
  insert(signals: readonly Signal[]): Promise<{ inserted: number }>;
  queryObserved(streamKey: string, fromMs: number, toMs: number): Promise<{ signals: Signal[] }>;
  querySince(sinceMs: number): Promise<{ signals: Signal[] }>;
  rebuild(): Promise<{ digest: string }>;
  runRetention(batchSize?: number): Promise<RetentionResult>;
  exportHistory(): Promise<SignalHistoryExport>;
  exportBackup(): Promise<{ bytes: Uint8Array }>;
  importBackup(bytes: Uint8Array): Promise<{ ok: true }>;
  /** SIG-04 UAT affordance: forces a migration failure so the inspector can prove backup/rollback. */
  simulateMigrationFailure(): Promise<{
    versionBefore: number;
    versionAfter: number;
    rolledBack: boolean;
  }>;
  /** Registry write against the `source` table (D-05) — guarded to the source table in the worker. */
  sourceExec(sql: string, params: readonly (string | number | null)[]): Promise<void>;
  /** Registry read against the `source` table (D-05). */
  sourceQuery(
    sql: string,
    params: readonly (string | number | null)[],
  ): Promise<Record<string, string | number | null>[]>;
  // --- Board/tuning ops (05-08): typed, validated in the worker by board-ops.ts. No raw SQL. ---
  /** Append a board ledger entry (append-only, scoped). */
  appendBoardAction(e: BoardActionEntry): Promise<void>;
  /** Newest-first board ledger entries for `scope` (limit clamped to 500 in the worker). */
  readBoardActions(scope: string, limit: number): Promise<readonly BoardActionEntry[]>;
  /** Append a local interaction event (affinity F term). */
  appendInteraction(e: StoredInteractionEvent): Promise<void>;
  /** `scope`'s interaction events at or after `sinceMs`, ascending (newest 500 at most). */
  readInteractions(scope: string, sinceMs: number): Promise<readonly StoredInteractionEvent[]>;
  /** Read a scoped flag, or null when absent. */
  readKv(scope: string, key: string): Promise<string | null>;
  /** Upsert a scoped flag. */
  writeKv(scope: string, key: string, value: string, updatedAtIso: string): Promise<void>;
  /** Hourly per-desk story counts (streamKey allowlisted to `feed.story` in the worker). */
  topicVolume(streamKey: string, fromMs: number): Promise<readonly TopicVolumeRow[]>;
  /** Publisher mix for one desk (streamKey allowlisted to `feed.story` in the worker). */
  publisherMix(
    streamKey: string,
    desk: string,
    fromMs: number,
  ): Promise<readonly PublisherMixRow[]>;
  /** The user's first launch (earliest source row), epoch ms, or null on an empty store. */
  firstLaunchAt(): Promise<number | null>;
  /** Read the tuning profile, or null when absent. */
  readTuningProfile(profileId: string): Promise<TuningProfile | null>;
  /** Upsert the tuning profile. */
  writeTuningProfile(p: TuningProfile): Promise<void>;
  /** Append a tuning ledger entry (append-only). */
  appendTuningLedger(e: TuningLedgerEntry): Promise<void>;
  /** Newest-first tuning ledger entries (limit clamped to 500 in the worker). */
  readTuningLedger(limit: number): Promise<readonly TuningLedgerEntry[]>;
  /** Upsert a per-topic mute. */
  upsertMute(m: MutedTopic): Promise<void>;
  /** Mutes still active at `nowIso`. */
  readActiveMutes(nowIso: string): Promise<readonly MutedTopic[]>;
  /** Terminate the worker (host teardown). */
  close(): void;
}

interface Pending {
  resolve(value: unknown): void;
  reject(reason: Error): void;
}

/**
 * Construct a DB client backed by the module worker at `./db-worker.ts`. Vite resolves
 * `new Worker(new URL('./db-worker.ts', import.meta.url), { type: 'module' })` natively and bundles
 * the worker as its own ES-module chunk (no COOP/COEP needed — ADR-0012).
 */
export const createDbClient = (worker?: Worker): DbClient => {
  const w = worker ?? new Worker(new URL('./db-worker.ts', import.meta.url), { type: 'module' });
  const pending = new Map<number, Pending>();
  let nextId = 1;

  w.onmessage = (event: MessageEvent<{ id: number; result?: unknown; error?: string }>): void => {
    const { id, result, error } = event.data;
    const entry = pending.get(id);
    if (entry === undefined) return;
    pending.delete(id);
    if (error !== undefined) entry.reject(new Error(error));
    else entry.resolve(result);
  };

  /** Reject every in-flight request — a crashed worker must not hang its callers forever (WR-07). */
  const failAllPending = (message: string): void => {
    for (const entry of pending.values()) entry.reject(new Error(message));
    pending.clear();
  };

  // A top-level worker throw (or a failed module boot) never produces a correlated `{ id, error }`
  // response; without these handlers every pending promise would stay unresolved and the UI would
  // silently wedge with `busy` stuck (WR-07).
  w.onerror = (event: ErrorEvent): void => {
    failAllPending(event.message !== '' ? event.message : 'the store worker crashed');
  };
  w.onmessageerror = (): void => {
    failAllPending('the store worker sent a message that could not be read');
  };

  const request = <T>(type: string, payload?: unknown): Promise<T> => {
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      w.postMessage({ id, type, payload });
    });
  };

  return {
    insert: (signals) => request('insert', signals),
    queryObserved: (streamKey, fromMs, toMs) =>
      request('query-observed', { streamKey, fromMs, toMs }),
    querySince: (sinceMs) => request('query-since', { sinceMs }),
    rebuild: () => request('rebuild'),
    runRetention: (batchSize) => request('retention', { batchSize }),
    exportHistory: () => request('export-history'),
    exportBackup: () => request('export-backup'),
    importBackup: (bytes) => request('import-backup', { bytes }),
    simulateMigrationFailure: () => request('simulate-migration-failure'),
    sourceExec: async (sql, params) => {
      await request('source-exec', { sql, params });
    },
    sourceQuery: async (sql, params) => {
      const { rows } = await request<{
        rows: Record<string, string | number | null>[];
      }>('source-query', { sql, params });
      return rows;
    },
    appendBoardAction: async (e) => {
      await request('board-append', e);
    },
    readBoardActions: (scope, limit) =>
      request<readonly BoardActionEntry[]>('board-read', { scope, limit }),
    appendInteraction: async (e) => {
      await request('interaction-append', e);
    },
    readInteractions: (scope, sinceMs) =>
      request<readonly StoredInteractionEvent[]>('interaction-read', { scope, sinceMs }),
    readKv: (scope, key) => request<string | null>('kv-read', { scope, key }),
    writeKv: async (scope, key, value, updatedAtIso) => {
      await request('kv-write', { scope, key, value, updatedAtIso });
    },
    topicVolume: (streamKey, fromMs) =>
      request<readonly TopicVolumeRow[]>('topic-volume', { streamKey, fromMs }),
    publisherMix: (streamKey, desk, fromMs) =>
      request<readonly PublisherMixRow[]>('publisher-mix', { streamKey, desk, fromMs }),
    firstLaunchAt: () => request<number | null>('first-launch'),
    readTuningProfile: (profileId) => request<TuningProfile | null>('tuning-read', { profileId }),
    writeTuningProfile: async (p) => {
      await request('tuning-write', p);
    },
    appendTuningLedger: async (e) => {
      await request('tuning-ledger-append', e);
    },
    readTuningLedger: (limit) =>
      request<readonly TuningLedgerEntry[]>('tuning-ledger-read', { limit }),
    upsertMute: async (m) => {
      await request('mute-upsert', m);
    },
    readActiveMutes: (nowIso) => request<readonly MutedTopic[]>('mutes-active', { nowIso }),
    close: () => w.terminate(),
  };
};
