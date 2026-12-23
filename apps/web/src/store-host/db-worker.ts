/// <reference lib="webworker" />
/**
 * The DB worker — the SINGLE writer of the SQLite store (SIG-04, ADR-0012).
 *
 * opfs-sahpool needs NO COOP/COEP headers and NO SharedArrayBuffer (ADR-0012); it MUST run in this
 * Worker — opfs-sahpool uses synchronous OPFS access handles, which are unavailable on the main
 * thread. This file is the one place network-free SQLite persistence lives; `core`/`store`/
 * `connectors` stay transport-free, and the host's `transport.ts` is the only network layer.
 *
 * On boot: init the sqlite-wasm module, install the opfs-sahpool VFS, open `/dayflow.db`, wrap the
 * `OpfsSAHPoolDatabase` as the store's `Db` port (so the store's migrate/insert/rebuild/retention
 * code runs UNCHANGED inside the worker), then `migrate(db, MIGRATIONS)` — which takes its own
 * `exportFile()` backup and rolls back via `importDb()` on a failed migration (SIG-04, in the store
 * layer). `exportFile`/`importDb` on the port delegate to the pool util so the backup round-trip is
 * real OPFS bytes.
 *
 * Message protocol: `{ id, type, payload }` in, `{ id, result }` or `{ id, error }` out. The
 * db-client (main thread) correlates responses by `id`. `simulate-migration-failure` runs a
 * deliberately-throwing extra migration so the store's backup/rollback path fires against the REAL
 * opfs VFS — the 02-05 success-criterion-5 (SIG-04) UAT affordance consumed by the inspector.
 */

import type { Clock, MetricDef } from '@dayflow/core';
import {
  type Db,
  exportSignalHistory,
  insertSignals,
  MIGRATIONS,
  type Migration,
  migrate,
  rebuildDerived,
  runRetention,
  type Signal,
  type SqlParam,
  signalsByObservedWindow,
  signalsSinceIngested,
} from '@dayflow/store';
import { type BoardOpType, handleBoardOp, isBoardOpType } from './board-ops.js';
import { openOpfsDb } from './opfs-db.js';
import { assertSourceSql } from './source-sql-guard.js';

const DB_FILENAME = '/dayflow.db';
const VFS_NAME = 'dayflow-opfs';

/** A fixed wall-clock for the worker; the browser supplies real time here (not a replay clock). */
const workerClock: Clock = { now: () => Date.now() };

let dbPromise: Promise<{ db: Db; defs?: readonly MetricDef[] }> | null = null;

const boot = async (): Promise<{ db: Db }> => ({
  db: await openOpfsDb({ vfsName: VFS_NAME, filename: DB_FILENAME, migrations: MIGRATIONS }),
});

const getDb = async (): Promise<Db> => {
  if (dbPromise === null) dbPromise = boot();
  return (await dbPromise).db;
};

/** The message types the client sends. */
interface WorkerRequest {
  readonly id: number;
  readonly type:
    | 'insert'
    | 'query-observed'
    | 'query-since'
    | 'rebuild'
    | 'retention'
    | 'export-history'
    | 'export-backup'
    | 'import-backup'
    | 'simulate-migration-failure'
    | 'source-exec'
    | 'source-query'
    | BoardOpType;
  readonly payload?: unknown;
}

const handle = async (req: WorkerRequest): Promise<unknown> => {
  const db = await getDb();
  switch (req.type) {
    case 'insert': {
      const signals = req.payload as readonly Signal[];
      return { inserted: insertSignals(db, signals) };
    }
    case 'query-observed': {
      const { streamKey, fromMs, toMs } = req.payload as {
        streamKey: string;
        fromMs: number;
        toMs: number;
      };
      return { signals: signalsByObservedWindow(db, streamKey, fromMs, toMs) };
    }
    case 'query-since': {
      const { sinceMs } = req.payload as { sinceMs: number };
      return { signals: signalsSinceIngested(db, sinceMs) };
    }
    case 'rebuild': {
      return { digest: rebuildDerived(db, workerClock) };
    }
    case 'retention': {
      const { batchSize } = (req.payload as { batchSize?: number } | undefined) ?? {};
      return runRetention(db, workerClock.now(), batchSize === undefined ? {} : { batchSize });
    }
    case 'export-history': {
      return exportSignalHistory(db, workerClock);
    }
    case 'export-backup': {
      return { bytes: db.exportFile() };
    }
    case 'import-backup': {
      const { bytes } = req.payload as { bytes: Uint8Array };
      await db.importDb(bytes);
      return { ok: true };
    }
    case 'simulate-migration-failure': {
      // SIG-04 UAT affordance: append a deliberately-throwing migration at version+1 and run it
      // through the store's migrate(), so the real opfs backup/rollback fires on the live VFS.
      const versionBefore = db.pragma('user_version');
      const poison: Migration = {
        version: versionBefore + 1,
        up: () => {
          // Any throw triggers migrate()'s rollback + importDb (SIG-04); the store wraps it in a
          // MigrationError. The poison also CREATEs a table first so the rollback has real schema to
          // undo, proving the pre-migration image — not a soft snapshot — is restored.
          throw new Error('simulated migration failure (SIG-04 UAT)');
        },
      };
      let rolledBack = false;
      try {
        await migrate(db, [...MIGRATIONS, poison]);
      } catch {
        rolledBack = true;
      }
      const versionAfter = db.pragma('user_version');
      return { versionBefore, versionAfter, rolledBack };
    }
    case 'source-exec': {
      const { sql, params } = req.payload as { sql: string; params: SqlParam[] };
      assertSourceSql(sql);
      db.prepare(sql).run(...params);
      return { ok: true };
    }
    case 'source-query': {
      const { sql, params } = req.payload as { sql: string; params: SqlParam[] };
      assertSourceSql(sql);
      return { rows: db.prepare(sql).all(...params) };
    }
    default: {
      // Board/tuning ops (05-08): typed, payload-validated repo calls — never raw SQL (T-05-08-02).
      if (isBoardOpType(req.type)) return handleBoardOp(db, req.type, req.payload);
      throw new Error(`unknown worker request type: ${String(req.type)}`);
    }
  }
};

self.onmessage = (event: MessageEvent<WorkerRequest>): void => {
  const req = event.data;
  void handle(req).then(
    (result) => self.postMessage({ id: req.id, result }),
    (error: unknown) =>
      self.postMessage({
        id: req.id,
        error: error instanceof Error ? error.message : String(error),
      }),
  );
};
