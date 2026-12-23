import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openTaskDoc, type TaskDoc } from './task-doc';
import { makeTask } from './task-fixtures.test-support';

const NOW = new Date(2026, 11, 23, 10, 0).getTime();
const byId = (d: TaskDoc, id: string) => d.list().find((t) => t.id === id);

describe('task document', () => {
  it('creates and reads back a task from its updates', () => {
    const a = openTaskDoc([]);
    const task = makeTask({ tags: ['lab'], due: { date: '2026-12-24', time: '15:00' } });
    expect(a.apply({ op: 'create', task }, NOW)).toMatchObject({ before: [], created: ['t1'] });
    expect(openTaskDoc([Y.encodeStateAsUpdate(a.doc)]).list()).toEqual([task]);
  });

  it('patches only the named fields', () => {
    const d = openTaskDoc([]);
    d.apply({ op: 'create', task: makeTask({ notes: 'keep' }) }, NOW);
    const r = d.apply({ op: 'patch', id: 't1', patch: { title: 'New' } }, NOW);
    expect(r.before[0]?.title).toBe('Call the lab');
    expect(byId(d, 't1')).toMatchObject({ title: 'New', notes: 'keep', updatedAt: NOW });
  });

  it('writes nothing for a patch that changes nothing', () => {
    const d = openTaskDoc([]);
    d.apply({ op: 'create', task: makeTask({ tags: ['a'] }) }, NOW);
    let updates = 0;
    d.doc.on('update', () => {
      updates += 1;
    });
    expect(d.apply({ op: 'patch', id: 't1', patch: { tags: ['a'] } }, NOW).changed).toEqual([]);
    expect(updates).toBe(0);
  });

  it('clears a snooze and re-derives the monthly day when the due date moves', () => {
    const d = openTaskDoc([]);
    const due = { date: '2027-01-31', time: null };
    d.apply({ op: 'create', task: makeTask({ due, repeat: 'monthly', snoozedUntil: 5 }) }, NOW);
    expect(byId(d, 't1')?.repeatDay).toBe(31);
    d.apply({ op: 'patch', id: 't1', patch: { due: { date: '2027-02-15', time: null } } }, NOW);
    expect(byId(d, 't1')).toMatchObject({ repeatDay: 15, snoozedUntil: null });
  });

  it('completes a one-off task once', () => {
    const d = openTaskDoc([]);
    d.apply({ op: 'create', task: makeTask() }, NOW);
    d.apply({ op: 'complete', id: 't1', copyId: 'c' }, NOW);
    expect(byId(d, 't1')?.doneAt).toBe(NOW);
    expect(d.apply({ op: 'complete', id: 't1', copyId: 'c2' }, NOW + 1).changed).toEqual([]);
    expect(d.list()).toHaveLength(1);
  });

  it('completing a repeating task keeps a done copy and advances the original', () => {
    const d = openTaskDoc([]);
    const due = { date: '2026-12-23', time: '09:00' };
    d.apply({ op: 'create', task: makeTask({ due, repeat: 'weekly' }) }, NOW);
    d.apply({ op: 'create', task: makeTask({ id: 'sub', parentId: 't1', doneAt: 5 }) }, NOW);
    d.apply({ op: 'complete', id: 't1', copyId: 'copy' }, NOW);
    expect(byId(d, 'copy')).toMatchObject({ doneAt: NOW, repeat: 'none', due });
    expect(byId(d, 't1')).toMatchObject({
      doneAt: null,
      due: { date: '2026-12-30', time: '09:00' },
    });
    // The checklist under a repeating task starts fresh for the next occurrence.
    expect(byId(d, 'sub')?.doneAt).toBeNull();
  });

  it('deletes subtasks with their parent', () => {
    const d = openTaskDoc([]);
    d.apply({ op: 'create', task: makeTask() }, NOW);
    d.apply({ op: 'create', task: makeTask({ id: 'sub', parentId: 't1' }) }, NOW);
    const r = d.apply({ op: 'patch', id: 't1', patch: { deletedAt: NOW } }, NOW);
    expect(byId(d, 'sub')?.deletedAt).toBe(NOW);
    d.apply({ op: 'restore', ...pick(r) }, NOW);
    expect(d.list().every((t) => t.deletedAt === null)).toBe(true);
  });

  it('restore undoes a create, a patch and a repeating complete', () => {
    const d = openTaskDoc([]);
    const due = { date: '2026-12-23', time: null };
    const created = d.apply({ op: 'create', task: makeTask({ due, repeat: 'daily' }) }, NOW);
    const patched = d.apply({ op: 'patch', id: 't1', patch: { title: 'X' } }, NOW);
    const done = d.apply({ op: 'complete', id: 't1', copyId: 'copy' }, NOW);
    d.apply({ op: 'restore', ...pick(done) }, NOW);
    expect(byId(d, 'copy')?.deletedAt).toBe(NOW);
    expect(byId(d, 't1')).toMatchObject({ title: 'X', due });
    d.apply({ op: 'restore', ...pick(patched) }, NOW);
    expect(byId(d, 't1')?.title).toBe('Call the lab');
    d.apply({ op: 'restore', ...pick(created) }, NOW);
    expect(byId(d, 't1')?.deletedAt).toBe(NOW);
  });

  it('undo keeps edits made after the undone action', () => {
    const d = openTaskDoc([]);
    d.apply({ op: 'create', task: makeTask() }, NOW);
    const done = d.apply({ op: 'complete', id: 't1', copyId: 'c' }, NOW);
    d.apply({ op: 'patch', id: 't1', patch: { notes: 'written later' } }, NOW + 1);
    d.apply({ op: 'restore', ...pick(done) }, NOW + 2);
    expect(byId(d, 't1')).toMatchObject({ doneAt: null, notes: 'written later' });
  });

  it('merges edits to different fields made in two documents', () => {
    const a = openTaskDoc([]);
    a.apply({ op: 'create', task: makeTask() }, NOW);
    const b = openTaskDoc([Y.encodeStateAsUpdate(a.doc)]);
    a.apply({ op: 'patch', id: 't1', patch: { title: 'From A' } }, NOW);
    b.apply({ op: 'patch', id: 't1', patch: { priority: 'high' } }, NOW);
    const ua = Y.encodeStateAsUpdate(a.doc);
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    Y.applyUpdate(b.doc, ua);
    expect(a.list()).toEqual(b.list());
    expect(a.list()[0]).toMatchObject({ title: 'From A', priority: 'high' });
  });

  it('rejects unknown ids, duplicate ids and nesting deeper than one level', () => {
    const d = openTaskDoc([]);
    d.apply({ op: 'create', task: makeTask() }, NOW);
    d.apply({ op: 'create', task: makeTask({ id: 'sub', parentId: 't1' }) }, NOW);
    const bad = (cmd: Parameters<TaskDoc['apply']>[0]) => () => d.apply(cmd, NOW);
    expect(bad({ op: 'patch', id: 'nope', patch: {} })).toThrow(RangeError);
    expect(bad({ op: 'create', task: makeTask() })).toThrow(RangeError);
    expect(bad({ op: 'create', task: makeTask({ id: 'x', parentId: 'sub' }) })).toThrow(RangeError);
    expect(bad({ op: 'patch', id: 't1', patch: { parentId: 't1' } })).toThrow(RangeError);
  });
});

const pick = (r: ReturnType<TaskDoc['apply']>) => ({
  before: r.before,
  after: r.after,
  created: r.created,
});
