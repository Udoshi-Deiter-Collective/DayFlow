/**
 * Lazy-loaded Hub Notebook writer for Glance.
 * Kept separate from GlanceDrawer so Yjs stays out of Glance's initial bundle.
 */

import * as Y from 'yjs';
import { contentClient } from '../../content-host/content-client';
import { BODY_FIELD } from '../../content-host/page-body';
import { PAGE_TITLE_MAX, type PageRecord } from '../../content-host/page-types';
import { newPage } from '../notebook/notebookModel';
import { createPagesStore } from '../notebook/pagesStore';
import { showToast } from '../ui/Toast';

export interface CreateGlanceNotebookPageInput {
  readonly scope: string;
  readonly title: string;
  readonly body?: string;
  readonly tags?: readonly string[];
  /** Take the text as it is, instead of reading headings and labels out of it. */
  readonly plain?: boolean;
}

export interface CreatedGlanceNotebookPage {
  readonly id: string;
  readonly title: string;
  /** Takes the new page away again. */
  readonly undo: () => void;
}

const plainParagraphs = (text: string): readonly Y.XmlElement[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const paragraph = new Y.XmlElement('paragraph');
      paragraph.insert(0, [new Y.XmlText(line)]);
      return paragraph;
    });

const plainBody = (text: string): Uint8Array => {
  const doc = new Y.Doc();
  doc.getXmlFragment(BODY_FIELD).push([...plainParagraphs(text)]);
  return Y.encodeStateAsUpdate(doc);
};

function buildYjsBody(markdownText: string): Uint8Array {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment(BODY_FIELD);
  const rawLines = markdownText.replace(/\r\n/g, '\n').split('\n');
  const nodes: Y.XmlElement[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch?.[2]) {
      const p = new Y.XmlElement('paragraph');
      const t = new Y.XmlText();
      t.insert(0, headingMatch[2], { bold: {} });
      p.insert(0, [t]);
      nodes.push(p);
      continue;
    }

    const p = new Y.XmlElement('paragraph');
    if (trimmed.length > 0) {
      const text = new Y.XmlText();
      const boldSplit = /^([^:]{1,40}:)\s+(.+)$/.exec(trimmed);
      if (boldSplit?.[1] && boldSplit[2] && !trimmed.startsWith('- ')) {
        text.insert(0, `${boldSplit[1]} `, { bold: {} });
        text.insert(boldSplit[1].length + 1, boldSplit[2]);
      } else {
        text.insert(0, trimmed);
      }
      p.insert(0, [text]);
    }
    nodes.push(p);
  }

  if (nodes.length === 0) {
    nodes.push(new Y.XmlElement('paragraph'));
  }

  fragment.push(nodes);
  return Y.encodeStateAsUpdate(doc);
}

/**
 * Creates a real local-first Hub Notebook page in the active account's content store.
 */
export async function createGlanceNotebookPage(
  input: CreateGlanceNotebookPageInput,
): Promise<CreatedGlanceNotebookPage> {
  const client = contentClient();
  const store = createPagesStore(client, input.scope);
  const existing = await client.request<readonly PageRecord[]>('pages-list', {
    scope: input.scope,
  });

  const cleanTitle = (input.title.trim() || 'Glance Note').slice(0, PAGE_TITLE_MAX);
  const id = crypto.randomUUID();
  const page = newPage(
    {
      title: cleanTitle,
      ...(input.tags && input.tags.length > 0 ? { tags: [...input.tags].slice(0, 6) } : {}),
    },
    existing,
    id,
    Date.now(),
  );

  const build = input.plain ? plainBody : buildYjsBody;
  const bodyBytes = input.body?.trim() ? build(input.body) : undefined;
  const made = await store.run({ op: 'create', page }, crypto.randomUUID(), bodyBytes);
  const undo = (): void => {
    store.run({ op: 'restore', ...made }).catch(() => showToast('The note was not removed.'));
  };
  return { id: page.id, title: cleanTitle, undo };
}

/** A little longer than an Undo stays on screen. */
const UNDO_MS = 35_000;

/** Adds paragraphs to the end of a document. The result takes out exactly those again. */
export const appendParagraphs = (doc: Y.Doc, text: string): (() => void) => {
  const fragment = doc.getXmlFragment(BODY_FIELD);
  const origin = Symbol('dictation');
  const history = new Y.UndoManager(fragment, { trackedOrigins: new Set([origin]) });
  doc.transact(() => {
    const last = fragment.length === 0 ? null : fragment.get(fragment.length - 1);
    // An empty last line stays last, where the cursor may be.
    const empty = last instanceof Y.XmlElement && last.toString() === '<paragraph></paragraph>';
    fragment.insert(fragment.length - (empty ? 1 : 0), [...plainParagraphs(text)]);
  }, origin);
  return () => {
    history.undo();
  };
};

/**
 * Adds text to the end of a page, through the same open document the editor uses. Null when the page
 * cannot be edited here. Unsaved text is kept and sent again by the page itself.
 */
export const appendToPage = async (
  scope: string,
  id: string,
  text: string,
): Promise<(() => void) | null> => {
  const { pageSessions } = await import('../notebook/pageSessions');
  const session = pageSessions.acquire(scope, id);
  const release = (): void => pageSessions.release(scope, id);
  if (!session.isLoaded()) {
    await new Promise<void>((resolve) => {
      const off = session.subscribe(() => {
        if (session.getState().save === 'loading') return;
        off();
        resolve();
      });
    });
  }
  if (!session.isLoaded() || session.getState().readOnly) {
    release();
    return null;
  }
  const undo = appendParagraphs(session.doc, text);
  await session.flush();
  const closing = setTimeout(release, UNDO_MS);
  if (session.getState().save !== 'saved') {
    showToast('The text is on the page but not saved yet. DayFlow keeps trying.');
  }
  return () => {
    undo();
    clearTimeout(closing);
    release();
  };
};
