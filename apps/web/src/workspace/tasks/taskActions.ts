/**
 * User actions on tasks, with the feedback each one owes: an Undo for anything that removes a task
 * from view, and a Retry when a write is not confirmed. A retry reuses the operation id, so it can
 * never apply twice. Toast text never includes a task's title, because a toast can still be on
 * screen when the Privacy Curtain is drawn.
 */

import type { TaskCommand, TaskPatch, TaskRecord } from '../../content-host/task-types';
import { showToast, showUndoToast } from '../ui/Toast';
import type { TasksStore } from './tasksStore';

const RETRY_MS = 30_000;

interface Outcome {
  readonly text: string;
  readonly reason: string;
}

export interface TaskActions {
  /** Resolves false when the change was not saved; the user has been told and offered a Retry. */
  perform(command: TaskCommand, outcome?: Outcome): Promise<boolean>;
  patch(id: string, patch: TaskPatch): Promise<boolean>;
  complete(task: TaskRecord): Promise<boolean>;
  reopen(task: TaskRecord): Promise<boolean>;
  remove(task: TaskRecord): Promise<boolean>;
  snooze(task: TaskRecord, untilMs: number): Promise<boolean>;
}

export const createTaskActions = (store: TasksStore): TaskActions => {
  const perform = (command: TaskCommand, outcome?: Outcome): Promise<boolean> => {
    const opId = crypto.randomUUID();
    const attempt = async (): Promise<boolean> => {
      try {
        const result = await store.run(command, opId);
        if (outcome !== undefined) {
          showUndoToast(outcome.text, outcome.reason, () => {
            void perform({ op: 'restore', ...result });
          });
        }
        return true;
      } catch {
        showToast('That change was not saved', {
          durationMs: RETRY_MS,
          action: { label: 'Retry', onClick: () => void attempt() },
        });
        return false;
      }
    };
    return attempt();
  };
  const patch = (id: string, fields: TaskPatch, outcome?: Outcome): Promise<boolean> =>
    perform({ op: 'patch', id, patch: fields }, outcome);

  return {
    perform,
    patch: (id, fields) => patch(id, fields),
    complete: (task) =>
      perform(
        { op: 'complete', id: task.id, copyId: crypto.randomUUID() },
        {
          text: 'Task completed',
          reason: task.repeat === 'none' ? 'Moved to Done' : 'The next one is scheduled',
        },
      ),
    reopen: (task) =>
      patch(task.id, { doneAt: null }, { text: 'Task reopened', reason: 'Back in All' }),
    remove: (task) =>
      patch(
        task.id,
        { deletedAt: Date.now() },
        { text: 'Task deleted', reason: 'Its subtasks were deleted too, if it had any' },
      ),
    snooze: (task, untilMs) =>
      patch(
        task.id,
        { snoozedUntil: untilMs },
        {
          text: 'Reminder snoozed',
          reason: `Until ${new Date(untilMs).toLocaleString('en-US', {
            weekday: 'short',
            hour: 'numeric',
            minute: '2-digit',
          })}`,
        },
      ),
  };
};
