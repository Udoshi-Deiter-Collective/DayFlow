/**
 * The tasks of one scope as React state. Reads follow the database: after any write, in this tab or
 * another, the client announces the scope and the store re-reads it.
 */

import { useSyncExternalStore } from 'react';
import { type ContentClient, contentClient } from '../../content-host/content-client';
import type { TaskCommand, TaskMutationResult, TaskRecord } from '../../content-host/task-types';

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

export const createTasksStore = (client: ContentClient, scope: string): TasksStore => {
  const listeners = new Set<() => void>();
  let snapshot = LOADING;
  let stop: (() => void) | null = null;
  let reading = false;
  let again = false;

  const set = (next: TasksSnapshot): void => {
    snapshot = next;
    for (const fn of [...listeners]) fn();
  };

  const read = async (): Promise<void> => {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    try {
      do {
        again = false;
        const tasks = await client.request<readonly TaskRecord[]>('tasks-list', { scope });
        set({ status: 'ready', tasks });
      } while (again);
    } catch {
      // Keep what is on screen. A dead database reports itself through the status below, and any
      // other failure is retried by the next change.
      if (client.status() === 'unavailable') set({ ...snapshot, status: 'unavailable' });
    } finally {
      reading = false;
    }
    // A change arrived while the failed read was in flight: that newer request still stands.
    if (again) void read();
  };

  return {
    scope,
    getSnapshot: () => snapshot,
    subscribe: (fn) => {
      listeners.add(fn);
      if (stop === null) {
        stop = client.subscribe((change) => {
          if (change !== 'status') {
            if (change.scope === scope && change.topic === 'tasks') void read();
          } else if (client.status() === 'unavailable') set({ ...snapshot, status: 'unavailable' });
          else if (client.status() === 'ready') void read();
        });
        void read();
      }
      return () => {
        listeners.delete(fn);
        if (listeners.size > 0) return;
        stop?.();
        stop = null;
      };
    },
    run: (command, opId = crypto.randomUUID()) =>
      client.request<TaskMutationResult>('task-mutate', { opId, scope, command }),
  };
};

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
