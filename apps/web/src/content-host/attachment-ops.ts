/**
 * Operations on files. The bytes are stored before the row, and the page text that shows a file is
 * saved after both, so a crash can leave a file nobody uses but never a page pointing at nothing.
 */

import type { Clock } from '@dayflow/core';
import {
  type AttachmentRow,
  adoptAttachments,
  type Db,
  deleteAttachments,
  hasAttachment,
  insertAttachment,
  listAttachmentsUntil,
} from '@dayflow/store';
import type { FileStore } from './attachment-files';
import {
  FILE_NAME_MAX,
  isFileId,
  MAX_FILE_BYTES,
  UNUSED_AFTER_MS,
  type UnusedFiles,
} from './attachment-types';
import { isStr } from './task-guards';

export type AttachmentOpType =
  'attachment-add' | 'attachments-unused' | 'attachments-delete-unused';

export interface AttachmentOpsDeps {
  readonly db: Db;
  readonly clock: Clock;
  readonly files: FileStore;
  /** Ids of every file on any page of any scope, trashed pages included. */
  readonly usedFiles: () => ReadonlySet<string>;
}

export interface AttachmentOps {
  handle(
    type: AttachmentOpType,
    scope: string,
    payload: Readonly<Record<string, unknown>>,
  ): Promise<unknown>;
  adopt(from: string, to: string): void;
  /** Details of the stored files among `ids`. */
  details(scope: string, ids: ReadonlySet<string>): readonly AttachmentRow[];
}

export const createAttachmentOps = (deps: AttachmentOpsDeps): AttachmentOps => {
  const { db, clock, files, usedFiles } = deps;

  const add = async (scope: string, payload: Readonly<Record<string, unknown>>): Promise<null> => {
    const { id, name, type, file } = payload;
    const ok =
      isFileId(id) &&
      isStr(name, FILE_NAME_MAX) &&
      typeof type === 'string' &&
      type.length <= FILE_NAME_MAX &&
      file instanceof Blob &&
      file.size <= MAX_FILE_BYTES;
    if (!ok) throw new TypeError('invalid attachment-add payload');
    // A stored file never changes, so a request sent twice is already done.
    if (hasAttachment(db, id)) return null;
    await files.write(id, file);
    insertAttachment(db, scope, { id, name, type, size: file.size }, clock.now());
    return null;
  };

  const unused = (scope: string): readonly AttachmentRow[] => {
    const old = listAttachmentsUntil(db, scope, clock.now() - UNUSED_AFTER_MS);
    if (old.length === 0) return [];
    const used = usedFiles();
    return old.filter((a) => !used.has(a.id));
  };
  const total = (rows: readonly AttachmentRow[]): UnusedFiles => ({
    count: rows.length,
    bytes: rows.reduce((sum, a) => sum + a.size, 0),
  });

  return {
    handle: async (type, scope, payload) => {
      switch (type) {
        case 'attachment-add':
          return add(scope, payload);
        case 'attachments-unused':
          return total(unused(scope));
        case 'attachments-delete-unused': {
          // Worked out again here: a page may have started using a file since the user was asked.
          const rows = unused(scope);
          // The file goes first: if that fails, its row remains and it is offered again.
          for (const { id } of rows) {
            await files.remove(id);
            deleteAttachments(db, [id]);
          }
          return total(rows);
        }
      }
    },
    adopt: (from, to) => adoptAttachments(db, from, to),
    details: (scope, ids) =>
      ids.size === 0
        ? []
        : listAttachmentsUntil(db, scope, Number.MAX_SAFE_INTEGER).filter((a) => ids.has(a.id)),
  };
};
