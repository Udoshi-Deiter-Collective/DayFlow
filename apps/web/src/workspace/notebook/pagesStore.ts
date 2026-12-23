/** The pages of one scope as React state, trash included. Bodies are loaded one at a time. */

import { useSyncExternalStore } from 'react';
import { type ContentClient, contentClient } from '../../content-host/content-client';
import type { PageCommand, PageMutationResult, PageRecord } from '../../content-host/page-types';
import { type ContentList, createContentList } from '../state/contentList';

export interface PagesSnapshot {
  readonly status: 'loading' | 'ready' | 'unavailable';
  readonly pages: readonly PageRecord[];
}

export interface PagesStore extends ContentList<PagesSnapshot> {
  readonly scope: string;
  /** `body` is the first text of a page being created. Rejects when the write was not confirmed. Retry with the same `opId`: it applies once at most. */
  run(command: PageCommand, opId?: string, body?: Uint8Array): Promise<PageMutationResult>;
}

const LOADING: PagesSnapshot = { status: 'loading', pages: [] };

export const createPagesStore = (client: ContentClient, scope: string): PagesStore => ({
  scope,
  ...createContentList<PagesSnapshot>({
    client,
    scope,
    topic: 'pages',
    initial: LOADING,
    read: async () => ({
      status: 'ready',
      pages: await client.request<readonly PageRecord[]>('pages-list', { scope }),
    }),
  }),
  run: (command, opId = crypto.randomUUID(), body) =>
    client.request<PageMutationResult>('page-mutate', {
      opId,
      scope,
      command,
      ...(body === undefined ? {} : { body }),
    }),
});

const stores = new Map<string, PagesStore>();

export const pagesStoreFor = (scope: string): PagesStore => {
  const existing = stores.get(scope);
  if (existing !== undefined) return existing;
  const store = createPagesStore(contentClient(), scope);
  stores.set(scope, store);
  return store;
};

export const usePages = (scope: string): PagesSnapshot => {
  const store = pagesStoreFor(scope);
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
};
