import { describe, expect, it, vi } from 'vitest';
import type {
  ContentChange,
  ContentClient,
  ContentStatus,
} from '../../content-host/content-client';
import { makeTask } from '../../content-host/task-fixtures.test-support';
import type { TaskRecord } from '../../content-host/task-types';
import { createTasksStore } from './tasksStore';

const tasksChanged = (scope: string): ContentChange => ({ scope, topic: 'tasks', id: null });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const fakeClient = (initial: ContentStatus = 'ready') => {
  const listeners = new Set<(c: ContentChange) => void>();
  const state = { status: initial, tasks: [makeTask()] as readonly TaskRecord[] };
  const request = vi.fn(async (type: string, _payload: unknown): Promise<unknown> => {
    if (type === 'tasks-list') return state.tasks;
    return { before: [], after: [], created: [] };
  });
  const client: ContentClient = {
    status: () => state.status,
    request: request as unknown as ContentClient['request'],
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose: () => {},
  };
  const emit = (c: ContentChange): void => {
    for (const fn of listeners) fn(c);
  };
  return { client, state, request, emit, listeners };
};

describe('tasks store', () => {
  it('loads on first subscription and stops listening after the last', async () => {
    const f = fakeClient();
    const store = createTasksStore(f.client, 'guest');
    expect(store.getSnapshot()).toEqual({ status: 'loading', tasks: [] });
    const off = store.subscribe(() => {});
    await flush();
    expect(store.getSnapshot()).toEqual({ status: 'ready', tasks: f.state.tasks });
    off();
    expect(f.listeners.size).toBe(0);
  });

  it('re-reads for its own scope only', async () => {
    const f = fakeClient();
    const store = createTasksStore(f.client, 'guest');
    store.subscribe(() => {});
    await flush();
    f.request.mockClear();
    f.emit(tasksChanged('someone-else'));
    await flush();
    expect(f.request).not.toHaveBeenCalled();
    f.emit({ scope: 'guest', topic: 'body', id: 'p1' });
    f.emit({ scope: 'guest', topic: 'pages', id: null });
    await flush();
    expect(f.request).not.toHaveBeenCalled();
    f.state.tasks = [];
    f.emit(tasksChanged('guest'));
    await flush();
    expect(store.getSnapshot().tasks).toEqual([]);
  });

  it('coalesces a burst of changes and still ends on the latest data', async () => {
    const f = fakeClient();
    const store = createTasksStore(f.client, 'guest');
    store.subscribe(() => {});
    await flush();
    f.request.mockClear();
    for (let i = 0; i < 5; i++) f.emit(tasksChanged('guest'));
    f.state.tasks = [makeTask({ title: 'latest' })];
    await flush();
    expect(f.request.mock.calls.length).toBeLessThanOrEqual(2);
    expect(store.getSnapshot().tasks[0]?.title).toBe('latest');
  });

  it('reports unavailable storage, and keeps the last tasks on a failed re-read', async () => {
    const f = fakeClient();
    const store = createTasksStore(f.client, 'guest');
    store.subscribe(() => {});
    await flush();
    f.request.mockRejectedValueOnce(new Error('slow'));
    f.emit(tasksChanged('guest'));
    await flush();
    expect(store.getSnapshot()).toEqual({ status: 'ready', tasks: f.state.tasks });
    f.state.status = 'unavailable';
    f.emit('status');
    expect(store.getSnapshot().status).toBe('unavailable');
  });

  it('sends the given operation id again on a retry', async () => {
    const f = fakeClient();
    const store = createTasksStore(f.client, 'guest');
    const command = { op: 'create', task: makeTask() } as const;
    f.request.mockRejectedValueOnce(new Error('no answer'));
    await expect(store.run(command, 'op-1')).rejects.toThrow('no answer');
    await store.run(command, 'op-1');
    const sent = f.request.mock.calls.map((c) => c[1]);
    expect(sent[0]).toEqual({ opId: 'op-1', scope: 'guest', command });
    expect(sent[1]).toEqual(sent[0]);
  });
});
