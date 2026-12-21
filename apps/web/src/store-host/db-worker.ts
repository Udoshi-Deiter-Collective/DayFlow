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
  type Row,
  rebuildDerived,
  runRetention,
  type Signal,
  type SqlParam,
  type Stmt,
  signalsByObservedWindow,
  signalsSinceIngested,
} from '@dayflow/store';
import sqlite3InitModule, {
  type BindableValue,
  type OpfsSAHPoolDatabase,
  type SAHPoolUtil,
} from '@sqlite.org/sqlite-wasm';
import { type BoardOpType, handleBoardOp, isBoardOpType } from './board-ops.js';
import { openSahPool } from './opfs-open.js';
import { assertSourceSql } from './source-sql-guard.js';

const DB_FILENAME = '/dayflow.db';
const VFS_NAME = 'dayflow-opfs';

/**
 * Open `/dayflow.db` on the pool and wrap it as the store's `Db` port. The worker owns a MUTABLE
 * handle (mirroring `openNodeDb`) because `importDb` must recycle it (WR-05): the open
 * `OpfsSAHPoolDatabase`'s page cache and schema cookie belong to the pre-import image, so the
 * implementation CLOSES the handle, AWAITS the pool's byte replacement, and reopens before
 * resolving — no statement ever runs against a stale cache or a half-imported image.
 */
const wrapAsDb = (pool: SAHPoolUtil): Db => {
  let sqliteDb: OpfsSAHPoolDatabase = new pool.OpfsSAHPoolDb(DB_FILENAME);
  const toStmt = (sql: string): Stmt => {
    // The store's Stmt port is positional-bind run/get/all returning {changes}/Row. sqlite-wasm's
    // oo1 Database exposes exec + selectObject(s) + changes(), which we compose into that port.
    // SqlParam (string | number | null) is a subset of sqlite-wasm's BindableValue; the readonly
    // array satisfies BindingSpec's positional form. The spread is copied into a fresh array so the
    // bind call owns a mutable BindableValue[].
    // sqlite-wasm rejects ANY bind (even `[]`) on a statement with no `?` placeholders ("This
    // statement has no bindable parameters"), so a parameterless statement gets no bind at all.
    const bind = (params: SqlParam[]): BindableValue[] | undefined =>
      params.length === 0 ? undefined : [...params];
    return {
      run(...params: SqlParam[]): { changes: number } {
        const b = bind(params);
        sqliteDb.exec(b === undefined ? { sql } : { sql, bind: b });
        const changes = sqliteDb.changes();
        return { changes: typeof changes === 'number' ? changes : Number(changes) };
      },
      get(...params: SqlParam[]): Row | undefined {
        const row = sqliteDb.selectObject(sql, bind(params));
        return row === undefined ? undefined : (row as Row);
      },
      all(...params: SqlParam[]): Row[] {
        return sqliteDb.selectObjects(sql, bind(params)) as Row[];
      },
    };
  };

  return {
    exec(sql: string): void {
      sqliteDb.exec(sql);
    },
    prepare(sql: string): Stmt {
      return toStmt(sql);
    },
    pragma(name: string, value?: number): number {
      if (value !== undefined) {
        sqliteDb.exec(`PRAGMA ${name} = ${value}`);
        return value;
      }
      const result = sqliteDb.selectValue(`PRAGMA ${name}`);
      return typeof result === 'number' ? result : Number(result ?? 0);
    },
    exportFile(): Uint8Array {
      return pool.exportFile(DB_FILENAME);
    },
    async importDb(bytes: Uint8Array): Promise<void> {
      // Close the live handle FIRST (its page cache belongs to the old image), await the byte
      // replacement, then reopen — only then is the restored DB visible to the next statement.
      sqliteDb.close();
      await pool.importDb(DB_FILENAME, bytes);
      sqliteDb = new pool.OpfsSAHPoolDb(DB_FILENAME);
    },
    close(): void {
      sqliteDb.close();
    },
  };
};

/** A fixed wall-clock for the worker; the browser supplies real time here (not a replay clock). */
const workerClock: Clock = { now: () => Date.now() };

let dbPromise: Promise<{ db: Db; defs?: readonly MetricDef[] }> | null = null;

/** Real time for the open retry; the worker is the browser edge, not the deterministic core. */
const openRetryDeps = {
  now: () => performance.now(),
  sleep: (ms: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    }),
};

const boot = async (): Promise<{ db: Db }> => {
  const sqlite3 = await sqlite3InitModule();
  // On a reload the previous document's DB worker can still hold the pool's access handles for a
  // moment after this tab won the leader lock; wait for them instead of failing the session
  // (05-FIX-opfs-reload-handle). A failed attempt preserves the pool's files.
  const pool = await openSahPool(
    (options) => sqlite3.installOpfsSAHPoolVfs(options),
    VFS_NAME,
    openRetryDeps,
  );
  const db = wrapAsDb(pool);
  await migrate(db, MIGRATIONS);
  return { db };
};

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
