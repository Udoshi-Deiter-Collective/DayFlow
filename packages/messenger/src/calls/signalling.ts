/**
 * What a call needs from Matrix: ringing, and the keys of the media. Both travel encrypted. Who is
 * in a call is not said here: LiveKit knows it, from tokens that only the relay signs.
 */

import { ClientEvent, type MatrixClient, type MatrixEvent, MatrixEventEvent } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { CallDevice, CallKey, CallRing, MessengerCalls } from '../contract.js';
import { createObservable } from '../observable.js';

export const CALL_EVENT = 'my.dayflow.call';
const KEY_EVENT = 'my.dayflow.call.key';
/** Nobody is rung for longer (DF-170). */
export const RING_MS = 45_000;
const KEY_BYTES = 32;
export const KEY_SLOTS = 16;

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

function fromBase64(text: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    return bytes.length === KEY_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

export function createCallSignalling({
  matrix,
  crypto,
  stopped,
}: {
  readonly matrix: MatrixClient;
  readonly crypto: CryptoApi;
  readonly stopped: AbortSignal;
}): MessengerCalls {
  const userId = matrix.getSafeUserId();
  const deviceId = matrix.getDeviceId() ?? '';
  const incoming = createObservable<CallRing | null>(null);
  const declined = createObservable<{ readonly callId: string; readonly userId: string } | null>(
    null,
  );
  const seen = new Set<string>();
  /** By room: the last call that another person rang. */
  const rung = new Map<string, string>();
  const listeners = new Set<(key: CallKey) => void>();

  const isMember = (roomId: string, who: string): boolean =>
    matrix.getRoom(roomId)?.getMember(who)?.membership === 'join';

  /** Only a device that its owner confirmed, as for the keys of messages (D-20). */
  const isSigned = async (who: string, device: string): Promise<boolean> =>
    (await crypto.getDeviceVerificationStatus(who, device))?.signedByOwner === true;

  const look = (event: MatrixEvent): void => {
    if (event.getType() !== CALL_EVENT || !event.isEncrypted()) return;
    const roomId = event.getRoomId();
    const sender = event.getSender();
    const eventId = event.getId();
    if (roomId === undefined || sender === undefined || eventId === undefined) return;
    if (seen.has(eventId) || sender === userId || !isMember(roomId, sender)) return;
    seen.add(eventId);
    const { action, call_id: callId, video } = event.getContent();
    if (typeof callId !== 'string') return;
    if (action === 'ring') rung.set(roomId, callId);
    const left = RING_MS - event.getLocalAge();
    if (left <= 0) return;
    if (action === 'decline') declined.set({ callId, userId: sender });
    if (action !== 'ring') return;
    const ring = { roomId, callId, from: sender, video: video === true, until: Date.now() + left };
    incoming.set(ring);
    setTimeout(() => {
      if (incoming.getSnapshot() === ring) incoming.set(null);
    }, left);
  };

  // A call event decrypts either before it is announced or after.
  matrix.on(MatrixEventEvent.Decrypted, look);
  matrix.on(ClientEvent.Event, look);
  matrix.on(ClientEvent.ReceivedToDeviceMessage, ({ message, encryptionInfo }) => {
    // Only what arrived encrypted says truthfully who sent it.
    if (message.type !== KEY_EVENT || encryptionInfo === null) return;
    const { sender, senderDevice } = encryptionInfo;
    const { room_id: roomId, key, index } = message.content as Record<string, unknown>;
    if (typeof roomId !== 'string' || typeof key !== 'string' || senderDevice === undefined) return;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= KEY_SLOTS) {
      return;
    }
    const bytes = fromBase64(key);
    if (bytes === null || !isMember(roomId, sender)) return;
    void isSigned(sender, senderDevice).then((ok) => {
      if (!ok || stopped.aborted) return;
      const given = { roomId, userId: sender, deviceId: senderDevice, key: bytes, index };
      for (const listener of listeners) listener(given);
    });
  });
  stopped.addEventListener('abort', () => {
    matrix.off(MatrixEventEvent.Decrypted, look);
    matrix.off(ClientEvent.Event, look);
    listeners.clear();
    incoming.set(null);
  });

  const send = async (roomId: string, content: object): Promise<void> => {
    await matrix.sendEvent(roomId, CALL_EVENT as never, content as never);
  };

  return {
    userId,
    deviceId,
    incoming,
    declined,
    dismiss: (callId) => {
      if (incoming.getSnapshot()?.callId === callId) incoming.set(null);
    },
    ring: async (roomId, video) => {
      const callId = globalThis.crypto.randomUUID();
      await send(roomId, { action: 'ring', call_id: callId, video });
      return callId;
    },
    decline: (roomId, callId) => send(roomId, { action: 'decline', call_id: callId }),
    answered: async (roomId) => {
      const callId = rung.get(roomId);
      if (callId === undefined) return;
      rung.delete(roomId);
      await send(roomId, { action: 'answer', call_id: callId });
    },
    isMember,
    sendKey: async (roomId, to, key, index) => {
      const members = to.filter((device) => isMember(roomId, device.userId));
      if (members.length === 0) return;
      // Someone who only joined a call may not have written here yet.
      await crypto.getUserDeviceInfo([...new Set(members.map((d) => d.userId))], true);
      const signed: CallDevice[] = [];
      for (const device of members) {
        if (await isSigned(device.userId, device.deviceId)) signed.push(device);
      }
      if (signed.length === 0) return;
      await matrix.encryptAndSendToDevice(KEY_EVENT, signed, {
        room_id: roomId,
        key: toBase64(key),
        index,
      });
    },
    onKey: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
