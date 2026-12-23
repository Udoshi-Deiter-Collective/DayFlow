/** The tasks of one scope as React state. */

import { useSyncExternalStore } from 'react';
import { type ContentClient, contentClient } from '../../content-host/content-client';
import type { TaskCommand, TaskMutationResult, TaskRecord } from '../../content-host/task-types';
import { createContentList } from '../state/contentList';

export interface TasksSnapshot {
  readonly status: 'loading' | 'ready' | 'unavailable';
  readonly tasks: readonly TaskRecord[];
}

export interface TasksStore {
  readonly scope: string;
  getSnapshot(): TasksSnapshot;
  subscribe(fn: () => void): () => void;
  /** Rejects when the write was not confirmed. Retry with the same `opId`: it applies once at most. */
  run(command: TaskCommand, opId?: string): Promise<TaskMutationResult>;
}

const LOADING: TasksSnapshot = { status: 'loading', tasks: [] };

export const createTasksStore = (client: ContentClient, scope: string): TasksStore => ({
  scope,
  ...createContentList<TasksSnapshot>({
    client,
    scope,
    topic: 'tasks',
    initial: LOADING,
    read: async () => ({
      status: 'ready',
      tasks: await client.request<readonly TaskRecord[]>('tasks-list', { scope }),
    }),
  }),
  run: (command, opId = crypto.randomUUID()) =>
    client.request<TaskMutationResult>('task-mutate', { opId, scope, command }),
});

const stores = new Map<string, TasksStore>();

export const tasksStoreFor = (scope: string): TasksStore => {
  const existing = stores.get(scope);
  if (existing !== undefined) return existing;
  const store = createTasksStore(contentClient(), scope);
  stores.set(scope, store);
  return store;
};

export const useTasks = (scope: string): TasksSnapshot => {
  const store = tasksStoreFor(scope);
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
};
