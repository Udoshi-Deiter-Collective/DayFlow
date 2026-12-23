/**
 * The `Db` port — a thin synchronous SQLite surface both the browser persistent-VFS path and the
 * Node `node:sqlite` test path implement, so the migration/insert/rebuild/retention code is
 * byte-for-byte identical across platforms (SIG-04 relies on this: the backup/rollback mechanism is
 * the same `exportFile()`/`importDb()` contract on both).
 *
 * This package is TRANSPORT-FREE: no network, no Worker, no persistent-storage init here. The
 * browser persistent-VFS wrapper (which maps this port onto the pool util's
 * `exportFile('/dayflow.db')` / `importDb('/dayflow.db', bytes)` — the same `Uint8Array` in/out)
 * is created in the HOST (apps/web/store-host, plan 02-04); the host owns the Worker and all network.
 * This package stays pure SQL + the port + the Node impl used by tests.
 */

import { randomBytes } from 'node:crypto';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** A prepared statement: the minimal surface the repo layer needs. */
export interface Stmt {
  /** Execute with positional params; returns `{ changes }` so idempotent insert can count rows. */
  run(...params: SqlParam[]): { changes: number };
  /** First row, or `undefined` when the query matched nothing. */
  get(...params: SqlParam[]): Row | undefined;
  /** All rows in result order. */
  all(...params: SqlParam[]): Row[];
}

/** A SQLite-storable value. `null` is first-class (nullable columns); bytes bind as a BLOB. */
export type SqlParam = string | number | null | Uint8Array;

/** A result row keyed by column name. Values are the types SQLite yields (a BLOB is bytes). */
export type Row = Record<string, string | number | null | bigint | Uint8Array>;

/**
 * The storage port. `exportFile`/`importDb` are a genuine bytes round-trip: the backup taken before
 * a migration is reloaded verbatim on rollback, so SIG-04 asserts against the actual pre-migration
 * image rather than a soft snapshot.
 */
export interface Db {
  /** Run one or more statements with no bound params (DDL, PRAGMA, transaction control). */
  exec(sql: string): void;
  /** Compile a statement for repeated/bound execution. */
  prepare(sql: string): Stmt;
  /**
   * Read or set a PRAGMA. With no `value`, returns the pragma's scalar (e.g. `user_version`); with a
   * `value`, sets it. Kept narrow on purpose — the store only needs `user_version`.
   */
  pragma(name: string, value?: number): number;
  /** A complete DB image (via `VACUUM INTO`) as bytes — the pre-migration backup. */
  exportFile(): Uint8Array;
  /**
   * Replace the live DB with `bytes` (a prior `exportFile()` image) — the rollback. Async because
   * the browser opfs-sahpool `importDb` is a Promise (WR-05): the implementation must CLOSE the
   * open handle, await the byte replacement, and reopen before resolving, so no statement ever
   * runs against a stale page cache / half-imported image. The Node port is synchronous inside but
   * exposes the same async contract so `migrate()` is identical across both.
   */
  importDb(bytes: Uint8Array): Promise<void>;
  /** Release the underlying handle. */
  close(): void;
}

/** Unique temp path so concurrent tests never collide on the same file. */
const tempDbPath = (): string =>
  join(tmpdir(), `dayflow-store-${randomBytes(8).toString('hex')}.db`);

/**
 * Open a `node:sqlite`-backed `Db` for tests. `exportFile`/`importDb` use the VERIFIED Node 22.22.1
 * mechanism: `DatabaseSync` has NO `.serialize()` in 22.22.1, so `exportFile()` runs
 * `VACUUM INTO '<tmp>'` to write a complete image (including `user_version`) and reads the bytes;
 * `importDb(bytes)` writes those bytes to a fresh temp file, opens a NEW `DatabaseSync`, and swaps
 * the internal handle. This mirrors the browser persistent-VFS `exportFile`/`importDb` contract
 * exactly (same `Uint8Array` in/out), keeping the migration code identical across both ports.
 */
export const openNodeDb = (path: string = ':memory:'): Db => {
  // The live handle is mutable because importDb swaps it for a freshly-opened DB on rollback.
  let handle = new DatabaseSync(path);
  // In-memory DBs cannot be reopened from a file after a swap, so a rollback must land in a file.
  // Tests that exercise rollback open with an explicit temp path; the default ':memory:' is fine
  // for everything that never rolls back.
  const importTargetPath = path === ':memory:' ? tempDbPath() : path;

  return {
    exec(sql: string): void {
      handle.exec(sql);
    },
    prepare(sql: string): Stmt {
      const stmt = handle.prepare(sql);
      return {
        run: (...params: SqlParam[]): { changes: number } => {
          const info = stmt.run(...params);
          return { changes: Number(info.changes) };
        },
        get: (...params: SqlParam[]): Row | undefined => stmt.get(...params) as Row | undefined,
        all: (...params: SqlParam[]): Row[] => stmt.all(...params) as Row[],
      };
    },
    pragma(name: string, value?: number): number {
      if (value !== undefined) {
        handle.exec(`PRAGMA ${name} = ${value}`);
        return value;
      }
      const row = handle.prepare(`PRAGMA ${name}`).get() as Record<string, number> | undefined;
      // A scalar PRAGMA returns a single-column row keyed by the pragma name.
      return row ? Number(row[name]) : 0;
    },
    exportFile(): Uint8Array {
      const tmp = tempDbPath();
      handle.exec(`VACUUM INTO '${tmp}'`);
      const bytes = new Uint8Array(readFileSync(tmp));
      unlinkSync(tmp);
      return bytes;
    },
    // Synchronous inside, but async in the signature — the port contract is async (WR-05).
    async importDb(bytes: Uint8Array): Promise<void> {
      handle.close();
      writeFileSync(importTargetPath, bytes);
      handle = new DatabaseSync(importTargetPath);
    },
    close(): void {
      handle.close();
    },
  };
};
