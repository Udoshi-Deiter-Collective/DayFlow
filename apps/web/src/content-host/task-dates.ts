import type { TaskDue, TaskRecord, TaskRepeat } from './task-types';

const pad = (n: number): string => String(n).padStart(2, '0');
export const toLocalDate = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const parts = (date: string): readonly [number, number, number] => {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return [y, m, d];
};
/** Calendar arithmetic through the local Date constructor, so DST days stay one day long. */
const addDays = (date: string, n: number): string => {
  const [y, m, d] = parts(date);
  return toLocalDate(new Date(y, m - 1, d + n));
};
const addMonth = (date: string, day: number): string => {
  const [y, m] = parts(date);
  const lastDay = new Date(y, m + 1, 0).getDate();
  return toLocalDate(new Date(y, m, Math.min(day, lastDay)));
};
const isWeekend = (date: string): boolean => {
  const [y, m, d] = parts(date);
  const dow = new Date(y, m - 1, d).getDay();
  return dow === 0 || dow === 6;
};

/** The next occurrence strictly after both the current due date and `today`. */
export const nextDue = (
  due: TaskDue,
  repeat: Exclude<TaskRepeat, 'none'>,
  repeatDay: number | null,
  today: string,
): TaskDue => {
  let date = due.date;
  do {
    if (repeat === 'monthly') date = addMonth(date, repeatDay ?? parts(due.date)[2]);
    else date = addDays(date, repeat === 'weekly' ? 7 : 1);
    if (repeat === 'weekday') while (isWeekend(date)) date = addDays(date, 1);
  } while (date <= today);
  return { date, time: due.time };
};

export const dueAtMs = (due: TaskDue, fallbackTime: string): number => {
  const [y, m, d] = parts(due.date);
  const [hh = 0, mm = 0] = (due.time ?? fallbackTime).split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm).getTime();
};

export const reminderAtMs = (
  t: Pick<TaskRecord, 'due' | 'remindBeforeMin' | 'snoozedUntil'>,
): number | null => {
  if (t.snoozedUntil !== null) return t.snoozedUntil;
  if (t.due === null || t.remindBeforeMin === null) return null;
  return dueAtMs(t.due, '09:00') - t.remindBeforeMin * 60_000;
};
