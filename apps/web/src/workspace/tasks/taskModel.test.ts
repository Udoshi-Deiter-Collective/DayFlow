import { describe, expect, it } from 'vitest';
import { makeTask } from '../../content-host/task-fixtures.test-support';
import {
  newTask,
  planReorder,
  rankBetween,
  searchTasks,
  selectTasks,
  taskDueLabel,
} from './taskModel';

const NOW = new Date(2026, 11, 23, 10, 0).getTime();
const TODAY = '2026-12-23';
const on = (date: string, time: string | null = null) => ({ date, time });
const ids = (tasks: readonly { id: string }[]) => tasks.map((t) => t.id);

describe('selectTasks', () => {
  const tasks = [
    makeTask({ id: 'late', due: on('2026-12-20'), rank: 5 }),
    makeTask({ id: 'today', due: on(TODAY), rank: 4 }),
    makeTask({ id: 'today-3pm', due: on(TODAY, '15:00'), rank: 3 }),
    makeTask({ id: 'soon', due: on('2026-12-30'), rank: 2 }),
    makeTask({ id: 'none', rank: 1 }),
    makeTask({ id: 'done-old', due: on(TODAY), doneAt: 10 }),
    makeTask({ id: 'done-new', doneAt: 20 }),
    makeTask({ id: 'gone', due: on(TODAY), deletedAt: 5 }),
  ];
  it('shows overdue and due-today tasks in Today, timed before untimed', () =>
    expect(ids(selectTasks(tasks, 'today', TODAY))).toEqual(['late', 'today-3pm', 'today']));
  it('shows later dates in Upcoming', () =>
    expect(ids(selectTasks(tasks, 'upcoming', TODAY))).toEqual(['soon']));
  it('shows every open task in the user order in All', () =>
    expect(ids(selectTasks(tasks, 'all', TODAY))).toEqual([
      'none',
      'soon',
      'today-3pm',
      'today',
      'late',
    ]));
  it('shows the newest first in Done', () =>
    expect(ids(selectTasks(tasks, 'done', TODAY))).toEqual(['done-new', 'done-old']));
  it('puts subtasks under their parent, and keeps those whose parent is done', () => {
    const family = [
      makeTask({ id: 'p', rank: 1 }),
      makeTask({ id: 'q', rank: 2 }),
      makeTask({ id: 'p2', parentId: 'p', rank: 9 }),
      makeTask({ id: 'p1', parentId: 'p', rank: 8 }),
      makeTask({ id: 'orphan', parentId: 'finished', rank: 3 }),
    ];
    expect(ids(selectTasks(family, 'all', TODAY))).toEqual(['p', 'p1', 'p2', 'q', 'orphan']);
  });
});

describe('ordering', () => {
  it('finds a rank between neighbours and past both ends', () => {
    expect(rankBetween(1, 2)).toBe(1.5);
    expect(rankBetween(null, 2)).toBe(1);
    expect(rankBetween(2, null)).toBe(3);
    expect(rankBetween(null, null)).toBe(1);
    expect(rankBetween(1, 1 + 1e-7)).toBeNull();
  });

  const list = [
    makeTask({ id: 'a', rank: 1 }),
    makeTask({ id: 'b', rank: 2 }),
    makeTask({ id: 'c', rank: 3 }),
    makeTask({ id: 'c1', parentId: 'c', rank: 1 }),
    makeTask({ id: 'c2', parentId: 'c', rank: 2 }),
  ];
  it('moves one task by writing one rank', () => {
    expect(planReorder(list, 'c', 'b', 'before')).toEqual([{ id: 'c', rank: 1.5 }]);
    expect(planReorder(list, 'a', 'c', 'after')).toEqual([{ id: 'a', rank: 4 }]);
  });
  it('treats a drop on a subtask as a drop on its parent', () =>
    expect(planReorder(list, 'a', 'c2', 'after')).toEqual([{ id: 'a', rank: 4 }]));
  it('reorders subtasks only among their siblings', () => {
    expect(planReorder(list, 'c2', 'c1', 'before')).toEqual([{ id: 'c2', rank: 0 }]);
    expect(planReorder(list, 'c1', 'a', 'before')).toEqual([]);
  });
  it('renumbers the siblings when there is no room left', () => {
    const tight = [
      makeTask({ id: 'a', rank: 1 }),
      makeTask({ id: 'b', rank: 1 + 1e-8 }),
      makeTask({ id: 'c', rank: 3 }),
    ];
    expect(planReorder(tight, 'c', 'b', 'before')).toEqual([
      { id: 'c', rank: 2 },
      { id: 'b', rank: 3 },
    ]);
  });
  it('does nothing for a drop on itself or an unknown task', () => {
    expect(planReorder(list, 'a', 'a', 'after')).toEqual([]);
    expect(planReorder(list, 'a', 'zzz', 'after')).toEqual([]);
  });
});

describe('text', () => {
  it('describes due dates in words', () => {
    const label = (due: ReturnType<typeof on>) => taskDueLabel(makeTask({ due }), NOW);
    expect(label(on(TODAY))).toEqual({ text: 'Today', overdue: false });
    expect(label(on(TODAY, '09:00'))).toEqual({ text: 'Overdue, today 9:00 AM', overdue: true });
    expect(label(on(TODAY, '15:30'))).toEqual({ text: 'Today 3:30 PM', overdue: false });
    expect(label(on('2026-12-24'))).toEqual({ text: 'Tomorrow', overdue: false });
    expect(label(on('2026-12-22'))).toEqual({ text: 'Overdue, yesterday', overdue: true });
    expect(label(on('2027-01-05'))).toEqual({ text: 'Tue, Jan 5, 2027', overdue: false });
    expect(taskDueLabel(makeTask(), NOW)).toBeNull();
  });
  it('searches title, notes, tags and list without case', () => {
    const tasks = [
      makeTask({ id: '1', title: 'Pay RENT' }),
      makeTask({ id: '2', tags: ['Rental'] }),
      makeTask({ id: '3', notes: 'about rent' }),
      makeTask({ id: '4', list: 'Home' }),
    ];
    expect(ids(searchTasks(tasks, 'rent'))).toEqual(['1', '2', '3']);
    expect(ids(searchTasks(tasks, ' home '))).toEqual(['4']);
    expect(searchTasks(tasks, '  ')).toHaveLength(4);
  });
  it('adds new tasks to the end of the list', () => {
    const t = newTask({ title: 'New' }, [makeTask({ rank: 7 })], 'id', NOW);
    expect(t).toMatchObject({ id: 'id', title: 'New', rank: 8, list: 'Inbox', createdAt: NOW });
  });
});
