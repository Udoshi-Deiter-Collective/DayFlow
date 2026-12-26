import { EventStatus, type MatrixEvent } from 'matrix-js-sdk';
import { DecryptionFailureCode } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { CALL_EVENT, RING_MS } from '../calls/signalling.js';
import type { Delivery } from '../contract.js';
import { readContent, type SentContent } from './content.js';
import type { Received } from './join-up.js';

/** A message of ours from the moment it was written until the server has it. */
export interface Outgoing {
  /** Of the item, of the transaction, and inside the message. */
  readonly key: string;
  readonly roomId: string;
  readonly content: SentContent;
  readonly writtenAt: number;
  readonly delivery: Delivery;
}

/** No key will come for these. With any other failure one still can, also from the backup. */
const NEVER_READABLE: ReadonlySet<string> = new Set([
  DecryptionFailureCode.HISTORICAL_MESSAGE_USER_NOT_JOINED,
  DecryptionFailureCode.HISTORICAL_MESSAGE_NO_KEY_BACKUP,
  DecryptionFailureCode.MEGOLM_KEY_WITHHELD,
  DecryptionFailureCode.MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE,
  DecryptionFailureCode.SENDER_IDENTITY_PREVIOUSLY_VERIFIED,
]);

/** Not the SDK's copy of a message on its way: those are drawn from our own list. */
export const isOnServer = (event: MatrixEvent): boolean =>
  event.status === null || event.status === EventStatus.SENT;

/** `getContent` would let an edit in the readable part replace what is inside the encryption. */
const contentOf = (event: MatrixEvent) => readContent(event.getType(), event.getOriginalContent());

/** Whether a message of ours with this ID has arrived. */
export const hasId = (event: MatrixEvent, id: string): boolean =>
  isOnServer(event) && event.isEncrypted() && !event.isRedacted() && contentOf(event).id === id;

function messageOf(event: MatrixEvent, isRemoved: boolean): Received['content'] {
  if (isRemoved) return { kind: 'removed' };
  // The text is dropped: whoever could send this was not stopped by the server (D-19).
  if (!event.isEncrypted()) return { kind: 'unprotected' };
  if (event.isDecryptionFailure()) {
    const isOver = NEVER_READABLE.has(event.decryptionFailureReason ?? '');
    return { kind: isOver ? 'unreadable' : 'waiting_for_key' };
  }
  if (event.getType() === 'm.room.encrypted') return { kind: 'waiting_for_key' };
  return contentOf(event);
}

function membershipOf(event: MatrixEvent): Received['content'] | null {
  const userId = event.getStateKey();
  if (event.getType() !== 'm.room.member' || userId === undefined) return null;
  const [before, after] = [event.getPrevContent(), event.getContent()].map((c) => c['membership']);
  if (after === 'join' && before !== 'join') return { kind: 'joined', userId };
  return after !== 'join' && before === 'join' ? { kind: 'left', userId } : null;
}

/** The calls that this person answered or declined, on whichever device. */
function handledCalls(events: readonly MatrixEvent[], me: string): ReadonlySet<unknown> {
  return new Set(
    events.flatMap((event) => {
      if (event.getType() !== CALL_EVENT || !event.isEncrypted()) return [];
      if (event.getSender() !== me) return [];
      const { action, call_id: callId } = event.getContent();
      return action === 'answer' || action === 'decline' ? [callId] : [];
    }),
  );
}

export interface TimelineOptions {
  /** A call still rings, for so many ms. After them it may count as missed. */
  readonly onRinging?: (msLeft: number) => void;
  readonly me: string;
  /** Null for a chat of two: it has no lines about joining and leaving. */
  readonly groupCreator: string | null;
  /** Deleted by this device, although the answer of the server is still on its way. */
  readonly removed?: ReadonlySet<string>;
}

/** `outgoing`: of this room, in the order they were written. */
export function receivedFrom(
  events: readonly MatrixEvent[],
  outgoing: readonly Outgoing[],
  { me, groupCreator, removed = new Set(), onRinging }: TimelineOptions,
): readonly Received[] {
  const handled = handledCalls(events, me);
  /** Ringing is no message of the chat. A call that nobody here took is one, once it is over. */
  const missed = (event: MatrixEvent): Received['content'] | null => {
    const { action, call_id: callId, video } = event.getContent();
    if (action !== 'ring' || event.getSender() === me || handled.has(callId)) return null;
    const msLeft = RING_MS - event.getLocalAge();
    if (msLeft <= 0) return { kind: 'missed_call', video: video === true };
    onRinging?.(msLeft);
    return null;
  };
  const arrived = events.flatMap((event, position): readonly Received[] => {
    if (!isOnServer(event) || event.isRedaction()) return [];
    const eventId = event.getId() ?? null;
    const common = { eventId, at: event.getTs(), position };
    if (event.getType() === CALL_EVENT && event.isEncrypted()) {
      const content = missed(event);
      const senderId = event.getSender() ?? '';
      return content === null ? [] : [{ ...common, senderId, content, delivery: null }];
    }
    if (event.isState()) {
      const content = groupCreator === null ? null : membershipOf(event);
      if (content === null || !('userId' in content)) return [];
      // Whoever makes a group is its first member, which tells nothing.
      if (content.kind === 'joined' && content.userId === groupCreator) return [];
      return [{ ...common, senderId: content.userId, content, delivery: null }];
    }
    const senderId = event.getSender() ?? '';
    const isRemoved = event.isRedacted() || removed.has(eventId ?? '');
    const content = messageOf(event, isRemoved);
    return [{ ...common, senderId, content, delivery: senderId === me ? 'sent' : null }];
  });
  const waiting = outgoing.map(
    ({ key, content, writtenAt, delivery }, index): Received => ({
      ...{ eventId: null, senderId: me, at: writtenAt, position: events.length + index },
      ...{ content: { ...content, id: key }, delivery },
    }),
  );
  return [...arrived, ...waiting];
}
