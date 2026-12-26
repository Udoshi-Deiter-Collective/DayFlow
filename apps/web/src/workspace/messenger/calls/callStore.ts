import { createObservable } from '../observable';

/** What passes between the chat, which asks for calls, and the part that holds them. */

export interface CallWish {
  readonly roomId: string;
  readonly video: boolean;
  /** Ring the others if nobody is in the call yet. */
  readonly ring: boolean;
}

export const callWish = createObservable<CallWish | null>(null);
/** The room of the call that this tab is in. */
export const inCall = createObservable<string | null>(null);

const MUTED = 'dayflow-calls-muted';

/** Chats that do not ring here. Kept in this browser only. */
export function mutedChats(): readonly string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(MUTED) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function setMuted(roomId: string, isMuted: boolean): void {
  const others = mutedChats().filter((id) => id !== roomId);
  localStorage.setItem(MUTED, JSON.stringify(isMuted ? [...others, roomId] : others));
}
