import type { Conversation } from '@dayflow/messenger';
import type { NamedChat } from '../MessageDialog';

/** Before a block or a removal: what one shares with this person, from this device's own list (D-08). */

export interface SharedChat extends NamedChat {
  /** Only these two are in it, so it ends with the contact, also if it began as a group. */
  readonly isOnlyUs: boolean;
}

/** Only chats that both have joined. `titleOf` names a group, or for a chat of two the person. */
export const sharedChats = (
  conversations: readonly Conversation[],
  userId: string,
  titleOf: (chat: Conversation) => string,
): readonly SharedChat[] =>
  conversations
    .filter((c) => !c.isInvitation && c.joinedIds.includes(userId))
    .map((c) => ({
      roomId: c.roomId,
      name: titleOf(c),
      people: c.kind === 'direct' ? null : c.memberIds.length,
      isOnlyUs: c.joinedIds.length <= 2,
    }));

/** The number is that of the list, so that the button promises nothing else. */
export function blockLabel(chats: readonly SharedChat[] | null): string {
  const count = chats?.length ?? 0;
  if (count === 0) return 'Block';
  return count === 1 ? 'Block and leave 1 chat' : `Block and leave ${count} chats`;
}
