/**
 * Every operation on the content database, with payload validation and transactions. The worker is
 * a thin shell over this module so all of it runs under `node:sqlite` in unit tests.
 *
 * A write commits three things together: the Yjs update, the task rows derived from it, and the
 * operation's result. If any part fails, the transaction rolls back and the in-memory document is
 * discarded, so memory never holds an edit the disk does not. Retrying an operation id that already
 * committed returns the stored result instead of applying it twice.
 */

import type { Clock } from '@dayflow/core';
import {
  adoptReminderClaims,
  appendContentUpdate,
  claimReminder,
  clearScopeContent,
  compactContentUpdates,
  type Db,
  listTaskRecords,
  pruneContentLog,
  readAppliedOp,
  readContentMeta,
  readContentUpdates,
  upsertTaskRecord,
  withoutQueue,
  writeAppliedOp,
  writeContentMeta,
} from '@dayflow/store';
import * as Y from 'yjs';
import type { FileStore } from './attachment-files';
import { createAttachmentOps } from './attachment-ops';
import type { ContentExport, ContentOpType, ScopeAdopted } from './content-protocol';
import { bodyFiles } from './page-body';
import { createPageOps, type SaveUpdates } from './page-ops';
import { absorb, changedSince } from './remote-doc';
import { createSyncOps, TASKS_DOC } from './sync-ops';
import { openTaskDoc, type TaskDoc } from './task-doc';
import { isId, isRecord, isTaskCommand, isTime } from './task-guards';
import type { TaskCommand, TaskMutationResult, TaskRecord } from './task-types';

export interface ContentHandler {
  /** File operations return a promise; every other one finishes before it returns. */
  handle(type: ContentOpType, payload: unknown): unknown;
}

const NO_CHANGE: TaskMutationResult = { before: [], after: [], created: [] };
/** Rows after which a document's updates are merged into one. */
export const COMPACT_AT = 200;
const DAY_MS = 86_400_000;
const KEEP_OPS_MS = 7 * DAY_MS;
const KEEP_CLAIMS_MS = 90 * DAY_MS;
const META_KEY = /^[a-z0-9:._-]{1,64}$/;
const MAX_META_LEN = 4096;

/** For a handler that is never asked to store files. */
const NO_FILES: FileStore = {
  write: () => Promise.reject(new Error('files cannot be stored here')),
  remove: () => Promise.resolve(),
};

type Rec = Readonly<Record<string, unknown>>;

const check = (type: ContentOpType, ok: boolean): void => {
  if (!ok) throw new TypeError(`invalid ${type} payload`);
};
const recordOf = (type: ContentOpType, payload: unknown): Rec => {
  if (!isRecord(payload)) throw new TypeError(`invalid ${type} payload`);
  return payload;
};
const scopeOf = (type: ContentOpType, payload: unknown): string => {
  const { scope } = recordOf(type, payload) as { scope?: unknown };
  if (!isId(scope)) throw new TypeError(`invalid ${type} payload`);
  return scope;
};

