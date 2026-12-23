/**
 * SQL for notebook pages: details, links between pages and tasks, and full-text search. All of it is
 * a projection of the Yjs documents. Transactions belong to the caller, as in `repo.ts`.
 */

import type { Db } from '../db.js';

export type PageLinkKind = 'page' | 'task';
export interface PageLink {
  readonly kind: PageLinkKind;
  readonly id: string;
}
export interface PageProjection {
  readonly id: string;
  readonly deletedAt: number | null;
  readonly title: string;
  readonly tags: string;
  readonly json: string;
}
export interface PageHit {
  readonly id: string;
  /** Matches sit between U+0001 and U+0002; the caller turns them into elements, never HTML. */
  readonly snippet: string;
}

const rowOf = (db: Db, scope: string, id: string): number | null => {
  const row = db.prepare('SELECT n FROM page WHERE scope = ? AND id = ?').get(scope, id);
  return row ? Number(row['n']) : null;
};

export const upsertPageRecord = (db: Db, scope: string, p: PageProjection): void => {
  db.prepare(
    `INSERT INTO page (scope, id, deleted_at, record_json) VALUES (?, ?, ?, ?)
       ON CONFLICT (scope, id) DO UPDATE SET
         deleted_at = excluded.deleted_at, record_json = excluded.record_json`,
  ).run(scope, p.id, p.deletedAt, p.json);
  const n = rowOf(db, scope, p.id);
  if (n === null) throw new Error('page row missing after upsert');
  const updated = db
    .prepare('UPDATE page_fts SET title = ?, tags = ? WHERE rowid = ?')
    .run(p.title, p.tags, n);
  if (updated.changes === 0) {
    db.prepare(`INSERT INTO page_fts (rowid, title, tags, body) VALUES (?, ?, ?, '')`).run(
      n,
      p.title,
      p.tags,
    );
  }
};

/** Every page, trashed ones included: the caller separates them. */
export const listPageRecords = (db: Db, scope: string): readonly string[] =>
  db
    .prepare('SELECT record_json FROM page WHERE scope = ? ORDER BY n')
    .all(scope)
    .map((row) => String(row['record_json']));

export const writePageBody = (
  db: Db,
  scope: string,
  id: string,
  text: string,
  links: readonly PageLink[],
): void => {
  const n = rowOf(db, scope, id);
  if (n === null) throw new RangeError('unknown page');
  db.prepare('UPDATE page_fts SET body = ? WHERE rowid = ?').run(text, n);
  db.prepare('DELETE FROM page_link WHERE scope = ? AND from_id = ?').run(scope, id);
  const insert = db.prepare(
    'INSERT OR IGNORE INTO page_link (scope, from_id, kind, to_id) VALUES (?, ?, ?, ?)',
  );
  for (const link of links) insert.run(scope, id, link.kind, link.id);
};

/** Words only, each quoted, so user text can never reach the FTS5 query grammar. */
const toMatch = (query: string): string =>
  (query.match(/[\p{L}\p{N}]+/gu) ?? [])
    .slice(0, 12)
    .map((word) => `"${word}"*`)
    .join(' ');

export const searchPages = (
  db: Db,
  scope: string,
  query: string,
  limit = 50,
): readonly PageHit[] => {
  const match = toMatch(query);
  if (match === '') return [];
  return db
    .prepare(
      `SELECT page.id AS id, snippet(page_fts, 2, char(1), char(2), '…', 16) AS snippet
         FROM page_fts JOIN page ON page.n = page_fts.rowid
         WHERE page_fts MATCH ? AND page.scope = ? AND page.deleted_at IS NULL
         ORDER BY bm25(page_fts, 8.0, 4.0, 1.0) LIMIT ?`,
    )
    .all(match, scope, limit)
    .map((row) => ({ id: String(row['id']), snippet: String(row['snippet']) }));
};

/** Pages that are not in the trash and link to this page or task. */
export const pagesLinkingTo = (
  db: Db,
  scope: string,
  kind: PageLinkKind,
  id: string,
): readonly string[] =>
  db
    .prepare(
      `SELECT page.id AS id FROM page_link
         JOIN page ON page.scope = page_link.scope AND page.id = page_link.from_id
         WHERE page_link.scope = ? AND page_link.kind = ? AND page_link.to_id = ?
           AND page.deleted_at IS NULL
         ORDER BY page.n`,
    )
    .all(scope, kind, id)
    .map((row) => String(row['id']));

/** Remove a scope's pages and their projections after they were moved to another scope. */
export const clearScopePages = (db: Db, scope: string): void => {
  db.prepare('DELETE FROM page_fts WHERE rowid IN (SELECT n FROM page WHERE scope = ?)').run(scope);
  db.prepare('DELETE FROM page_link WHERE scope = ?').run(scope);
  db.prepare('DELETE FROM page WHERE scope = ?').run(scope);
};
