/** Reads and writes the shared Tasks list for Glance. Every call rejects when it was not confirmed. */

import type { ContentClient } from '../../content-host/content-client';
import type { TaskCommand, TaskRecord } from '../../content-host/task-types';
import type { TasksStore } from '../tasks/tasksStore';
import type { GlanceTask } from './glanceStore';
import { commandsForRemote, type DueParser, importCommands } from './glanceTasks';

const IMPORTED = 'glance-tasks-imported';

export interface GlanceTaskPort {
  /** All tasks, once Glance's old private ones have been copied in. */
  read(): Promise<readonly TaskRecord[]>;
  applyRemote(
    remote: readonly GlanceTask[],
    tombstones: Readonly<Record<string, number>>,
  ): Promise<void>;
}

export interface GlanceTaskPortDeps {
  readonly client: Pick<ContentClient, 'request'>;
  readonly store: Pick<TasksStore, 'scope' | 'run'>;
  /**
   * Glance's private tasks from before it used the shared list. They are copied, never changed.
   * Null while Glance's storage belongs to someone other than this scope.
   */
  readonly legacy: () => readonly GlanceTask[] | null;
  readonly loadParser: () => Promise<DueParser>;
}

export const createGlanceTaskPort = ({
  client,
  store,
  legacy,
  loadParser,
}: GlanceTaskPortDeps): GlanceTaskPort => {
  const { scope } = store;
  let imported: Promise<void> | null = null;

  const list = (): Promise<readonly TaskRecord[]> =>
    client.request<readonly TaskRecord[]>('tasks-list', { scope });

  const run = async (commands: readonly TaskCommand[]): Promise<void> => {
    for (const command of commands) {
      try {
        await store.run(command);
      } catch (error) {
        // Another tab may have added the same task a moment earlier.
        if (command.op !== 'create') throw error;
        if (!(await list()).some((t) => t.id === command.task.id)) throw error;
      }
    }
  };

  const importOnce = async (): Promise<void> => {
    if ((await client.request<string | null>('meta-read', { scope, key: IMPORTED })) !== null) {
      return;
    }
    const old = legacy();
    if (old === null) {
      imported = null;
      return;
    }
    if (old.length > 0) await run(importCommands(old, await list(), await loadParser()));
    await client.request('meta-write', { scope, key: IMPORTED, value: '1' });
  };

  const ready = (): Promise<void> => {
    imported ??= importOnce().catch((error: unknown) => {
      imported = null; // Try again next time; tasks already copied are skipped.
      throw error;
    });
    return imported;
  };

  return {
    read: async () => {
      await ready();
      return list();
    },
    applyRemote: async (remote, tombstones) => {
      await ready();
      await run(commandsForRemote(await list(), remote, tombstones, await loadParser()));
    },
  };
};
