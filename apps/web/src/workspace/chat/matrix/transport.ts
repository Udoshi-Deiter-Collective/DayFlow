/**
 * Words and reactions over Matrix, everything else as before. The chat room on the relay stays the
 * record of who is in a chat; its Matrix room follows it. Whatever Matrix cannot take goes over the
 * relay, and both histories show as one.
 */

import {
  ClientEvent,
  createClient,
  type EventType,
  type MatrixClient,
  RoomEvent,
  type MatrixEvent as SdkEvent,
  type Room as SdkRoom,
  SyncState,
} from 'matrix-js-sdk';
import { relayClient } from '../../api/relayClient';
import { chatApi, type Message, type Room } from '../api';
import { type MessageTransport, PAGE, relayTransport } from '../transport';
import { authorizedFetch, createSessions } from './session';
import {
  annotationOf,
  createIds,
  fromEvents,
  type MatrixEvent,
  NO_PREVIEW,
  newestPage,
  type Source,
  unreadAfter,
} from './timeline';

/** The policy's limit for a group. */
const GROUP_LIMIT = 50;
const START_MS = 20_000;
const SYNC_MS = 10_000;
const LINK = /https?:\/\//i;
const LINKS_SHOWN = 100;
/** A message this young that is found on joining is announced. */
const FRESH_MS = 60_000;
const MESSAGE = 'm.room.message' as EventType.RoomMessage;
const REACTION = 'm.reaction' as EventType.Reaction;

export interface MatrixListeners {
  message(message: Message): void;
  changed(message: Message): void;
  /** The list of chats is out of date. */
  rooms(): void;
  /** Whether what others write is arriving. */
  health(isUp: boolean): void;
}

const quiet = (work: Promise<unknown>): void => {
  void work.catch(() => undefined);
};
const nothing = (): void => undefined;
const silent = {
  trace: nothing,
  debug: nothing,
  info: nothing,
  warn: nothing,
  error: nothing,
  getChild: () => silent,
};

const plain = (event: SdkEvent): MatrixEvent => ({
  id: event.getId() ?? '',
  type: event.getType(),
  sender: event.getSender() ?? '',
  ts: event.getTs(),
  content: event.getContent(),
  isRedacted: event.isRedacted(),
});

/** Without what is still on its way out: it has no lasting name yet. */
const eventsOf = (room: SdkRoom): MatrixEvent[] =>
  room
    .getLiveTimeline()
    .getEvents()
    .filter((e) => e.status === null)
    .map(plain);

interface RelayHistory extends Source {
  loaded: Message[];
  isComplete: boolean;
  wasAsked: boolean;
}

