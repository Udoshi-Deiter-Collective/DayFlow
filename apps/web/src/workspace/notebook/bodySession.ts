/**
 * One open page body: loads it, saves what is typed, and takes in edits made in other tabs.
 *
 * Text that is not saved yet is never dropped. A failed save keeps its bytes and its operation id
 * and is sent again, and a session whose page was closed stays alive until its text is stored.
 */

import * as Y from 'yjs';
import type { ContentClient } from '../../content-host/content-client';
import type { PageBodyUpdate, PageSaved } from '../../content-host/content-protocol';
import { PAGE_FORMAT } from '../../content-host/page-types';

export type SaveState = 'loading' | 'load-failed' | 'saved' | 'saving' | 'failed' | 'unavailable';
export interface BodyState {
  readonly save: SaveState;
  /** The page holds content this version of DayFlow would delete if it edited the page. */
  readonly readOnly: boolean;
}

export interface BodySession {
  /** Replaced by a copy when the page turns out to be from a newer version; see `showCopy`. */
  readonly doc: Y.Doc;
  getState(): BodyState;
  subscribe(fn: () => void): () => void;
  /** Whether `doc` holds the stored page yet. */
  isLoaded(): boolean;
  hasUnsaved(): boolean;
  /** Save now, or try again after a failure. */
  flush(): Promise<void>;
  /** Stop listening. Call only once nothing is unsaved. */
  dispose(): void;
}

const IDLE_MS = 600;
const MAX_WAIT_MS = 5_000;
const RETRY_MS = 15_000;
/** Marks changes that came from the database, so they are not sent back to it. */
const REMOTE = Symbol('remote');

export const createBodySession = (
  client: ContentClient,
  scope: string,
  id: string,
): BodySession => {
  let doc = new Y.Doc();
  const listeners = new Set<() => void>();
  let state: BodyState = { save: 'loading', readOnly: false };
  let loaded = false;
  let disposed = false;
  let queued: Uint8Array[] = [];
  let queuedSince = 0;
  /** The batch being saved. It keeps its operation id until it is confirmed. */
  let batch: { readonly opId: string; readonly update: Uint8Array } | null = null;
  let sending: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const set = (next: Partial<BodyState>): void => {
    const merged = { ...state, ...next };
    if (merged.save === state.save && merged.readOnly === state.readOnly) return;
    state = merged;
    for (const fn of [...listeners]) fn();
  };
  const hasUnsaved = (): boolean => batch !== null || queued.length > 0;
  const down = (): boolean => client.status() === 'unavailable';

  const later = (ms: number): void => {
    if (timer !== null) clearTimeout(timer);
    timer = disposed ? null : setTimeout(() => void flush(), ms);
  };

  const pull = async (): Promise<void> => {
    const since = loaded ? Y.encodeStateVector(doc) : null;
    const { update, formatVersion } = await client.request<PageBodyUpdate>('page-read', {
      scope,
      id,
      since,
    });
    if (disposed) return;
    if (formatVersion > PAGE_FORMAT && !state.readOnly) {
      await showCopy(since === null ? update : null);
      return;
    }
    Y.applyUpdate(doc, update, REMOTE);
  };

  /**
   * An editor deletes content it does not know from its document, even when it is read-only. So a
   * page from a newer version is shown from a copy whose changes go nowhere.
   */
  const showCopy = async (known: Uint8Array | null): Promise<void> => {
    const update =
      known ??
      (await client.request<PageBodyUpdate>('page-read', { scope, id, since: null })).update;
    if (disposed) return;
    const copy = new Y.Doc();
    for (const u of [update, ...(batch === null ? [] : [batch.update]), ...queued]) {
      Y.applyUpdate(copy, u, REMOTE);
    }
    doc.off('update', onUpdate);
    doc = copy;
    set({ readOnly: true });
  };

  const load = async (): Promise<void> => {
    set({ save: 'loading' });
    try {
      await pull();
      loaded = true;
      set({ save: 'saved' });
    } catch {
      set({ save: down() ? 'unavailable' : 'load-failed' });
    }
  };

  const send = async (): Promise<void> => {
    while (hasUnsaved()) {
      if (batch === null) {
        batch = { opId: crypto.randomUUID(), update: Y.mergeUpdates(queued) };
        queued = [];
      }
      set({ save: 'saving' });
      try {
        await client.request<PageSaved>('page-update', {
          ...batch,
          scope,
          id,
          formatVersion: PAGE_FORMAT,
        });
      } catch {
        set({ save: down() ? 'unavailable' : 'failed' });
        later(RETRY_MS);
        return;
      }
      batch = null;
    }
    set({ save: 'saved' });
  };

  const flush = (): Promise<void> => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!loaded) return load();
    sending ??= send().finally(() => {
      sending = null;
    });
    return sending;
  };

  function onUpdate(update: Uint8Array, origin: unknown): void {
    if (origin === REMOTE) return;
    const now = Date.now();
    if (queued.length === 0) queuedSince = now;
    queued = [...queued, update];
    // The current save picks these up when it finishes.
    if (sending !== null) return;
    if (state.save === 'saved') set({ save: 'saving' });
    later(Math.max(0, Math.min(IDLE_MS, queuedSince + MAX_WAIT_MS - now)));
  }
  doc.on('update', onUpdate);

  const stop = client.subscribe((change) => {
    if (change === 'status') {
      if (client.status() === 'ready') void flush();
      else if (down()) set({ save: 'unavailable' });
    } else if (loaded && change.topic === 'body' && change.scope === scope && change.id === id) {
      pull().catch(() => {
        // The next change or save brings this tab up to date.
      });
    }
  });
  void load();

  return {
    get doc() {
      return doc;
    },
    getState: () => state,
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    isLoaded: () => loaded,
    hasUnsaved,
    flush,
    dispose: () => {
      disposed = true;
      if (timer !== null) clearTimeout(timer);
      stop();
      listeners.clear();
      doc.destroy();
    },
  };
};

