/** What the `/` and `[[` menus offer. */

import type { ChainedCommands, Editor, JSONContent, Range } from '@tiptap/core';
import { isOpen, taskDueLabel } from '../../tasks/taskModel';
import { livePages, pageLabel } from '../notebookModel';
import { chooseFiles } from './attachFiles';
import type { MenuItem } from './menuStore';
import type { NotebookContext } from './notebookContext';
import { loadQuickAdd, quickAddIfLoaded } from './quickAddLoader';
import { commandText, matchChoices } from './suggestionModel';

const MAX_ITEMS = 20;

const block = (
  id: string,
  label: string,
  keywords: string,
  run: (chain: ChainedCommands) => ChainedCommands,
): MenuItem => ({
  id,
  label,
  keywords,
  run: (editor, range) => {
    run(editor.chain().deleteRange(range)).run();
  },
});

const BLOCKS: readonly MenuItem[] = [
  block('text', 'Text', 'paragraph plain', (c) => c.setParagraph()),
  block('h1', 'Heading 1', 'title h1', (c) => c.setHeading({ level: 1 })),
  block('h2', 'Heading 2', 'subtitle h2', (c) => c.setHeading({ level: 2 })),
  block('h3', 'Heading 3', 'h3', (c) => c.setHeading({ level: 3 })),
  block('bullets', 'Bullet list', 'unordered', (c) => c.toggleBulletList()),
  block('numbers', 'Numbered list', 'ordered', (c) => c.toggleOrderedList()),
  block('checklist', 'Checklist', 'todo check box', (c) => c.toggleTaskList()),
  block('quote', 'Quote', 'blockquote', (c) => c.toggleBlockquote()),
  block('code', 'Code block', 'pre', (c) => c.toggleCodeBlock()),
  block('table', 'Table', 'grid rows columns', (c) =>
    c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
  ),
  block('divider', 'Divider', 'line rule', (c) => c.setHorizontalRule()),
];

/** Swap what was typed for a longer trigger, so its own menu opens. */
const retype =
  (text: string): MenuItem['run'] =>
  (editor, range) => {
    editor.chain().insertContentAt(range, text).run();
  };

/**
 * Put `content` where the command was typed. The save may take a moment, so the typed text stays
 * until then, and if it was edited meanwhile the content goes to the cursor instead.
 */
const replaceWhenSaved = async (
  editor: Editor,
  range: Range,
  saving: Promise<string | null>,
  content: (id: string) => JSONContent | JSONContent[],
): Promise<void> => {
  const read = (): string | null =>
    range.to <= editor.state.doc.content.size
      ? editor.state.doc.textBetween(range.from, range.to, '\n')
      : null;
  const typed = read();
  const id = await saving;
  if (id === null || editor.isDestroyed) return;
  const chain = editor.chain();
  (read() === typed ? chain.deleteRange(range) : chain).insertContent(content(id)).run();
};

const taskBlock = (taskId: string): JSONContent[] => [
  { type: 'taskRef', attrs: { taskId } },
  { type: 'paragraph' },
];
const pageLink = (pageId: string): JSONContent => ({ type: 'pageLink', attrs: { pageId } });

const NEW_TASK = 'task';
const LINK_TASK = 'link task';

const newTaskItems = (text: string, ctx: NotebookContext): readonly MenuItem[] => {
  if (text === '') {
    return [
      {
        id: 'new-task-help',
        label: 'Type the task',
        hint: 'Call the lab tomorrow 9am',
        run: () => {},
        keepOpen: true,
      },
    ];
  }
  const now = new Date();
  const parsed = quickAddIfLoaded()?.(text, now);
  const due = parsed === undefined ? '' : (taskDueLabel(parsed, now.getTime())?.text ?? 'No date');
  return [
    {
      id: 'new-task',
      label: `Add task: ${parsed?.title ?? text}`,
      hint: due,
      run: (editor, range) => void replaceWhenSaved(editor, range, ctx.createTask(text), taskBlock),
    },
  ];
};

const linkTaskItems = (query: string, ctx: NotebookContext): readonly MenuItem[] => {
  const open = ctx
    .tasks()
    .filter(isOpen)
    .map((task) => ({
      id: task.id,
      label: task.title,
      hint: taskDueLabel(task, Date.now())?.text ?? 'No date',
      run: (editor: Editor, range: Range): void => {
        editor.chain().deleteRange(range).insertContent(taskBlock(task.id)).run();
      },
    }));
  const found = matchChoices<MenuItem>(open, query).slice(0, MAX_ITEMS);
  return found.length > 0
    ? found
    : [{ id: 'no-task', label: 'No open task matches', run: () => {}, keepOpen: true }];
};

export const slashItems = (query: string, ctx: NotebookContext): readonly MenuItem[] => {
  loadQuickAdd().catch(() => {
    // Offline: the task is still offered, and adding it reports the failure.
  });
  const linking = commandText(query, LINK_TASK);
  if (linking !== null) return linkTaskItems(linking, ctx);
  const adding = commandText(query, NEW_TASK);
  if (adding !== null) return newTaskItems(adding, ctx);
  return matchChoices<MenuItem>(
    [
      {
        id: 'task',
        label: 'New task',
        hint: 'Also shows in Tasks',
        keywords: 'todo reminder',
        run: retype(`/${NEW_TASK} `),
        keepOpen: true,
      },
      {
        id: 'link-task',
        label: 'Link a task',
        keywords: 'existing',
        run: retype(`/${LINK_TASK} `),
        keepOpen: true,
      },
      { id: 'link-page', label: 'Link to page', keywords: 'wiki', run: retype('[[') },
      {
        id: 'file',
        label: 'Image or file',
        hint: 'Up to 10 MB',
        keywords: 'attach attachment picture photo upload pdf',
        run: (editor, range) => {
          editor.chain().deleteRange(range).run();
          chooseFiles(editor, ctx);
        },
      },
      ...BLOCKS,
    ],
    query,
  );
};

export const pageItems = (query: string, ctx: NotebookContext): readonly MenuItem[] => {
  const name = query.replace(/\]+$/, '').trim();
  const others = livePages(ctx.pages()).filter((p) => p.id !== ctx.pageId);
  const found = matchChoices<MenuItem>(
    others.map((page) => ({
      id: page.id,
      label: pageLabel(page),
      run: (editor, range) => {
        editor.chain().deleteRange(range).insertContent(pageLink(page.id)).run();
      },
    })),
    name,
  ).slice(0, MAX_ITEMS);
  const exact = others.some((p) => p.title.trim().toLowerCase() === name.toLowerCase());
  if (name === '' || exact) return found;
  return [
    ...found,
    {
      id: 'create-page',
      label: `Create page: ${name}`,
      hint: 'Inside this page',
      run: (editor, range) => void replaceWhenSaved(editor, range, ctx.createPage(name), pageLink),
    },
  ];
};
