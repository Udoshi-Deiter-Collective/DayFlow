/** Saving tasks and pages to a file on this device. */

import { contentClient } from '../../content-host/content-client';
import type { ContentExport } from '../../content-host/content-protocol';
import { toLocalDate } from '../../content-host/task-dates';
import { flushOpenText } from './openText';

export const downloadFile = (name: string, type: string, text: string): void => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
};

/** Everything in this scope outside the trash, as one JSON file. */
export const exportContent = async (scope: string): Promise<void> => {
  await flushOpenText();
  const data = await contentClient().request<ContentExport>('content-export', { scope });
  const day = toLocalDate(new Date(data.exportedAt));
  downloadFile(`dayflow-${day}.json`, 'application/json', JSON.stringify(data, null, 2));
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
