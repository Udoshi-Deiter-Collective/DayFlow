/**
 * SQL for the content database. Every statement is parameterized: values reach SQL only as bound
 * parameters. Transactions belong to the caller, because one user action spans several of these.
 */

import type { Db } from '../db.js';

/** Append one Yjs update; returns how many rows the document now has. */
export const appendContentUpdate = (
  db: Db,
  scope: string,
  docId: string,
  data: Uint8Array,
): number => {
  db.prepare(
    `INSERT INTO content_update (scope, doc_id, seq, data)
       SELECT ?, ?, COALESCE(MAX(seq), 0) + 1, ? FROM content_update WHERE scope = ? AND doc_id = ?`,
  ).run(scope, docId, data, scope, docId);
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM content_update WHERE scope = ? AND doc_id = ?`)
    .get(scope, docId);
  return Number(row?.['n'] ?? 0);
};

export const readContentUpdates = (db: Db, scope: string, docId: string): readonly Uint8Array[] =>
  db
    .prepare(`SELECT data FROM content_update WHERE scope = ? AND doc_id = ? ORDER BY seq`)
    .all(scope, docId)
    .map((row) => row['data'] as Uint8Array);

/** Replace a document's updates with one that holds the same state. Call inside a transaction. */
export const compactContentUpdates = (
  db: Db,
  scope: string,
  docId: string,
  snapshot: Uint8Array,
): void => {
  db.prepare(`DELETE FROM content_update WHERE scope = ? AND doc_id = ?`).run(scope, docId);
  appendContentUpdate(db, scope, docId, snapshot);
};

/** The columns list queries need, plus the whole record as JSON. */
export interface TaskProjection {
  readonly id: string;
  readonly dueDate: string | null;
  readonly dueTime: string | null;
  readonly doneAt: number | null;
  readonly deletedAt: number | null;
  readonly rank: number;
  readonly json: string;
}

export const upsertTaskRecord = (db: Db, scope: string, t: TaskProjection): void => {
  db.prepare(
    `INSERT INTO task (scope, id, due_date, due_time, done_at, deleted_at, rank, record_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (scope, id) DO UPDATE SET
         due_date = excluded.due_date, due_time = excluded.due_time,
         done_at = excluded.done_at, deleted_at = excluded.deleted_at,
         rank = excluded.rank, record_json = excluded.record_json`,
  ).run(scope, t.id, t.dueDate, t.dueTime, t.doneAt, t.deletedAt, t.rank, t.json);
};

/** The JSON of every task that is not deleted, in the user's order. */
export const listTaskRecords = (db: Db, scope: string): readonly string[] =>
  db
    .prepare(
      `SELECT record_json FROM task WHERE scope = ? AND deleted_at IS NULL ORDER BY rank, id`,
    )
    .all(scope)
    .map((row) => String(row['record_json']));

/** Remove whole documents from a scope after their content was moved to another scope. */
export const clearScopeDocuments = (db: Db, scope: string, docIds: readonly string[]): void => {
  const remove = db.prepare(`DELETE FROM content_update WHERE scope = ? AND doc_id = ?`);
  for (const docId of docIds) remove.run(scope, docId);
};

/** Remove a scope's document and projection after its content was moved to another scope. */
export const clearScopeContent = (db: Db, scope: string, docId: string): void => {
  db.prepare(`DELETE FROM content_update WHERE scope = ? AND doc_id = ?`).run(scope, docId);
  db.prepare(`DELETE FROM task WHERE scope = ?`).run(scope);
};

/** True for the first caller only, so one tab alerts per reminder. */
export const claimReminder = (db: Db, scope: string, taskId: string, fireAt: number): boolean =>
  db
    .prepare(
      `INSERT INTO reminder_claim (scope, task_id, fire_at) VALUES (?, ?, ?)
         ON CONFLICT DO NOTHING`,
    )
    .run(scope, taskId, fireAt).changes === 1;

/** Move claims with their tasks, so an alert already shown is not shown again. */
export const adoptReminderClaims = (db: Db, from: string, to: string): void => {
  db.prepare(
    `INSERT OR IGNORE INTO reminder_claim (scope, task_id, fire_at)
       SELECT ?, task_id, fire_at FROM reminder_claim WHERE scope = ?`,
  ).run(to, from);
  db.prepare(`DELETE FROM reminder_claim WHERE scope = ?`).run(from);
};

export const readAppliedOp = (db: Db, opId: string): string | null => {
  const row = db.prepare(`SELECT result_json FROM applied_op WHERE op_id = ?`).get(opId);
  return row ? String(row['result_json']) : null;
};

export const writeAppliedOp = (db: Db, opId: string, resultJson: string, nowMs: number): void => {
  db.prepare(`INSERT INTO applied_op (op_id, result_json, applied_at) VALUES (?, ?, ?)`).run(
    opId,
    resultJson,
    nowMs,
  );
};

/** Drop bookkeeping rows that can no longer matter. User content is never touched here. */
export const pruneContentLog = (db: Db, opsBeforeMs: number, claimsBeforeMs: number): void => {
  db.prepare(`DELETE FROM applied_op WHERE applied_at < ?`).run(opsBeforeMs);
  db.prepare(`DELETE FROM reminder_claim WHERE fire_at < ?`).run(claimsBeforeMs);
};

export const readContentMeta = (db: Db, scope: string, key: string): string | null => {
  const row = db
    .prepare(`SELECT value FROM content_meta WHERE scope = ? AND key = ?`)
    .get(scope, key);
  return row ? String(row['value']) : null;
};

export const writeContentMeta = (db: Db, scope: string, key: string, value: string): void => {
  db.prepare(
    `INSERT INTO content_meta (scope, key, value) VALUES (?, ?, ?)
       ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
  ).run(scope, key, value);
};
