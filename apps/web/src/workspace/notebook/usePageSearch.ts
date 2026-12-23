import type { PageHit } from '@dayflow/store';
import { useEffect, useState } from 'react';
import { contentClient } from '../../content-host/content-client';

const PAUSE_MS = 150;

export interface PageSearch {
  /** The query these hits answer; null until the first reply. */
  readonly answered: string | null;
  readonly hits: readonly PageHit[];
  readonly failed: boolean;
}

const NONE: PageSearch = { answered: null, hits: [], failed: false };

/** Searches titles, tags and text shortly after typing stops, and again when a page changes. */
export const usePageSearch = (scope: string, query: string): PageSearch => {
  const [search, setSearch] = useState(NONE);
  useEffect(() => {
    if (query === '') {
      setSearch(NONE);
      return;
    }
    const client = contentClient();
    let latest = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = (): void => {
      latest += 1;
      const mine = latest;
      client.request<readonly PageHit[]>('pages-search', { scope, query }).then(
        (hits) => {
          if (mine === latest) setSearch({ answered: query, hits, failed: false });
        },
        () => {
          if (mine === latest) setSearch({ answered: query, hits: [], failed: true });
        },
      );
    };
    const soon = (): void => {
      clearTimeout(timer);
      timer = setTimeout(run, PAUSE_MS);
    };
    soon();
    const stop = client.subscribe((change) => {
      if (change !== 'status' && change.scope === scope && change.topic !== 'tasks') soon();
    });
    return () => {
      latest = -1;
      clearTimeout(timer);
      stop();
    };
  }, [scope, query]);
  return search;
};
