/**
 * Which chats are encrypted, as this browser has seen them. A mark is only ever set: a server that
 * later says otherwise, or names another Matrix room, is not believed. It outlives signing out.
 */

import type { Room } from './api';

const keyOf = (accountId: string): string => `df.chat.sealed.${accountId}`;
/** Holds for this page when nothing can be stored. */
const here = new Map<string, Record<string, string>>();

/** Chat id to Matrix room id, empty while that is not known. */
function marks(accountId: string): Record<string, string> {
  let stored: Record<string, string> = {};
  try {
    stored = JSON.parse(globalThis.localStorage?.getItem(keyOf(accountId)) ?? '{}');
  } catch {
    // Nothing readable is stored.
  }
  return { ...stored, ...here.get(accountId) };
}

export const isMarked = (accountId: string, roomId: string): boolean =>
  marks(accountId)[roomId] !== undefined;

/** The room as the server tells it, never less encrypted than it was seen here. */
export function asKnown(accountId: string, room: Room): Room {
  const known = marks(accountId);
  const matrixRoomId = known[room.id] || room.matrixRoomId || '';
  if (known[room.id] === undefined && !room.encrypted) return room;
  if (known[room.id] !== matrixRoomId) {
    const next = { ...known, [room.id]: matrixRoomId };
    here.set(accountId, next);
    try {
      globalThis.localStorage?.setItem(keyOf(accountId), JSON.stringify(next));
    } catch {
      // Kept for this page.
    }
  }
  return { ...room, encrypted: true, ...(matrixRoomId && { matrixRoomId }) };
}

/** Encrypted, or a chat that its next message would encrypt. */
export const mayBeSealed = (room: Room, isEncryptionOn: boolean): boolean =>
  room.encrypted === true || (isEncryptionOn && !room.matrixRoomId);
