/** This tab's open pages, and what protects unsaved text when the tab is hidden or closed. */

import { useEffect, useState, useSyncExternalStore } from 'react';
import { contentClient } from '../../content-host/content-client';
import { saveBeforeReload } from '../../version/unsaved';
import { setOpenTextFlush } from '../state/openText';
import {
  type BodySession,
  type BodySessions,
  type BodyState,
  createBodySessions,
} from './bodySession';

const warn = (event: BeforeUnloadEvent): void => event.preventDefault();

/** Registered only while text is unsaved: a standing listener would block back/forward caching. */
const updateWarning = (): void => {
  if (pageSessions.hasUnsaved()) window.addEventListener('beforeunload', warn);
  else window.removeEventListener('beforeunload', warn);
};

export const pageSessions: BodySessions = createBodySessions(contentClient, updateWarning);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') void pageSessions.flushAll();
});

setOpenTextFlush(async () => {
  await pageSessions.flushAll();
  if (pageSessions.hasUnsaved()) throw new Error('some page text is not saved');
});

saveBeforeReload(async () => {
  await pageSessions.flushAll();
  return !pageSessions.hasUnsaved();
});

export const useBodySession = (scope: string, id: string): BodySession | null => {
  const [session, setSession] = useState<BodySession | null>(null);
  useEffect(() => {
    setSession(pageSessions.acquire(scope, id));
    return () => {
      setSession(null);
      pageSessions.release(scope, id);
    };
  }, [scope, id]);
  return session;
};

export const useBodyState = (session: BodySession): BodyState =>
  useSyncExternalStore(session.subscribe, session.getState);
