/**
 * Open a migrated SQLite database on its own opfs-sahpool VFS. Worker-only: the VFS uses synchronous
 * OPFS access handles, which do not exist on the main thread. Each database names its own pool, so
 * the signal store and the content store never contend for the same handles.
 */

import {
  type Db,
  type Migration,
  migrate,
  type Row,
  type SqlParam,
  type Stmt,
} from '@dayflow/store';
import sqlite3InitModule, {
  type BindableValue,
  type OpfsSAHPoolDatabase,
  type SAHPoolUtil,
} from '@sqlite.org/sqlite-wasm';
import { openSahPool } from './opfs-open.js';

/**
 * Open `filename` on the pool and wrap it as the store's `Db` port. The worker owns a MUTABLE
 * handle (mirroring `openNodeDb`) because `importDb` must recycle it (WR-05): the open
 * `OpfsSAHPoolDatabase`'s page cache and schema cookie belong to the pre-import image, so the
 * implementation CLOSES the handle, AWAITS the pool's byte replacement, and reopens before
 * resolving — no statement ever runs against a stale cache or a half-imported image.
 */
const wrapAsDb = (pool: SAHPoolUtil, filename: string): Db => {
  let sqliteDb: OpfsSAHPoolDatabase = new pool.OpfsSAHPoolDb(filename);
  const toStmt = (sql: string): Stmt => {
    // The store's Stmt port is positional-bind run/get/all returning {changes}/Row. sqlite-wasm's
    // oo1 Database exposes exec + selectObject(s) + changes(), which we compose into that port.
    // SqlParam (string | number | null | Uint8Array) is a subset of sqlite-wasm's BindableValue; the readonly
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
      return pool.exportFile(filename);
    },
    async importDb(bytes: Uint8Array): Promise<void> {
      // Close the live handle FIRST (its page cache belongs to the old image), await the byte
      // replacement, then reopen — only then is the restored DB visible to the next statement.
      sqliteDb.close();
      await pool.importDb(filename, bytes);
      sqliteDb = new pool.OpfsSAHPoolDb(filename);
    },
    close(): void {
      sqliteDb.close();
    },
  };
};

/** Real time for the open retry; the worker is the browser edge, not the deterministic core. */
const openRetryDeps = {
  now: () => performance.now(),
  sleep: (ms: number) =>
    new Promise<void>((resolve) => {
      setTimeout(resolve, ms);
    }),
};

export const openOpfsDb = async (spec: {
  readonly vfsName: string;
  readonly filename: string;
  readonly migrations: readonly Migration[];
}): Promise<Db> => {
  const sqlite3 = await sqlite3InitModule();
  // On a reload the previous document's DB worker can still hold the pool's access handles for a
  // moment after this tab won the leader lock; wait for them instead of failing the session
  // (05-FIX-opfs-reload-handle). A failed attempt preserves the pool's files.
  const pool = await openSahPool(
    (options) => sqlite3.installOpfsSAHPoolVfs(options),
    spec.vfsName,
    openRetryDeps,
  );
  const db = wrapAsDb(pool, spec.filename);
  await migrate(db, spec.migrations);
  return db;
};
