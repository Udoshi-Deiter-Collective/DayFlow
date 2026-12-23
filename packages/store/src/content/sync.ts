/** SQL for encrypted sync: which scopes are synced, and what the relay has not confirmed yet. */

import type { Db } from '../db.js';

/** Queue rows for deleted files carry this before the file id, and no data. */
export const FILE_ROW = 'file:';
const IS_DOCUMENT = `substr(doc_id, 1, ${FILE_ROW.length}) <> '${FILE_ROW}'`;
const IS_FILE = `substr(doc_id, 1, ${FILE_ROW.length}) = '${FILE_ROW}'`;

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

/** Queued documents go, since starting again queues them whole. File deletions exist nowhere else. */
export const stopSyncState = (db: Db, scope: string): void => {
  db.prepare('DELETE FROM sync_state WHERE scope = ?').run(scope);
  db.prepare(`DELETE FROM sync_outbox WHERE scope = ? AND ${IS_DOCUMENT}`).run(scope);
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

/** The oldest waiting changes of documents not in `held`, up to about `maxBytes` and at least one. */
export const readQueue = (
  db: Db,
  scope: string,
  held: readonly string[],
  maxRows: number,
  maxBytes: number,
): readonly QueuedChange[] => {
  const from = `FROM sync_outbox WHERE scope = ? AND ${IS_DOCUMENT}
    AND doc_id NOT IN (SELECT value FROM json_each(?))`;
  const skip = JSON.stringify(held);
  const sizes = db
    .prepare(`SELECT n, length(data) AS size ${from} ORDER BY n LIMIT ?`)
    .all(scope, skip, maxRows);
  let total = 0;
  const over = sizes.findIndex((row) => {
    total += Number(row['size']);
    return total > maxBytes;
  });
  const end = sizes[over === -1 ? sizes.length - 1 : Math.max(over - 1, 0)];
  if (end === undefined) return [];
  return db
    .prepare(`SELECT n, doc_id, data ${from} AND n <= ? ORDER BY n`)
    .all(scope, skip, Number(end['n']))
    .map((row) => ({
      n: Number(row['n']),
      docId: String(row['doc_id']),
      data: row['data'] as Uint8Array,
    }));
};

/** Ids of deleted files whose synced copies should go. */
export const readDeletedFiles = (db: Db, scope: string): readonly string[] =>
  db
    .prepare(`SELECT DISTINCT doc_id FROM sync_outbox WHERE scope = ? AND ${IS_FILE}`)
    .all(scope)
    .map((row) => String(row['doc_id']).slice(FILE_ROW.length));

/** The newest queued row, so that everything queued until now can be confirmed. */
export const lastQueued = (db: Db, scope: string): number =>
  Number(db.prepare('SELECT MAX(n) AS n FROM sync_outbox WHERE scope = ?').get(scope)?.['n'] ?? 0);

/** Drop the rows of these documents up to and including `upTo`. */
export const clearQueue = (
  db: Db,
  scope: string,
  docIds: readonly string[],
  upTo: number,
): void => {
  db.prepare(
    `DELETE FROM sync_outbox
       WHERE scope = ? AND n <= ? AND doc_id IN (SELECT value FROM json_each(?))`,
  ).run(scope, upTo, JSON.stringify(docIds));
};
