/** A page as Markdown. Loaded only when the user exports, because the converter is large. */

import { type JSONContent, Node } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import type { BodyNode } from '../../content-host/page-body';
import type { PageRecord } from '../../content-host/page-types';
import type { TaskRecord } from '../../content-host/task-types';
import { pageLabel } from './notebookModel';

export interface MarkdownSource {
  readonly title: string;
  readonly body: BodyNode;
  readonly pages: readonly PageRecord[];
  readonly tasks: readonly TaskRecord[];
}

/** Titles are plain text; keep their punctuation from turning into formatting. */
const plain = (text: string): string =>
  text.replace(/\s+/g, ' ').replace(/[\\`*_[\]<>~|]/g, '\\$&');

/** Markdown has no blank paragraphs; the converter would write each one as `&nbsp;`. */
const isBlank = (node: BodyNode): boolean =>
  node.type === 'paragraph' && (node.content ?? []).length === 0;

export const pageMarkdown = ({ title, body, pages, tasks }: MarkdownSource): string => {
  const pageLink = Node.create({
    name: 'pageLink',
    group: 'inline',
    inline: true,
    atom: true,
    renderMarkdown: (node: JSONContent) => {
      const page = pages.find((p) => p.id === node.attrs?.['pageId']);
      return page === undefined ? 'Missing page' : plain(pageLabel(page));
    },
  });
  const taskRef = Node.create({
    name: 'taskRef',
    group: 'block',
    atom: true,
    renderMarkdown: (node: JSONContent) => {
      const task = tasks.find((t) => t.id === node.attrs?.['taskId']);
      if (task === undefined) return '';
      return `- [${task.doneAt === null ? ' ' : 'x'}] ${plain(task.title)}`;
    },
  });
  const markdown = new MarkdownManager({
    extensions: [
      StarterKit.configure({ undoRedo: false }),
      TableKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      pageLink,
      taskRef,
    ],
  });
  const content = (body.content ?? []).filter((node) => !isBlank(node));
  const text = markdown.serialize({ type: 'doc', content } as JSONContent).trim();
  return `# ${plain(pageLabel({ title }))}\n${text === '' ? '' : `\n${text}\n`}`;
};
