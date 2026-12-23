/**
 * The content database's side of encrypted sync. Called by `content-ops.ts`. Nothing here sees a key
 * or the network: changes come in and go out as plain Yjs updates.
 *
 * Every operation names the vault it belongs to, so a sync that outlives its vault cannot write.
 */

import {
  clearQueue,
  type Db,
  listScopeDocuments,
  queueChange,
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
  | 'sync-files';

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
const FILE_PREFIX = 'file:';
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

/** Note that a file is gone here, so its synced copy goes too. Does nothing when sync is off. */
export const queueFileDeletion = (db: Db, scope: string, id: string): void => {
  if (readSyncState(db, scope) !== null) {
    queueChange(db, scope, `${FILE_PREFIX}${id}`, new Uint8Array());
  }
};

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

  const outgoing = (scope: string, position: number): SyncOutgoing => {
    const rows = readQueue(db, scope, BATCH_ROWS, BATCH_BYTES);
    const isFile = (docId: string): boolean => docId.startsWith(FILE_PREFIX);
    const byDoc = new Map<string, Uint8Array[]>();
    for (const { docId, data } of rows) {
      if (!isFile(docId)) byDoc.set(docId, [...(byDoc.get(docId) ?? []), data]);
    }
    return {
      changes: [...byDoc].map(([docId, updates]) => ({ docId, update: Y.mergeUpdates(updates) })),
      deletedFiles: rows
        .filter((r) => isFile(r.docId))
        .map((r) => r.docId.slice(FILE_PREFIX.length)),
      upTo: rows.at(-1)?.n ?? null,
      position,
    };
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
      const { vaultId, position, changes, upTo, docId } = payload;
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
            return outgoing(scope, state.position);
          case 'sync-sent':
            if (!isPosition(upTo) || !(position === null || isPosition(position))) return invalid();
            clearQueue(db, scope, upTo);
            if (position !== null) writeSyncPosition(db, scope, position);
            return null;
          case 'sync-whole':
            if (!isDocId(docId)) return invalid();
            return { update: whole(scope, docId), position: state.position };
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
