/** Pure rules for the page tree. */

import { PAGE_FORMAT, type PagePatch, type PageRecord } from '../../content-host/page-types';
import { rankBetween } from '../tasks/taskModel';

export interface PageNode {
  readonly page: PageRecord;
  readonly children: readonly PageNode[];
}

const byRank = (a: PageRecord, b: PageRecord): number =>
  a.rank - b.rank || a.id.localeCompare(b.id);

export const livePages = (pages: readonly PageRecord[]): readonly PageRecord[] =>
  pages.filter((p) => p.deletedAt === null);

export const pageLabel = (page: Pick<PageRecord, 'title'>): string =>
  page.title.trim() === '' ? 'Untitled' : page.title;

/**
 * Pages as a tree. Every live page appears exactly once, even when its parent is gone or when moves
 * made on two devices left pages inside each other: such pages show at the top level.
 */
export const buildTree = (pages: readonly PageRecord[]): readonly PageNode[] => {
  const live = [...livePages(pages)].sort(byRank);
  const ids = new Set(live.map((p) => p.id));
  const placed = new Set<string>();
  const children = new Map<string, PageRecord[]>();
  for (const p of live) {
    if (p.parentId !== null) children.set(p.parentId, [...(children.get(p.parentId) ?? []), p]);
  }
  const place = (page: PageRecord): PageNode => {
    placed.add(page.id);
    return {
      page,
      children: (children.get(page.id) ?? []).flatMap((c) => (placed.has(c.id) ? [] : [place(c)])),
    };
  };
  const roots = live.filter((p) => p.parentId === null || !ids.has(p.parentId)).map(place);
  const looped = live.flatMap((p) => (placed.has(p.id) ? [] : [place(p)]));
  return [...roots, ...looped];
};

export interface TrashedPage {
  readonly page: PageRecord;
  /** How many other pages come back with it. */
  readonly inside: number;
}

/** What can be restored, latest first. Pages trashed together with one above them count inside it. */
export const trashedPages = (pages: readonly PageRecord[]): readonly TrashedPage[] => {
  const byId = new Map(pages.map((p) => [p.id, p]));
  /** The topmost page trashed at the same time; a loop left by a merge ends the walk. */
  const topOf = (page: PageRecord): PageRecord => {
    let top = page;
    for (const seen = new Set([page.id]); ; ) {
      const parent = top.parentId === null ? undefined : byId.get(top.parentId);
      if (parent === undefined || parent.deletedAt !== page.deletedAt || seen.has(parent.id)) {
        return top;
      }
      seen.add(parent.id);
      top = parent;
    }
  };
  const groups = new Map<string, TrashedPage>();
  for (const p of pages) {
    if (p.deletedAt === null) continue;
    const page = topOf(p);
    const known = groups.get(page.id);
    groups.set(page.id, { page, inside: (known?.inside ?? -1) + 1 });
  }
  return [...groups.values()].sort((a, b) => (b.page.deletedAt ?? 0) - (a.page.deletedAt ?? 0));
};

/** The pages above this one, outermost first. */
export const pathTo = (pages: readonly PageRecord[], id: string): readonly PageRecord[] => {
  const byId = new Map(livePages(pages).map((p) => [p.id, p]));
  const path: PageRecord[] = [];
  const seen = new Set([id]);
  let next = byId.get(id)?.parentId ?? null;
  while (next !== null && !seen.has(next)) {
    seen.add(next);
    const parent = byId.get(next);
    if (parent === undefined) break;
    path.unshift(parent);
    next = parent.parentId;
  }
  return path;
};

const lastRank = (pages: readonly PageRecord[], parentId: string | null): number =>
  pages.reduce((max, p) => (p.parentId === parentId ? Math.max(max, p.rank) : max), 0);

export interface PageChange {
  readonly id: string;
  readonly patch: PagePatch;
}

/** The writes that drop a page before, after or inside another; empty when the drop means nothing. */
export const planMove = (
  pages: readonly PageRecord[],
  movedId: string,
  targetId: string,
  position: 'before' | 'after' | 'on',
): readonly PageChange[] => {
  const moved = pages.find((p) => p.id === movedId);
  const target = pages.find((p) => p.id === targetId);
  const inside =
    movedId === targetId || pathTo(pages, targetId).some((ancestor) => ancestor.id === movedId);
  if (moved === undefined || target === undefined || inside) return [];
  if (position === 'on') {
    if (moved.parentId === targetId) return [];
    return [{ id: movedId, patch: { parentId: targetId, rank: lastRank(pages, targetId) + 1 } }];
  }
  const { parentId } = target;
  const siblings = livePages(pages)
    .filter((p) => p.parentId === parentId && p.id !== movedId)
    .sort(byRank);
  const at = siblings.findIndex((p) => p.id === targetId) + (position === 'after' ? 1 : 0);
  const rank = rankBetween(siblings[at - 1]?.rank ?? null, siblings[at]?.rank ?? null);
  if (rank !== null) return [{ id: movedId, patch: { parentId, rank } }];
  // No room left between the neighbours: number the siblings afresh.
  return [...siblings.slice(0, at), moved, ...siblings.slice(at)]
    .map((p, i) => ({ page: p, rank: i + 1 }))
    .filter(({ page, rank: next }) => page.id === movedId || page.rank !== next)
    .map(({ page, rank: next }) => ({
      id: page.id,
      patch: page.id === movedId ? { parentId, rank: next } : { rank: next },
    }));
};

export const newPage = (
  fields: Partial<Pick<PageRecord, 'title' | 'parentId'>>,
  existing: readonly PageRecord[],
  id: string,
  nowMs: number,
): PageRecord => ({
  title: '',
  parentId: null,
  tags: [],
  pinned: false,
  formatVersion: PAGE_FORMAT,
  deletedAt: null,
  ...fields,
  rank: lastRank(existing, fields.parentId ?? null) + 1,
  id,
  createdAt: nowMs,
  updatedAt: nowMs,
});
