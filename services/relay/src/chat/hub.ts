/**
 * Who is connected, and what they are told. Presence is an open stream, so it needs no store and is
 * never stale. Held in memory: right for one relay.
 */

export interface Sink {
  write(chunk: string): unknown;
  end(): unknown;
}

/** A reload or a renewed stream is not "offline". */
const OFFLINE_AFTER_MS = 4000;

export function createHub() {
  const streams = new Map<string, Set<Sink>>();
  const leaving = new Map<string, NodeJS.Timeout>();

  const frame = (event: object): string => `data: ${JSON.stringify(event)}\n\n`;
  const send = (accountIds: Iterable<string>, event: object): void => {
    const text = frame(event);
    for (const id of accountIds) for (const sink of streams.get(id) ?? []) sink.write(text);
  };
  const everyone = (event: object): void => send(streams.keys(), event);

  return {
    send,
    everyone,
    isOnline: (accountId: string): boolean => streams.has(accountId),

    /** Returns what to call when the stream closes. */
    add(accountId: string, sink: Sink): () => void {
      clearTimeout(leaving.get(accountId));
      leaving.delete(accountId);
      let mine = streams.get(accountId);
      if (!mine) {
        mine = new Set();
        streams.set(accountId, mine);
        everyone({ type: 'presence', id: accountId, online: true });
      }
      mine.add(sink);
      return () => {
        const now = streams.get(accountId);
        if (!now?.delete(sink) || now.size > 0) return;
        const timer = setTimeout(() => {
          if (streams.get(accountId)?.size !== 0) return;
          streams.delete(accountId);
          leaving.delete(accountId);
          everyone({ type: 'presence', id: accountId, online: false });
        }, OFFLINE_AFTER_MS);
        timer.unref();
        leaving.set(accountId, timer);
      };
    },

    close(): void {
      for (const timer of leaving.values()) clearTimeout(timer);
      for (const mine of streams.values()) for (const sink of mine) sink.end();
      streams.clear();
    },
  };
}

export type Hub = ReturnType<typeof createHub>;
