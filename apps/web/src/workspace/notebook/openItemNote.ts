/** Start, reopen or restore the note about a calendar event or email. Loaded on first use. */

import { type ContentClient, contentClient } from '../../content-host/content-client';
import { PAGE_TITLE_MAX, type PageRecord } from '../../content-host/page-types';
import { showToast } from '../ui/Toast';
import { type NoteSource, noteBody, noteId, noteStart } from './itemNote';
import { newPage } from './notebookModel';
import { createPageActions } from './pageActions';
import { focusPage } from './pageFocus';
import { createPagesStore } from './pagesStore';

export interface OpenNoteDeps {
  readonly client: ContentClient;
  readonly open: (pageId: string) => void;
}

export const openItemNote = async (
  scope: string,
  source: NoteSource,
  { client, open }: OpenNoteDeps = { client: contentClient(), open: focusPage },
): Promise<void> => {
  const store = createPagesStore(client, scope);
  try {
    const start = noteStart(source);
    const id = await noteId(start.key);
    const read = (): Promise<readonly PageRecord[]> =>
      client.request<readonly PageRecord[]>('pages-list', { scope });
    const pages = await read();
    const existing = pages.find((p) => p.id === id);
    if (existing === undefined) {
      const title = start.title.trim().slice(0, PAGE_TITLE_MAX);
      const page = newPage({ title }, pages, id, Date.now());
      try {
        await store.run({ op: 'create', page }, crypto.randomUUID(), noteBody(start));
      } catch (err) {
        // A second click or another tab may have made it first.
        if (!(await read()).some((p) => p.id === id)) throw err;
      }
    } else if (existing.deletedAt !== null) {
      if (!(await createPageActions(store).untrash(existing))) return;
    }
    open(id);
  } catch {
    showToast('The note was not opened. Try again.');
  }
};
