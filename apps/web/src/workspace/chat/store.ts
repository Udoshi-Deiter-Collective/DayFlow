/** Everything chat knows while someone is signed in, kept current by one stream from the relay. */

import {
  type CallInfo,
  chatApi,
  type Directory,
  type Message,
  type Room,
  type ServerEvent,
  upload,
  uploadSealed,
} from './api';
import { chatBadge } from './badge';
import { CHUNK_BYTES, encryptFile, newFileKey } from './crypto/files';
import { prepareStreaming } from './crypto/open';
import { safeMime, toBase64 } from './crypto/sealed';
import { noteUnsavedKeys } from './leaving';
import { createMessageSound } from './messageSound';
import { asKnown, isMarked } from './sealedRooms';
import {
  type Approval,
  type ApprovalStep,
  type KeyStatus,
  type MessageTransport,
  relayTransport,
} from './transport';

export interface Upload {
  readonly key: string;
  readonly roomId: string;
  readonly name: string;
  readonly share: number;
  readonly error: string | null;
}

export interface ChatState {
  readonly directory: Directory | null;
  readonly online: ReadonlySet<string>;
  readonly rooms: readonly Room[];
  readonly messages: Readonly<Record<string, readonly Message[]>>;
  readonly hasMore: Readonly<Record<string, boolean>>;
  readonly activeRoom: string | null;
  /** Calls that are running and that this account may join. */
  readonly calls: Readonly<Record<string, CallInfo>>;
  /** Rooms whose call is ringing here. */
  readonly ringing: readonly string[];
  readonly uploads: readonly Upload[];
  readonly connected: boolean;
  /** Matrix is meant to carry messages and cannot be reached: some may not be arriving. */
  readonly isLimited: boolean;
  /** Null where nothing is encrypted, or not yet known. */
  readonly keys: KeyStatus | null;
  /** A browser being approved, here or from here. */
  readonly approval: Approval | null;
}

const EMPTY: ChatState = {
  directory: null,
  online: new Set(),
  rooms: [],
  messages: {},
  hasMore: {},
  activeRoom: null,
  calls: {},
  ringing: [],
  uploads: [],
  connected: false,
  isLimited: false,
  keys: null,
  approval: null,
};

const RETRY_MS = 3000;
const MATRIX_RETRY_MS = 30_000;
const UNREACHABLE = 'This chat is encrypted and can’t be reached just now.';

const merge = (old: readonly Message[], next: readonly Message[]): Message[] =>
  [...new Map([...old, ...next].map((m) => [m.id, m])).values()].sort(
    // By time: what was copied back from Matrix has a later number than its place.
    (a, b) => a.at.localeCompare(b.at) || a.id - b.id,
  );

const without = <T>(all: Readonly<Record<string, T>>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([k]) => k !== key));

