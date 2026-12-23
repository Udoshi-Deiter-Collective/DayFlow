import { expect, it, vi } from 'vitest';
import type { TasksStore } from '../tasks/tasksStore';
import { createPageHost } from './pageHost';
import type { PagesStore } from './pagesStore';

it('resends a failed creation instead of making a second one', async () => {
  const run = vi.fn().mockRejectedValueOnce(new Error('no answer')).mockResolvedValue({});
  const store = { getSnapshot: () => ({ status: 'ready', pages: [], tasks: [] }), run };
  const host = createPageHost({
    scope: 'guest',
    pages: store as unknown as PagesStore,
    tasks: store as unknown as TasksStore,
    openPage: () => {},
  });
  expect(await host.createTask('Call the lab')).toBeNull();
  const id = await host.createTask('Call the lab');
  expect(run.mock.calls[1]).toEqual(run.mock.calls[0]);
  expect(run.mock.calls[0]?.[0]).toMatchObject({ op: 'create', task: { id } });
  // The same words again, after success, are a new task.
  expect(await host.createTask('Call the lab')).not.toBe(id);
});
