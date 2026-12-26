import { FILE_MAX_BYTES, fileUntil } from '@dayflow/messenger/files';

/**
 * Every word about files (M3). The dates come from the package: after that day the app asks for no
 * file. The server may remove one sooner or later, as its operator set it and counted from the last
 * download, so no words here may promise a time.
 */

export const TOO_LARGE = 'This file is larger than 100 MB. Choose a smaller one.';
export const NOT_SENT = 'Not sent. Try again later.';
export const EXPIRED = 'This file is no longer available. The server removes files after a while.';
export const DAMAGED = 'This file can’t be opened. It isn’t the file that was sent.';
export const NO_ANSWER = 'The file didn’t load. Try again later.';
export const NO_PICTURE = 'This file isn’t a picture. You can download it.';
export const NO_SOUND = 'This file isn’t a voice note. You can download it.';
export const COVERED = 'Turn off Privacy Curtain to open this file.';

export const isTooLarge = (file: { readonly size: number }): boolean => file.size > FILE_MAX_BYTES;

const UNITS = ['KB', 'MB', 'GB'] as const;
/** "4.2 MB". One decimal under ten, none above. */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  let [value, unit] = [bytes / 1024, 0];
  while (value >= 1024 && unit < UNITS.length - 1) [value, unit] = [value / 1024, unit + 1];
  // Rounded down, so that 100 MB and one byte never reads as "100 MB".
  const shown = value < 10 ? Math.floor(value * 10) / 10 : Math.floor(value);
  return `${shown.toLocaleString()} ${UNITS[unit]}`;
}

/** "24 March", with the year if it is another one. */
export function dayText(at: number, now: number): string {
  const isThisYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(undefined, {
    ...{ day: 'numeric', month: 'long' },
    ...(isThisYear ? {} : { year: 'numeric' }),
  });
}

/** Before sending. */
export const draftNote = (now: number): string =>
  `Locked on this device before it is sent. Can be opened until ${dayText(fileUntil(now), now)} at the latest, or for less long if this server removes files sooner.`;
/** In the chat. */
export const untilText = (until: number, now: number): string =>
  `Until ${dayText(until, now)} at the latest`;
export const isExpired = (until: number, now: number): boolean => now > until;

export const DELETE_NOTE =
  'The locked file stays on DayFlow’s server until the server removes it. Nobody can open it without this message.';

export const runWarning = (sender: string): string =>
  `Open this only if you expected it from ${sender}.`;

/** How a file without a description is read out. */
export const fileLabel = (
  shows: 'picture' | 'audio' | 'download',
  sender: string,
  name: string,
): string => {
  const kind = shows === 'picture' ? 'Picture' : shows === 'audio' ? 'Voice note' : 'File';
  return `${kind} from ${sender}, ${name}`;
};

/** What a report says about a file. The file, its key and its address are never part of it. */
export const reportText = (name: string, text: string): string => {
  const line = `File: ${name}. The file itself isn’t sent.`;
  return text.trim() === '' ? line : `${line}\n${text}`;
};

export type FileProblem = 'expired' | 'damaged' | 'no_answer';
/** Null: the person stopped it, which needs no words. */
export function problemOf(error: unknown): FileProblem | null {
  const code = (error as { readonly code?: unknown } | null)?.code;
  if (code === 'stopped') return null;
  return code === 'expired' || code === 'damaged' ? code : 'no_answer';
}
export const PROBLEMS: Readonly<Record<FileProblem, string>> = {
  expired: EXPIRED,
  damaged: DAMAGED,
  no_answer: NO_ANSWER,
};

export const MIC_REFUSED =
  'DayFlow can’t use the microphone. You can allow it in your browser’s settings.';
export const MIC_FAILED = 'DayFlow found no microphone that works.';
/** 0:42, 12:05. */
export function timeText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
