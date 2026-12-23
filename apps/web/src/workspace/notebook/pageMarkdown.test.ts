import { describe, expect, it } from 'vitest';
import type { BodyNode } from '../../content-host/page-body';
import type { TaskRecord } from '../../content-host/task-types';
import { newTask } from '../tasks/taskModel';
import { newPage } from './notebookModel';
import { pageMarkdown } from './pageMarkdown';

const text = (value: string, mark?: string): BodyNode => ({
  type: 'text',
  text: value,
  ...(mark === undefined ? {} : { marks: [{ type: mark }] }),
});
const node = (type: string, content: readonly BodyNode[], attrs?: object): BodyNode => ({
  type,
  content,
  ...(attrs === undefined ? {} : { attrs: { ...attrs } }),
});
const para = (...content: readonly BodyNode[]): BodyNode => node('paragraph', content);
const page = newPage({ title: 'Care [ICU]' }, [], 'p1', 1);
const task = (id: string, doneAt: number | null): TaskRecord => ({
  ...newTask({ title: `Call ${id}` }, [], id, 1),
  doneAt,
});
const convert = (...content: readonly BodyNode[]): string =>
  pageMarkdown({
    title: 'Rounds',
    body: node('doc', content),
    pages: [page],
    tasks: [task('lab', null), task('ward', 5)],
  });

describe('page as Markdown', () => {
  it('writes page links as titles and tasks as checkboxes', () => {
    const out = convert(
      para(text('See '), { type: 'pageLink', attrs: { pageId: 'p1' } }, text(' first')),
      { type: 'taskRef', attrs: { taskId: 'lab' } },
      { type: 'taskRef', attrs: { taskId: 'ward' } },
      { type: 'taskRef', attrs: { taskId: 'gone' } },
    );
    expect(out).toContain('# Rounds\n\nSee Care \\[ICU\\] first\n');
    expect(out).toContain('- [ ] Call lab');
    expect(out).toContain('- [x] Call ward');
  });

  it('keeps formatting, lists and tables', () => {
    const item = (t: string, checked: boolean): BodyNode =>
      node('taskItem', [para(text(t))], { checked });
    const cell = (type: string, t: string): BodyNode => node(type, [para(text(t))]);
    const out = convert(
      node('heading', [text('Plan')], { level: 2 }),
      para(text('Now', 'bold')),
      node('taskList', [item('INR', true), item('CBC', false)]),
      node('table', [
        node('tableRow', [cell('tableHeader', 'Drug'), cell('tableHeader', 'Dose')]),
        node('tableRow', [cell('tableCell', 'Heparin'), cell('tableCell', '5000')]),
      ]),
    );
    expect(out).toContain('## Plan');
    expect(out).toContain('**Now**');
    expect(out).toContain('- [x] INR\n- [ ] CBC');
    expect(out).toMatch(/\| Drug\s+\| Dose\s+\|/);
    expect(out).toMatch(/\| Heparin\s+\| 5000\s+\|/);
  });

  it('drops blank lines instead of writing them out', () => {
    expect(convert(para(text('One')), para(), para(text('Two')), para())).toBe(
      '# Rounds\n\nOne\n\nTwo\n',
    );
  });

  it('links to the files that are exported with it', () => {
    const fileId = 'abcdef12-0000-4000-8000-000000000000';
    const out = convert(
      node('attachment', [], { fileId, name: 'my scan (1).png', alt: 'Left knee', width: 4 }),
      node('attachment', [], { fileId, name: 'labs.pdf', alt: '', width: null }),
    );
    expect(out).toContain('![Left knee](files/abcdef12-my%20scan%20%281%29.png)');
    expect(out).toContain('\n[labs.pdf](files/abcdef12-labs.pdf)');
  });

  it('names an empty page', () => {
    expect(pageMarkdown({ title: '', body: node('doc', []), pages: [], tasks: [] })).toBe(
      '# Untitled\n',
    );
  });
});
