/** SQL for the files on notebook pages. The bytes live outside the database. */

import type { Db } from '../db.js';

export interface AttachmentRow {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

const toRow = (row: Readonly<Record<string, unknown>>): AttachmentRow => ({
  id: String(row['id']),
  name: String(row['name']),
  type: String(row['type']),
  size: Number(row['size']),
});

export const hasAttachment = (db: Db, id: string): boolean =>
  db.prepare('SELECT 1 AS found FROM attachment WHERE id = ?').get(id) !== undefined;

export const insertAttachment = (db: Db, scope: string, a: AttachmentRow, nowMs: number): void => {
  db.prepare(
    `INSERT INTO attachment (id, scope, name, type, size, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO NOTHING`,
  ).run(a.id, scope, a.name, a.type, a.size, nowMs);
};

/** A scope's files added at or before `atMs`, oldest first. */
export const listAttachmentsUntil = (
  db: Db,
  scope: string,
  atMs: number,
): readonly AttachmentRow[] =>
  db
    .prepare(
      `SELECT id, name, type, size FROM attachment
         WHERE scope = ? AND created_at <= ? ORDER BY created_at, id`,
    )
    .all(scope, atMs)
    .map(toRow);

/** The rows that exist among `ids`, in any scope. */
export const readAttachments = (db: Db, ids: readonly string[]): readonly AttachmentRow[] => {
  const read = db.prepare('SELECT id, name, type, size FROM attachment WHERE id = ?');
  return ids.flatMap((id) => {
    const row = read.get(id);
    return row === undefined ? [] : [toRow(row)];
  });
};

export const deleteAttachments = (db: Db, ids: readonly string[]): void => {
  const remove = db.prepare('DELETE FROM attachment WHERE id = ?');
  for (const id of ids) remove.run(id);
};

export const adoptAttachments = (db: Db, from: string, to: string): void => {
  db.prepare('UPDATE attachment SET scope = ? WHERE scope = ?').run(to, from);
};

/** Every document whose id starts with `prefix`, in all scopes. */
export const listDocumentsByPrefix = (
  db: Db,
  prefix: string,
): readonly { readonly scope: string; readonly docId: string }[] =>
  db
    .prepare(`SELECT DISTINCT scope, doc_id FROM content_update WHERE substr(doc_id, 1, ?) = ?`)
    .all(prefix.length, prefix)
    .map((row) => ({ scope: String(row['scope']), docId: String(row['doc_id']) }));
