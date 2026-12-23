/**
 * Glance's view of the shared Tasks list. Pure rules; `glanceTaskPort.ts` does the reading and
 * writing.
 *
 * Glance shows and edits every task, but its sync and its assistant only ever get the tasks that
 * were added in Glance. Those carry the `glance:` id prefix; other devices know them without it.
 */

import { toLocalDate } from '../../content-host/task-dates';
import { isLocalDate, TASK_LIMITS } from '../../content-host/task-guards';
import type { TaskCommand, TaskDue, TaskPatch, TaskRecord } from '../../content-host/task-types';
import { newTask } from '../tasks/taskModel';
import { type GlanceTask, makeGlanceId } from './glanceStore';

const PREFIX = 'glance:';
/** The relay's copy holds this many tasks. */
const SYNC_CAP = 80;
const MAX_ID = TASK_LIMITS.id - PREFIX.length;
const ISO_DAY = /^(\d{4}-\d\d-\d\d)(?:[T ]([01]\d|2[0-3]):([0-5]\d))?$/;
const ISO_INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/;

/** Quick add: reads a due date out of a line that also has a title. */
export type DueParser = (text: string, now: Date) => { readonly due: TaskDue | null };

export const makeGlanceTaskId = (): string => PREFIX + makeGlanceId('task');
export const isGlanceTask = (t: { readonly id: string }): boolean => t.id.startsWith(PREFIX);
const sharedId = (id: string): string =>
  id.startsWith(PREFIX) ? id : PREFIX + id.slice(0, MAX_ID);
const stamp = (t: GlanceTask): number => Math.max(0, t.updatedAt ?? t.createdAt);

export const toGlanceTask = (t: TaskRecord): GlanceTask => ({
  id: t.id,
  text: t.title,
  priority: t.priority,
  ...(t.due === null
    ? {}
    : { dueAt: t.due.time === null ? t.due.date : `${t.due.date} ${t.due.time}` }),
  ...(t.tags[0] === undefined ? {} : { tag: t.tags[0] }),
  done: t.doneAt !== null,
  createdAt: t.createdAt,
  updatedAt: t.updatedAt,
});

/** Every task that is not deleted, newest first. */
export const glanceView = (tasks: readonly TaskRecord[]): readonly GlanceTask[] =>
  tasks
    .filter((t) => t.deletedAt === null)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(toGlanceTask);

export const parseDueAt = (text: string, refMs: number, parse: DueParser): TaskDue | null => {
  const day = ISO_DAY.exec(text.trim());
  if (day?.[1] !== undefined) {
    const time = day[2] === undefined ? null : `${day[2]}:${day[3]}`;
    return isLocalDate(day[1]) ? { date: day[1], time } : null;
  }
  if (ISO_INSTANT.test(text.trim())) {
    const at = new Date(text.trim());
    if (Number.isNaN(at.getTime())) return null;
    const two = (n: number): string => String(n).padStart(2, '0');
    const date = toLocalDate(at);
    return isLocalDate(date)
      ? { date, time: `${two(at.getHours())}:${two(at.getMinutes())}` }
      : null;
  }
  return parse(`x ${text}`, new Date(refMs)).due;
};

/** The shared task for one of Glance's, or null when it has no text. Nothing it said is dropped. */
export const fromGlanceTask = (
  t: GlanceTask,
  known: readonly TaskRecord[],
  parse: DueParser,
): TaskRecord | null => {
  const text = t.text.trim();
  if (text === '') return null;
  const createdAt = Math.max(0, t.createdAt);
  const due = t.dueAt === undefined ? null : parseDueAt(t.dueAt, createdAt, parse);
  const notes = [
    text.length > TASK_LIMITS.title ? text : '',
    t.dueAt !== undefined && due === null ? `Due: ${t.dueAt}` : '',
  ].filter(Boolean);
  const tag = t.tag?.trim().slice(0, TASK_LIMITS.tag);
  const task = newTask(
    {
      title: text.slice(0, TASK_LIMITS.title),
      notes: notes.join('\n\n').slice(0, TASK_LIMITS.notes),
      due,
      priority: t.priority,
      tags: tag ? [tag] : [],
      doneAt: t.done ? stamp(t) : null,
    },
    known,
    sharedId(t.id),
    createdAt,
  );
  return { ...task, updatedAt: stamp(t) };
};

const creations = (
  tasks: readonly GlanceTask[],
  known: readonly TaskRecord[],
  parse: DueParser,
): readonly TaskCommand[] =>
  tasks.reduce<{ readonly known: readonly TaskRecord[]; readonly out: readonly TaskCommand[] }>(
    (acc, t) => {
      const task = fromGlanceTask(t, acc.known, parse);
      if (task === null || acc.known.some((k) => k.id === task.id)) return acc;
      return { known: [...acc.known, task], out: [...acc.out, { op: 'create', task }] };
    },
    { known, out: [] },
  ).out;

