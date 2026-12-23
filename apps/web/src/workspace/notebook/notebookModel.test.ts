import { describe, expect, it } from 'vitest';
import { makePage } from '../../content-host/page-fixtures.test-support';
import type { PageRecord } from '../../content-host/page-types';
import {
  buildTree,
  newPage,
  type PageNode,
  pageLabel,
  pathTo,
  planMove,
  trashedPages,
} from './notebookModel';

const page = (id: string, parentId: string | null, rank: number, over = {}): PageRecord =>
  makePage({ id, parentId, rank, ...over });
const show = (nodes: readonly PageNode[]): string =>
  nodes.map((n) => n.page.id + (n.children.length > 0 ? `(${show(n.children)})` : '')).join(' ');
const apply = (
  pages: readonly PageRecord[],
  ...move: [string, string, 'before' | 'after' | 'on']
): string => {
  const patches = new Map(planMove(pages, ...move).map((c) => [c.id, c.patch]));
  return show(buildTree(pages.map((p) => ({ ...p, ...patches.get(p.id) }))));
};
const PAGES = [page('a', null, 1), page('b', 'a', 2), page('c', 'a', 1), page('d', null, 2)];

describe('page tree', () => {
  it('nests pages in their own order', () => {
    expect(show(buildTree(PAGES))).toBe('a(c b) d');
  });

  it('shows a page at the top level when its parent is missing or in the trash', () => {
    expect(show(buildTree([page('x', 'gone', 1)]))).toBe('x');
    expect(show(buildTree([page('a', null, 1, { deletedAt: 5 }), page('b', 'a', 1)]))).toBe('b');
  });

  it('shows every page once when a merge left them inside each other', () => {
    expect(show(buildTree([page('a', 'b', 1), page('b', 'a', 2), page('c', 'b', 3)]))).toBe(
      'a(b(c))',
    );
    expect(pathTo([page('a', 'b', 1), page('b', 'a', 2)], 'a').map((p) => p.id)).toEqual(['b']);
  });

  it('moves a page before, after and into another', () => {
    expect(apply(PAGES, 'd', 'a', 'before')).toBe('d a(c b)');
    expect(apply(PAGES, 'd', 'c', 'after')).toBe('a(c d b)');
    expect(apply(PAGES, 'c', 'd', 'on')).toBe('a(b) d(c)');
  });

  it('ignores a move into itself or a page under it', () => {
    expect(planMove(PAGES, 'a', 'a', 'on')).toEqual([]);
    expect(planMove(PAGES, 'a', 'b', 'on')).toEqual([]);
    expect(planMove(PAGES, 'a', 'b', 'before')).toEqual([]);
  });

  it('renumbers when neighbours have no room between them', () => {
    const tight = [page('a', null, 1), page('b', null, 1 + Number.EPSILON), page('c', null, 5)];
    expect(apply(tight, 'c', 'a', 'after')).toBe('a c b');
  });

  it('adds a page last among its siblings, and names an empty title', () => {
    expect(newPage({ parentId: 'a' }, PAGES, 'n', 9)).toMatchObject({ rank: 3, createdAt: 9 });
    expect(pageLabel({ title: ' ' })).toBe('Untitled');
  });
});

describe('trash', () => {
  const list = (...pages: readonly PageRecord[]): readonly string[] =>
    trashedPages(pages).map(({ page: p, inside }) => `${p.id}+${inside}`);

  it('groups pages trashed together under the topmost one, latest first', () => {
    expect(
      list(
        page('a', null, 1, { deletedAt: 5 }),
        page('b', 'a', 1, { deletedAt: 5 }),
        page('c', 'b', 1, { deletedAt: 5 }),
        page('d', 'a', 2, { deletedAt: 9 }),
        page('e', null, 2),
        page('f', 'e', 1, { deletedAt: 7 }),
      ),
    ).toEqual(['d+0', 'f+0', 'a+2']);
  });

  it('still lists pages that a merge left inside each other', () => {
    expect(
      list(page('a', 'b', 1, { deletedAt: 5 }), page('b', 'a', 1, { deletedAt: 5 })),
    ).toHaveLength(2);
  });
});
