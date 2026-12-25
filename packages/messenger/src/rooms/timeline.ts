import { EventStatus, type MatrixEvent } from 'matrix-js-sdk';
import { DecryptionFailureCode } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { Delivery, TimelineBody, TimelineItem } from '../contract.js';

/** A message of ours from the moment it was written until the server has it. */
export interface Outgoing {
  readonly key: string;
  readonly roomId: string;
  readonly text: string;
  readonly writtenAt: number;
  readonly hasFailed: boolean;
}

/** No key will come for these. With any other failure one still can, also from the backup. */
const NEVER_READABLE: ReadonlySet<string> = new Set([
  DecryptionFailureCode.HISTORICAL_MESSAGE_USER_NOT_JOINED,
  DecryptionFailureCode.HISTORICAL_MESSAGE_NO_KEY_BACKUP,
  DecryptionFailureCode.MEGOLM_KEY_WITHHELD,
  DecryptionFailureCode.MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE,
  DecryptionFailureCode.SENDER_IDENTITY_PREVIOUSLY_VERIFIED,
]);

/** The same before and after the server has given the message its ID. */
export function keyOf(event: MatrixEvent): string {
  const echoed = event.getUnsigned().transaction_id;
  return event.getTxnId() ?? echoed ?? event.getId() ?? '';
}

function bodyOf(event: MatrixEvent, outgoing: Outgoing | undefined): TimelineBody {
  // Not encrypted yet, and still only here.
  if (outgoing !== undefined && event.status !== null) return { kind: 'text', text: outgoing.text };
  // The text is dropped: whoever could send this was not stopped by the server (D-19).
  if (!event.isEncrypted()) return { kind: 'unprotected' };
  if (event.isDecryptionFailure()) {
    const isOver = NEVER_READABLE.has(event.decryptionFailureReason ?? '');
    return { kind: isOver ? 'unreadable' : 'waiting_for_key' };
  }
  if (event.getType() === 'm.room.encrypted') return { kind: 'waiting_for_key' };
  const { msgtype, body } = event.getContent();
  const isText =
    event.getType() === 'm.room.message' &&
    msgtype === 'm.text' &&
    typeof body === 'string' &&
    event.getRelation() === null;
  return isText ? { kind: 'text', text: body } : { kind: 'unsupported' };
}

function deliveryOf(event: MatrixEvent, outgoing: Outgoing | undefined): Delivery {
  switch (event.status) {
    case EventStatus.NOT_SENT:
      // The next attempt has begun, but the SDK has not taken it up yet.
      return outgoing?.hasFailed === false ? 'encrypting' : 'not_sent';
    case EventStatus.ENCRYPTING:
      return 'encrypting';
    case EventStatus.SENDING:
    case EventStatus.QUEUED:
      return event.isEncrypted() ? 'sending' : 'encrypting';
    default:
      return 'sent';
  }
}

const NOTHING_MORE = { replyTo: null, isEdited: false, readBy: [], reactions: [] } as const;

export function timelineItems(
  events: readonly MatrixEvent[],
  outgoing: ReadonlyMap<string, Outgoing>,
  roomId: string,
  me: string,
): readonly TimelineItem[] {
  const shown = events.filter(
    (e) => !e.isState() && !e.isRedaction() && e.status !== EventStatus.CANCELLED,
  );
  const items = shown.map((event): TimelineItem => {
    const key = keyOf(event);
    const senderId = event.getSender() ?? '';
    const mine = outgoing.get(key);
    return {
      key,
      eventId:
        event.status === null || event.status === EventStatus.SENT ? (event.getId() ?? null) : null,
      senderId,
      isMine: senderId === me,
      sentAt: event.getTs(),
      body: bodyOf(event, mine),
      delivery: senderId === me ? deliveryOf(event, mine) : null,
      ...NOTHING_MORE,
    };
  });
  const known = new Set(items.map(({ key }) => key));
  const waiting = [...outgoing.values()].filter((o) => o.roomId === roomId && !known.has(o.key));
  return [
    ...items,
    ...waiting.map(
      ({ key, text, writtenAt, hasFailed }): TimelineItem => ({
        key,
        eventId: null,
        senderId: me,
        isMine: true,
        sentAt: writtenAt,
        body: { kind: 'text', text },
        delivery: hasFailed ? 'not_sent' : 'encrypting',
        ...NOTHING_MORE,
      }),
    ),
  ];
}
