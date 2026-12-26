/** The call this page is in. LiveKit is loaded only when there is one. */

import type { Room, Track } from 'livekit-client';
import { chatApi } from './api';

export interface Tile {
  readonly key: string;
  readonly name: string;
  readonly video: Track | null;
  readonly isMe: boolean;
  readonly isScreen: boolean;
  readonly isMuted: boolean;
  readonly isSpeaking: boolean;
}

export interface CallState {
  readonly roomId: string | null;
  readonly status: 'idle' | 'joining' | 'in';
  /** When this device got in. */
  readonly since: number | null;
  readonly tiles: readonly Tile[];
  readonly mic: boolean;
  readonly camera: boolean;
  readonly screen: boolean;
  /** The browser holds sound back until a click. */
  readonly isSilenced: boolean;
  readonly error: string | null;
}

const IDLE: CallState = {
  roomId: null,
  status: 'idle',
  since: null,
  tiles: [],
  mic: false,
  camera: false,
  screen: false,
  isSilenced: false,
  error: null,
};

export function createCall() {
  let state = IDLE;
  let room: Room | null = null;
  const listeners = new Set<() => void>();
  const sounds = new Set<HTMLMediaElement>();

  const set = (patch: Partial<CallState>): void => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  const look = (): void => {
    if (!room) return;
    const local = room.localParticipant;
    const tiles: Tile[] = [];
    for (const p of [local, ...room.remoteParticipants.values()]) {
      const isMe = p === local;
      const published = [...p.trackPublications.values()];
      const camera = published.find((t) => t.source === 'camera' && !t.isMuted);
      const screen = published.find((t) => t.source === 'screen_share');
      const name = isMe ? 'You' : p.name || 'Someone';
      tiles.push({
        key: p.identity,
        name,
        video: camera?.track ?? null,
        isMe,
        isScreen: false,
        isMuted: !p.isMicrophoneEnabled,
        isSpeaking: p.isSpeaking,
      });
      if (screen?.track) {
        tiles.unshift({
          key: `${p.identity}:screen`,
          name: `${name}: screen`,
          video: screen.track,
          isMe,
          isScreen: true,
          isMuted: false,
          isSpeaking: false,
        });
      }
    }
    set({
      tiles,
      mic: local.isMicrophoneEnabled,
      camera: local.isCameraEnabled,
      screen: local.isScreenShareEnabled,
      isSilenced: !room.canPlaybackAudio,
    });
  };

  const hangUp = (error: string | null = null): void => {
    const { roomId } = state;
    const old = room;
    room = null;
    for (const element of sounds) element.remove();
    sounds.clear();
    set({ ...IDLE, error });
    void old?.disconnect();
    if (roomId) void chatApi.leaveCall(roomId).catch(() => undefined);
  };

  /** A camera or microphone that is missing or refused must not end the call. */
  const tryDevice = async (what: string, turn: (room: Room) => Promise<unknown>): Promise<void> => {
    if (!room) return;
    try {
      await turn(room);
      set({ error: null });
    } catch {
      set({ error: `Your ${what} could not be used. Check the browser's permission.` });
    }
    look();
  };

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: (): CallState => state,

    async join(roomId: string, video: boolean, isDirect: boolean): Promise<void> {
      if (state.status !== 'idle') {
        if (state.roomId === roomId) return;
        hangUp();
      }
      set({ ...IDLE, roomId, status: 'joining' });
      try {
        const [{ Room: LiveRoom, RoomEvent }, answer] = await Promise.all([
          import('livekit-client'),
          chatApi.joinCall(roomId, video),
        ]);
        if (state.roomId !== roomId) return;
        const next = new LiveRoom({ adaptiveStream: true, dynacast: true });
        room = next;
        for (const event of [
          RoomEvent.ParticipantConnected,
          RoomEvent.TrackPublished,
          RoomEvent.TrackUnpublished,
          RoomEvent.TrackMuted,
          RoomEvent.TrackUnmuted,
          RoomEvent.LocalTrackPublished,
          RoomEvent.LocalTrackUnpublished,
          RoomEvent.ActiveSpeakersChanged,
          RoomEvent.AudioPlaybackStatusChanged,
        ]) {
          next.on(event, look);
        }
        next.on(RoomEvent.TrackSubscribed, (track) => {
          if (track.kind === 'audio') {
            const element = track.attach();
            sounds.add(element);
            document.body.append(element);
          }
          look();
        });
        next.on(RoomEvent.TrackUnsubscribed, (track) => {
          for (const element of track.detach()) {
            element.remove();
            sounds.delete(element);
          }
          look();
        });
        next.on(RoomEvent.ParticipantDisconnected, () => {
          // A call of two ends when one of them leaves.
          if (isDirect && next.remoteParticipants.size === 0) hangUp();
          else look();
        });
        next.on(RoomEvent.Disconnected, () => {
          if (room === next) hangUp('The call was disconnected.');
        });
        await next.connect(answer.url, answer.token);
        if (room !== next) return void next.disconnect();
        set({ status: 'in', since: Date.now() });
        look();
        await tryDevice('microphone', (r) => r.localParticipant.setMicrophoneEnabled(true));
        if (video) await tryDevice('camera', (r) => r.localParticipant.setCameraEnabled(true));
      } catch {
        hangUp('The call could not be connected.');
      }
    },

    hangUp: (): void => hangUp(),
    /** The relay says the call is over. */
    ended(roomId: string, declined: boolean): void {
      if (state.roomId === roomId) hangUp(declined ? 'The call was declined.' : null);
    },
    toggleMic: (): void =>
      void tryDevice('microphone', (r) => r.localParticipant.setMicrophoneEnabled(!state.mic)),
    toggleCamera: (): void =>
      void tryDevice('camera', (r) => r.localParticipant.setCameraEnabled(!state.camera)),
    toggleScreen: (): void =>
      void tryDevice('screen', (r) => r.localParticipant.setScreenShareEnabled(!state.screen)),
    allowSound: (): void => void room?.startAudio().then(look),
    clearError: (): void => set({ error: null }),
  };
}

export type Call = ReturnType<typeof createCall>;