/** Copies of Glance's old private tasks. Ones already copied, even if deleted since, are skipped. */
export const importCommands = (
  legacy: readonly GlanceTask[],
  known: readonly TaskRecord[],
  parse: DueParser,
): readonly TaskCommand[] =>
  // Glance lists newest first; new tasks go to the end of the shared list.
  creations([...legacy].reverse(), known, parse);

/** The shared-store commands for an edit Glance made to its view: added, deleted, done, reopened. */
export const commandsForEdit = (
  before: readonly GlanceTask[],
  after: readonly GlanceTask[],
  known: readonly TaskRecord[],
  nowMs: number,
  parse: DueParser,
): readonly TaskCommand[] => {
  const was = new Map(before.map((t) => [t.id, t]));
  const kept = new Set(after.map((t) => t.id));
  const toggled = after.flatMap((t): readonly TaskCommand[] => {
    const old = was.get(t.id);
    if (old === undefined || old.done === t.done) return [];
    if (!t.done) return [{ op: 'patch', id: t.id, patch: { doneAt: null } }];
    // The finished copy of a repeating task belongs where the task came from.
    const copyId = isGlanceTask(t) ? makeGlanceTaskId() : crypto.randomUUID();
    return [{ op: 'complete', id: t.id, copyId }];
  });
  return [
    ...creations(
      after.filter((t) => !was.has(t.id)),
      known,
      parse,
    ),
    ...toggled,
    ...before
      .filter((t) => !kept.has(t.id))
      .map((t) => ({ op: 'patch', id: t.id, patch: { deletedAt: nowMs } }) as const),
  ];
};

const patchFor = (local: TaskRecord, remote: GlanceTask, parse: DueParser): TaskPatch => {
  const ours = toGlanceTask(local);
  const title = remote.text.trim().slice(0, TASK_LIMITS.title);
  const due = remote.dueAt === undefined ? null : parseDueAt(remote.dueAt, remote.createdAt, parse);
  const sameDue = due?.date === local.due?.date && due?.time === local.due?.time;
  // A date we cannot read is not a reason to clear ours.
  const unread = remote.dueAt !== undefined && due === null;
  return {
    ...(title !== '' && title !== ours.text ? { title } : {}),
    ...(remote.priority !== ours.priority ? { priority: remote.priority } : {}),
    ...(sameDue || unread ? {} : { due }),
    ...(remote.tag !== ours.tag
      ? { tags: [...(remote.tag === undefined ? [] : [remote.tag]), ...local.tags.slice(1)] }
      : {}),
    ...(remote.done !== ours.done ? { doneAt: remote.done ? stamp(remote) : null } : {}),
  };
};

/** What another device's copy changes here. The later edit of a task wins; deleted stays deleted. */
export const commandsForRemote = (
  known: readonly TaskRecord[],
  remote: readonly GlanceTask[],
  tombstones: Readonly<Record<string, number>>,
  parse: DueParser,
): readonly TaskCommand[] => {
  const byId = new Map(known.map((t) => [t.id, t]));
  const alive = remote.filter((t) => (tombstones[t.id] ?? -1) < stamp(t));
  const edits = alive.flatMap((t): readonly TaskCommand[] => {
    const local = byId.get(sharedId(t.id));
    if (local === undefined || local.deletedAt !== null || stamp(t) <= local.updatedAt) return [];
    const patch = patchFor(local, t, parse);
    return Object.keys(patch).length === 0 ? [] : [{ op: 'patch', id: local.id, patch }];
  });
  const deletions = Object.entries(tombstones).flatMap(([id, at]): readonly TaskCommand[] => {
    const local = byId.get(sharedId(id));
    return local === undefined || local.deletedAt !== null || at < local.updatedAt
      ? []
      : [{ op: 'patch', id: local.id, patch: { deletedAt: at } }];
  });
  return [
    ...creations(
      alive.filter((t) => !byId.has(sharedId(t.id))),
      known,
      parse,
    ),
    ...edits,
    ...deletions,
  ];
};

/** What Glance's sync may send: its own tasks, and a marker for each one deleted. */
export const cloudTasks = (
  known: readonly TaskRecord[],
): { readonly tasks: readonly GlanceTask[]; readonly tombstones: Record<string, number> } => {
  const own = known.filter(isGlanceTask);
  const bare = (id: string): string => id.slice(PREFIX.length);
  return {
    tasks: own
      .filter((t) => t.deletedAt === null)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, SYNC_CAP)
      .map((t) => ({ ...toGlanceTask(t), id: bare(t.id) })),
    tombstones: Object.fromEntries(
      own.flatMap((t) => (t.deletedAt === null ? [] : [[bare(t.id), t.deletedAt] as const])),
    ),
  };
};
