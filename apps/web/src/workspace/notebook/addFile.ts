/** Takes a file the user chose, checks it and stores it, ready to be put on a page. */

import {
  type AttachmentAttrs,
  FILE_NAME_MAX,
  MAX_FILE_BYTES,
  NO_SPACE,
} from '../../content-host/attachment-types';
import type { ContentClient } from '../../content-host/content-client';
import { showToast } from '../ui/Toast';

/** Formats every supported browser can show. SVG is left out: it can carry scripts. */
const IMAGES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
]);

/** The size of an image this browser can show; null for anything else, damaged images included. */
const measure = async (file: File): Promise<{ width: number; height: number } | null> => {
  if (!IMAGES.has(file.type)) return null;
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    bitmap.close();
    return { width, height };
  } catch {
    return null;
  }
};

/** Shorten from the middle, so the ending that says what the file is survives. */
export const shortName = (name: string): string => {
  const trimmed = name.trim();
  if (trimmed === '') return 'File';
  if (trimmed.length <= FILE_NAME_MAX) return trimmed;
  return `${trimmed.slice(0, FILE_NAME_MAX - 21)}…${trimmed.slice(-20)}`;
};

/** Resolves to null, after telling the user why, when the file was not stored. */
export const addFile = async (
  client: ContentClient,
  scope: string,
  file: File,
): Promise<AttachmentAttrs | null> => {
  if (file.size > MAX_FILE_BYTES) {
    showToast('That file was not added. Files can be up to 10 MB each.');
    return null;
  }
  const id = crypto.randomUUID();
  const { size, type } = file;
  const name = shortName(file.name);
  try {
    const shown = await measure(file);
    await client.request('attachment-add', { scope, id, name, type, file });
    return {
      fileId: id,
      name,
      type,
      size,
      width: shown?.width ?? null,
      height: shown?.height ?? null,
      alt: '',
    };
  } catch (err) {
    const full = err instanceof Error && err.message === NO_SPACE;
    showToast(
      full
        ? 'That file was not added. This device is out of space for DayFlow.'
        : 'That file was not added. Try again.',
    );
    return null;
  }
};
