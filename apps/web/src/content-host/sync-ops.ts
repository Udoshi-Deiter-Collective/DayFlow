/**
 * The content database's side of encrypted sync. Called by `content-ops.ts`. Nothing here sees a key
 * or the network: changes come in and go out as plain Yjs updates.
 *
 * Every operation names the vault it belongs to, so a sync that outlives its vault cannot write.
 */

import {
  clearQueue,
  type Db,
  FILE_ROW,
  lastQueued,
  listScopeDocuments,
  queueChange,
  readDeletedFiles,
  readQueue,
  readSyncState,
  startSyncState,
  stopSyncState,
  withoutQueue,
  writeSyncPosition,
} from '@dayflow/store';
import * as Y from 'yjs';
import type { AttachmentOps } from './attachment-ops';
import type {
  SyncApplied,
  SyncChange,
  SyncFiles,
  SyncOutgoing,
  SyncReading,
  SyncWhole,
} from './content-protocol';
import { BODY_PREFIX, PAGES_DOC, type PageOps } from './page-ops';
import { isId } from './task-guards';

export type SyncOpType =
  | 'sync-read'
  | 'sync-start'
  | 'sync-stop'
  | 'sync-apply'
  | 'sync-outgoing'
  | 'sync-sent'
  | 'sync-whole'
  | 'sync-files'
  | 'sync-deleted-files';

export interface SyncOpsDeps {
  readonly db: Db;
  readonly transact: <T>(work: () => T) => T;
  readonly tasks: {
    /** Apply another device's changes; true when any task changed. */
    absorb(scope: string, updates: readonly Uint8Array[]): boolean;
    whole(scope: string): Uint8Array;
  };
  readonly pages: PageOps;
  readonly attachments: AttachmentOps;
}

export const TASKS_DOC = 'tasks';
/** Below what the relay takes in one request, once encrypted and in base 64. */
const BATCH_ROWS = 200;
const BATCH_BYTES = 6 * 1024 * 1024;

const isPosition = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isBody = (docId: string): boolean =>
  docId.startsWith(BODY_PREFIX) && isId(docId.slice(BODY_PREFIX.length));
const isDocId = (v: unknown): v is string =>
  typeof v === 'string' && (v === TASKS_DOC || v === PAGES_DOC || isBody(v));
const isChange = (v: unknown): v is SyncChange => {
  const c = v as Partial<SyncChange> | null;
  return typeof c === 'object' && c !== null && isDocId(c.docId) && c.update instanceof Uint8Array;
};

const isIdList = (v: unknown, ok: (id: unknown) => boolean): v is readonly string[] =>
  Array.isArray(v) && v.every(ok);

/**
 * Note that a file is gone here, so its synced copy goes too. Kept even while sync is off on this
 * device: the copy may exist all the same, and nothing else would ever remove it.
 */
export const queueFileDeletion = (db: Db, scope: string, id: string): void =>
  queueChange(db, scope, `${FILE_ROW}${id}`, new Uint8Array());

