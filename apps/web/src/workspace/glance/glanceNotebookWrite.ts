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

export interface CreateGlanceNotebookPageInput {
  readonly scope: string;
  readonly title: string;
  readonly body?: string;
  readonly tags?: readonly string[];
}

export interface CreatedGlanceNotebookPage {
  readonly id: string;
  readonly title: string;
}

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

  const bodyBytes = input.body?.trim() ? buildYjsBody(input.body) : undefined;
  await store.run({ op: 'create', page }, crypto.randomUUID(), bodyBytes);
  return { id: page.id, title: cleanTitle };
}
