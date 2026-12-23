/** Pure rules behind the Tasks views: which tasks show, in what order, and how they read. */

import { dueAtMs, toLocalDate } from '../../content-host/task-dates';
import type { TaskPatch, TaskRecord } from '../../content-host/task-types';

export type TaskView = 'today' | 'upcoming' | 'all' | 'done';

export const DEFAULT_LIST = 'Inbox';
const MIN_GAP = 1e-6;
const END_OF_DAY = '23:59';

const byRank = (a: TaskRecord, b: TaskRecord): number => a.rank - b.rank || (a.id < b.id ? -1 : 1);
const dueKey = (t: TaskRecord): string => `${t.due?.date ?? ''} ${t.due?.time ?? END_OF_DAY}`;
const byDue = (a: TaskRecord, b: TaskRecord): number =>
  dueKey(a) < dueKey(b) ? -1 : dueKey(a) > dueKey(b) ? 1 : byRank(a, b);

export const isOpen = (t: TaskRecord): boolean => t.doneAt === null && t.deletedAt === null;

/** Parents in rank order, each followed by its subtasks. A subtask without a visible parent stands alone. */
const asTree = (tasks: readonly TaskRecord[]): readonly TaskRecord[] => {
  const present = new Set(tasks.map((t) => t.id));
  const isRoot = (t: TaskRecord): boolean => t.parentId === null || !present.has(t.parentId);
  const sorted = [...tasks].sort(byRank);
  const shown = new Set<TaskRecord>();
  const show = (task: TaskRecord): void => {
    if (shown.has(task)) return;
    shown.add(task);
    for (const t of sorted) if (t.parentId === task.id) show(t);
  };
  sorted.filter(isRoot).forEach(show);
  // Merging edits from two devices can leave tasks inside one another. Never hide them.
  sorted.forEach(show);
  return [...shown];
};

export const selectTasks = (
  tasks: readonly TaskRecord[],
  view: TaskView,
  today: string,
): readonly TaskRecord[] => {
  const open = tasks.filter(isOpen);
  switch (view) {
    case 'today':
      return open.filter((t) => t.due !== null && t.due.date <= today).sort(byDue);
    case 'upcoming':
      return open.filter((t) => t.due !== null && t.due.date > today).sort(byDue);
    case 'all':
      return asTree(open);
    case 'done':
      return tasks
        .filter((t) => t.doneAt !== null && t.deletedAt === null)
        .sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  }
};

export const searchTasks = (tasks: readonly TaskRecord[], query: string): readonly TaskRecord[] => {
  const q = query.trim().toLowerCase();
  if (q === '') return tasks;
  return tasks.filter((t) =>
    [t.title, t.notes, t.list, ...t.tags].some((s) => s.toLowerCase().includes(q)),
  );
};

/** A rank between two neighbours (null = open end), or null when floats have run out of room. */
export const rankBetween = (before: number | null, after: number | null): number | null => {
  if (before === null) return after === null ? 1 : after - 1;
  if (after === null) return before + 1;
  return after - before < MIN_GAP ? null : (before + after) / 2;
};

export interface RankChange {
  readonly id: string;
  readonly rank: number;
}

/** The rank writes that put `movedId` before or after `targetId`; empty when the drop means nothing. */
export const planReorder = (
  tasks: readonly TaskRecord[],
  movedId: string,
  targetId: string,
  position: 'before' | 'after',
): readonly RankChange[] => {
  const moved = tasks.find((t) => t.id === movedId);
  const dropped = tasks.find((t) => t.id === targetId);
  if (moved === undefined || dropped === undefined) return [];
  // Dropping a top-level task on a subtask means next to that subtask's parent.
  const target =
    dropped.parentId === moved.parentId ? dropped : tasks.find((t) => t.id === dropped.parentId);
  if (target === undefined || target.id === movedId || target.parentId !== moved.parentId)
    return [];

  const siblings = tasks
    .filter((t) => t.parentId === moved.parentId && t.id !== movedId && isOpen(t))
    .sort(byRank);
  const at = siblings.findIndex((t) => t.id === target.id) + (position === 'after' ? 1 : 0);
  const rank = rankBetween(siblings[at - 1]?.rank ?? null, siblings[at]?.rank ?? null);
  if (rank !== null) return [{ id: movedId, rank }];
  return [...siblings.slice(0, at), moved, ...siblings.slice(at)]
    .map((t, i) => ({ id: t.id, rank: i + 1, was: t.rank }))
    .filter((t) => t.rank !== t.was)
    .map(({ id, rank: next }) => ({ id, rank: next }));
};

export const newTask = (
  fields: TaskPatch & { readonly title: string },
  existing: readonly TaskRecord[],
  id: string,
  nowMs: number,
): TaskRecord => ({
  notes: '',
  due: null,
  remindBeforeMin: null,
  snoozedUntil: null,
  repeat: 'none',
  repeatDay: null,
  priority: 'normal',
  tags: [],
  list: DEFAULT_LIST,
  parentId: null,
  rank: existing.reduce((max, t) => Math.max(max, t.rank), 0) + 1,
  doneAt: null,
  deletedAt: null,
  ...fields,
  id,
  createdAt: nowMs,
  updatedAt: nowMs,
});

const sentence = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export interface DueLabel {
  readonly text: string;
  readonly overdue: boolean;
}

/** "Today 3:30 PM", "Overdue, yesterday". Overdue is stated in words, never by colour alone. */
export const taskDueLabel = (t: Pick<TaskRecord, 'due'>, nowMs: number): DueLabel | null => {
  if (t.due === null) return null;
  const now = new Date(nowMs);
  const dayAt = (offset: number): string =>
    toLocalDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  const at = new Date(dueAtMs(t.due, '12:00'));
  const names = new Map([
    [dayAt(-1), 'yesterday'],
    [dayAt(0), 'today'],
    [dayAt(1), 'tomorrow'],
  ]);
  const day =
    names.get(t.due.date) ??
    at.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    });
  const time =
    t.due.time === null
      ? ''
      : ` ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  const overdue = t.due.time === null ? t.due.date < dayAt(0) : at.getTime() < nowMs;
  return { text: overdue ? `Overdue, ${day}${time}` : sentence(`${day}${time}`), overdue };
};

const MINUTE = 60_000;
/** Snooze lengths offered wherever a task asks for attention. */
export const SNOOZES: readonly {
  readonly label: string;
  readonly until: (nowMs: number) => number;
}[] = [
  { label: 'Snooze 10 min', until: (now) => now + 10 * MINUTE },
  { label: 'Snooze 1 hour', until: (now) => now + 60 * MINUTE },
  {
    label: 'Snooze until tomorrow',
    until: (now) => {
      const d = new Date(now);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 9).getTime();
    },
  },
];
