/** Carries out what was dictated through the same stores as typing it, so sync and Undo work alike. */

import { loadQuickAdd } from '../notebook/editor/quickAddLoader';
import { focusPage } from '../notebook/pageFocus';
import type { TaskActions } from '../tasks/taskActions';
import { taskDueLabel } from '../tasks/taskModel';
import type { TasksStore } from '../tasks/tasksStore';
import { showUndoToast } from '../ui/Toast';
import type { DictatedTask, DictationPort } from './glanceDictation';
import { appendToPage, createGlanceNotebookPage } from './glanceNotebookWrite';
import { getGlanceHubSurface } from './glanceSurfaceContext';
import { fromGlanceTask, makeGlanceTaskId } from './glanceTasks';

const REASON = 'From your dictation';

export const createDictationPort = (
  tasks: TasksStore,
  actions: Pick<TaskActions, 'perform'>,
): DictationPort => {
  const { scope } = tasks;
  const saveTask = async ({ title, due, priority }: DictatedTask) => {
    const now = Date.now();
    const task = fromGlanceTask(
      {
        id: makeGlanceTaskId(),
        text: title,
        priority,
        ...(due === null ? {} : { dueAt: due }),
        done: false,
        createdAt: now,
      },
      tasks.getSnapshot().tasks,
      await loadQuickAdd(),
    );
    if (task === null) return null;
    const saved = await actions.perform(
      { op: 'create', task },
      { text: 'Task saved', reason: REASON },
    );
    if (!saved) return null;
    const when = taskDueLabel(task, now)?.text ?? 'No date';
    const extra = priority === 'normal' ? '' : ` · ${priority} priority`;
    return { id: task.id, kind: 'Task' as const, text: `${task.title} · ${when}${extra}` };
  };

  return {
    saveTask,
    saveNote: async (title, text) => {
      const page = await createGlanceNotebookPage({ scope, title, body: text, plain: true });
      showUndoToast('Note saved', REASON, page.undo);
      // Show it, so that more can be added to it.
      if (getGlanceHubSurface().screen === 'notebook') focusPage(page.id);
      return { id: page.id, kind: 'Note', text: `${page.title}: ${text}` };
    },
    addToPage: async (text) => {
      const { screen, activeNotebookPage: page } = getGlanceHubSurface();
      if (screen !== 'notebook' || !page) return null;
      const undo = await appendToPage(scope, page.id, text);
      if (undo === null) return null;
      showUndoToast('Added to the open page', REASON, undo);
      return { id: crypto.randomUUID(), kind: 'Added to page', text };
    },
  };
};
