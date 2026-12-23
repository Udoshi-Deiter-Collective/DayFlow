/** The pages that link to a page or task, kept current as pages are edited. */

import { useEffect, useState } from 'react';
import { contentClient } from '../../content-host/content-client';
import type { PageRecord } from '../../content-host/page-types';
import { livePages } from './notebookModel';
import { usePages } from './pagesStore';

export const useBacklinks = (
  scope: string,
  kind: 'page' | 'task',
  id: string,
): readonly PageRecord[] => {
  const { pages } = usePages(scope);
  const [ids, setIds] = useState<readonly string[]>([]);
  useEffect(() => {
    const client = contentClient();
    let live = true;
    let latest = 0;
    const read = (): void => {
      latest += 1;
      const mine = latest;
      client.request<readonly string[]>('page-backlinks', { scope, kind, id }).then(
        (found) => {
          if (live && mine === latest) setIds(found);
        },
        () => {
          // Keep what is shown; the next change reads again.
        },
      );
    };
    read();
    const stop = client.subscribe((change) => {
      if (change !== 'status' && change.scope === scope && change.topic !== 'tasks') read();
    });
    return () => {
      live = false;
      stop();
    };
  }, [scope, kind, id]);
  return livePages(pages).filter((p) => ids.includes(p.id));
};
