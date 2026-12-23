/**
 * The Yjs document with every page's details (ADR-0007): title, place in the tree, tags, trash. Page
 * bodies are separate documents, so opening the tree never loads them.
 *
 * The clock is a parameter: nothing here reads ambient time.
 */

import * as Y from 'yjs';
import {
  PAGE_TAGS_MAX,
  type PageCommand,
  type PageMutationResult,
  type PagePatch,
  type PageRecord,
} from './page-types';
import { revertOf, writeFields } from './record-doc';

export type PageApplyResult = PageMutationResult & { readonly changed: readonly PageRecord[] };

export interface PageDoc {
  readonly doc: Y.Doc;
  list(): readonly PageRecord[];
  has(id: string): boolean;
  find(id: string): PageRecord;
  apply(cmd: PageCommand, nowMs: number): PageApplyResult;
  /**
   * Take in another scope's pages as they are, trash included. Both scopes can hold the note about one
   * calendar event or email; those become one page, which is live if either was.
   */
  adopt(records: readonly PageRecord[]): void;
  /** Note that the body was edited; null when nothing needed writing. */
  touch(id: string, formatVersion: number, nowMs: number): PageRecord | null;
}

/** Autosave runs every few seconds; recording each one would bloat this document. */
const TOUCH_MS = 5 * 60_000;

type Fields = PagePatch & Partial<Pick<PageRecord, 'deletedAt' | 'updatedAt' | 'formatVersion'>>;

export const openPageDoc = (updates: readonly Uint8Array[]): PageDoc => {
  const doc = new Y.Doc();
  const pages = doc.getMap<Y.Map<unknown>>('pages');
  for (const update of updates) Y.applyUpdate(doc, update);

  const list = (): readonly PageRecord[] =>
    [...pages.values()].map((m) => m.toJSON() as PageRecord);
  const mapOf = (id: string): Y.Map<unknown> => {
    const m = pages.get(id);
    if (m === undefined) throw new RangeError('unknown page');
    return m;
  };
  const find = (id: string): PageRecord => mapOf(id).toJSON() as PageRecord;

  /** The page and everything under it. A parent cycle, possible after a merge, ends the walk. */
  const withDescendants = (id: string): readonly PageRecord[] => {
    const all = list();
    const seen = new Set([id]);
    const found = [find(id)];
    for (let i = 0; i < found.length; i++) {
      for (const p of all) {
        if (p.parentId !== found[i]?.id || seen.has(p.id)) continue;
        seen.add(p.id);
        found.push(p);
      }
    }
    return found;
  };

  const canHold = (parentId: string | null, id: string): boolean => {
    if (parentId === null) return true;
    const parent = pages.get(parentId);
    if (parent === undefined || parent.get('deletedAt') !== null) return false;
    return !pages.has(id) || !withDescendants(id).some((p) => p.id === parentId);
  };
  const assertParent = (parentId: string | null, id: string): void => {
    if (!canHold(parentId, id)) throw new RangeError('invalid parent');
  };

  const edit = (
    edits: readonly (readonly [PageRecord, Fields])[],
    nowMs: number,
  ): PageApplyResult => {
    const before = edits
      .filter(([page, fields]) => writeFields(mapOf(page.id), fields))
      .map(([page]) => {
        writeFields(mapOf(page.id), { updatedAt: nowMs });
        return page;
      });
    const after = before.map((p) => find(p.id));
    return { before, after, created: [], changed: after };
  };

  const create = (page: PageRecord): PageApplyResult => {
    if (pages.has(page.id)) throw new RangeError('duplicate page');
    assertParent(page.parentId, page.id);
    pages.set(page.id, new Y.Map<unknown>(Object.entries(page)));
    return { before: [], after: [], created: [page.id], changed: [find(page.id)] };
  };

  const trashEdits = (id: string, nowMs: number): readonly (readonly [PageRecord, Fields])[] =>
    withDescendants(id)
      .filter((p) => p.deletedAt === null)
      .map((p) => [p, { deletedAt: nowMs }] as const);

  const untrash = (id: string, nowMs: number): PageApplyResult => {
    const page = find(id);
    if (page.deletedAt === null) return edit([], nowMs);
    const group = withDescendants(id).filter((p) => p.deletedAt === page.deletedAt);
    const parentId = canHold(page.parentId, id) ? page.parentId : null;
    return edit(
      group.map((p) => [p, { deletedAt: null, ...(p.id === id ? { parentId } : {}) }] as const),
      nowMs,
    );
  };

  /** Revert only what the command changed, and never into a place that no longer works. */
  const restore = (undo: PageMutationResult, nowMs: number): PageApplyResult => {
    const afterById = new Map(undo.after.map((p) => [p.id, p]));
    const reverted = undo.before.map((page) => {
      const { parentId, ...fields } = revertOf(page, afterById.get(page.id));
      const move = parentId !== undefined && canHold(parentId, page.id) ? { parentId } : {};
      return [find(page.id), { ...fields, ...move }] as const;
    });
    return edit([...reverted, ...undo.created.flatMap((id) => trashEdits(id, nowMs))], nowMs);
  };

  const run = (cmd: PageCommand, nowMs: number): PageApplyResult => {
    switch (cmd.op) {
      case 'create':
        return create(cmd.page);
      case 'patch':
        if (cmd.patch.parentId !== undefined) assertParent(cmd.patch.parentId, cmd.id);
        return edit([[find(cmd.id), cmd.patch]], nowMs);
      case 'trash':
        return edit(trashEdits(cmd.id, nowMs), nowMs);
      case 'untrash':
        return untrash(cmd.id, nowMs);
      case 'restore':
        return restore(cmd, nowMs);
    }
  };

  return {
    doc,
    list,
    has: (id) => pages.has(id),
    find,
    adopt: (records) =>
      doc.transact(() => {
        for (const p of records) {
          if (!pages.has(p.id)) {
            pages.set(p.id, new Y.Map<unknown>(Object.entries(p)));
            continue;
          }
          const here = find(p.id);
          const live = here.deletedAt === null || p.deletedAt === null;
          writeFields(mapOf(p.id), {
            title: here.title.trim() === '' ? p.title : here.title,
            tags: [...new Set([...here.tags, ...p.tags])].slice(0, PAGE_TAGS_MAX),
            pinned: here.pinned || p.pinned,
            formatVersion: Math.max(here.formatVersion, p.formatVersion),
            updatedAt: Math.max(here.updatedAt, p.updatedAt),
            deletedAt: live ? null : here.deletedAt,
          });
        }
      }),
    apply: (cmd, nowMs) => doc.transact(() => run(cmd, nowMs)),
    touch: (id, formatVersion, nowMs) => {
      const page = find(id);
      const wrote = doc.transact(() =>
        writeFields(mapOf(id), {
          ...(nowMs - page.updatedAt >= TOUCH_MS ? { updatedAt: nowMs } : {}),
          ...(formatVersion > page.formatVersion ? { formatVersion } : {}),
        }),
      );
      return wrote ? find(id) : null;
    },
  };
};
