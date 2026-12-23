import { describe, expect, it } from 'vitest';
import { makeTask } from '../../content-host/task-fixtures.test-support';
import type { TaskRecord } from '../../content-host/task-types';
import { parseQuickAdd } from '../tasks/quickAdd';
import type { GlanceTask } from './glanceStore';
import {
  cloudTasks,
  commandsForEdit,
  commandsForRemote,
  glanceView,
  importCommands,
  parseDueAt,
  toGlanceTask,
} from './glanceTasks';

const NOW = new Date(2026, 11, 23, 9, 0).getTime(); // a Wednesday
const mine = (over: Partial<GlanceTask> = {}): GlanceTask => ({
  id: 'task-1',
  text: 'Renew passport',
  priority: 'normal',
  done: false,
  createdAt: NOW,
  ...over,
});
const shared = (over: Partial<TaskRecord> = {}): TaskRecord =>
  makeTask({
    id: 'glance:task-1',
    title: 'Renew passport',
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  });
const created = (tasks: readonly GlanceTask[], known: readonly TaskRecord[] = []) =>
  importCommands(tasks, known, parseQuickAdd).flatMap((c) => (c.op === 'create' ? [c.task] : []));

describe('copying Glance tasks', () => {
  it('keeps text, priority, due date, tag, done and times', () => {
    const old = mine({
      priority: 'high',
      dueAt: '2026-12-25',
      tag: 'travel',
      done: true,
      updatedAt: NOW + 5,
    });
    expect(created([old])).toEqual([
      shared({
        priority: 'high',
        due: { date: '2026-12-25', time: null },
        tags: ['travel'],
        doneAt: NOW + 5,
        updatedAt: NOW + 5,
      }),
    ]);
  });

  it('skips tasks already copied, even if deleted since, and empty ones', () => {
    expect(created([mine(), mine({ id: 'b', text: '  ' })], [shared({ deletedAt: NOW })])).toEqual(
      [],
    );
  });

  it('keeps an unreadable due date and over-long text in the notes', () => {
    expect(created([mine({ dueAt: 'after the thing' })])[0]).toMatchObject({
      due: null,
      notes: 'Due: after the thing',
    });
    const long = 'word '.repeat(150).trim();
    const task = created([mine({ text: long })])[0];
    expect(task?.title).toHaveLength(500);
    expect(task?.notes).toBe(long);
  });

  it('reads relative dates from when the task was written', () => {
    expect(parseDueAt('Friday 5pm', NOW, parseQuickAdd)).toEqual({
      date: '2026-12-25',
      time: '17:00',
    });
    expect(parseDueAt('2026-12-31 08:30', NOW, parseQuickAdd)).toEqual({
      date: '2026-12-31',
      time: '08:30',
    });
    expect(parseDueAt('2027-02-30', NOW, parseQuickAdd)).toBeNull();
  });
});

describe('edits made in Glance', () => {
  const hub = makeTask({ id: 'hub-1', title: 'Hub task', createdAt: NOW + 1 });
  const known = [shared(), hub];
  const view = glanceView(known);
  const edit = (after: readonly GlanceTask[]) =>
    commandsForEdit(view, after, known, NOW, parseQuickAdd);

  it('shows every live task, newest first', () => {
    expect(glanceView([...known, makeTask({ id: 'gone', deletedAt: 1 })]).map((t) => t.id)).toEqual(
      ['hub-1', 'glance:task-1'],
    );
  });

  it('turns done, reopened, deleted and added into commands, and nothing else', () => {
    expect(edit(view)).toEqual([]);
    expect(edit(view.map((t) => (t.id === 'hub-1' ? { ...t, done: true } : t)))).toEqual([
      { op: 'complete', id: 'hub-1', copyId: expect.not.stringMatching(/^glance:/) },
    ]);
    expect(edit(view.filter((t) => t.id !== 'hub-1'))).toEqual([
      { op: 'patch', id: 'hub-1', patch: { deletedAt: NOW } },
    ]);
    expect(edit([mine({ id: 'glance:new' }), ...view])).toMatchObject([
      { op: 'create', task: { id: 'glance:new', title: 'Renew passport' } },
    ]);
  });
});

describe('sync', () => {
  const remote = (tasks: readonly GlanceTask[], tombstones = {}, known = [shared()]) =>
    commandsForRemote(known, tasks, tombstones, parseQuickAdd);

  it('sends only tasks added in Glance, under the ids other devices use', () => {
    const sent = cloudTasks([
      shared(),
      makeTask({ id: 'hub-1', title: 'Private Hub task' }),
      makeTask({ id: 'hub-2', deletedAt: 9 }),
      shared({ id: 'glance:gone', deletedAt: 7 }),
    ]);
    expect(sent.tasks.map((t) => t.id)).toEqual(['task-1']);
    expect(sent.tombstones).toEqual({ gone: 7 });
    expect(JSON.stringify(sent)).not.toContain('Hub');
  });

  it('settles: its own copy coming back changes nothing', () => {
    const known = [shared({ due: { date: '2026-12-25', time: '09:00' }, tags: ['a', 'b'] })];
    expect(remote(cloudTasks(known).tasks, {}, known)).toEqual([]);
  });

  it('takes a later edit, ignores an earlier one, and keeps extra tags', () => {
    const later = {
      ...toGlanceTask(shared()),
      id: 'task-1',
      text: 'Renew visa',
      tag: 'x',
      updatedAt: NOW + 1,
    };
    expect(remote([later], {}, [shared({ tags: ['a', 'b'] })])).toEqual([
      { op: 'patch', id: 'glance:task-1', patch: { title: 'Renew visa', tags: ['x', 'b'] } },
    ]);
    expect(remote([{ ...later, updatedAt: NOW - 1 }])).toEqual([]);
  });

  it('adds new tasks, applies deletions, and never brings a deleted task back', () => {
    expect(remote([mine({ id: 'other' })])).toMatchObject([
      { op: 'create', task: { id: 'glance:other' } },
    ]);
    expect(remote([], { 'task-1': NOW + 1 })).toEqual([
      { op: 'patch', id: 'glance:task-1', patch: { deletedAt: NOW + 1 } },
    ]);
    expect(remote([mine({ updatedAt: NOW + 9 })], {}, [shared({ deletedAt: NOW })])).toEqual([]);
    expect(remote([mine({ id: 'other' })], { other: NOW + 1 })).toEqual([]);
  });
});
