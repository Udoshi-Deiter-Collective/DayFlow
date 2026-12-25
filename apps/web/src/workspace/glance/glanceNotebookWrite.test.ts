import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { BODY_FIELD, bodyText, bodyToJson } from '../../content-host/page-body';

vi.mock('../../content-host/content-client', () => ({ contentClient: vi.fn() }));

import { appendParagraphs } from './glanceNotebookWrite';

const page = (...lines: string[]): Y.Doc => {
  const doc = new Y.Doc();
  const paragraphs = lines.map((line) => {
    const p = new Y.XmlElement('paragraph');
    if (line !== '') p.insert(0, [new Y.XmlText(line)]);
    return p;
  });
  doc.getXmlFragment(BODY_FIELD).push(paragraphs);
  return doc;
};
const read = (doc: Y.Doc): string => bodyText(bodyToJson(doc));

describe('appendParagraphs', () => {
  it('adds the words as they are, after what is there', () => {
    const doc = page('First');
    appendParagraphs(doc, 'To buy: # milk\n\nand bread');
    expect(read(doc)).toBe('First\nTo buy: # milk\nand bread');
  });

  it('keeps an empty last line last', () => {
    const doc = page('First', '');
    appendParagraphs(doc, 'Second');
    expect(read(doc)).toBe('First\nSecond\n');
  });

  it('takes out only its own words, even after more was typed', () => {
    const doc = page('First');
    const undo = appendParagraphs(doc, 'Second');
    const p = new Y.XmlElement('paragraph');
    p.insert(0, [new Y.XmlText('Typed later')]);
    doc.getXmlFragment(BODY_FIELD).push([p]);
    undo();
    expect(read(doc)).toBe('First\nTyped later');
  });
});
