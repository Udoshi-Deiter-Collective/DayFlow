import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openPageDoc, type PageDoc } from './page-doc';
import { makePage } from './page-fixtures.test-support';
import { isPageCommand } from './page-guards';

const NOW = 10_000_000;

/** a > b > c, plus a separate page d. */
const family = (): PageDoc => {
  const d = openPageDoc([]);
  for (const [id, parentId] of [
    ['a', null],
    ['b', 'a'],
    ['c', 'b'],
    ['d', null],
  ] as const) {
    d.apply({ op: 'create', page: makePage({ id, parentId }) }, NOW);
  }
  return d;
};
const live = (d: PageDoc): readonly string[] =>
  d
    .list()
    .filter((p) => p.deletedAt === null)
    .map((p) => p.id);

describe('page document', () => {
  it('merges edits to different fields of one page', () => {
    const one = family();
    const two = openPageDoc([Y.encodeStateAsUpdate(one.doc)]);
    one.apply({ op: 'patch', id: 'a', patch: { title: 'Renamed' } }, NOW);
    two.apply({ op: 'patch', id: 'a', patch: { pinned: true } }, NOW);
    Y.applyUpdate(one.doc, Y.encodeStateAsUpdate(two.doc));
    expect(one.find('a')).toMatchObject({ title: 'Renamed', pinned: true });
  });

  it.each(['a', 'b', 'c', 'missing'])('refuses to move page a under %s', (parentId) => {
    const d = family();
    const before = Y.encodeStateVector(d.doc);
    expect(() => d.apply({ op: 'patch', id: 'a', patch: { parentId } }, NOW)).toThrow(RangeError);
    expect(Y.encodeStateVector(d.doc)).toEqual(before);
  });

  it('trashes a whole branch and brings back only what went with it', () => {
    const d = family();
    d.apply({ op: 'trash', id: 'c' }, NOW + 1);
    d.apply({ op: 'trash', id: 'a' }, NOW + 2);
    expect(live(d)).toEqual(['d']);
    d.apply({ op: 'untrash', id: 'a' }, NOW + 3);
    expect(live(d)).toEqual(['a', 'b', 'd']);
  });

  it('restores a page to the top level when its parent is still in the trash', () => {
    const d = family();
    d.apply({ op: 'trash', id: 'b' }, NOW + 1);
    d.apply({ op: 'trash', id: 'a' }, NOW + 2);
    d.apply({ op: 'untrash', id: 'b' }, NOW + 3);
    expect(d.find('b').parentId).toBeNull();
    expect(d.find('c').parentId).toBe('b');
  });

  it('keeps a later rename when a move is undone', () => {
    const d = family();
    const moved = d.apply({ op: 'patch', id: 'c', patch: { parentId: 'd' } }, NOW);
    d.apply({ op: 'patch', id: 'c', patch: { title: 'Later' } }, NOW);
    d.apply({ op: 'restore', ...moved }, NOW);
    expect(d.find('c')).toMatchObject({ parentId: 'b', title: 'Later' });
  });

  it('does not undo a move into a loop', () => {
    const d = family();
    const moved = d.apply({ op: 'patch', id: 'b', patch: { parentId: null } }, NOW);
    d.apply({ op: 'patch', id: 'a', patch: { parentId: 'b' } }, NOW);
    d.apply({ op: 'restore', ...moved }, NOW);
    expect(d.find('b').parentId).toBeNull();
  });

  it('puts a page in the trash when its creation is undone', () => {
    const d = family();
    const made = d.apply({ op: 'create', page: makePage({ id: 'e' }) }, NOW);
    d.apply({ op: 'restore', ...made }, NOW);
    expect(live(d)).not.toContain('e');
  });

  it('records body edits sparingly and never lowers the format', () => {
    const d = openPageDoc([]);
    d.apply({ op: 'create', page: makePage({ updatedAt: NOW, formatVersion: 2 }) }, NOW);
    expect(d.touch('p1', 1, NOW + 1_000)).toBeNull();
    expect(d.touch('p1', 1, NOW + 300_000)).toMatchObject({
      updatedAt: NOW + 300_000,
      formatVersion: 2,
    });
    expect(d.touch('p1', 3, NOW + 300_001)?.formatVersion).toBe(3);
  });

  it('checks command payloads', () => {
    const page = makePage();
    expect(isPageCommand({ op: 'create', page: { ...page, title: '' } })).toBe(true);
    expect(isPageCommand({ op: 'create', page: { ...page, extra: 1 } })).toBe(false);
    expect(isPageCommand({ op: 'patch', id: 'a', patch: { title: 'x'.repeat(301) } })).toBe(false);
    expect(isPageCommand({ op: 'patch', id: 'a', patch: { deletedAt: 1 } })).toBe(false);
    expect(isPageCommand({ op: 'restore', before: [page], after: [page], created: [] })).toBe(true);
    expect(isPageCommand({ op: 'purge', id: 'a' })).toBe(false);
  });
});