export const createSyncOps = ({ db, transact, tasks, pages, attachments }: SyncOpsDeps) => {
  const whole = (scope: string, docId: string): Uint8Array =>
    docId === TASKS_DOC ? tasks.whole(scope) : pages.whole(scope, docId);

  const start = (scope: string, vaultId: string): void => {
    // Sent twice, or by two tabs: what is already queued and applied must stay.
    if (readSyncState(db, scope)?.vaultId === vaultId) return;
    startSyncState(db, scope, vaultId);
    for (const docId of listScopeDocuments(db, scope)) {
      if (isDocId(docId)) queueChange(db, scope, docId, whole(scope, docId));
    }
  };

  const apply = (scope: string, changes: readonly SyncChange[], position: number): SyncApplied => {
    const byDoc = new Map<string, readonly Uint8Array[]>();
    for (const { docId, update } of changes) {
      byDoc.set(docId, [...(byDoc.get(docId) ?? []), update]);
    }
    const of = (docId: string): readonly Uint8Array[] => byDoc.get(docId) ?? [];
    let applied: SyncApplied = { tasks: false, pages: false, bodies: [] };
    withoutQueue(db, scope, () => {
      // Page details before page text: text is only indexed for a page that exists.
      const changedTasks = tasks.absorb(scope, of(TASKS_DOC));
      const changedPages = pages.absorbDetails(scope, of(PAGES_DOC));
      const bodies = [...byDoc]
        .filter(([docId]) => isBody(docId))
        .map(([docId, updates]) => [docId.slice(BODY_PREFIX.length), updates] as const)
        .filter(([id, updates]) => pages.absorbBody(scope, id, updates))
        .map(([id]) => id);
      applied = { tasks: changedTasks, pages: changedPages, bodies };
    });
    writeSyncPosition(db, scope, position);
    return applied;
  };

  const outgoing = (scope: string, held: readonly string[], position: number): SyncOutgoing => {
    const rows = readQueue(db, scope, held, BATCH_ROWS, BATCH_BYTES);
    const byDoc = new Map<string, Uint8Array[]>();
    for (const { docId, data } of rows) byDoc.set(docId, [...(byDoc.get(docId) ?? []), data]);
    return {
      changes: [...byDoc].map(([docId, updates]) => ({ docId, update: Y.mergeUpdates(updates) })),
      upTo: rows.at(-1)?.n ?? null,
      position,
    };
  };

  /** A file some page uses again since it was deleted keeps its synced copy. */
  const deletedFiles = (scope: string): readonly string[] => {
    const deleted = readDeletedFiles(db, scope);
    if (deleted.length === 0) return deleted;
    const used = pages.usedFiles(scope);
    const back = deleted.filter((id) => used.has(id)).map((id) => `${FILE_ROW}${id}`);
    clearQueue(db, scope, back, Number.MAX_SAFE_INTEGER);
    return deleted.filter((id) => !used.has(id));
  };

  return {
    handle: (
      type: SyncOpType,
      scope: string,
      payload: Readonly<Record<string, unknown>>,
    ): unknown => {
      const invalid = (): never => {
        throw new TypeError(`invalid ${type} payload`);
      };
      if (type === 'sync-read') return readSyncState(db, scope) satisfies SyncReading;
      const { vaultId, position, changes, upTo, docId, docIds, held, ids } = payload;
      if (!isId(vaultId)) return invalid();
      return transact(() => {
        if (type === 'sync-start') {
          start(scope, vaultId);
          return null;
        }
        const state = readSyncState(db, scope);
        if (type === 'sync-stop') {
          if (state?.vaultId === vaultId) stopSyncState(db, scope);
          return null;
        }
        if (state?.vaultId !== vaultId) throw new Error('sync has stopped on this device');
        switch (type) {
          case 'sync-apply':
            if (!Array.isArray(changes) || !changes.every(isChange) || !isPosition(position)) {
              return invalid();
            }
            return apply(scope, changes, position);
          case 'sync-outgoing':
            if (!isIdList(held, isDocId)) return invalid();
            return outgoing(scope, held, state.position);
          case 'sync-sent':
            if (!isIdList(docIds, isDocId) || !isPosition(upTo)) return invalid();
            if (!(position === null || isPosition(position))) return invalid();
            clearQueue(db, scope, docIds, upTo);
            if (position !== null) writeSyncPosition(db, scope, position);
            return null;
          case 'sync-whole':
            if (!isDocId(docId)) return invalid();
            return {
              update: whole(scope, docId),
              upTo: lastQueued(db, scope),
              position: state.position,
            } satisfies SyncWhole;
          case 'sync-deleted-files':
            // With `ids`, confirms that those are gone; either way, returns what is left.
            if (ids !== undefined) {
              if (!isIdList(ids, isId)) return invalid();
              const done = ids.map((id) => `${FILE_ROW}${id}`);
              clearQueue(db, scope, done, Number.MAX_SAFE_INTEGER);
            }
            return deletedFiles(scope);
          case 'sync-files': {
            const used = pages.usedFiles(scope);
            const present = attachments.details(used);
            const have = new Set(present.map((a) => a.id));
            return {
              present,
              missing: [...used].filter((id) => !have.has(id)),
            } satisfies SyncFiles;
          }
        }
      });
    },
  };
};
