/**
 * The migration runner (SIG-04): `user_version`-driven, forward-only, with a pre-migration backup
 * and a clean rollback on failure.
 *
 * The mechanism is identical across the browser `opfs-sahpool` port and the Node `node:sqlite` port
 * because both implement `exportFile()`/`importDb()` as a genuine bytes round-trip: `migrate()` takes
 * a full-image backup BEFORE touching the schema, runs each pending migration in its own
 * `BEGIN`/`COMMIT`, and on ANY throw rolls the open transaction back AND reloads the exact
 * pre-migration bytes via `await importDb(backup)`. The DB is therefore left at the pre-migration
 * `user_version` with no partial schema — proven against the real image, not a soft snapshot.
 *
 * `migrate` is async because `importDb` is async on the port (WR-05): the browser opfs-sahpool
 * implementation must close the open handle, await the byte replacement, and reopen before any
 * further statement runs, so the rollback is AWAITED before `MigrationError` is thrown.
 */

import type { Db } from '../db.js';
import type { Migration } from './list.js';

/** Raised when a migration throws; names the version the store was rolled back to. */
export class MigrationError extends Error {
  readonly rolledBackTo: number;
  readonly failedVersion: number;
  constructor(rolledBackTo: number, failedVersion: number, options?: { cause?: unknown }) {
    super(`migration v${failedVersion} failed; rolled back to v${rolledBackTo}`, options);
    this.name = 'MigrationError';
    this.rolledBackTo = rolledBackTo;
    this.failedVersion = failedVersion;
  }
}

/**
 * Apply every migration with a version greater than the DB's current `user_version`, in order.
 * Returns the version the DB is at afterward (unchanged when nothing was pending). On failure the
 * store is restored from the pre-migration backup and a `MigrationError` is thrown.
 */
export const migrate = async (db: Db, migrations: readonly Migration[]): Promise<number> => {
  const current = db.pragma('user_version');
  const pending = [...migrations]
    .filter((m) => m.version > current)
    .sort((a, b) => a.version - b.version);
  if (pending.length === 0) {
    return current;
  }

  // Pre-migration backup — the exact bytes we restore to on any failure (SIG-04).
  const backup = db.exportFile();

  let applied = current;
  for (const migration of pending) {
    try {
      db.exec('BEGIN');
      migration.up(db);
      db.pragma('user_version', migration.version);
      db.exec('COMMIT');
      applied = migration.version;
    } catch (err) {
      // Roll the open transaction back, then reload the pre-migration image verbatim so the store
      // is left exactly as it was — same schema, same user_version, no partial tables.
      try {
        db.exec('ROLLBACK');
      } catch {
        // ROLLBACK can itself fail if the transaction already aborted; importDb is the real undo.
      }
      await db.importDb(backup);
      throw new MigrationError(current, migration.version, { cause: err });
    }
  }
  return applied;
};