export const createContentHandler = (
  db: Db,
  clock: Clock,
  files: FileStore = NO_FILES,
): ContentHandler => {
  const docs = new Map<string, TaskDoc>();
  const now = clock.now();
  pruneContentLog(db, now - KEEP_OPS_MS, now - KEEP_CLAIMS_MS);

  const docFor = (scope: string): TaskDoc => {
    const open = docs.get(scope);
    if (open !== undefined) return open;
    const doc = openTaskDoc(readContentUpdates(db, scope, TASKS_DOC));
    docs.set(scope, doc);
    return doc;
  };

  /** Run `work` completely or not at all. */
  const transact = <T>(work: () => T): T => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      // Reload every document from disk: any of them may hold the edit that just failed.
      docs.clear();
      pages.forget();
      try {
        db.exec('ROLLBACK');
      } catch {
        // SQLite already ended the transaction; the original error is the one to report.
      }
      throw err;
    }
  };

  /** Run `work` once per operation id, atomically with its stored result. */
  const once = <T>(opId: string, work: () => T): T =>
    transact(() => {
      const prior = readAppliedOp(db, opId);
      if (prior !== null) return JSON.parse(prior) as T;
      const result = work();
      writeAppliedOp(db, opId, JSON.stringify(result), clock.now());
      return result;
    });

  /** Store new updates of a document, merging its log into one row when it grows long. */
  const saveUpdates: SaveUpdates = (scope, docId, doc, updates) => {
    if (updates.length === 0) return;
    const count = appendContentUpdate(db, scope, docId, Y.mergeUpdates([...updates]));
    if (count < COMPACT_AT) return;
    // Merging adds nothing new, so there is nothing to sync.
    withoutQueue(db, scope, () =>
      compactContentUpdates(db, scope, docId, Y.encodeStateAsUpdate(doc)),
    );
  };
  const pages = createPageOps({ db, clock, once, saveUpdates });
  const attachments = createAttachmentOps({ db, clock, files, usedFiles: pages.usedFiles });

  const projectTasks = (scope: string, tasks: readonly TaskRecord[]): void => {
    for (const t of tasks) {
      upsertTaskRecord(db, scope, {
        id: t.id,
        dueDate: t.due?.date ?? null,
        dueTime: t.due?.time ?? null,
        doneAt: t.doneAt,
        deletedAt: t.deletedAt,
        rank: t.rank,
        json: JSON.stringify(t),
      });
    }
  };

  const sync = createSyncOps({
    db,
    transact,
    pages,
    attachments,
    tasks: {
      absorb: (scope, updates) => {
        if (updates.length === 0) return false;
        const target = docFor(scope);
        const before = target.list();
        saveUpdates(scope, TASKS_DOC, target.doc, absorb(target.doc, updates));
        const changed = changedSince(before, target.list());
        projectTasks(scope, changed);
        return changed.length > 0;
      },
      whole: (scope) => Y.encodeStateAsUpdate(docFor(scope).doc),
    },
  });

  const applyCommands = (
    scope: string,
    commands: readonly TaskCommand[],
  ): readonly TaskMutationResult[] => {
    const task = docFor(scope);
    const updates: Uint8Array[] = [];
    const capture = (update: Uint8Array): void => {
      updates.push(update);
    };
    task.doc.on('update', capture);
    try {
      const results = commands.map((command) => {
        const { before, after, created, changed } = task.apply(command, clock.now());
        projectTasks(scope, changed);
        return { before, after, created };
      });
      saveUpdates(scope, TASKS_DOC, task.doc, updates);
      return results;
    } finally {
      task.doc.off('update', capture);
    }
  };

  const mutate = (payload: unknown): TaskMutationResult => {
    const scope = scopeOf('task-mutate', payload);
    const { opId, command } = payload as Rec;
    if (!isId(opId) || !isTaskCommand(command)) throw new TypeError('invalid task-mutate payload');
    return once(opId, () => applyCommands(scope, [command])[0] ?? NO_CHANGE);
  };

  const adopt = (payload: unknown): ScopeAdopted => {
    const { opId, from, to } = recordOf('scope-adopt', payload);
    if (!isId(opId) || !isId(from) || !isId(to) || from === to) {
      throw new TypeError('invalid scope-adopt payload');
    }
    return once(opId, () => {
      const known = new Set(
        docFor(to)
          .list()
          .map((t) => t.id),
      );
      // Parents first: a subtask can only be created under a task that exists.
      const moving = docFor(from)
        .list()
        .filter((t) => !known.has(t.id))
        .sort((a, b) => Number(a.parentId !== null) - Number(b.parentId !== null));
      applyCommands(
        to,
        moving.map((task) => ({ op: 'create', task }) as const),
      );
      adoptReminderClaims(db, from, to);
      attachments.adopt(from, to);
      clearScopeContent(db, from, TASKS_DOC);
      docs.delete(from);
      return {
        moved: moving.filter((t) => t.deletedAt === null).length,
        pages: pages.adopt(from, to),
      };
    });
  };

  const list = (scope: string): readonly TaskRecord[] =>
    listTaskRecords(db, scope).map((json) => JSON.parse(json) as TaskRecord);

  const metaOf = (
    type: 'meta-read' | 'meta-write',
    payload: unknown,
  ): readonly [string, string] => {
    const scope = scopeOf(type, payload);
    const { key } = payload as Rec;
    if (typeof key !== 'string' || !META_KEY.test(key)) {
      throw new TypeError(`invalid ${type} payload`);
    }
    return [scope, key];
  };

  return {
    handle: (type, payload) => {
      switch (type) {
        case 'tasks-list':
          return list(scopeOf(type, payload));
        case 'task-mutate':
          return mutate(payload);
        case 'reminder-claim': {
          const scope = scopeOf(type, payload);
          const { opId, taskId, fireAt } = payload as Rec;
          if (!isId(opId) || !isId(taskId) || !isTime(fireAt)) {
            throw new TypeError(`invalid ${type} payload`);
          }
          // By operation id, so a claim resent after its tab closed is still granted to its sender.
          return once(opId, () => claimReminder(db, scope, taskId, fireAt));
        }
        case 'scope-adopt':
          return adopt(payload);
        case 'content-export': {
          const scope = scopeOf(type, payload);
          const exported = pages.exportAll(scope);
          const used = new Set(exported.flatMap((p) => bodyFiles(p.body)));
          const out: ContentExport = {
            format: 'dayflow-content',
            version: 3,
            exportedAt: clock.now(),
            tasks: list(scope),
            pages: exported,
            files: attachments.details(used),
          };
          return out;
        }
        case 'meta-read':
          return readContentMeta(db, ...metaOf(type, payload));
        case 'meta-write': {
          const [scope, key] = metaOf(type, payload);
          const { value } = payload as Rec;
          check(type, typeof value === 'string' && value.length <= MAX_META_LEN);
          writeContentMeta(db, scope, key, value as string);
          return null;
        }
        case 'pages-list':
        case 'page-mutate':
        case 'page-read':
        case 'page-update':
        case 'pages-search':
        case 'page-backlinks':
          return pages.handle(type, scopeOf(type, payload), payload as Rec);
        case 'attachment-add':
        case 'attachments-unused':
        case 'attachments-delete-unused':
          return attachments.handle(type, scopeOf(type, payload), payload as Rec);
        case 'sync-read':
        case 'sync-start':
        case 'sync-stop':
        case 'sync-apply':
        case 'sync-outgoing':
        case 'sync-sent':
        case 'sync-whole':
        case 'sync-files':
        case 'sync-deleted-files':
          return sync.handle(type, scopeOf(type, payload), payload as Rec);
      }
    },
  };
};
