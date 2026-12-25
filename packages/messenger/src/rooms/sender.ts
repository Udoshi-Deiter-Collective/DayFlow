import { ConnectionError, HTTPError, type MatrixClient, Method, type Room } from 'matrix-js-sdk';
import type { RoomMessageEventContent } from 'matrix-js-sdk/lib/@types/events.js';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { SendResult } from '../chat/outbox.js';
import { MessengerError } from '../errors.js';
import { newMessageId, type SentContent, writeContent } from './content.js';
import { createFreshKeys } from './fresh-keys.js';
import { hasId } from './timeline.js';

/** Only a clear answer of the server, or a failure without any, stops a message. */
export function resultOf(error: unknown): SendResult {
  if (error instanceof MessengerError || error instanceof ConnectionError) return { kind: 'later' };
  if (!(error instanceof HTTPError)) return { kind: 'refused' };
  const status = error.httpStatus ?? 500;
  if (status === 429) return { kind: 'later', afterMs: error.getRetryAfterMs() ?? 5_000 };
  return { kind: status >= 500 || status === 401 ? 'later' : 'refused' };
}

export interface Sender {
  /** One thing in a room after the other, so that all arrives in the order it was written. */
  inTurn<T>(roomId: string, use: () => Promise<T>): Promise<T>;
  /** Rejects if the server did not confirm it. To repeat it with the same ID never doubles it. */
  send(roomId: string, id: string, content: SentContent): Promise<void>;
  redact(roomId: string, eventId: string): Promise<void>;
  joined(roomId: string, userId: string): void;
}

export function createSender(
  matrix: MatrixClient,
  crypto: CryptoApi,
  /** The room, if a message may leave now. Rejects otherwise. */
  openRoom: (roomId: string) => Room,
  /** Learns what is new about the people in the room, before `openRoom` decides. */
  lookAtPeople: (roomId: string) => Promise<void>,
): Sender {
  const freshKeys = createFreshKeys(matrix, crypto);
  const queues = new Map<string, Promise<unknown>>();
  const eventsOf = (roomId: string) => matrix.getRoom(roomId)?.getLiveTimeline().getEvents() ?? [];
  const me = matrix.getSafeUserId();
  const hasArrived = (roomId: string, id: string): boolean =>
    eventsOf(roomId).some((event) => event.getSender() === me && hasId(event, id));

  return {
    joined: freshKeys.joined,
    inTurn: (roomId, use) => {
      const before = queues.get(roomId) ?? Promise.resolve();
      const result = before.then(use);
      queues.set(
        roomId,
        result.catch(() => undefined),
      );
      return result;
    },
    send: async (roomId, id, content) => {
      openRoom(roomId);
      await freshKeys.prepare(roomId);
      await lookAtPeople(roomId);
      const room = openRoom(roomId);
      // The SDK sends plain text to a room that it does not take for encrypted.
      if (!room.hasEncryptionStateEvent()) throw new MessengerError('sending_blocked');
      if (hasArrived(roomId, id)) return;
      try {
        // The ID is also the transaction ID, so a message that arrived before stays one message.
        const body = writeContent(id, content) as unknown as RoomMessageEventContent;
        await matrix.sendMessage(roomId, body, id);
      } catch (error) {
        // Our own list keeps it. The next try encrypts again, for whoever is there by then.
        const left = eventsOf(roomId).find((e) => e.getTxnId() === id && e.status === 'not_sent');
        if (left !== undefined) matrix.cancelPendingEvent(left);
        // The SDK remembers the ID of a cancelled message and would refuse it at the next try.
        (room as unknown as { txnToEvent: Map<string, unknown> }).txnToEvent.delete(id);
        if (!hasArrived(roomId, id)) throw error;
      }
    },
    redact: async (roomId, eventId) => {
      const parts = ['rooms', roomId, 'redact', eventId, newMessageId()].map(encodeURIComponent);
      // Not `redactEvent`: its local copy would show as done what the server may refuse. No reason
      // goes with it, because everybody could read that.
      await matrix.http.authedRequest(Method.Put, `/${parts.join('/')}`, undefined, {});
    },
  };
}
