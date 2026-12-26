/**
 * Whether a new message may make a sound (DF-168, PRD §11). A message is T2: the board shows it and
 * nothing is pushed. A chat that the person raised is T1: at most 3 a day and 12 a week, one within
 * 20 minutes, and none in quiet hours. Pure: the time is given.
 */

export const T1_PER_DAY = 3;
export const T1_PER_WEEK = 12;
export const BUNDLE_MS = 20 * 60_000;
export const DAY_MS = 24 * 3_600_000;
export const WEEK_MS = 7 * DAY_MS;

export interface AlertPrefs {
  /** Minutes after local midnight. Equal values: no quiet hours. */
  readonly quietStart: number;
  readonly quietEnd: number;
  readonly timeZone: string;
}

export const DEFAULT_QUIET = { quietStart: 22 * 60, quietEnd: 7 * 60 } as const;

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function localMinute(now: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  return part('hour') * 60 + part('minute');
}

export function isQuiet(now: number, { quietStart, quietEnd, timeZone }: AlertPrefs): boolean {
  if (quietStart === quietEnd) return false;
  const minute = localMinute(now, timeZone);
  return quietStart < quietEnd
    ? minute >= quietStart && minute < quietEnd
    : minute >= quietStart || minute < quietEnd;
}

export type AlertDecision = 'push' | 'not_raised' | 'quiet' | 'bundled' | 'budget';

export function decideAlert(input: {
  readonly now: number;
  readonly isRaised: boolean;
  readonly prefs: AlertPrefs;
  /** When this person was pushed in the last week. */
  readonly sent: readonly number[];
}): AlertDecision {
  const { now, isRaised, prefs, sent } = input;
  if (!isRaised) return 'not_raised';
  if (isQuiet(now, prefs)) return 'quiet';
  if (sent.some((at) => now - at < BUNDLE_MS)) return 'bundled';
  const within = (ms: number): number => sent.filter((at) => now - at < ms).length;
  if (within(DAY_MS) >= T1_PER_DAY || within(WEEK_MS) >= T1_PER_WEEK) return 'budget';
  return 'push';
}
