/**
 * One call of this tab. Media goes through LiveKit, encrypted with a key of each device that the
 * others get through Matrix, encrypted for their devices. A new key is made whenever somebody comes
 * or goes. Loaded only when a call starts.
 */

import type { CallDevice, MessengerCalls } from '@dayflow/messenger';
import {
  BaseKeyProvider,
  ConnectionState,
  DisconnectReason,
  isE2EESupported,
  type RemoteParticipant,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  Track,
} from 'livekit-client';
import E2EEWorker from 'livekit-client/e2ee-worker?worker';
import type { CallTicket } from './callApi';

const KEY_SLOTS = 16;
/** A new key is used only after it had time to arrive, or there would be a gap for everybody. */
const ARRIVAL_MS = 700;

class CallKeys extends BaseKeyProvider {
  constructor() {
    super({ sharedKey: false, ratchetWindowSize: 0, failureTolerance: 20, keyringSize: KEY_SLOTS });
  }

  async set(bytes: Uint8Array<ArrayBuffer>, identity: string, index: number): Promise<void> {
    const key = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, [
      'deriveBits',
      'deriveKey',
    ]);
    this.onSetEncryptionKey(key, identity, index);
  }
}

const deviceOf = (identity: string): CallDevice | null => {
  const [userId, deviceId] = identity.split('|');
  return userId && deviceId ? { userId, deviceId } : null;
};

export type EndReason = 'left' | 'removed' | 'lost';

export interface CallSessionOptions {
  readonly calls: MessengerCalls;
  readonly roomId: string;
  readonly ticket: CallTicket;
  readonly video: boolean;
  /** Something that the screen shows has changed. */
  readonly onChange: () => void;
  readonly onEnd: (reason: EndReason) => void;
}

export interface CallSession {
  readonly room: Room;
  /** What could not be switched on, in words for the person. */
  problem(): string | null;
  setMicrophone(on: boolean): Promise<void>;
  setCamera(on: boolean): Promise<void>;
  setScreen(on: boolean): Promise<void>;
  setDevice(kind: MediaDeviceKind, deviceId: string): Promise<void>;
  /** Stops camera, microphone and screen, and leaves. */
  hangUp(): Promise<void>;
}

/** Null: this browser cannot encrypt call media, so it takes part in no call. */
export async function joinCall({
  calls,
  roomId,
  ticket,
  video,
  onChange,
  onEnd,
}: CallSessionOptions): Promise<CallSession | null> {
  if (!isE2EESupported()) return null;
  const keys = new CallKeys();
  const worker = new E2EEWorker();
  const room = new Room({
    e2ee: { keyProvider: keys, worker },
    adaptiveStream: true,
    dynacast: true,
  });
  let problem: string | null = null;
  let index = -1;
  let ownKey: Uint8Array<ArrayBuffer> | null = null;
  let isOver = false;
  let turn: Promise<void> = Promise.resolve();

  const stopKeys = calls.onKey((given) => {
    if (given.roomId !== roomId) return;
    void keys
      .set(given.key, `${given.userId}|${given.deviceId}`, given.index)
      .catch(() => undefined);
  });

  const others = (): CallDevice[] =>
    [...room.remoteParticipants.keys()].flatMap((identity) => deviceOf(identity) ?? []);

  /** One key change at a time, each for those who are there when it is made. */
  const rotate = (isFirst = false): Promise<void> => {
    turn = turn
      .then(async () => {
        if (isOver) return;
        const next = (index + 1) % KEY_SLOTS;
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        await calls.sendKey(roomId, others(), bytes, next);
        if (!isFirst) await new Promise((resolve) => setTimeout(resolve, ARRIVAL_MS));
        index = next;
        ownKey = bytes;
        await keys.set(bytes, ticket.identity, next);
      })
      .catch(() => {
        problem = 'The others may not be able to see or hear you. Leave and join again.';
        onChange();
      });
    return turn;
  };

  const end = (reason: EndReason): void => {
    if (isOver) return;
    isOver = true;
    stopKeys();
    for (const { track } of room.localParticipant.trackPublications.values()) track?.stop();
    worker.terminate();
    onEnd(reason);
  };

  room
    .on(RoomEvent.ParticipantConnected, () => {
      void rotate();
      onChange();
    })
    .on(RoomEvent.ParticipantDisconnected, () => {
      void rotate();
      onChange();
    })
    .on(
      RoomEvent.TrackSubscribed,
      (_track, publication: RemoteTrackPublication, _from: RemoteParticipant) => {
        // Nothing unencrypted is ever played.
        if (!publication.isEncrypted) publication.setSubscribed(false);
        onChange();
      },
    )
    .on(RoomEvent.TrackUnsubscribed, onChange)
    .on(RoomEvent.TrackMuted, onChange)
    .on(RoomEvent.TrackUnmuted, onChange)
    .on(RoomEvent.LocalTrackPublished, onChange)
    .on(RoomEvent.LocalTrackUnpublished, onChange)
    .on(RoomEvent.ActiveSpeakersChanged, onChange)
    .on(RoomEvent.Reconnecting, onChange)
    .on(RoomEvent.Reconnected, () => {
      // What was sent while the connection was gone may be lost.
      if (ownKey !== null) void calls.sendKey(roomId, others(), ownKey, index);
      onChange();
    })
    .on(RoomEvent.Disconnected, (reason) => {
      if (reason === DisconnectReason.CLIENT_INITIATED) return end('left');
      end(reason === DisconnectReason.PARTICIPANT_REMOVED ? 'removed' : 'lost');
    });

  const attempt = async (what: string, work: () => Promise<unknown>): Promise<void> => {
    try {
      await work();
      problem = null;
    } catch {
      problem = `${what} could not be switched on. Check that the browser may use it.`;
    }
    onChange();
  };
  const local = room.localParticipant;
  const setMicrophone = (on: boolean): Promise<void> =>
    attempt('The microphone', () => local.setMicrophoneEnabled(on));
  const setCamera = (on: boolean): Promise<void> =>
    attempt('The camera', () => local.setCameraEnabled(on));

  try {
    await room.setE2EEEnabled(true);
    await room.connect(ticket.url, ticket.token);
    await rotate(true);
    // Nothing is captured or published before there is a key, or after the person left.
    if (ownKey === null || room.state !== ConnectionState.Connected) {
      throw new Error('not ready');
    }
    await setMicrophone(true);
    if (video) await setCamera(true);
  } catch (error) {
    isOver = true;
    stopKeys();
    await room.disconnect();
    worker.terminate();
    throw error;
  }

  return {
    room,
    problem: () => problem,
    setMicrophone,
    setCamera,
    setScreen: (on) =>
      attempt('Screen sharing', () => local.setScreenShareEnabled(on, { audio: false })),
    setDevice: (kind, deviceId) =>
      attempt('That device', () => room.switchActiveDevice(kind, deviceId)),
    hangUp: async () => {
      for (const source of [
        Track.Source.Camera,
        Track.Source.Microphone,
        Track.Source.ScreenShare,
      ]) {
        local.getTrackPublication(source)?.track?.stop();
      }
      await room.disconnect();
      end('left');
    },
  };
}
