import type { ChatStore } from '../chat/chat-store.js';
import type { PersonName, Readable, RelayPort } from '../contract.js';
import { createObservable } from '../observable.js';

const ASK_AGAIN_MS = 60_000;

/** The names of people in groups. They come from the relay, and the last ones stay on this device. */
export interface Names {
  readonly names: Readable<Readonly<Record<string, string>>>;
  remember(names: readonly PersonName[]): Promise<void>;
  /** Asks once for each change of who is in the group. */
  look(roomId: string, joinedIds: readonly string[]): void;
}

export interface NamesOptions {
  readonly chat: Pick<ChatStore, 'all' | 'put'>;
  readonly relay: Pick<RelayPort, 'groupNames'>;
  readonly stopped: AbortSignal;
}

export function createNames({ chat, relay, stopped }: NamesOptions): Names {
  const stored = [...chat.all('name')].filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  );
  const names = createObservable<Readonly<Record<string, string>>>(Object.fromEntries(stored));
  const asked = new Map<string, string>();

  const remember = async (found: readonly PersonName[]): Promise<void> => {
    const before = names.getSnapshot();
    const fresh = found.filter((p) => before[p.userId] !== p.displayName);
    if (fresh.length === 0) return;
    names.set({ ...before, ...Object.fromEntries(fresh.map((p) => [p.userId, p.displayName])) });
    await Promise.all(fresh.map((p) => chat.put('name', p.userId, p.displayName)));
  };
  const look = (roomId: string, joinedIds: readonly string[]): void => {
    const people = [...joinedIds].sort().join(' ');
    if (relay.groupNames === undefined || asked.get(roomId) === people || stopped.aborted) return;
    asked.set(roomId, people);
    void relay
      .groupNames(roomId)
      .catch(() => null)
      .then(async (found) => {
        if (found !== null) return remember(found);
        const timer = setTimeout(() => {
          if (asked.get(roomId) !== people) return;
          asked.delete(roomId);
          look(roomId, joinedIds);
        }, ASK_AGAIN_MS);
        stopped.addEventListener('abort', () => clearTimeout(timer), { once: true });
      })
      .catch(() => undefined);
  };
  return { names, remember, look };
}
