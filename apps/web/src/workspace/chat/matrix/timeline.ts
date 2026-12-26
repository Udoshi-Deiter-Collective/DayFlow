/**
 * Chat over Matrix has two histories in one room: words and reactions in Matrix; files, invite
 * cards, call notes and what was written before on the relay. This puts them into one.
 */

import type { Message } from '../api';
import { parseSealed, SEALED_KEY } from '../crypto/sealed';

/** What is used of a Matrix event. */
export interface MatrixEvent {
  readonly id: string;
  readonly type: string;
  readonly sender: string;
  readonly ts: number;
  readonly content: Readonly<Record<string, unknown>>;
  readonly isRedacted?: boolean;
  readonly isEncrypted?: boolean;
  /** Encrypted by a device of someone other than the named sender. */
  readonly isForeignSender?: boolean;
}

export const FOREIGN = 'This message is hidden: it was not encrypted by the person it names.';

export const NO_PREVIEW = 'my.dayflow.no_preview';

export type MessageRef =
  | { readonly source: 'relay'; readonly id: number }
  | { readonly source: 'matrix'; readonly eventId: string };

/** Room for this many messages within one millisecond, and years up to 2255. */
const PER_MS = 1000;

/**
 * Chat orders and marks messages by number. Both sources get numbers from their time, so that they
 * sort together, and a message keeps its number for as long as the page lives.
 */
export function createIds() {
  const refs = new Map<number, MessageRef>();
  const known = new Map<string, number>();

  const give = (key: string, at: number, seed: number, ref: MessageRef): number => {
    const old = known.get(key);
    if (old !== undefined) return old;
    let id = at * PER_MS + (seed % PER_MS);
    while (refs.has(id)) id += 1;
    known.set(key, id);
    refs.set(id, ref);
    return id;
  };

  return {
    relay: (id: number, at: number): number => give(`r${id}`, at, id, { source: 'relay', id }),
    matrix: (eventId: string, at: number): number => {
      const seed = [...eventId].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % PER_MS, 0);
      return give(`m${eventId}`, at, seed, { source: 'matrix', eventId });
    },
    find: (id: number): MessageRef | undefined => refs.get(id),
  };
}

export type Ids = ReturnType<typeof createIds>;

export interface Context {
  /** The chat room. */
  readonly roomId: string;
  /** Undefined for someone who is not in the chat: what they wrote is not shown. */
  readonly accountOf: (userId: string) => string | undefined;
  readonly ids: Ids;
}

export interface Annotation {
  readonly target: string;
  readonly key: string;
}

export function annotationOf(event: MatrixEvent): Annotation | null {
  if (event.type !== 'm.reaction' || event.isRedacted) return null;
  const relation = event.content['m.relates_to'] as
    | { event_id?: unknown; key?: unknown }
    | undefined;
  return typeof relation?.event_id === 'string' && typeof relation.key === 'string'
    ? { target: relation.event_id, key: relation.key }
    : null;
}

export function fromEvents(events: readonly MatrixEvent[], context: Context): Message[] {
  const reactions = new Map<string, Map<string, Set<string>>>();
  for (const event of events) {
    const annotation = annotationOf(event);
    const by = context.accountOf(event.sender);
    if (!annotation || by === undefined) continue;
    const onTarget = reactions.get(annotation.target) ?? new Map<string, Set<string>>();
    onTarget.set(annotation.key, (onTarget.get(annotation.key) ?? new Set()).add(by));
    reactions.set(annotation.target, onTarget);
  }

  return events.flatMap((event): Message[] => {
    const senderId = context.accountOf(event.sender);
    const { body } = event.content;
    if (event.type !== 'm.room.message' || event.isRedacted) return [];
    if (senderId === undefined || typeof body !== 'string') return [];
    const file = event.isForeignSender ? null : parseSealed(event.content[SEALED_KEY]);
    return [
      {
        id: context.ids.matrix(event.id, event.ts),
        roomId: context.roomId,
        senderId,
        kind: file ? 'file' : 'text',
        text: event.isForeignSender ? FOREIGN : file ? '' : body,
        noPreview: event.content[NO_PREVIEW] === true,
        reactions: [...(reactions.get(event.id) ?? [])]
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([emoji, by]) => ({ emoji, by: [...by].sort() })),
        file: file && {
          id: file.id,
          name: file.name,
          mime: file.mime,
          size: file.size,
          url: '',
          sealed: { key: file.key, chunk: file.chunk },
        },
        clientId: null,
        at: new Date(event.ts).toISOString(),
        ...(event.isEncrypted && { isEncrypted: true }),
      },
    ];
  });
}

/**
 * Messages of others after the last one that was read or that one wrote oneself. Counted here:
 * Matrix counts nothing that was written before the reader had joined the room.
 */
export function unreadAfter(
  events: readonly MatrixEvent[],
  me: string,
  readUpTo: string | null,
): number {
  let count = 0;
  for (const event of events) {
    const isMessage = event.type === 'm.room.message' && !event.isRedacted;
    // Joining is not reading: of one's own events only a message counts as that.
    if (event.id === readUpTo || (isMessage && event.sender === me)) count = 0;
    else if (isMessage) count += 1;
  }
  return count;
}

export interface Source {
  /** What is loaded, the newest end of the history without holes. */
  items(): readonly Message[];
  hasMore(): boolean;
  /** Loads further back. */
  more(): Promise<void>;
}

/**
 * The newest `size` messages before `before`, out of several histories. Each is loaded until it has
 * a full page of its own or ends, so none of them can leave a hole in the result.
 */
export async function newestPage(
  sources: readonly Source[],
  before: number | null,
  size: number,
): Promise<{ messages: Message[]; hasMore: boolean }> {
  const older = (source: Source): Message[] =>
    source.items().filter((m) => before === null || m.id < before);
  await Promise.all(
    sources.map(async (source) => {
      while (source.hasMore() && older(source).length < size) {
        const had = source.items().length;
        await source.more();
        if (source.items().length === had) return;
      }
    }),
  );
  const all = sources.flatMap(older).sort((a, b) => a.id - b.id);
  return {
    messages: all.slice(-size),
    hasMore: all.length > size || sources.some((s) => s.hasMore()),
  };
}
