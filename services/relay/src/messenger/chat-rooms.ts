/**
 * A Matrix room that carries a chat is for the people of that chat. Any member of a group may invite
 * anyone as far as Matrix is concerned, so the policy asks chat.
 */

import type { OpenDirectory } from './open-directory.js';

/** Whether all of `localparts` may be in this Matrix room. */
export type RoomGate = (matrixRoomId: string, localparts: readonly string[]) => Promise<boolean>;

export function chatRoomGate(
  chat: { matrixRoomMembers(matrixRoomId: string): Promise<readonly string[] | null> },
  directory: Pick<OpenDirectory, 'members'>,
  /** False once chat is back on the relay: a tab left open must not write where nobody reads. */
  isMatrixOn: boolean,
): RoomGate {
  // A name belongs to one account for good, so it is looked up once.
  const accounts = new Map<string, string>();
  return async (matrixRoomId, localparts) => {
    const members = await chat.matrixRoomMembers(matrixRoomId);
    if (members === null) return true;
    if (!isMatrixOn) return false;
    if (localparts.some((name) => !accounts.has(name))) {
      for (const entry of await directory.members()) {
        accounts.set(entry.localpart, entry.accountId);
      }
    }
    return localparts.every((name) => {
      const account = accounts.get(name);
      return account !== undefined && members.includes(account);
    });
  };
}
