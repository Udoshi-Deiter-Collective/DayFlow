/**
 * A list from the content database as React state. Reads follow the database: after any write, in
 * this tab or another, the client announces what changed and the list is read again.
 */

import type { ContentClient, ContentTopic } from '../../content-host/content-client';

export interface ContentListSnapshot {
  readonly status: 'loading' | 'ready' | 'unavailable';
}

export interface ContentList<S> {
  getSnapshot(): S;
  subscribe(fn: () => void): () => void;
}

export interface ContentListOptions<S> {
  readonly client: ContentClient;
  readonly scope: string;
  readonly topic: ContentTopic;
  readonly initial: S;
  readonly read: () => Promise<S>;
}

export const createContentList = <S extends ContentListSnapshot>({
  client,
  scope,
  topic,
  initial,
  read: load,
}: ContentListOptions<S>): ContentList<S> => {
  const listeners = new Set<() => void>();
  let snapshot = initial;
  let stop: (() => void) | null = null;
  let reading = false;
  let again = false;

  const set = (next: S): void => {
    snapshot = next;
    for (const fn of [...listeners]) fn();
  };

  const read = async (): Promise<void> => {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    try {
      do {
        again = false;
        set(await load());
      } while (again);
    } catch {
      // Keep what is on screen. A dead database reports itself through the status below, and any
      // other failure is retried by the next change.
      if (client.status() === 'unavailable') set({ ...snapshot, status: 'unavailable' });
    } finally {
      reading = false;
    }
    // A change arrived while the failed read was in flight: that newer request still stands.
    if (again) void read();
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (fn) => {
      listeners.add(fn);
      if (stop === null) {
        stop = client.subscribe((change) => {
          if (change !== 'status') {
            if (change.scope === scope && change.topic === topic) void read();
          } else if (client.status() === 'unavailable') set({ ...snapshot, status: 'unavailable' });
          else if (client.status() === 'ready') void read();
        });
        void read();
      }
      return () => {
        listeners.delete(fn);
        if (listeners.size > 0) return;
        stop?.();
        stop = null;
      };
    },
  };
};
