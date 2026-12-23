import type { Db, PageHit } from '@dayflow/store';
import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openMigratedContentDb } from '../store-host/node-db.test-support';
import { type ContentHandler, createContentHandler } from './content-ops';
import type { ContentExport, ContentOpType, PageBodyUpdate } from './content-protocol';
import { BODY_FIELD, bodyText, bodyToJson } from './page-body';
import { makePage } from './page-fixtures.test-support';
import type { PageCommand, PageRecord } from './page-types';
import { makeTask } from './task-fixtures.test-support';

const NOW = 10_000_000;
let nowMs = NOW;
const clock = { now: () => nowMs };
let db: Db;
let h: ContentHandler;
let n = 0;

const call = <T>(type: ContentOpType, payload: object, scope = 'guest'): T =>
  h.handle(type, { scope, ...payload }) as T;
const mutate = (command: PageCommand, scope = 'guest'): unknown =>
  call('page-mutate', { opId: `m-${++n}`, command }, scope);
const pages = (scope = 'guest'): readonly PageRecord[] => call('pages-list', {}, scope);
const search = (query: string, scope = 'guest'): readonly string[] =>
  call<readonly PageHit[]>('pages-search', { query }, scope).map((hit) => hit.id);
const backlinks = (id: string, scope = 'guest'): readonly string[] =>
  call('page-backlinks', { kind: 'page', id }, scope);
const read = (id = 'p1', since: Uint8Array | null = null, scope = 'guest'): PageBodyUpdate =>
  call('page-read', { id, since }, scope);
const textOf = (update: Uint8Array): string => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, update);
  return bodyText(bodyToJson(doc));
};
const rows = (docId: string): number =>
  Number(db.prepare('SELECT COUNT(*) AS n FROM content_update WHERE doc_id = ?').get(docId)?.['n']);

/** A client's copy of a body: `type` adds a paragraph and returns the update to send. */
const typist = () => {
  const doc = new Y.Doc();
  const type = (words: string, linkTo?: string): Uint8Array => {
    let sent = new Uint8Array();
    const capture = (u: Uint8Array): void => {
      sent = new Uint8Array(u);
    };
    doc.on('update', capture);
    doc.transact(() => {
      const p = new Y.XmlElement('paragraph');
      p.insert(0, [new Y.XmlText(words)]);
      if (linkTo !== undefined) {
        const link = new Y.XmlElement('pageLink');
        link.setAttribute('pageId', linkTo);
        p.insert(1, [link]);
      }
      doc.getXmlFragment(BODY_FIELD).push([p]);
    });
    doc.off('update', capture);
    return sent;
  };
  return { doc, type };
};
const save = (update: Uint8Array, over: object = {}, scope = 'guest'): unknown =>
  call('page-update', { opId: `u-${++n}`, id: 'p1', update, formatVersion: 1, ...over }, scope);

beforeEach(async () => {
  nowMs = NOW;
  db = await openMigratedContentDb();
  h = createContentHandler(db, clock);
  mutate({ op: 'create', page: makePage({ updatedAt: NOW }) });
});

