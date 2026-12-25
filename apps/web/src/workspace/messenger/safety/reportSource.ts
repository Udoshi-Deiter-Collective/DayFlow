import type { Conversation, TimelineItem } from '@dayflow/messenger';
import { reportable } from './report';

/** The chat whose messages a report offers, and the one that is ticked. */
export interface ReportSource {
  readonly roomId: string;
  readonly eventId: string | null;
}

/** For the menu of a message. One without a readable text can't be ticked. */
export const sourceFrom = (roomId: string, item: TimelineItem): ReportSource => ({
  roomId,
  eventId: reportable([item])[0]?.eventId ?? null,
});

/**
 * A chat with something of this person in it: `roomId` itself, then the chat of two, then any other.
 * Null: there is nothing to report.
 */
export function sourceFor(
  chats: readonly Conversation[],
  itemsIn: (roomId: string) => readonly TimelineItem[],
  userId: string,
  roomId: string | null,
): ReportSource | null {
  const rank = (c: Conversation): number => (c.roomId === roomId ? 0 : c.kind === 'direct' ? 1 : 2);
  const found = [...chats]
    .sort((a, b) => rank(a) - rank(b))
    .find((c) => reportable(itemsIn(c.roomId)).some(({ senderId }) => senderId === userId));
  return found === undefined ? null : { roomId: found.roomId, eventId: null };
}
