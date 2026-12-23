import { beforeEach, describe, expect, it } from 'vitest';
import { type Db, openNodeDb } from '../db.js';
import { migrate } from '../migrations/run.js';
import { CONTENT_MIGRATIONS } from './migrations.js';
import {
  listPageRecords,
  type PageProjection,
  pagesLinkingTo,
  searchPages,
  upsertPageRecord,
  writePageBody,
} from './pages.js';

const page = (id: string, title: string, over: Partial<PageProjection> = {}): PageProjection => ({
  id,
  title,
  tags: '',
  deletedAt: null,
  json: JSON.stringify({ id, title }),
  ...over,
});
const ids = (db: Db, query: string, scope = 'guest'): readonly string[] =>
  searchPages(db, scope, query).map((hit) => hit.id);

describe('notebook pages', () => {
  let db: Db;
  beforeEach(async () => {
    db = openNodeDb();
    await migrate(db, CONTENT_MIGRATIONS);
  });

  it('finds accented words by prefix and ranks titles above bodies', () => {
    upsertPageRecord(db, 'guest', page('a', 'Résumé'));
    upsertPageRecord(db, 'guest', page('b', 'Other'));
    writePageBody(db, 'guest', 'b', 'update the resume today', []);
    expect(ids(db, 'resu')).toEqual(['a', 'b']);
    expect(searchPages(db, 'guest', 'today')[0]?.snippet).toContain('\u0001today\u0002');
  });

  it('leaves out other scopes and trashed pages', () => {
    upsertPageRecord(db, 'guest', page('a', 'Lab'));
    upsertPageRecord(db, 'acct', page('a', 'Lab'));
    upsertPageRecord(db, 'guest', page('b', 'Lab', { deletedAt: 5 }));
    expect(ids(db, 'lab')).toEqual(['a']);
    expect(listPageRecords(db, 'guest')).toHaveLength(2);
  });

  it.each(['"', '*', 'a OR', 'NEAR(', '', '-x:y', "'; DROP"])('accepts the query %j', (query) => {
    expect(() => searchPages(db, 'guest', query)).not.toThrow();
  });

  it('keeps the body searchable after a rename', () => {
    upsertPageRecord(db, 'guest', page('a', 'Old'));
    writePageBody(db, 'guest', 'a', 'potassium', []);
    upsertPageRecord(db, 'guest', page('a', 'New'));
    expect(ids(db, 'potassium')).toEqual(['a']);
    expect(ids(db, 'old')).toEqual([]);
  });

  it('replaces links, and leaves trashed pages out of backlinks', () => {
    upsertPageRecord(db, 'guest', page('a', 'A'));
    writePageBody(db, 'guest', 'a', '', [
      { kind: 'page', id: 'x' },
      { kind: 'task', id: 't' },
    ]);
    expect(pagesLinkingTo(db, 'guest', 'task', 't')).toEqual(['a']);
    writePageBody(db, 'guest', 'a', '', [{ kind: 'page', id: 'x' }]);
    expect(pagesLinkingTo(db, 'guest', 'task', 't')).toEqual([]);
    upsertPageRecord(db, 'guest', page('a', 'A', { deletedAt: 5 }));
    expect(pagesLinkingTo(db, 'guest', 'page', 'x')).toEqual([]);
  });

  it('refuses a body for a page that does not exist', () => {
    expect(() => writePageBody(db, 'guest', 'nope', '', [])).toThrow('unknown page');
  });
});
