/** Everything chat knows while someone is signed in, kept current by one stream from the relay. */

import {
  type CallInfo,
  chatApi,
  type Directory,
  type Message,
  type Room,
  type ServerEvent,
  upload,
} from './api';
import { chatBadge } from './badge';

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
};

const RETRY_MS = 3000;
const PAGE = 50;

const merge = (old: readonly Message[], next: readonly Message[]): Message[] =>
  [...new Map([...old, ...next].map((m) => [m.id, m])).values()].sort((a, b) => a.id - b.id);

const without = <T>(all: Readonly<Record<string, T>>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(all).filter(([k]) => k !== key));

export function createChatStore(token: () => string | null) {
  let state = EMPTY;
  const listeners = new Set<() => void>();
  const endListeners = new Set<(roomId: string, declined: boolean) => void>();
  const stop = new AbortController();
  /** The window of chats is open, so the chat in it is being read. */
  let isShown = false;

  const set = (patch: Partial<ChatState>): void => {
    state = { ...state, ...patch };
    chatBadge.set(state.rooms.reduce((sum, r) => sum + r.unread, 0));
    for (const listener of listeners) listener();
  };

  const quietly = (work: Promise<unknown>): void => {
    void work.catch(() => undefined);
  };

  const markRead = (roomId: string): void => {
    const last = state.messages[roomId]?.at(-1);
    const room = state.rooms.find((r) => r.id === roomId);
    if (!isShown || document.hidden || !last || !room || room.unread === 0) return;
    set({ rooms: state.rooms.map((r) => (r.id === roomId ? { ...r, unread: 0 } : r)) });
    quietly(chatApi.read(roomId, last.id));
  };

  const loadRooms = async (): Promise<void> => {
    set({ rooms: (await chatApi.rooms()).rooms });
    if (state.activeRoom) markRead(state.activeRoom);
  };

  const loadMessages = async (roomId: string): Promise<void> => {
    const { messages } = await chatApi.messages(roomId);
    set({
      messages: { ...state.messages, [roomId]: merge(state.messages[roomId] ?? [], messages) },
      hasMore: { ...state.hasMore, [roomId]: state.hasMore[roomId] ?? messages.length === PAGE },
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
        received(event.message);
        break;
      case 'reaction':
        changed(event.message);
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

  /** One connection: what there is now, then what happens. */
  const follow = async (): Promise<void> => {
    // Through the client, which renews an old sign-in first.
    set({ directory: await chatApi.directory() });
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
  };
  document.addEventListener('visibilitychange', onVisible);

  const openRoom = (roomId: string | null): void => {
    set({ activeRoom: roomId });
    if (!roomId) return;
    markRead(roomId);
    quietly(loadMessages(roomId));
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
      const { room } = await chatApi.createRoom(members, title);
      set({ rooms: [room, ...state.rooms.filter((r) => r.id !== room.id)] });
      openRoom(room.id);
      return room.id;
    },

    async older(roomId: string): Promise<void> {
      const first = state.messages[roomId]?.[0];
      if (!first) return;
      const { messages } = await chatApi.messages(roomId, first.id);
      set({
        messages: { ...state.messages, [roomId]: merge(messages, state.messages[roomId] ?? []) },
        hasMore: { ...state.hasMore, [roomId]: messages.length === PAGE },
      });
    },

    async send(roomId: string, text: string, noPreview = false): Promise<void> {
      const { message } = await chatApi.send(roomId, text, crypto.randomUUID(), noPreview);
      received(message);
    },

    async react(roomId: string, messageId: number, emoji: string): Promise<void> {
      changed((await chatApi.react(roomId, messageId, emoji)).message);
    },

    async postInvite(roomId: string, title: string, video: boolean): Promise<void> {
      received((await chatApi.inviteCard(roomId, title, video, crypto.randomUUID())).message);
    },

    async addMembers(roomId: string, members: readonly string[]): Promise<void> {
      await chatApi.addMembers(roomId, members);
      await loadRooms();
    },

    sendFile(roomId: string, file: File): void {
      const key = crypto.randomUUID();
      const update = (patch: Partial<Upload>): void =>
        set({ uploads: state.uploads.map((u) => (u.key === key ? { ...u, ...patch } : u)) });
      set({
        uploads: [...state.uploads, { key, roomId, name: file.name, share: 0, error: null }],
      });
      upload(roomId, file, key, token, (share) => update({ share })).then(
        (message) => {
          set({ uploads: state.uploads.filter((u) => u.key !== key) });
          received(message);
        },
        (error: Error) => update({ error: error.message }),
      );
    },

    dismissUpload(key: string): void {
      set({ uploads: state.uploads.filter((u) => u.key !== key) });
    },

    silence(roomId: string): void {
      set({ ringing: stopRinging(roomId) });
    },

    dispose(): void {
      stop.abort();
      document.removeEventListener('visibilitychange', onVisible);
      chatBadge.set(0);
      endListeners.clear();
      listeners.clear();
    },
  };
}

export type ChatStore = ReturnType<typeof createChatStore>;
