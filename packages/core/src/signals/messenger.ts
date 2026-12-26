/**
 * What the board may know about messages (DF-167): three numbers, derived on the device. The schema
 * is closed, so a name, a text or a room can't travel with them by mistake: any other key and any
 * value that isn't a non-negative safe integer (or null for the wait) refuses the whole state.
 */

export interface MessengerState {
  /** Chats that wait for an answer of this person. */
  readonly waiting: number;
  /** When the longest of these waits began, epoch ms. Null when nobody waits. */
  readonly oldestWaitSince: number | null;
  /** Filled by calls (Phase 6). Zero until then. */
  readonly missedCalls: number;
}

const KEYS: readonly string[] = ['waiting', 'oldestWaitSince', 'missedCalls'];

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export const parseMessengerState = (input: unknown): MessengerState | null => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const keys = Object.keys(input);
  if (keys.length !== KEYS.length || !keys.every((key) => KEYS.includes(key))) return null;
  const { waiting, oldestWaitSince, missedCalls } = input as Record<string, unknown>;
  if (!isCount(waiting) || !isCount(missedCalls)) return null;
  if (oldestWaitSince !== null && !isCount(oldestWaitSince)) return null;
  if ((waiting === 0) !== (oldestWaitSince === null)) return null;
  return { waiting, oldestWaitSince, missedCalls };
};