export function createChatStore(token: () => string | null) {
  let state = EMPTY;
  const listeners = new Set<() => void>();
  const endListeners = new Set<(roomId: string, declined: boolean) => void>();
  const stop = new AbortController();
  const sound = createMessageSound();
  /** The window of chats is open, so the chat in it is being read. */
  let isShown = false;
  let via: MessageTransport = relayTransport;
  let isConnecting = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const set = (patch: Partial<ChatState>): void => {
    state = { ...state, ...patch };
    const me = state.directory?.me;
    if (me && state.keys !== null) {
      noteUnsavedKeys(me, state.keys === 'unsaved' && state.rooms.some((r) => r.encrypted));
    }
    chatBadge.set(state.rooms.reduce((sum, r) => sum + r.unread, 0));
    for (const listener of listeners) listener();
  };

  const known = (room: Room): Room => {
    const me = state.directory?.me;
    return me ? asKnown(me, room) : room;
  };
  const isSealed = (roomId: string): boolean => {
    const me = state.directory?.me;
    const room = state.rooms.find((r) => r.id === roomId);
    return room?.encrypted === true || (!!me && isMarked(me, roomId));
  };
  /** The relay would get it readable: it is not even sent there to be refused. */
  const keepFromRelay = (roomId: string): void => {
    if (via === relayTransport && isSealed(roomId)) throw new Error(UNREACHABLE);
  };

  const quietly = (work: Promise<unknown>): void => {
    void work.catch(() => undefined);
  };

  const markRead = (roomId: string): void => {
    const last = state.messages[roomId]?.at(-1);
    const room = state.rooms.find((r) => r.id === roomId);
    if (!isShown || document.hidden || !last || !room || room.unread === 0) return;
    set({ rooms: state.rooms.map((r) => (r.id === roomId ? { ...r, unread: 0 } : r)) });
    quietly(via.read(roomId, last.id));
  };

  const loadRooms = async (): Promise<void> => {
    const used = via;
    const rooms = await used.rooms();
    // Numbered by a transport that has been replaced meanwhile.
    if (used !== via) return;
    set({ rooms: rooms.map(known) });
    if (state.activeRoom) markRead(state.activeRoom);
  };

  const loadKeys = async (): Promise<void> => {
    set({ keys: await via.keyStatus() });
  };

  const loadMessages = async (roomId: string): Promise<void> => {
    const used = via;
    const { messages, hasMore } = await used.messages(roomId);
    if (used !== via) return;
    set({
      messages: { ...state.messages, [roomId]: merge(state.messages[roomId] ?? [], messages) },
      hasMore: { ...state.hasMore, [roomId]: state.hasMore[roomId] ?? hasMore },
    });
    markRead(roomId);
  };

  const received = (message: Message): void => {
    const { roomId } = message;
    const list = state.messages[roomId];
    const isSeen = list?.some((m) => m.id === message.id) ?? false;
    if (list) set({ messages: { ...state.messages, [roomId]: merge(list, [message]) } });
    const known = state.rooms.find((r) => r.id === roomId);
    if (!known) {
      quietly(loadRooms());
      return;
    }
    if (isSeen || message.id <= (known.last?.id ?? 0)) return;
    const isMine = message.senderId === state.directory?.me;
    set({
      rooms: state.rooms
        .map((r) =>
          r.id === roomId
            ? { ...r, last: message, lastAt: message.at, unread: isMine ? 0 : r.unread + 1 }
            : r,
        )
        .sort((a, b) => b.lastAt.localeCompare(a.lastAt)),
    });
    if (state.activeRoom === roomId) markRead(roomId);
    if (!isMine && document.hidden && globalThis.Notification?.permission === 'granted') {
      const from = state.directory?.people.find((p) => p.id === message.senderId)?.name;
      new Notification(from ?? 'DayFlow', {
        body: message.kind === 'text' ? message.text.slice(0, 120) : 'Sent you something',
        tag: roomId,
      });
    }
  };

  const delivered = (message: Message): void => {
    if (stop.signal.aborted) return;
    sound(message, state.directory?.me);
    received(message);
  };

  /** A message that is here already, as it is now. */
  const changed = (message: Message): void => {
    const list = state.messages[message.roomId];
    if (list?.some((m) => m.id === message.id)) {
      set({ messages: { ...state.messages, [message.roomId]: merge(list, [message]) } });
    }
  };

  const stopRinging = (roomId: string): string[] => state.ringing.filter((r) => r !== roomId);

  const apply = (event: ServerEvent): void => {
    switch (event.type) {
      case 'hello': {
        const calls = Object.fromEntries(event.calls.map((c) => [c.roomId, c]));
        set({
          online: new Set(event.online),
          calls,
          ringing: state.ringing.filter((r) => calls[r]),
          connected: true,
        });
        break;
      }
      case 'presence': {
        const online = new Set(state.online);
        if (event.online) online.add(event.id);
        else online.delete(event.id);
        set({ online });
        // Someone who just signed up.
        if (!state.directory?.people.some((p) => p.id === event.id)) {
          quietly(chatApi.directory().then((directory) => set({ directory })));
        }
        break;
      }
      case 'message':
        delivered(via.fromRelay(event.message));
        break;
      case 'reaction':
        changed(via.fromRelay(event.message));
        break;
      case 'rooms':
        quietly(loadRooms());
        break;
      case 'read':
        set({
          rooms: state.rooms.map((r) => (r.id === event.roomId ? { ...r, unread: 0 } : r)),
        });
        break;
      case 'call': {
        const { roomId } = event.call;
        set({
          calls: { ...state.calls, [roomId]: event.call },
          ringing:
            event.ring && event.call.by !== state.directory?.me
              ? [...stopRinging(roomId), roomId]
              : state.ringing,
        });
        break;
      }
      case 'call-ended':
        set({ calls: without(state.calls, event.roomId), ringing: stopRinging(event.roomId) });
        for (const listener of endListeners) listener(event.roomId, event.declined);
        break;
      case 'call-dismissed':
        set({ ringing: stopRinging(event.roomId) });
        break;
    }
  };

  /** Everything loaded may have been unreadable. */
  const readAgain = async (): Promise<void> => {
    set({ messages: {}, hasMore: {} });
    await loadKeys();
    if (state.activeRoom) await loadMessages(state.activeRoom);
  };

  /** Loaded only where Matrix is switched on. Until it answers, chat runs on the relay. */
  const connectMatrix = async (me: string, encryption: boolean): Promise<void> => {
    if (stop.signal.aborted) return;
    try {
      const { connectMatrixTransport } = await import('./matrix/connect');
      const listeners = {
        message: delivered,
        changed,
        rooms: () => {
          quietly(loadRooms());
          // A chat that was just joined has a history now.
          if (state.activeRoom) quietly(loadMessages(state.activeRoom));
        },
        approval: (approval: Approval | null) => {
          set({ approval });
          // What could not be read can be now.
          if (approval?.stage === 'approved' && approval.isMine) quietly(readAgain());
        },
        health: (isUp: boolean) => {
          if (state.isLimited === isUp) set({ isLimited: !isUp });
        },
      };
      if (encryption) prepareStreaming();
      const matrix = await connectMatrixTransport(me, listeners, encryption);
      if (stop.signal.aborted) return matrix.dispose();
      via = matrix;
      // What is shown is numbered the relay's way: load it again.
      set({ messages: {}, hasMore: {}, isLimited: false });
      quietly(loadKeys());
      quietly(loadRooms());
      if (state.activeRoom) quietly(loadMessages(state.activeRoom));
    } catch {
      if (stop.signal.aborted) return;
      set({ isLimited: true });
      retry = setTimeout(() => void connectMatrix(me, encryption), MATRIX_RETRY_MS);
    }
  };

  /** One connection: what there is now, then what happens. */
  const follow = async (): Promise<void> => {
    // Through the client, which renews an old sign-in first.
    const directory = await chatApi.directory();
    set({ directory });
    if (directory.transport === 'matrix' && !isConnecting) {
      isConnecting = true;
      void connectMatrix(directory.me, directory.encryption === true);
    }
    const response = await fetch('/v1/chat/stream', {
      headers: { Authorization: `Bearer ${token() ?? ''}` },
      signal: stop.signal,
    });
    if (!response.ok || !response.body) throw new Error('No stream');
    // After the stream is open, so nothing can happen unseen in between.
    quietly(loadRooms());
    if (state.activeRoom) quietly(loadMessages(state.activeRoom));
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += value;
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        if (frame.startsWith('data: ')) apply(JSON.parse(frame.slice(6)) as ServerEvent);
      }
    }
  };

  const run = async (): Promise<void> => {
    while (!stop.signal.aborted) {
      try {
        // The relay ends a stream now and then. That is no outage, so connect again at once.
        await follow();
      } catch {
        if (stop.signal.aborted) return;
        set({ connected: false });
        await new Promise((r) => setTimeout(r, RETRY_MS));
      }
    }
  };
  void run();

  const onVisible = (): void => {
    if (state.activeRoom) markRead(state.activeRoom);
    // A recovery key may have been made in another tab.
    if (!document.hidden && state.keys !== null) quietly(loadKeys());
  };
  document.addEventListener('visibilitychange', onVisible);

  const openRoom = (roomId: string | null): void => {
    set({ activeRoom: roomId });
    if (!roomId) return;
    markRead(roomId);
    quietly(loadMessages(roomId));
  };

  /** Sealed here when the chat is encrypted; the relay then only keeps the bytes. */
  const deliver = async (
    roomId: string,
    file: File,
    clientId: string,
    onProgress: (share: number) => void,
  ): Promise<Message> => {
    keepFromRelay(roomId);
    const used = via;
    const isKnown = isSealed(roomId);
    if (!isKnown && !(await used.seals(roomId))) {
      return used.fromRelay(await upload(roomId, file, clientId, token, onProgress));
    }
    const key = newFileKey();
    const sealed = await encryptFile(file, key);
    const { id } = await uploadSealed(roomId, sealed, token, onProgress);
    return used.sendSealed(
      roomId,
      {
        id,
        name: (file.name || 'file').slice(-200),
        mime: safeMime(file.type),
        size: file.size,
        chunk: CHUNK_BYTES,
        key: toBase64(key),
      },
      clientId,
    );
  };

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: (): ChatState => state,
    onCallEnded(listener: (roomId: string, declined: boolean) => void): () => void {
      endListeners.add(listener);
      return () => endListeners.delete(listener);
    },

    setShown(shown: boolean): void {
      isShown = shown;
      if (shown && state.activeRoom) markRead(state.activeRoom);
    },
    openRoom,

    /** The direct chat with one person, or a group of several. */
    async openWith(members: readonly string[], title?: string): Promise<string> {
      const room = known(await via.createRoom(members, title));
      set({ rooms: [room, ...state.rooms.filter((r) => r.id !== room.id)] });
      openRoom(room.id);
      return room.id;
    },

    async older(roomId: string): Promise<void> {
      const first = state.messages[roomId]?.[0];
      if (!first) return;
      const used = via;
      const { messages, hasMore } = await used.messages(roomId, first.id);
      if (used !== via) return;
      set({
        messages: { ...state.messages, [roomId]: merge(messages, state.messages[roomId] ?? []) },
        hasMore: { ...state.hasMore, [roomId]: hasMore },
      });
    },

    async send(roomId: string, text: string, noPreview = false): Promise<void> {
      keepFromRelay(roomId);
      received(await via.send(roomId, text, crypto.randomUUID(), noPreview));
    },

    async react(roomId: string, messageId: number, emoji: string): Promise<void> {
      changed(await via.react(roomId, messageId, emoji));
    },

    async postInvite(roomId: string, title: string, video: boolean): Promise<void> {
      const { message } = await chatApi.inviteCard(roomId, title, video, crypto.randomUUID());
      received(via.fromRelay(message));
    },

    async addMembers(roomId: string, members: readonly string[]): Promise<void> {
      await chatApi.addMembers(roomId, members);
      // They can also be brought in by the next message.
      quietly(via.membersAdded(roomId));
      await loadRooms();
    },

    sendFile(roomId: string, file: File): void {
      const key = crypto.randomUUID();
      const update = (patch: Partial<Upload>): void =>
        set({ uploads: state.uploads.map((u) => (u.key === key ? { ...u, ...patch } : u)) });
      set({
        uploads: [...state.uploads, { key, roomId, name: file.name, share: 0, error: null }],
      });
      deliver(roomId, file, key, (share) => update({ share })).then(
        (message) => {
          set({ uploads: state.uploads.filter((u) => u.key !== key) });
          received(message);
        },
        (error: Error) => {
          update({ error: error.message });
          // It may have been encrypted since the list was last read.
          quietly(loadRooms());
        },
      );
    },

    /** What the shared panel lists. */
    shared: (roomId: string) => via.shared(roomId),

    refreshKeys(): void {
      quietly(loadKeys());
    },

    async saveRecoveryKey(): Promise<string> {
      const key = await via.saveRecoveryKey();
      await loadKeys();
      return key;
    },

    async unlock(recoveryKey: string): Promise<boolean> {
      if (!(await via.unlock(recoveryKey))) return false;
      await readAgain();
      return true;
    },

    async startAgain(): Promise<void> {
      await via.startAgain();
      await readAgain();
    },

    approve: (step: ApprovalStep) => via.approve(step),

    dismissApproval(): void {
      set({ approval: null });
    },

    dismissUpload(key: string): void {
      set({ uploads: state.uploads.filter((u) => u.key !== key) });
    },

    silence(roomId: string): void {
      set({ ringing: stopRinging(roomId) });
    },

    dispose(): void {
      stop.abort();
      clearTimeout(retry);
      via.dispose();
      document.removeEventListener('visibilitychange', onVisible);
      chatBadge.set(0);
      endListeners.clear();
      listeners.clear();
    },
  };
}

export type ChatStore = ReturnType<typeof createChatStore>;
