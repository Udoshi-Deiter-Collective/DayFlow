import type { Db } from '@dayflow/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { openMigratedContentDb } from '../store-host/node-db.test-support';
import { type ContentHandler, createContentHandler } from './content-ops';
import { makeTask } from './task-fixtures.test-support';
import type { TaskCommand, TaskMutationResult, TaskRecord } from './task-types';

const NOW = new Date(2026, 11, 23, 10, 0).getTime();
const clock = { now: () => NOW };
let db: Db;
let h: ContentHandler;
let n = 0;

const mutate = (command: TaskCommand, scope = 'guest', opId = `op-${++n}`): TaskMutationResult =>
  h.handle('task-mutate', { opId, scope, command }) as TaskMutationResult;
const list = (scope = 'guest', handler = h): readonly TaskRecord[] =>
  handler.handle('tasks-list', { scope }) as readonly TaskRecord[];
const rows = (): number =>
  Number(db.prepare('SELECT COUNT(*) AS n FROM content_update').get()?.['n']);

beforeEach(async () => {
  db = await openMigratedContentDb();
  h = createContentHandler(db, clock);
});

describe('content operations', () => {
  it('survives a new handler over the same database', () => {
    mutate({ op: 'create', task: makeTask() });
    const next = createContentHandler(db, clock);
    expect(list('guest', next)).toEqual([makeTask()]);
    next.handle('task-mutate', {
      opId: 'later',
      scope: 'guest',
      command: { op: 'patch', id: 't1', patch: { title: 'Edited' } },
    });
    expect(list('guest', next)[0]?.title).toBe('Edited');
  });

  it('applies one operation id once and returns the first result', () => {
    const command: TaskCommand = { op: 'create', task: makeTask() };
    const first = mutate(command, 'guest', 'same');
    expect(mutate(command, 'guest', 'same')).toEqual(first);
    expect(list()).toHaveLength(1);
    expect(rows()).toBe(1);
  });

  it('leaves no trace when a projection write fails', () => {
    let fail = true;
    const flaky: Db = {
      ...db,
      prepare: (sql) => {
        if (fail && sql.includes('INSERT INTO task')) throw new Error('disk full');
        return db.prepare(sql);
      },
    };
    h = createContentHandler(flaky, clock);
    expect(() => mutate({ op: 'create', task: makeTask() }, 'guest', 'x')).toThrow('disk full');
    expect(rows()).toBe(0);
    fail = false;
    mutate({ op: 'create', task: makeTask() }, 'guest', 'x');
    expect(list()).toHaveLength(1);
  });

  it('grants a reminder claim to one tab, and again to that tab when it retries', () => {
    const claim = { scope: 'guest', taskId: 't1', fireAt: 5 };
    expect(h.handle('reminder-claim', { ...claim, opId: 'tab-a' })).toBe(true);
    expect(h.handle('reminder-claim', { ...claim, opId: 'tab-b' })).toBe(false);
    expect(h.handle('reminder-claim', { ...claim, opId: 'tab-a' })).toBe(true);
  });

  it('keeps scopes apart', () => {
    mutate({ op: 'create', task: makeTask() }, 'guest');
    expect(list('acct')).toEqual([]);
    expect(() => mutate({ op: 'patch', id: 't1', patch: { title: 'x' } }, 'acct')).toThrow(
      RangeError,
    );
  });

  it('moves guest tasks into an account, once', () => {
    mutate({ op: 'create', task: makeTask() });
    mutate({ op: 'create', task: makeTask({ id: 'a-sub', parentId: 't1' }) });
    mutate({ op: 'create', task: makeTask({ id: 'mine' }) }, 'acct');
    const adopt = { opId: 'adopt', from: 'guest', to: 'acct' };
    expect(h.handle('scope-adopt', adopt)).toEqual({ moved: 2, pages: 0 });
    expect(h.handle('scope-adopt', adopt)).toEqual({ moved: 2, pages: 0 });
    expect(list('guest')).toEqual([]);
    expect(
      list('acct')
        .map((t) => t.id)
        .sort(),
    ).toEqual(['a-sub', 'mine', 't1']);
    mutate({ op: 'patch', id: 't1', patch: { title: 'still editable' } }, 'acct');
    mutate({ op: 'create', task: makeTask() }, 'guest');
    expect(list('guest')).toHaveLength(1);
  });

  it('compacts after 200 updates without losing tasks', () => {
    mutate({ op: 'create', task: makeTask() });
    for (let i = 1; i < 200; i++) mutate({ op: 'patch', id: 't1', patch: { rank: i + 1 } });
    expect(rows()).toBe(1);
    expect(list('guest', createContentHandler(db, clock))[0]?.rank).toBe(200);
    const again = createContentHandler(db, clock);
    again.handle('task-mutate', {
      opId: 'post',
      scope: 'guest',
      command: { op: 'patch', id: 't1', patch: { title: 'after' } },
    });
    expect(list('guest', again)[0]).toMatchObject({ title: 'after', rank: 200 });
  });

  it('exports live tasks and round-trips a flag', () => {
    mutate({ op: 'create', task: makeTask() });
    mutate({ op: 'create', task: makeTask({ id: 'gone', deletedAt: 5 }) });
    expect(h.handle('content-export', { scope: 'guest' })).toEqual({
      format: 'dayflow-content',
      version: 3,
      exportedAt: NOW,
      tasks: [makeTask()],
      pages: [],
      files: [],
    });
    h.handle('meta-write', { scope: 'guest', key: 'seen', value: '1' });
    expect(h.handle('meta-read', { scope: 'guest', key: 'seen' })).toBe('1');
  });

  it.each([
    ['an empty title', { op: 'create', task: makeTask({ title: ' ' }) }],
    ['a long title', { op: 'create', task: makeTask({ title: 'x'.repeat(501) }) }],
    [
      'an impossible date',
      { op: 'create', task: makeTask({ due: { date: '2027-02-30', time: null } }) },
    ],
    [
      'a bad time',
      { op: 'create', task: makeTask({ due: { date: '2027-02-01', time: '25:00' } }) },
    ],
    ['too many tags', { op: 'create', task: makeTask({ tags: Array(21).fill('t') }) }],
    ['a non-finite rank', { op: 'patch', id: 't1', patch: { rank: Number.NaN } }],
    ['a protected field', { op: 'patch', id: 't1', patch: { createdAt: 1 } }],
    ['an extra field', { op: 'create', task: { ...makeTask(), evil: 1 } }],
    ['an unknown command', { op: 'drop' }],
    ['no command', undefined],
  ])('rejects %s before any write', (_name, command) => {
    expect(() => h.handle('task-mutate', { opId: 'bad', scope: 'guest', command })).toThrow(
      TypeError,
    );
    expect(rows()).toBe(0);
  });

  it('rejects malformed envelopes', () => {
    expect(() => h.handle('tasks-list', { scope: '' })).toThrow(TypeError);
    expect(() => h.handle('reminder-claim', { scope: 'guest', taskId: 't' })).toThrow(TypeError);
    expect(() => h.handle('scope-adopt', { opId: 'x', from: 'a', to: 'a' })).toThrow(TypeError);
    expect(() => h.handle('meta-write', { scope: 'guest', key: 'BAD KEY', value: '' })).toThrow(
      TypeError,
    );
  });
});
