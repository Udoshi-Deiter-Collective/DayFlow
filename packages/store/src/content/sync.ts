/** SQL for encrypted sync: which scopes are synced, and what the relay has not confirmed yet. */

import type { Db } from '../db.js';

export interface SyncState {
  readonly vaultId: string;
  /** The last relay position applied here. */
  readonly position: number;
}

export const readSyncState = (db: Db, scope: string): SyncState | null => {
  const row = db.prepare('SELECT vault_id, position FROM sync_state WHERE scope = ?').get(scope);
  return row ? { vaultId: String(row['vault_id']), position: Number(row['position']) } : null;
};

/** Start syncing a scope with a vault, from nothing. */
export const startSyncState = (db: Db, scope: string, vaultId: string): void => {
  stopSyncState(db, scope);
  db.prepare('INSERT INTO sync_state (scope, vault_id) VALUES (?, ?)').run(scope, vaultId);
};

export const stopSyncState = (db: Db, scope: string): void => {
  db.prepare('DELETE FROM sync_state WHERE scope = ?').run(scope);
  db.prepare('DELETE FROM sync_outbox WHERE scope = ?').run(scope);
};

export const writeSyncPosition = (db: Db, scope: string, position: number): void => {
  db.prepare('UPDATE sync_state SET position = MAX(position, ?) WHERE scope = ?').run(
    position,
    scope,
  );
};

/**
 * Run `write` without queueing it. Call inside a transaction, so `muted` can never stay set. Calls
 * may nest: only the outermost one turns queueing back on.
 */
export const withoutQueue = (db: Db, scope: string, write: () => void): void => {
  const mute = db.prepare('UPDATE sync_state SET muted = muted + ? WHERE scope = ?');
  mute.run(1, scope);
  write();
  mute.run(-1, scope);
};

/** Ids of the documents a scope has. */
export const listScopeDocuments = (db: Db, scope: string): readonly string[] =>
  db
    .prepare('SELECT DISTINCT doc_id FROM content_update WHERE scope = ? ORDER BY doc_id')
    .all(scope)
    .map((row) => String(row['doc_id']));

export interface QueuedChange {
  readonly n: number;
  readonly docId: string;
  readonly data: Uint8Array;
}

export const queueChange = (db: Db, scope: string, docId: string, data: Uint8Array): void => {
  db.prepare('INSERT INTO sync_outbox (scope, doc_id, data) VALUES (?, ?, ?)').run(
    scope,
    docId,
    data,
  );
};

/** The oldest waiting changes, up to about `maxBytes` and always at least one. */
export const readQueue = (
  db: Db,
  scope: string,
  maxRows: number,
  maxBytes: number,
): readonly QueuedChange[] => {
  const sizes = db
    .prepare('SELECT n, length(data) AS size FROM sync_outbox WHERE scope = ? ORDER BY n LIMIT ?')
    .all(scope, maxRows);
  let total = 0;
  const over = sizes.findIndex((row) => {
    total += Number(row['size']);
    return total > maxBytes;
  });
  const end = sizes[over === -1 ? sizes.length - 1 : Math.max(over - 1, 0)];
  if (end === undefined) return [];
  return db
    .prepare('SELECT n, doc_id, data FROM sync_outbox WHERE scope = ? AND n <= ? ORDER BY n')
    .all(scope, Number(end['n']))
    .map((row) => ({
      n: Number(row['n']),
      docId: String(row['doc_id']),
      data: row['data'] as Uint8Array,
    }));
};

export const clearQueue = (db: Db, scope: string, upTo: number): void => {
  db.prepare('DELETE FROM sync_outbox WHERE scope = ? AND n <= ?').run(scope, upTo);
};
