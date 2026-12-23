/** Files on notebook pages: limits and shapes shared by the page, the worker and exports. */

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const FILE_NAME_MAX = 255;
export const FILE_ALT_MAX = 300;
/** Files younger than this are never offered for deletion: a page may be about to use them. */
export const UNUSED_AFTER_MS = 86_400_000;
/** The worker's message when the device is full, so the page can say so. */
export const NO_SPACE = 'no space left for files';

/** Ids name files on disk, so only the exact form this app creates is accepted. */
const FILE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isFileId = (v: unknown): v is string => typeof v === 'string' && FILE_ID.test(v);

/** What a page stores about a file. `width` and `height` are set only for images it can show. */
export interface AttachmentAttrs {
  readonly fileId: string;
  readonly name: string;
  readonly type: string;
  readonly size: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly alt: string;
}

export interface UnusedFiles {
  readonly ids: readonly string[];
  readonly bytes: number;
}

const KB = 1024;
/** Not shared with the Hub's mail view: importing from there would load the whole Hub. */
export const fileSizeText = (bytes: number): string => {
  if (bytes < KB) return `${bytes} B`;
  return bytes < KB * KB ? `${Math.round(bytes / KB)} KB` : `${(bytes / KB / KB).toFixed(1)} MB`;
};
