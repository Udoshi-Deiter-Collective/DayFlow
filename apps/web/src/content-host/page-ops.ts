/**
 * Notebook operations on the content database. Called by `content-ops.ts`, which supplies the
 * transaction (`once`) and the update log (`saveUpdates`).
 *
 * Each body save commits the Yjs update together with the search text and links read from it. The
 * worker's own copy of a body is only a cache: after any failure `forget` drops it.
 */

import type { Clock } from '@dayflow/core';
import {
  clearScopeDocuments,
  clearScopePages,
  type Db,
  listDocumentsByPrefix,
  listPageRecords,
  pagesLinkingTo,
  readContentMeta,
  readContentUpdates,
  searchPages,
  upsertPageRecord,
  writeContentMeta,
  writePageBody,
} from '@dayflow/store';
import * as Y from 'yjs';
import type { ExportedPage, PageBodyUpdate, PageSaved } from './content-protocol';
import { bodyFiles, bodyLinks, bodyText, bodyToJson } from './page-body';
import { openPageDoc, type PageDoc } from './page-doc';
import { isFormatVersion, isPageCommand } from './page-guards';
import type { PageMutationResult, PageRecord } from './page-types';
import { absorb, changedSince } from './remote-doc';
import { isId } from './task-guards';

export type SaveUpdates = (
  scope: string,
  docId: string,
  doc: Y.Doc,
  updates: readonly Uint8Array[],
) => void;

export interface PageOpsDeps {
  readonly db: Db;
  readonly clock: Clock;
  readonly once: <T>(opId: string, work: () => T) => T;
  readonly saveUpdates: SaveUpdates;
}

export type PageOpType =
  'pages-list' | 'page-mutate' | 'page-read' | 'page-update' | 'pages-search' | 'page-backlinks';

export interface PageOps {
  handle(type: PageOpType, scope: string, payload: Readonly<Record<string, unknown>>): unknown;
  /** Move every page to another scope, inside the caller's transaction; returns the live ones. */
  adopt(from: string, to: string): number;
  exportAll(scope: string): readonly ExportedPage[];
  /** Ids of the files on any page, trashed ones included: of one scope, or of all. */
  usedFiles(scope?: string): ReadonlySet<string>;
  /** Apply another device's changes to the page details; true when any page changed. */
  absorbDetails(scope: string, updates: readonly Uint8Array[]): boolean;
  /** Apply another device's changes to a page's text; true when it changed. */
  absorbBody(scope: string, id: string, updates: readonly Uint8Array[]): boolean;
  /** All of a document as one update. */
  whole(scope: string, docId: string): Uint8Array;
  /** Drop in-memory documents, so the next use reads the disk. */
  forget(): void;
}

export const PAGES_DOC = 'pages';
export const BODY_PREFIX = 'page:';
const bodyDocId = (id: string): string => `${BODY_PREFIX}${id}`;
const MAX_OPEN_BODIES = 8;
/** Far above any real page, so a large paste is never refused. */
const MAX_UPDATE_BYTES = 64 * 1024 * 1024;
const isUpdate = (v: unknown): v is Uint8Array =>
  v instanceof Uint8Array && v.length > 0 && v.length <= MAX_UPDATE_BYTES;
const movedKey = (id: string): string => `moved:${id}`;
const MAX_QUERY = 200;

