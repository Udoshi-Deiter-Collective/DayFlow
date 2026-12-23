/**
 * The Yjs task document (ADR-0007). One nested map per task and one key per field, so edits made on
 * two devices to different fields of a task both survive a merge. Only fields whose value actually
 * changed are written, which keeps updates small and stops a no-op edit from winning a merge.
 *
 * The clock is a parameter: nothing here reads ambient time.
 */

import * as Y from 'yjs';
import { nextDue, toLocalDate } from './task-dates';
import type { TaskCommand, TaskMutationResult, TaskPatch, TaskRecord } from './task-types';

export type TaskApplyResult = TaskMutationResult & { readonly changed: readonly TaskRecord[] };

export interface TaskDoc {
  readonly doc: Y.Doc;
  list(): readonly TaskRecord[];
  apply(cmd: TaskCommand, nowMs: number): TaskApplyResult;
}

const NOTHING: TaskApplyResult = { before: [], after: [], created: [], changed: [] };

/** Field values are small JSON (a due date, a tag list), so structural equality by JSON is enough. */
const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

const toRecord = (m: Y.Map<unknown>): TaskRecord => m.toJSON() as TaskRecord;

const dayOf = (task: Pick<TaskRecord, 'due' | 'repeat'>): number | null =>
  task.repeat === 'monthly' && task.due !== null ? Number(task.due.date.slice(8, 10)) : null;

/** Fields that must follow an edit: the monthly anchor day, and a snooze that no longer applies. */
const withDerived = (current: TaskRecord, patch: TaskPatch): TaskPatch => {
  const movesDue = patch.due !== undefined && !same(patch.due, current.due);
  const changesRepeat = patch.repeat !== undefined && patch.repeat !== current.repeat;
  return {
    ...(movesDue || changesRepeat ? { repeatDay: dayOf({ ...current, ...patch }) } : {}),
    ...(movesDue ? { snoozedUntil: null } : {}),
    ...patch,
  };
};

export const openTaskDoc = (updates: readonly Uint8Array[]): TaskDoc => {
  const doc = new Y.Doc();
  const tasks = doc.getMap<Y.Map<unknown>>('tasks');
  for (const update of updates) Y.applyUpdate(doc, update);

  const list = (): readonly TaskRecord[] => [...tasks.values()].map(toRecord);

  const find = (id: string): TaskRecord => {
    const m = tasks.get(id);
    if (m === undefined) throw new RangeError('unknown task');
    return toRecord(m);
  };

  const childrenOf = (id: string): readonly TaskRecord[] =>
    list().filter((t) => t.parentId === id && t.deletedAt === null);

  /** Subtasks go one level deep: a parent cannot be a subtask, and a parent cannot become one. */
  const assertParent = (id: string, parentId: string | null): void => {
    if (parentId === null) return;
    const ok =
      parentId !== id && find(parentId).parentId === null && !list().some((t) => t.parentId === id);
    if (!ok) throw new RangeError('invalid parent');
  };

  const insert = (task: TaskRecord): void => {
    tasks.set(task.id, new Y.Map<unknown>(Object.entries(task)));
  };

  /** Write the changed fields; true when anything changed. */
  const write = (id: string, fields: Partial<TaskRecord>): boolean => {
    const m = tasks.get(id);
    if (m === undefined) throw new RangeError('unknown task');
    let wrote = false;
    for (const [key, value] of Object.entries(fields)) {
      if (same(m.get(key), value)) continue;
      m.set(key, value);
      wrote = true;
    }
    return wrote;
  };

  /** Apply edits, keeping the prior record of each task that really changed. */
  const edit = (
    edits: readonly (readonly [TaskRecord, TaskPatch])[],
    nowMs: number,
  ): TaskApplyResult => {
    const before = edits
      .filter(([task, patch]) => write(task.id, patch))
      .map(([task]) => {
        write(task.id, { updatedAt: nowMs });
        return task;
      });
    const after = before.map((t) => find(t.id));
    return { before, after, created: [], changed: after };
  };

  const create = (task: TaskRecord): TaskApplyResult => {
    if (tasks.has(task.id)) throw new RangeError('duplicate task');
    assertParent(task.id, task.parentId);
    insert({ ...task, repeatDay: task.repeatDay ?? dayOf(task) });
    return { before: [], after: [], created: [task.id], changed: [find(task.id)] };
  };

  const patch = (id: string, fields: TaskPatch, nowMs: number): TaskApplyResult => {
    const current = find(id);
    if (fields.parentId !== undefined) assertParent(id, fields.parentId);
    const deletedAt = fields.deletedAt ?? null;
    const cascade = deletedAt !== null && current.deletedAt === null ? childrenOf(id) : [];
    return edit(
      [
        [current, withDerived(current, fields)],
        ...cascade.map((child) => [child, { deletedAt }] as const),
      ],
      nowMs,
    );
  };

  const complete = (id: string, copyId: string, nowMs: number): TaskApplyResult => {
    const current = find(id);
    // Two tabs can both press Complete; the second is a no-op, not a second finished copy.
    if (current.doneAt !== null || current.deletedAt !== null) return NOTHING;
    if (current.repeat === 'none' || current.due === null) {
      return edit([[current, { doneAt: nowMs, snoozedUntil: null }]], nowMs);
    }
    if (tasks.has(copyId)) throw new RangeError('duplicate task');
    const today = toLocalDate(new Date(nowMs));
    const due = nextDue(current.due, current.repeat, current.repeatDay, today);
    const advanced = edit(
      [
        [current, { due, snoozedUntil: null }],
        ...childrenOf(id).map((child) => [child, { doneAt: null }] as const),
      ],
      nowMs,
    );
    insert({
      ...current,
      id: copyId,
      repeat: 'none',
      repeatDay: null,
      snoozedUntil: null,
      doneAt: nowMs,
      updatedAt: nowMs,
    });
    return {
      ...advanced,
      created: [copyId],
      changed: [...advanced.changed, find(copyId)],
    };
  };

  /** Revert only what the command changed; fields edited since then keep their newer value. */
  const restore = (undo: TaskMutationResult, nowMs: number): TaskApplyResult => {
    const afterById = new Map(undo.after.map((t) => [t.id, t]));
    const revert = (before: TaskRecord): TaskPatch => {
      const after: Partial<TaskRecord> = afterById.get(before.id) ?? {};
      const changed = Object.entries(before).filter(
        ([key, value]) => !same(value, after[key as keyof TaskRecord]),
      );
      return Object.fromEntries(changed) as TaskPatch;
    };
    return edit(
      [
        ...undo.before.map((task) => [find(task.id), revert(task)] as const),
        ...undo.created.map((id) => [find(id), { deletedAt: nowMs }] as const),
      ],
      nowMs,
    );
  };

  const run = (cmd: TaskCommand, nowMs: number): TaskApplyResult => {
    switch (cmd.op) {
      case 'create':
        return create(cmd.task);
      case 'patch':
        return patch(cmd.id, cmd.patch, nowMs);
      case 'complete':
        return complete(cmd.id, cmd.copyId, nowMs);
      case 'restore':
        return restore(cmd, nowMs);
    }
  };

  return { doc, list, apply: (cmd, nowMs) => doc.transact(() => run(cmd, nowMs)) };
};
