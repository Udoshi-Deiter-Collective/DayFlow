/**
 * Runtime guards for task payloads. A worker or channel message is `unknown` until one of these
 * narrows it, and every guard runs before any write. Unknown keys are rejected, so a caller cannot
 * smuggle extra fields into the document.
 */

import { toLocalDate } from './task-dates';
import type { TaskCommand, TaskDue, TaskPatch, TaskRecord } from './task-types';

export const TASK_LIMITS = {
  title: 500,
  notes: 20_000,
  tags: 20,
  tag: 40,
  list: 80,
  id: 128,
  restore: 500,
  remindBeforeMin: 40_320,
} as const;

type Rec = Readonly<Record<string, unknown>>;
export type Guard = (v: unknown) => boolean;

export const isRecord = (v: unknown): v is Rec =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
export const isStr = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;
export const isId = (v: unknown): v is string => isStr(v, TASK_LIMITS.id);
export const isTime = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;

export const nullable =
  (g: Guard): Guard =>
  (v) =>
    v === null || g(v);
const oneOf =
  (...allowed: readonly string[]): Guard =>
  (v) =>
    typeof v === 'string' && allowed.includes(v);
const isInt =
  (min: number, max: number): Guard =>
  (v) =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** Years are bounded so catching up a repeating task cannot loop for centuries. */
const DATE = /^2[01]\d\d-\d\d-\d\d$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** `YYYY-MM-DD` that names a real day (2027-02-30 does not). */
export const isLocalDate = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DATE.test(v)) return false;
  const [y = 0, m = 1, d = 1] = v.split('-').map(Number);
  return toLocalDate(new Date(y, m - 1, d)) === v;
};

const isDue = (v: unknown): v is TaskDue =>
  isRecord(v) &&
  Object.keys(v).length === 2 &&
  isLocalDate(v['date']) &&
  (v['time'] === null || (typeof v['time'] === 'string' && CLOCK.test(v['time'])));

const EDITABLE: Readonly<Record<keyof Required<TaskPatch>, Guard>> = {
  title: (v) => isStr(v, TASK_LIMITS.title),
  notes: (v) => typeof v === 'string' && v.length <= TASK_LIMITS.notes,
  due: nullable(isDue),
  remindBeforeMin: nullable(isInt(0, TASK_LIMITS.remindBeforeMin)),
  snoozedUntil: nullable(isTime),
  repeat: oneOf('none', 'daily', 'weekday', 'weekly', 'monthly'),
  repeatDay: nullable(isInt(1, 31)),
  priority: oneOf('low', 'normal', 'high'),
  tags: (v) =>
    Array.isArray(v) &&
    v.length <= TASK_LIMITS.tags &&
    v.every((tag) => isStr(tag, TASK_LIMITS.tag)),
  list: (v) => isStr(v, TASK_LIMITS.list),
  parentId: nullable(isId),
  rank: (v) => typeof v === 'number' && Number.isFinite(v),
  doneAt: nullable(isTime),
  deletedAt: nullable(isTime),
};
const RECORD: Readonly<Record<keyof TaskRecord, Guard>> = {
  ...EDITABLE,
  id: isId,
  createdAt: isTime,
  updatedAt: isTime,
};

export const fieldsPass = (v: Rec, guards: Readonly<Record<string, Guard>>): boolean =>
  Object.entries(v).every(([key, value]) => Object.hasOwn(guards, key) && guards[key]?.(value));

export const isTaskPatch = (v: unknown): v is TaskPatch => isRecord(v) && fieldsPass(v, EDITABLE);
export const isTaskRecord = (v: unknown): v is TaskRecord =>
  isRecord(v) && Object.keys(v).length === Object.keys(RECORD).length && fieldsPass(v, RECORD);

const isList = (v: unknown, g: Guard): boolean =>
  Array.isArray(v) && v.length <= TASK_LIMITS.restore && v.every(g);

export const isTaskCommand = (v: unknown): v is TaskCommand => {
  if (!isRecord(v)) return false;
  switch (v['op']) {
    case 'create':
      return isTaskRecord(v['task']);
    case 'patch':
      return isId(v['id']) && isTaskPatch(v['patch']);
    case 'complete':
      return isId(v['id']) && isId(v['copyId']);
    case 'restore':
      return (
        isList(v['before'], isTaskRecord) &&
        isList(v['after'], isTaskRecord) &&
        isList(v['created'], isId)
      );
    default:
      return false;
  }
};
