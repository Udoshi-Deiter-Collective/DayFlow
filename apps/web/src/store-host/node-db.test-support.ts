/**
 * Test-only support: a REAL, fully migrated SQLite store for the web project's Node unit suite.
 *
 * `openNodeDb` lives in `@dayflow/store`'s `db.ts` and is deliberately not on the package's public
 * (browser-safe) surface, and this project's tsconfig carries no Node types — so the `node:sqlite`
 * module is loaded through a runtime specifier and narrowed to the handful of members the `Db` port
 * needs. The store's own `migrate(MIGRATIONS)` then runs unchanged, so handlers are exercised
 * against the exact v1..v4 schema the DB worker opens. Never imported by application code.
 */

import type { Signal } from '@dayflow/core';
import {
  CONTENT_MIGRATIONS,
  type Db,
  insertSignals,
  MIGRATIONS,
  type Migration,
  migrate,
  type Row,
  type SqlParam,
} from '@dayflow/store';
import type { DbClient } from './db-client.js';
import { assertSourceSql } from './source-sql-guard.js';

interface NodeStatement {
  run(...params: SqlParam[]): { changes: number | bigint };
  get(...params: SqlParam[]): unknown;
  all(...params: SqlParam[]): unknown[];
}

interface NodeDatabase {
  exec(sql: string): void;
  prepare(sql: string): NodeStatement;
  close(): void;
}

interface NodeSqliteModule {
  readonly DatabaseSync: new (path: string) => NodeDatabase;
}

// A runtime specifier keeps tsc (no Node types in this project) from resolving the module statically.
const SQLITE_MODULE = 'node:sqlite';

const openMigrated = async (migrations: readonly Migration[]): Promise<Db> => {
  const mod = (await import(/* @vite-ignore */ SQLITE_MODULE)) as NodeSqliteModule;
  const handle = new mod.DatabaseSync(':memory:');
  const db: Db = {
    exec(sql: string): void {
      handle.exec(sql);
    },
    prepare(sql: string) {
      const stmt = handle.prepare(sql);
      return {
        run: (...params: SqlParam[]) => ({ changes: Number(stmt.run(...params).changes) }),
        get: (...params: SqlParam[]) => stmt.get(...params) as Row | undefined,
        all: (...params: SqlParam[]) => stmt.all(...params) as Row[],
      };
    },
    pragma(name: string, value?: number): number {
      if (value !== undefined) {
        handle.exec('PRAGMA ' + name + ' = ' + String(value));
        return value;
      }
      const row = handle.prepare('PRAGMA ' + name).get() as Record<string, number> | undefined;
      return row ? Number(row[name]) : 0;
    },
    // migrate() snapshots before applying; the snapshot is only read back on a failed migration,
    // which these fixtures never trigger, so an empty image is sufficient.
    exportFile: () => new Uint8Array(0),
    importDb: async () => {
      throw new Error('importDb is not supported by the in-memory test store');
    },
    close(): void {
      handle.close();
    },
  };
  await migrate(db, migrations);
  return db;
};

/** Open an in-memory signal store migrated to the latest schema version. */
export const openMigratedTestDb = (): Promise<Db> => openMigrated(MIGRATIONS);

/** Open an in-memory content database (tasks, notes) migrated to the latest schema version. */
export const openMigratedContentDb = (): Promise<Db> => openMigrated(CONTENT_MIGRATIONS);

/**
 * A DbClient slice backed by the real store, mirroring what db-worker.ts does for these message
 * types — INCLUDING the source-sql guard, so any registry/ingest statement that the worker would
 * refuse fails here too.
 */
export const dbClientOver = (db: Db): Pick<DbClient, 'insert' | 'sourceExec' | 'sourceQuery'> => ({
  insert: async (signals: readonly Signal[]) => ({ inserted: insertSignals(db, signals) }),
  sourceExec: async (sql, params) => {
    assertSourceSql(sql);
    db.prepare(sql).run(...params);
  },
  sourceQuery: async (sql, params) => {
    assertSourceSql(sql);
    return db.prepare(sql).all(...params) as Record<string, string | number | null>[];
  },
});
