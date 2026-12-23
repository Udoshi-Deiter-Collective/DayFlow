import { getSchema, Node } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import StarterKit from '@tiptap/starter-kit';
import { prosemirrorJSONToYDoc, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { BODY_FIELD, bodyLinks, bodyText, bodyToJson } from './page-body';

const atom = (name: string, attr: string, inline: boolean) =>
  Node.create({
    name,
    group: inline ? 'inline' : 'block',
    inline,
    atom: true,
    addAttributes: () => ({ [attr]: { default: null } }),
  });
const schema = getSchema([
  StarterKit,
  TableKit,
  TaskList,
  TaskItem.configure({ nested: true }),
  atom('pageLink', 'pageId', true),
  atom('taskRef', 'taskId', false),
]);
const text = (t: string, ...marks: object[]) =>
  marks.length === 0 ? { type: 'text', text: t } : { type: 'text', text: t, marks };
const p = (...content: object[]) => ({ type: 'paragraph', content });
const cell = (t: string) => ({ type: 'tableCell', content: [p(text(t))] });

const BODY = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [text('Plan')] },
    p(
      text('Hello '),
      text('bold', { type: 'bold' }),
      text('both', { type: 'bold' }, { type: 'italic' }),
      text(' site', { type: 'link', attrs: { href: 'https://example.org' } }),
      { type: 'hardBreak' },
      { type: 'pageLink', attrs: { pageId: 'p-2' } },
      { type: 'pageLink', attrs: { pageId: 'p-2' } },
    ),
    {
      type: 'taskList',
      content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(text('done'))] }],
    },
    { type: 'table', content: [{ type: 'tableRow', content: [cell('left'), cell('right')] }] },
    { type: 'codeBlock', attrs: { language: 'js' }, content: [text('const a = 1;')] },
    { type: 'taskRef', attrs: { taskId: 't-1' } },
  ],
};

describe('page body', () => {
  const doc = prosemirrorJSONToYDoc(schema, BODY, BODY_FIELD);

  it('reads the same JSON as the editor library', () => {
    expect(bodyToJson(doc)).toEqual(yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(BODY_FIELD)));
  });

  it('keeps neighbouring blocks and cells apart in search text', () => {
    const found = bodyText(bodyToJson(doc));
    expect(found).toContain('Hello boldboth site');
    expect(found).toMatch(/left\s+right/);
    expect(found).toMatch(/Plan\s+Hello/);
  });

  it('lists each linked page and task once', () => {
    expect(bodyLinks(bodyToJson(doc))).toEqual([
      { kind: 'page', id: 'p-2' },
      { kind: 'task', id: 't-1' },
    ]);
  });

  it('reads an empty document', () => {
    expect(bodyToJson(new Y.Doc())).toEqual({ type: 'doc', content: [] });
  });
});
