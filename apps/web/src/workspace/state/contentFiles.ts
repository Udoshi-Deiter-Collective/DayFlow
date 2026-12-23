/** Saving tasks and pages to a file on this device. */

import { readAttachment } from '../../content-host/attachment-files';
import { contentClient } from '../../content-host/content-client';
import type { ContentExport } from '../../content-host/content-protocol';
import { toLocalDate } from '../../content-host/task-dates';
import { showToast } from '../ui/Toast';
import { flushOpenText } from './openText';

/** Always a download, never a page: a stored file could contain scripts. */
export const downloadFile = (name: string, type: string, content: string | Blob): void => {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

const MAX_NAME = 80;

/** A title as a file name every operating system accepts. */
export const fileNameFrom = (title: string): string => {
  const safe = title
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it removes
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '');
  const short = [...safe]
    .slice(0, MAX_NAME)
    .join('')
    .replace(/[\s.]+$/, '');
  if (short === '') return 'Untitled';
  // Windows reserves these names, whatever the extension.
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(short) ? `${short}_` : short;
};

/** Where a page's file goes in an export. The id keeps two files with one name apart. */
export const exportPath = ({
  id,
  name,
}: {
  readonly id: string;
  readonly name: string;
}): string => {
  const ending = /(?<=.)\.[\p{L}\p{N}]{1,12}$/u.exec(name)?.[0] ?? '';
  const stem = fileNameFrom(name.slice(0, name.length - ending.length));
  return `files/${id.slice(0, 8)}-${stem}${ending}`;
};

export interface FileToExport {
  readonly id: string;
  readonly name: string;
}

/** Download `main` alone, or a ZIP of it and the files. Files this device lacks are reported. */
export const downloadWithFiles = async (
  name: string,
  main: { readonly path: string; readonly type: string; readonly text: string },
  files: readonly FileToExport[],
): Promise<void> => {
  if (files.length === 0) {
    downloadFile(main.path, main.type, main.text);
    return;
  }
  const { zipFiles } = await import('./zip');
  const stored = await Promise.all(
    files.map(async (file) => ({
      path: exportPath(file),
      content: await readAttachment(file.id).catch(() => null),
    })),
  );
  const found = stored.flatMap(({ path, content }) =>
    content === null ? [] : [{ path, content }],
  );
  const zip = await zipFiles([{ path: main.path, content: new Blob([main.text]) }, ...found]);
  downloadFile(`${name}.zip`, 'application/zip', zip);
  const missing = stored.length - found.length;
  if (missing > 0) {
    showToast(
      missing === 1
        ? 'Exported, but 1 file is not on this device.'
        : `Exported, but ${missing} files are not on this device.`,
    );
  }
};

/** Everything in this scope outside the trash: one JSON file, zipped with the files pages use. */
export const exportContent = async (scope: string): Promise<void> => {
  await flushOpenText();
  const data = await contentClient().request<ContentExport>('content-export', { scope });
  const name = `dayflow-${toLocalDate(new Date(data.exportedAt))}`;
  const files = data.files.map((file) => ({ ...file, path: exportPath(file) }));
  const text = JSON.stringify({ ...data, files }, null, 2);
  await downloadWithFiles(name, { path: `${name}.json`, type: 'application/json', text }, files);
};
