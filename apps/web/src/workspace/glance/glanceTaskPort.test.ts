import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskCommand, TaskRecord } from '../../content-host/task-types';
import { parseQuickAdd } from '../tasks/quickAdd';
import type { GlanceTask } from './glanceStore';
import { createGlanceTaskPort } from './glanceTaskPort';

const old = (id: string): GlanceTask => ({
  id,
  text: `Task ${id}`,
  priority: 'normal',
  done: false,
  createdAt: 1,
});

describe('Glance task port', () => {
  let tasks: TaskRecord[];
  let meta: string | null;
  let legacy: readonly GlanceTask[] | null;
  const run = vi.fn(async (command: TaskCommand) => {
    if (command.op === 'create') {
      if (tasks.some((t) => t.id === command.task.id)) throw new RangeError('duplicate task');
      tasks.push(command.task);
    }
    return { before: [], after: [], created: [] };
  });
  const request = vi.fn(async (type: string): Promise<unknown> => {
    if (type === 'tasks-list') return [...tasks];
    if (type === 'meta-read') return meta;
    meta = '1';
    return null;
  });
  const open = () =>
    createGlanceTaskPort({
      client: { request: request as never },
      store: { scope: 'guest', run },
      legacy: () => legacy,
      loadParser: async () => parseQuickAdd,
    });
  beforeEach(() => {
    tasks = [];
    meta = null;
    legacy = [old('new'), old('older')];
    run.mockClear();
  });

  it('copies the old tasks once', async () => {
    const port = open();
    const ids = (await port.read()).map((t) => t.id);
    expect(ids).toEqual(['glance:older', 'glance:new']);
    await port.read();
    await open().read();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('finishes a copy that failed part way', async () => {
    const port = open();
    run.mockImplementationOnce(async () => {
      throw new Error('no answer');
    });
    await expect(port.read()).rejects.toThrow('no answer');
    expect(meta).toBeNull();
    expect(await port.read()).toHaveLength(2);
  });

  it('waits while Glance storage belongs to someone else', async () => {
    legacy = null;
    const port = open();
    expect(await port.read()).toEqual([]);
    expect(meta).toBeNull();
    legacy = [old('new')];
    expect(await port.read()).toHaveLength(1);
  });

  it('accepts a task another tab added first, and reports any other failure', async () => {
    legacy = [];
    const port = open();
    request.mockImplementationOnce(async () => null);
    run.mockImplementationOnce(async (command) => {
      if (command.op === 'create') tasks.push(command.task);
      throw new RangeError('duplicate task');
    });
    await port.applyRemote([old('a')], {});
    expect(tasks).toHaveLength(1);
    run.mockImplementationOnce(async () => {
      throw new Error('no answer');
    });
    await expect(port.applyRemote([old('b')], {})).rejects.toThrow('no answer');
  });
});
