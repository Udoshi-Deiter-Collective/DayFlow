import type { Conversation, TimelineItem } from '../contract.js';

/** Which chats wait for me, and in which order they stand (D-01). */

const NOT_COUNTED: ReadonlySet<TimelineItem['body']['kind']> = new Set([
  ...(['joined', 'left', 'renamed', 'deleted', 'unprotected', 'missed_call'] as const),
]);

export interface WaitingOptions {
  readonly kind: Conversation['kind'];
  readonly items: readonly TimelineItem[];
  readonly me: string;
  /** Where "Nothing to answer" was pressed: the newest message at that time. */
  readonly answeredId: string | null;
}

/** Since when a chat waits for me, or null. */
export function waitingSince({ kind, items, me, answeredId }: WaitingOptions): number | null {
  const answered = answeredId === null ? -1 : items.findIndex((i) => i.eventId === answeredId);
  const counted = items.map((item, index) => ({ item, index }));
  const messages = counted.filter(({ item }) => !NOT_COUNTED.has(item.body.kind));
  const mine = messages.filter(({ item }) => item.isMine).at(-1)?.index ?? -1;
  const first = messages.find(
    ({ item, index }) =>
      !item.isMine &&
      index > Math.max(mine, answered) &&
      (kind === 'direct' || item.replyTo?.senderId === me),
  );
  return first?.item.sentAt ?? null;
}

export const isWaitingForMe = (options: WaitingOptions): boolean => waitingSince(options) !== null;

export interface OrderedChat {
  readonly conversation: Conversation;
  readonly waitingSince: number | null;
}

/** Waiting ones first, the longest wait on top; then the others, newest on top; then invitations. */
export function orderChats(chats: readonly OrderedChat[]): readonly Conversation[] {
  const rankOf = ({ conversation, waitingSince: since }: OrderedChat): number => {
    if (conversation.isInvitation) return 2;
    return since === null ? 1 : 0;
  };
  return [...chats]
    .sort((a, b) => {
      const rank = rankOf(a) - rankOf(b);
      if (rank !== 0) return rank;
      const time =
        a.waitingSince !== null && b.waitingSince !== null
          ? a.waitingSince - b.waitingSince
          : (b.conversation.last?.at ?? Number.POSITIVE_INFINITY) -
            (a.conversation.last?.at ?? Number.POSITIVE_INFINITY);
      // A new chat without a message stands on top of the others. The ID only keeps the order still.
      return time || (a.conversation.roomId < b.conversation.roomId ? -1 : 1);
    })
    .map(({ conversation }) => conversation);
}
