/** The Notebook's side of what an open page can do: open and create pages, and create tasks. */

import { contentClient } from '../../content-host/content-client';
import { PAGE_TITLE_MAX } from '../../content-host/page-types';
import { newTask } from '../tasks/taskModel';
import type { TasksStore } from '../tasks/tasksStore';
import { showToast } from '../ui/Toast';
import { addFile } from './addFile';
import type { NotebookContext } from './editor/notebookContext';
import { loadQuickAdd } from './editor/quickAddLoader';
import { newPage } from './notebookModel';
import type { PagesStore } from './pagesStore';

/** `NotebookContext` for any page; the open page adds itself. */
export interface PageHost extends Omit<NotebookContext, 'pageId' | 'createPage'> {
  readonly createPage: (title: string, parentId: string) => Promise<string | null>;
}

export interface PageHostDeps {
  readonly scope: string;
  readonly pages: PagesStore;
  readonly tasks: TasksStore;
  readonly openPage: (id: string) => void;
}

interface Attempt {
  readonly id: string;
  readonly save: () => Promise<unknown>;
}

const NOT_ADDED = 'That was not added. Your text is still on the page, so you can try again.';

export const createPageHost = ({ scope, pages, tasks, openPage }: PageHostDeps): PageHost => {
  /** Saves that were not confirmed. Trying the same words again resends them, never a second copy. */
  const attempts = new Map<string, Attempt>();

  const createOnce = async (
    key: string,
    prepare: () => Promise<Attempt> | Attempt,
  ): Promise<string | null> => {
    try {
      const attempt = attempts.get(key) ?? (await prepare());
      attempts.set(key, attempt);
      await attempt.save();
      attempts.delete(key);
      return attempt.id;
    } catch {
      showToast(NOT_ADDED);
      return null;
    }
  };

  return {
    scope,
    pages: () => pages.getSnapshot().pages,
    tasks: () => tasks.getSnapshot().tasks,
    openPage,
    addFile: (file) => addFile(contentClient(), scope, file),
    createPage: (title, parentId) =>
      createOnce(`page\n${parentId}\n${title}`, () => {
        const fields = { title: title.slice(0, PAGE_TITLE_MAX), parentId };
        const known = pages.getSnapshot().pages;
        const page = newPage(fields, known, crypto.randomUUID(), Date.now());
        const opId = crypto.randomUUID();
        return { id: page.id, save: () => pages.run({ op: 'create', page }, opId) };
      }),
    createTask: (text) =>
      createOnce(`task\n${text}`, async () => {
        const parse = await loadQuickAdd();
        const now = new Date();
        const known = tasks.getSnapshot().tasks;
        const task = newTask(parse(text, now), known, crypto.randomUUID(), now.getTime());
        const opId = crypto.randomUUID();
        return { id: task.id, save: () => tasks.run({ op: 'create', task }, opId) };
      }),
  };
};