describe('page operations', () => {
  it('keeps a body across restarts, searchable and linked', () => {
    save(typist().type('potassium results', 'p2'));
    h = createContentHandler(db, clock);
    expect(textOf(read().update)).toContain('potassium results');
    expect(search('potas')).toEqual(['p1']);
    expect(backlinks('p2')).toEqual(['p1']);
  });

  it('stores one operation id once', () => {
    const update = typist().type('once');
    save(update, { opId: 'same' });
    save(update, { opId: 'same' });
    expect(rows('page:p1')).toBe(1);
  });

  it('sends a reader only what it is missing', () => {
    const t = typist();
    save(t.type('first'));
    const seen = new Y.Doc();
    Y.applyUpdate(seen, read().update);
    save(t.type('second'));
    const missing = read('p1', Y.encodeStateVector(seen)).update;
    expect(missing.length).toBeLessThan(read().update.length);
    Y.applyUpdate(seen, missing);
    expect(bodyText(bodyToJson(seen))).toBe('first\nsecond');
  });

  it.each<readonly [string, object]>([
    ['corrupt bytes', { update: new Uint8Array([9, 9, 9, 9]) }],
    ['no bytes', { update: new Uint8Array() }],
    ['too many bytes', { update: new Uint8Array(64 * 1024 * 1024 + 1) }],
    ['a list instead of bytes', { update: [1, 2] }],
    ['an unknown page', { id: 'nope' }],
    ['a missing format', { formatVersion: undefined }],
  ])('rejects %s and keeps the stored body', (_name, over) => {
    const t = typist();
    save(t.type('kept'));
    expect(() => save(t.type('lost'), over)).toThrow();
    expect(textOf(read().update)).toBe('kept');
    expect(rows('page:p1')).toBe(1);
  });

  it('refuses an older editor once a newer one has saved', () => {
    const t = typist();
    save(t.type('new content'), { formatVersion: 2 });
    expect(pages()[0]?.formatVersion).toBe(2);
    expect(() => save(t.type('old editor'))).toThrow('newer version');
    expect(textOf(read().update)).toBe('new content');
  });

  it('leaves nothing behind when a save fails halfway', () => {
    let fail = true;
    const flaky: Db = {
      ...db,
      prepare: (sql) => {
        if (fail && sql.includes('INSERT OR IGNORE INTO page_link')) throw new Error('disk full');
        return db.prepare(sql);
      },
    };
    h = createContentHandler(flaky, clock);
    const update = typist().type('potassium', 'p2');
    expect(() => save(update, { opId: 'x' })).toThrow('disk full');
    expect([rows('page:p1'), search('potassium'), textOf(read().update)]).toEqual([0, [], '']);
    fail = false;
    save(update, { opId: 'x' });
    expect(search('potassium')).toEqual(['p1']);
  });

  it('compacts a long history without losing text', () => {
    const t = typist();
    for (let i = 0; i < 200; i++) save(t.type(`line${i}`));
    expect(rows('page:p1')).toBe(1);
    save(t.type('after'));
    h = createContentHandler(db, clock);
    expect(textOf(read().update).split('\n')).toHaveLength(201);
  });

  it('still saves text typed while another tab trashes the page', () => {
    mutate({ op: 'trash', id: 'p1' });
    save(typist().type('not lost'));
    expect(search('lost')).toEqual([]);
    mutate({ op: 'untrash', id: 'p1' });
    expect(search('lost')).toEqual(['p1']);
  });

  it('says when a save changed the page details', () => {
    const t = typist();
    expect(save(t.type('a'))).toEqual({ recordChanged: false });
    nowMs = NOW + 600_000;
    expect(save(t.type('b'))).toEqual({ recordChanged: true });
    expect(pages()[0]?.updatedAt).toBe(nowMs);
  });

  it('moves guest pages into an account with their text, links, tree and trash', () => {
    mutate({ op: 'create', page: makePage({ id: 'kid', parentId: 'p1', title: 'Child' }) });
    mutate({ op: 'create', page: makePage({ id: 'old', title: 'Old' }) });
    mutate({ op: 'trash', id: 'old' });
    mutate({ op: 'create', page: makePage({ id: 'mine' }) }, 'acct');
    call('task-mutate', { opId: 't', command: { op: 'create', task: makeTask() } });
    save(typist().type('potassium', 'kid'));
    const adopt = { opId: 'adopt', from: 'guest', to: 'acct' };
    expect(h.handle('scope-adopt', adopt)).toEqual({ moved: 1, pages: 2 });
    expect(h.handle('scope-adopt', adopt)).toEqual({ moved: 1, pages: 2 });
    h = createContentHandler(db, clock);
    expect(pages()).toEqual([]);
    expect(search('potassium')).toEqual([]);
    expect(pages('acct').map((p) => p.id)).toEqual(['mine', 'p1', 'kid', 'old']);
    expect(pages('acct').find((p) => p.id === 'old')?.deletedAt).not.toBeNull();
    expect(search('potassium', 'acct')).toEqual(['p1']);
    expect(backlinks('kid', 'acct')).toEqual(['p1']);
    expect(textOf(read('p1', null, 'acct').update)).toContain('potassium');
    expect(rows('page:p1')).toBe(1);
  });

  it('keeps text another tab was still typing when the page moved', () => {
    const other = typist();
    save(other.type('before '));
    h.handle('scope-adopt', { opId: 'adopt', from: 'guest', to: 'acct' });
    h = createContentHandler(db, clock);
    expect(save(other.type('after'))).toMatchObject({ movedTo: 'acct' });
    expect(textOf(read('p1', null, 'acct').update)).toMatch(/before\s+after/);
    expect(search('after', 'acct')).toEqual(['p1']);
    expect(pages()).toEqual([]);
  });

  it('exports live pages with their content', () => {
    save(typist().type('exported'));
    mutate({ op: 'create', page: makePage({ id: 'gone' }) });
    mutate({ op: 'trash', id: 'gone' });
    const out = call<ContentExport>('content-export', {});
    expect(out.pages.map(({ record, body }) => [record.id, bodyText(body)])).toEqual([
      ['p1', 'exported'],
    ]);
  });
});

describe('a page created with text', () => {
  const create = (id: string, body: unknown, opId = `c-${++n}`): unknown =>
    call('page-mutate', { opId, command: { op: 'create', page: makePage({ id }) }, body });

  it('is stored whole, searchable at once', () => {
    create('p9', typist().type('ward meeting', 'p1'));
    expect(textOf(read('p9').update)).toContain('ward meeting');
    expect(search('ward')).toEqual(['p9']);
    expect(backlinks('p1')).toEqual(['p9']);
  });

  it('is not stored at all when the text is unreadable', () => {
    expect(() => create('p9', new Uint8Array([255, 255, 255]))).toThrow();
    expect(pages().map((p) => p.id)).toEqual(['p1']);
  });

  it('refuses text with any other command', () => {
    const body = typist().type('x');
    const command = { op: 'patch', id: 'p1', patch: { title: 'New' } };
    expect(() => call('page-mutate', { opId: 'x', command, body })).toThrow('invalid');
  });
});

it('joins two notes about one item when guest pages move, and keeps both texts', () => {
  const create = (scope: string, words: string, over: object): unknown => {
    const page = makePage({ id: 'note-1', ...over });
    const body = typist().type(words);
    return call('page-mutate', { opId: `j-${++n}`, command: { op: 'create', page }, body }, scope);
  };
  create('acct', 'account words', { tags: ['a'] });
  mutate({ op: 'trash', id: 'note-1' }, 'acct');
  create('guest', 'guest words', { tags: ['b'], pinned: true });
  call('scope-adopt', { opId: 'join', from: 'guest', to: 'acct' });
  const joined = pages('acct').find((p) => p.id === 'note-1');
  expect(joined).toMatchObject({ deletedAt: null, tags: ['a', 'b'], pinned: true });
  const words = textOf(read('note-1', null, 'acct').update);
  expect(words).toContain('account words');
  expect(words).toContain('guest words');
  expect(search('guest', 'acct')).toEqual(['note-1']);
});
