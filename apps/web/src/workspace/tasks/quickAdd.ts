/**
 * Turns one typed line into a task: "Call lab friday 3pm !high #work". Parsing runs on the device.
 *
 * It errs towards leaving words in the title. A date counts only when a day or a time was actually
 * stated ("May" alone is a month, and may be part of a name), and quoted text is never interpreted.
 */

import * as chrono from 'chrono-node/en';
import { toLocalDate } from '../../content-host/task-dates';
import { TASK_LIMITS } from '../../content-host/task-guards';
import type { TaskDue, TaskPriority, TaskRepeat } from '../../content-host/task-types';

export interface QuickAddResult {
  readonly title: string;
  readonly due: TaskDue | null;
  readonly repeat: TaskRepeat;
  readonly priority: TaskPriority;
  readonly tags: readonly string[];
}

const QUOTED = /"[^"]*"|“[^”]*”/g;
const PRIORITY = /(^|\s)!(low|normal|high)(?=\s|$)/i;
/** A tag needs a letter, so "Fix #123" keeps its issue number. */
const TAG = /(^|\s)#(?=[\p{N}_-]*\p{L})([\p{L}\p{N}_-]{1,40})(?=\s|$)/gu;
const EVERY = /(^|\s)every\s+(day|weekday|week|month)(?=\s|$)/i;
const EVERY_NAMED_DAY =
  /(^|\s)every\s+(?=(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\b)/i;
/** Bare "daily" is usually an adjective, so it only counts as the last word. */
const TRAILING = /\s(daily|weekly|monthly)\s*$/i;
const DANGLING = /\s(?:on|by|at|due|for|from|starting)\s*$/i;

const REPEATS: Readonly<Record<string, TaskRepeat>> = {
  day: 'daily',
  daily: 'daily',
  weekday: 'weekday',
  week: 'weekly',
  weekly: 'weekly',
  month: 'monthly',
  monthly: 'monthly',
};

const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim();
/** Same length as the original, so match positions still line up. */
const maskQuotes = (s: string): string => s.replace(QUOTED, (q) => '¤'.repeat(q.length));
const cut = (s: string, start: number, length: number): string =>
  `${s.slice(0, start)} ${s.slice(start + length)}`;

interface Scan {
  readonly text: string;
  readonly repeat: TaskRepeat;
}

const takeRepeat = (text: string): Scan => {
  const masked = maskQuotes(text);
  const every = EVERY.exec(masked);
  const match = every ?? TRAILING.exec(masked);
  if (match !== null) {
    const word = (every?.[2] ?? match[1] ?? '').toLowerCase();
    return { text: cut(text, match.index, match[0].length), repeat: REPEATS[word] ?? 'none' };
  }
  const named = EVERY_NAMED_DAY.exec(masked);
  if (named === null) return { text, repeat: 'none' };
  return { text: cut(text, named.index, named[0].length), repeat: 'weekly' };
};

const takeDate = (
  text: string,
  now: Date,
): { readonly text: string; readonly due: TaskDue | null } => {
  const stated = chrono
    .parse(maskQuotes(text), now, { forwardDate: true })
    .filter(({ start }) => (['day', 'weekday', 'hour'] as const).some((c) => start.isCertain(c)));
  // "Prepare Monday report friday": the date people mean is the one they end with.
  const match = stated.at(-1);
  if (match === undefined) return { text, due: null };
  const at = match.start.date();
  const time = match.start.isCertain('hour')
    ? `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
    : null;
  const before = text.slice(0, match.index).replace(DANGLING, ' ');
  return {
    text: `${before} ${text.slice(match.index + match.text.length)}`,
    due: { date: toLocalDate(at), time },
  };
};

export const parseQuickAdd = (input: string, now: Date): QuickAddResult => {
  const masked = maskQuotes(input);
  const priority = (PRIORITY.exec(masked)?.[2]?.toLowerCase() ?? 'normal') as TaskPriority;
  const tags = [...new Set([...masked.matchAll(TAG)].map((m) => m[2] ?? ''))].slice(
    0,
    TASK_LIMITS.tags,
  );
  // Remove from the end backwards so earlier positions stay valid.
  const spans = [PRIORITY.exec(masked), ...masked.matchAll(TAG)]
    .filter((m) => m !== null)
    .sort((a, b) => b.index - a.index);
  const words = spans.reduce((s, m) => cut(s, m.index, m[0].length), input);

  const recurring = takeRepeat(words);
  const dated = takeDate(recurring.text, now);
  const title = tidy(dated.text);
  const plain = { priority, tags };
  if (title === '') {
    // Nothing but a date or a repeat: the words are the title.
    const kept = tidy(words).slice(0, TASK_LIMITS.title);
    return { title: kept, due: null, repeat: 'none', ...plain };
  }
  const due =
    dated.due ?? (recurring.repeat === 'none' ? null : { date: toLocalDate(now), time: null });
  return { title: title.slice(0, TASK_LIMITS.title), due, repeat: recurring.repeat, ...plain };
};
