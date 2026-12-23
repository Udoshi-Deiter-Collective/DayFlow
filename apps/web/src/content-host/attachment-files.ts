/**
 * File bytes in the browser's private file system, one file per id. Writing needs a worker, because
 * Safari before 26 offers it nowhere else. Reading works in any tab.
 */

import { isFileId, NO_SPACE } from './attachment-types';

const FOLDER = 'dayflow-attachments';

export interface FileStore {
  /** Store the whole file, or nothing. */
  write(id: string, file: Blob): Promise<void>;
  /** Deleting a file that is not there succeeds. */
  remove(id: string): Promise<void>;
}

const folder = async (create: boolean): Promise<FileSystemDirectoryHandle> =>
  (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create });

const named = (err: unknown, name: string): boolean =>
  typeof err === 'object' && err !== null && (err as { name?: unknown }).name === name;

/** The stored file, or null when this device does not have it. */
export const readAttachment = async (id: string): Promise<File | null> => {
  if (!isFileId(id)) return null;
  try {
    return await (await (await folder(false)).getFileHandle(id)).getFile();
  } catch (err) {
    if (named(err, 'NotFoundError')) return null;
    throw err;
  }
};

const remove = async (id: string): Promise<void> => {
  try {
    await (await folder(false)).removeEntry(id);
  } catch (err) {
    if (!named(err, 'NotFoundError')) throw err;
  }
};

/** Worker only. */
export const opfsFileStore: FileStore = {
  write: async (id, file) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const handle = await (await folder(true)).getFileHandle(id, { create: true });
    try {
      const access = await handle.createSyncAccessHandle();
      try {
        access.truncate(0);
        if (access.write(bytes, { at: 0 }) !== bytes.length) throw new Error(NO_SPACE);
        access.flush();
      } finally {
        access.close();
      }
    } catch (err) {
      await remove(id).catch(() => {
        // What went wrong first is the error to report.
      });
      throw named(err, 'QuotaExceededError') ? new Error(NO_SPACE) : err;
    }
  },
  remove,
};
