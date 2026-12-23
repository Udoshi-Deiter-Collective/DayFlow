/**
 * User actions on pages, with an Undo for anything that moves a page out of place and a Retry when a
 * write is not confirmed. A retry reuses the operation id, so it can never apply twice. Toast text
 * never includes a title, because a toast can outlast the Privacy Curtain being drawn.
 */

import type { PageCommand, PagePatch, PageRecord } from '../../content-host/page-types';
import { showToast, showUndoToast } from '../ui/Toast';
import type { PagesStore } from './pagesStore';

const RETRY_MS = 30_000;

interface Outcome {
  readonly text: string;
  readonly reason: string;
}

export interface PageActions {
  /** Resolves false when the page was not saved; the user has been told and offered a Retry. */
  create(page: PageRecord): Promise<boolean>;
  patch(id: string, patch: PagePatch): Promise<boolean>;
  move(id: string, patch: PagePatch): Promise<boolean>;
  trash(page: PageRecord): Promise<boolean>;
  untrash(page: PageRecord): Promise<boolean>;
}

export const createPageActions = (store: PagesStore): PageActions => {
  const perform = (command: PageCommand, outcome?: Outcome): Promise<boolean> => {
    const opId = crypto.randomUUID();
    const attempt = async (): Promise<boolean> => {
      try {
        const result = await store.run(command, opId);
        if (outcome !== undefined) {
          showUndoToast(outcome.text, outcome.reason, () => {
            void perform({ op: 'restore', ...result });
          });
        }
        return true;
      } catch {
        showToast('That change was not saved', {
          durationMs: RETRY_MS,
          action: { label: 'Retry', onClick: () => void attempt() },
        });
        return false;
      }
    };
    return attempt();
  };

  return {
    create: (page) => perform({ op: 'create', page }),
    patch: (id, patch) => perform({ op: 'patch', id, patch }),
    move: (id, patch) =>
      perform(
        { op: 'patch', id, patch },
        { text: 'Page moved', reason: 'Pages inside it moved too' },
      ),
    trash: (page) =>
      perform(
        { op: 'trash', id: page.id },
        { text: 'Page moved to trash', reason: 'Pages inside it went with it' },
      ),
    untrash: (page) =>
      perform(
        { op: 'untrash', id: page.id },
        { text: 'Page restored', reason: 'Pages trashed with it came back too' },
      ),
  };
};