export async function createMatrixTransport(
  accountId: string,
  listeners: MatrixListeners,
): Promise<MessageTransport> {
  const sessions = createSessions(accountId);
  const session = await sessions.open();
  const client: MatrixClient = createClient({
    baseUrl: session.homeserverUrl,
    userId: session.userId,
    deviceId: session.deviceId,
    accessToken: session.accessToken,
    fetchFn: authorizedFetch(sessions, session),
    logger: silent,
  });

  const ids = createIds();
  const chats = new Map<string, Room>();
  const byMatrixRoom = new Map<string, string>();
  const userOf = new Map<string, string>();
  const accountOfUser = new Map<string, string>();
  const relayHistory = new Map<string, RelayHistory>();
  const opening = new Map<string, Promise<SdkRoom | null>>();
  const joining = new Map<string, Promise<SdkRoom | null>>();
  let isReady = false;

  const loadPeople = async (): Promise<void> => {
    const { people } = await relayClient.get<{ people: { id: string; userId: string }[] }>(
      '/v1/messenger/directory',
    );
    for (const person of people) {
      userOf.set(person.id, person.userId);
      accountOfUser.set(person.userId, person.id);
    }
  };

  const remember = (room: Room): void => {
    chats.set(room.id, room);
    if (room.matrixRoomId) byMatrixRoom.set(room.matrixRoomId, room.id);
  };
  const chat = async (roomId: string): Promise<Room> => {
    const known = chats.get(roomId);
    if (known) return known;
    for (const room of (await chatApi.rooms()).rooms) remember(room);
    const found = chats.get(roomId);
    if (!found) throw new Error('No such chat');
    return found;
  };

  const context = (room: Room) => ({
    roomId: room.id,
    accountOf: (userId: string) => {
      const account = accountOfUser.get(userId);
      return account !== undefined && room.members.includes(account) ? account : undefined;
    },
    ids,
  });
  const matrixMessages = (room: Room): Message[] => {
    const joined = room.matrixRoomId ? client.getRoom(room.matrixRoomId) : null;
    return joined ? fromEvents(eventsOf(joined), context(room)) : [];
  };

  const fromRelay = (message: Message): Message => ({
    ...message,
    id: ids.relay(message.id, Date.parse(message.at)),
  });
  const relayId = (id: number | undefined): number | undefined => {
    const ref = id === undefined ? undefined : ids.find(id);
    return ref?.source === 'relay' ? ref.id : undefined;
  };

  const history = (roomId: string): RelayHistory => {
    const old = relayHistory.get(roomId);
    if (old) return old;
    const next: RelayHistory = {
      loaded: [],
      isComplete: false,
      wasAsked: false,
      items: () => next.loaded,
      hasMore: () => !next.isComplete,
      more: async () => {
        const first = relayId(next.loaded[0]?.id);
        const { messages } = await chatApi.messages(roomId, first);
        next.loaded = [...messages.map(fromRelay), ...next.loaded];
        next.isComplete = messages.length < PAGE;
        next.wasAsked = true;
      },
    };
    relayHistory.set(roomId, next);
    return next;
  };

  const matrixSource = (room: Room): Source => {
    const joined =
      room.matrixRoomId && isIn(room.matrixRoomId) ? client.getRoom(room.matrixRoomId) : null;
    return {
      items: () => matrixMessages(room),
      hasMore: () => !!joined && joined.oldState.paginationToken !== null,
      // A room that cannot be read must not hide what the relay has.
      more: async () => {
        if (joined) await client.scrollback(joined, PAGE).catch(() => undefined);
      },
    };
  };

  /** The newest page of the relay's history again: it may have gained messages. */
  const refreshRelay = async (roomId: string): Promise<void> => {
    const own = history(roomId);
    if (!own.wasAsked) return;
    const fresh = (await chatApi.messages(roomId)).messages.map(fromRelay);
    const all = new Map([...own.loaded, ...fresh].map((m) => [m.id, m]));
    own.loaded = [...all.values()].sort((a, b) => a.id - b.id);
  };

  /* ---------------------------------- rooms --------------------------------- */

  /** In the room, with who else is in it: the sync has brought its state. */
  const isIn = (matrixRoomId: string): boolean =>
    client.getRoom(matrixRoomId)?.getMember(session.userId)?.membership === 'join';

  /** Waits until the sync has brought what is asked about. */
  const synced = async (check: () => boolean): Promise<boolean> => {
    for (let waited = 0; waited < SYNC_MS && !check(); waited += 100) {
      await new Promise((r) => setTimeout(r, 100));
    }
    return check();
  };

  const join = (matrixRoomId: string): Promise<SdkRoom | null> => {
    const running = joining.get(matrixRoomId);
    if (running) return running;
    const work = (async () => {
      if (client.getRoom(matrixRoomId)?.getMyMembership() !== 'join') {
        await client.joinRoom(matrixRoomId);
      }
      return (await synced(() => isIn(matrixRoomId))) ? client.getRoom(matrixRoomId) : null;
    })().finally(() => joining.delete(matrixRoomId));
    joining.set(matrixRoomId, work);
    return work;
  };

  const create = async (room: Room): Promise<string | null> => {
    const others = room.members.filter((m) => m !== accountId);
    const invite = others.flatMap((m) => userOf.get(m) ?? []);
    if (invite.length === 0) return null;
    const { room_id } = await client.createRoom({
      preset: 'private_chat' as never,
      is_direct: !room.isGroup,
      invite,
      creation_content: { 'my.dayflow.room_kind': room.isGroup ? 'group' : 'direct' },
      initial_state: [
        { type: 'm.room.guest_access', state_key: '', content: { guest_access: 'forbidden' } },
      ],
    });
    // Someone else may have made one in the same moment. The relay keeps the first.
    const { matrixRoomId } = await chatApi.setMatrixRoom(room.id, room_id);
    if (matrixRoomId !== room_id) quiet(client.leave(room_id));
    remember({ ...room, matrixRoomId });
    if (matrixRoomId === room_id) {
      // Until its members are here, those who were invited would be invited again.
      await synced(
        () => isIn(room_id) && invite.every((u) => !!client.getRoom(room_id)?.getMember(u)),
      );
    }
    return matrixRoomId;
  };

  /** Brings in who is in the chat but not yet in its Matrix room. False: not all could be. */
  const gather = async (room: Room, joined: SdkRoom): Promise<boolean> => {
    const inside = (): Set<string> =>
      new Set(
        joined
          .getMembers()
          .filter((m) => m.membership === 'join' || m.membership === 'invite')
          .map((m) => m.userId),
      );
    if (room.members.some((m) => !userOf.has(m))) await loadPeople();
    const expected = room.members.flatMap((m) => userOf.get(m) ?? []);
    // A room that someone who is not in the chat is or ever was in is not this chat's room: they
    // have read it. The relay keeps others out from the moment the room is recorded.
    if (joined.getMembers().some((m) => !expected.includes(m.userId))) return false;
    const missing = expected.filter((userId) => !inside().has(userId));
    // Refused when another has just invited them. What counts is who is in.
    for (const userId of missing) await client.invite(joined.roomId, userId).catch(() => undefined);
    return synced(() => missing.every((userId) => inside().has(userId)));
  };

  /** The Matrix room that can take a message for this chat now, or null. */
  const ready = (roomId: string): Promise<SdkRoom | null> => {
    const running = opening.get(roomId);
    if (running) return running;
    const work = (async () => {
      const room = await chat(roomId);
      if (room.members.length > GROUP_LIMIT) return null;
      const matrixRoomId = room.matrixRoomId ?? (await create(room));
      const joined = matrixRoomId ? await join(matrixRoomId) : null;
      // Readable text does not go into a room that says it is encrypted.
      if (!joined || joined.hasEncryptionStateEvent()) return null;
      if (!(await gather(chats.get(roomId) ?? room, joined))) return null;
      return joined;
    })()
      // Whatever is wrong with the room, the relay can still take the message.
      .catch(() => null)
      .finally(() => opening.delete(roomId));
    opening.set(roomId, work);
    return work;
  };

  const summary = (room: Room): Room => {
    const fromTheRelay = room.last ? fromRelay(room.last) : null;
    const joined = room.matrixRoomId ? client.getRoom(room.matrixRoomId) : null;
    const newest = matrixMessages(room).at(-1) ?? null;
    const last = newest && (!fromTheRelay || newest.id > fromTheRelay.id) ? newest : fromTheRelay;
    return {
      ...room,
      last,
      lastAt: last && last.at > room.lastAt ? last.at : room.lastAt,
      unread:
        room.unread +
        (joined
          ? unreadAfter(
              eventsOf(joined),
              session.userId,
              joined.getEventReadUpTo(session.userId, true),
            )
          : 0),
    };
  };

  /* ---------------------------------- live ---------------------------------- */

  const find = (room: Room, eventId: string): Message | undefined => {
    const id = ids.matrix(eventId, 0);
    return matrixMessages(room).find((m) => m.id === id);
  };
  const chatOf = (matrixRoomId: string | undefined): Room | undefined => {
    const roomId = matrixRoomId ? byMatrixRoom.get(matrixRoomId) : undefined;
    return roomId ? chats.get(roomId) : undefined;
  };

  client.on(RoomEvent.Timeline, (event, matrixRoom, toStartOfTimeline, _removed, data) => {
    if (!isReady || toStartOfTimeline || !data.liveEvent || !matrixRoom) return;
    if (event.status !== null) return;
    const room = chatOf(matrixRoom.roomId);
    if (!room) return listeners.rooms();
    const shape = plain(event);
    if (shape.type === 'm.room.message') {
      const message = find(room, shape.id);
      if (message) listeners.message(message);
      return;
    }
    const target = annotationOf(shape)?.target;
    const message = target ? find(room, target) : undefined;
    if (message) listeners.changed(message);
  });
  client.on(RoomEvent.Redaction, (_event, matrixRoom) => {
    const room = chatOf(matrixRoom.roomId);
    // Which message lost a reaction is not said once the reaction is empty.
    if (isReady && room) for (const message of matrixMessages(room)) listeners.changed(message);
  });
  client.on(RoomEvent.MyMembership, (_room, membership) => {
    if (isReady && membership === 'invite') listeners.rooms();
  });

  await loadPeople();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      client.stopClient();
      reject(new Error('Matrix did not answer'));
    }, START_MS);
    client.on(ClientEvent.Sync, (state) => {
      if (state === SyncState.Prepared) {
        clearTimeout(timer);
        isReady = true;
        resolve();
      }
      if (isReady) listeners.health(state !== SyncState.Error && state !== SyncState.Stopped);
    });
    client.startClient({ initialSyncLimit: PAGE }).catch(reject);
  });

  /** Invitations to the rooms of one's own chats are accepted unasked, and not waited for. */
  const acceptInvitation = (room: Room, matrixRoomId: string): void => {
    // Not before the invitation is here: it arrives by the sync, which then asks for the rooms.
    const membership = client.getRoom(matrixRoomId)?.getMyMembership();
    if (membership !== 'invite' && membership !== 'join') return;
    if (isIn(matrixRoomId) || joining.has(matrixRoomId)) return;
    quiet(
      join(matrixRoomId).then((joined) => {
        if (!joined) return;
        const newest = matrixMessages(room).at(-1);
        if (newest && newest.senderId !== accountId) {
          if (Date.now() - Date.parse(newest.at) < FRESH_MS) listeners.message(newest);
        }
        listeners.rooms();
      }),
    );
  };

  return {
    fromRelay,

    async rooms() {
      const list = (await chatApi.rooms()).rooms;
      for (const room of list) remember(room);
      if (list.some((r) => r.members.some((m) => !userOf.has(m)))) await loadPeople();
      for (const room of list) {
        if (room.matrixRoomId) acceptInvitation(room, room.matrixRoomId);
      }
      return list.map(summary).sort((a, b) => b.lastAt.localeCompare(a.lastAt));
    },

    async createRoom(members, title) {
      const room = await relayTransport.createRoom(members, title);
      remember(room);
      return summary(room);
    },

    async messages(roomId, before) {
      const room = await chat(roomId);
      if (before === undefined) await refreshRelay(roomId);
      return newestPage([history(roomId), matrixSource(room)], before ?? null, PAGE);
    },

    async send(roomId, text, clientId, noPreview) {
      const joined = await ready(roomId);
      const viaRelay = async () =>
        fromRelay(await relayTransport.send(roomId, text, clientId, noPreview));
      if (!joined) return viaRelay();
      let eventId: string;
      try {
        const content = { msgtype: 'm.text', body: text, ...(noPreview && { [NO_PREVIEW]: true }) };
        ({ event_id: eventId } = await client.sendEvent(
          joined.roomId,
          MESSAGE,
          content as never,
          clientId,
        ));
      } catch (error) {
        if ((error as { errcode?: string }).errcode === 'M_FORBIDDEN') return viaRelay();
        throw error;
      }
      quiet(chatApi.notify(roomId));
      const now = Date.now();
      return {
        id: ids.matrix(eventId, now),
        roomId,
        senderId: accountId,
        kind: 'text',
        text,
        noPreview,
        reactions: [],
        file: null,
        clientId,
        at: new Date(now).toISOString(),
      };
    },

    async react(roomId, messageId, emoji) {
      const ref = ids.find(messageId);
      if (ref?.source !== 'matrix') {
        const real = ref?.id ?? messageId;
        return fromRelay(await relayTransport.react(roomId, real, emoji));
      }
      const room = await chat(roomId);
      const joined = await ready(roomId);
      if (!joined) throw new Error('Not available');
      const own = eventsOf(joined).find((e) => {
        const a = annotationOf(e);
        return e.sender === session.userId && a?.target === ref.eventId && a.key === emoji;
      });
      if (own) await client.redactEvent(joined.roomId, own.id);
      else {
        await client.sendEvent(joined.roomId, REACTION, {
          'm.relates_to': { rel_type: 'm.annotation' as never, event_id: ref.eventId, key: emoji },
        });
      }
      // The answer can be there before the sync has brought it back.
      const mine = (): boolean =>
        !!find(room, ref.eventId)?.reactions.some(
          (r) => r.emoji === emoji && r.by.includes(accountId),
        );
      await synced(() => mine() === !own);
      const message = find(room, ref.eventId);
      if (!message) throw new Error('No such message');
      return message;
    },

    async read(roomId, upTo) {
      const room = await chat(roomId);
      const seen = history(roomId).loaded.filter((m) => m.id <= upTo);
      const relayUpTo = relayId(seen.at(-1)?.id);
      if (relayUpTo !== undefined) await chatApi.read(roomId, relayUpTo);
      const joined = room.matrixRoomId ? client.getRoom(room.matrixRoomId) : null;
      const latest = joined
        ?.getLiveTimeline()
        .getEvents()
        .filter((e) => e.status === null)
        .at(-1);
      if (latest) await client.sendReadReceipt(latest);
    },

    async shared(roomId) {
      const room = await chat(roomId);
      const stored = await chatApi.shared(roomId);
      const source = matrixSource(room);
      const linked = () => source.items().filter((m) => LINK.test(m.text));
      while (source.hasMore() && linked().length < LINKS_SHOWN) {
        const had = source.items().length;
        await source.more();
        if (source.items().length === had) break;
      }
      return {
        files: stored.files.map(fromRelay),
        links: [...stored.links.map(fromRelay), ...linked()]
          .sort((a, b) => b.id - a.id)
          .slice(0, LINKS_SHOWN),
      };
    },

    async membersAdded(roomId) {
      for (const room of (await chatApi.rooms()).rooms) remember(room);
      if (chats.get(roomId)?.matrixRoomId) await ready(roomId);
    },

    dispose() {
      client.removeAllListeners();
      client.stopClient();
    },
  };
}