export const createPageOps = ({ db, clock, once, saveUpdates }: PageOpsDeps): PageOps => {
  const details = new Map<string, PageDoc>();
  const bodies = new Map<string, Y.Doc>();

  const detailsFor = (scope: string): PageDoc => {
    const open = details.get(scope);
    if (open !== undefined) return open;
    const doc = openPageDoc(readContentUpdates(db, scope, PAGES_DOC));
    details.set(scope, doc);
    return doc;
  };

  const readBody = (scope: string, id: string): Y.Doc => {
    const doc = new Y.Doc();
    for (const update of readContentUpdates(db, scope, bodyDocId(id))) Y.applyUpdate(doc, update);
    return doc;
  };

  /** The most recently used bodies stay open, so typing does not re-read the page each time. */
  const bodyFor = (scope: string, id: string): Y.Doc => {
    const key = `${scope}\n${id}`;
    const doc = bodies.get(key) ?? readBody(scope, id);
    bodies.delete(key);
    bodies.set(key, doc);
    const [oldest] = bodies.keys();
    if (bodies.size > MAX_OPEN_BODIES && oldest !== undefined) bodies.delete(oldest);
    return doc;
  };

  const project = (scope: string, pages: readonly PageRecord[]): void => {
    for (const p of pages) {
      upsertPageRecord(db, scope, {
        id: p.id,
        deletedAt: p.deletedAt,
        title: p.title,
        tags: p.tags.join(' '),
        json: JSON.stringify(p),
      });
    }
  };

  const projectBody = (scope: string, id: string, doc: Y.Doc): void => {
    const body = bodyToJson(doc);
    writePageBody(db, scope, id, bodyText(body), bodyLinks(body));
  };

  /** Run a change to the page details and store the update it produced. */
  const withDetails = <T>(scope: string, change: (doc: PageDoc) => T): T => {
    const pages = detailsFor(scope);
    const updates: Uint8Array[] = [];
    const capture = (update: Uint8Array): void => {
      updates.push(update);
    };
    pages.doc.on('update', capture);
    try {
      const result = change(pages);
      saveUpdates(scope, PAGES_DOC, pages.doc, updates);
      return result;
    } finally {
      pages.doc.off('update', capture);
    }
  };

  const list = (scope: string): readonly PageRecord[] =>
    listPageRecords(db, scope).map((json) => JSON.parse(json) as PageRecord);

  /** Where a page lives now. Another tab may still be typing in a page that has just moved. */
  const homeOf = (scope: string, id: string): string =>
    detailsFor(scope).has(id) ? scope : (readContentMeta(db, scope, movedKey(id)) ?? scope);

  /** Store and index a change to a body, inside the caller's transaction. */
  const writeBody = (scope: string, id: string, update: Uint8Array): void => {
    const doc = bodyFor(scope, id);
    Y.applyUpdate(doc, update);
    saveUpdates(scope, bodyDocId(id), doc, [update]);
    projectBody(scope, id, doc);
  };

  const saveBody = (from: string, id: string, update: Uint8Array, format: number): PageSaved => {
    const scope = homeOf(from, id);
    // A page in the trash still accepts text: the user may be typing while another tab trashes it.
    if (format < detailsFor(scope).find(id).formatVersion) {
      throw new RangeError('this page was saved by a newer version of DayFlow');
    }
    writeBody(scope, id, update);
    const touched = withDetails(scope, (pages) => pages.touch(id, format, clock.now()));
    if (touched !== null) project(scope, [touched]);
    return {
      recordChanged: touched !== null,
      ...(scope === from ? {} : { movedTo: scope }),
    };
  };

  return {
    handle: (type, scope, payload) => {
      const { opId, id, command, body, update, since, formatVersion, query, kind } = payload;
      const invalid = (): never => {
        throw new TypeError(`invalid ${type} payload`);
      };
      switch (type) {
        case 'pages-list':
          return list(scope);
        case 'page-mutate': {
          if (!isId(opId) || !isPageCommand(command)) return invalid();
          // Only a new page can come with text; an existing one may be open and unsaved elsewhere.
          const text = command.op === 'create' && isUpdate(body) ? body : undefined;
          if (body !== undefined && text === undefined) return invalid();
          return once(opId, (): PageMutationResult => {
            const { changed, ...result } = withDetails(scope, (pages) =>
              pages.apply(command, clock.now()),
            );
            project(scope, changed);
            if (text !== undefined && command.op === 'create') {
              writeBody(scope, command.page.id, text);
            }
            return result;
          });
        }
        case 'page-read': {
          if (!isId(id) || !(since === null || since instanceof Uint8Array)) return invalid();
          const page = detailsFor(scope).find(id);
          const missing = Y.encodeStateAsUpdate(bodyFor(scope, id), since ?? undefined);
          return { update: missing, formatVersion: page.formatVersion } satisfies PageBodyUpdate;
        }
        case 'page-update': {
          if (!isId(opId) || !isId(id)) return invalid();
          if (!isUpdate(update) || !isFormatVersion(formatVersion)) return invalid();
          return once(opId, () => saveBody(scope, id, update, formatVersion));
        }
        case 'pages-search':
          if (typeof query !== 'string' || query.length > MAX_QUERY) return invalid();
          return searchPages(db, scope, query);
        case 'page-backlinks':
          if (!isId(id) || (kind !== 'page' && kind !== 'task')) return invalid();
          return pagesLinkingTo(db, scope, kind, id);
      }
    },
    adopt: (from, to) => {
      const moving = detailsFor(from).list();
      if (moving.length === 0) return 0;
      withDetails(to, (pages) => pages.adopt(moving));
      const target = detailsFor(to);
      project(
        to,
        moving.map((p) => target.find(p.id)),
      );
      for (const { id } of moving) {
        const updates = readContentUpdates(db, from, bodyDocId(id));
        if (updates.length === 0) continue;
        const doc = bodyFor(to, id);
        for (const update of updates) Y.applyUpdate(doc, update);
        saveUpdates(to, bodyDocId(id), doc, updates);
        projectBody(to, id, doc);
      }
      clearScopePages(db, from);
      clearScopeDocuments(db, from, [PAGES_DOC, ...moving.map((p) => bodyDocId(p.id))]);
      for (const { id } of moving) writeContentMeta(db, from, movedKey(id), to);
      details.delete(from);
      for (const { id } of moving) bodies.delete(`${from}\n${id}`);
      return moving.filter((p) => p.deletedAt === null).length;
    },
    exportAll: (scope) =>
      list(scope)
        .filter((p) => p.deletedAt === null)
        .map((record) => ({ record, body: bodyToJson(readBody(scope, record.id)) })),
    usedFiles: (only) => {
      const used = new Set<string>();
      for (const { scope, docId } of listDocumentsByPrefix(db, BODY_PREFIX)) {
        if (only !== undefined && scope !== only) continue;
        const doc = readBody(scope, docId.slice(BODY_PREFIX.length));
        for (const id of bodyFiles(bodyToJson(doc))) used.add(id);
        doc.destroy();
      }
      return used;
    },
    absorbDetails: (scope, updates) => {
      if (updates.length === 0) return false;
      const target = detailsFor(scope);
      const before = target.list();
      saveUpdates(scope, PAGES_DOC, target.doc, absorb(target.doc, updates));
      const changed = changedSince(before, target.list());
      project(scope, changed);
      // Text that arrived before its page was stored but not indexed.
      const known = new Set(before.map((p) => p.id));
      for (const { id } of changed) {
        if (!known.has(id)) projectBody(scope, id, bodyFor(scope, id));
      }
      return changed.length > 0;
    },
    absorbBody: (scope, id, updates) => {
      const doc = bodyFor(scope, id);
      const fresh = absorb(doc, updates);
      if (fresh.length === 0) return false;
      saveUpdates(scope, bodyDocId(id), doc, fresh);
      if (detailsFor(scope).has(id)) projectBody(scope, id, doc);
      return true;
    },
    whole: (scope, docId) =>
      Y.encodeStateAsUpdate(
        docId === PAGES_DOC
          ? detailsFor(scope).doc
          : bodyFor(scope, docId.slice(BODY_PREFIX.length)),
      ),
    forget: () => {
      details.clear();
      bodies.clear();
    },
  };
};