export interface BodySessions {
  /** The session for a page, shared by everything that shows it. Pair with `release`. */
  acquire(scope: string, id: string): BodySession;
  /** Save, then close. The session stays open for as long as its text cannot be stored. */
  release(scope: string, id: string): void;
  hasUnsaved(): boolean;
  /** Resolves once every open page was saved or failed to; ask `hasUnsaved` which. */
  flushAll(): Promise<void>;
}

/** `onState` runs whenever a session starts or finishes having unsaved text. */
export const createBodySessions = (
  client: () => ContentClient,
  onState: () => void = () => {},
): BodySessions => {
  const open = new Map<string, { readonly session: BodySession; users: number }>();
  const keyOf = (scope: string, id: string): string => `${scope}\n${id}`;

  const closeWhenSaved = (key: string): void => {
    const entry = open.get(key);
    if (entry === undefined || entry.users > 0) return;
    const { session } = entry;
    if (!session.hasUnsaved()) {
      open.delete(key);
      session.dispose();
      return;
    }
    const off = session.subscribe(() => {
      if (session.getState().save !== 'saved') return;
      off();
      closeWhenSaved(key);
    });
    void session.flush();
  };

  return {
    acquire: (scope, id) => {
      const key = keyOf(scope, id);
      const existing = open.get(key);
      if (existing !== undefined) {
        existing.users += 1;
        return existing.session;
      }
      const session = createBodySession(client(), scope, id);
      session.subscribe(onState);
      open.set(key, { session, users: 1 });
      return session;
    },
    release: (scope, id) => {
      const key = keyOf(scope, id);
      const entry = open.get(key);
      if (entry === undefined) return;
      entry.users -= 1;
      closeWhenSaved(key);
    },
    hasUnsaved: () => [...open.values()].some(({ session }) => session.hasUnsaved()),
    flushAll: async () => {
      const unsaved = [...open.values()].filter(({ session }) => session.hasUnsaved());
      await Promise.all(unsaved.map(({ session }) => session.flush()));
    },
  };
};
