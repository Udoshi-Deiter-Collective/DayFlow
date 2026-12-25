import {
  ClientEvent,
  type MatrixClient,
  MatrixEventEvent,
  type Room,
  RoomEvent,
  RoomMemberEvent,
  RoomStateEvent,
  SyncState,
} from 'matrix-js-sdk';
import type {
  Conversation,
  Delivery,
  MessengerConversations,
  OutgoingContent,
  Readable,
  SendBlock,
} from '../contract.js';
import { MessengerError } from '../errors.js';
import { createObservable } from '../observable.js';
import { newMessageId } from './content.js';
import { directRoom } from './create-room.js';
import { trailOf } from './join-up.js';
import { createReceipts } from './receipts.js';
import { createRoomViews, kindOf } from './room-views.js';
import { createSender } from './sender.js';
import type { Outgoing } from './timeline.js';

const ONLINE: ReadonlySet<SyncState | null> = new Set([
  SyncState.Prepared,
  SyncState.Syncing,
  SyncState.Catchup,
]);
const PAGE = 30;

/** What works so far. The rest comes with plan 04-03. */
export type OpenedConversations = Omit<
  MessengerConversations,
  | 'nothingToAnswer'
  | 'createGroup'
  | 'invite'
  | 'removeFromGroup'
  | 'leave'
  | 'hide'
  | 'draft'
  | 'setDraft'
>;

export interface RoomsOptions {
  readonly matrix: MatrixClient;
  readonly now: () => number;
  /** What stands in the way of this device itself, or null. */
  readonly ownBlock: Readable<SendBlock | null>;
}

export function createConversations({ matrix, now, ownBlock }: RoomsOptions): OpenedConversations {
  const crypto = matrix.getCrypto();
  if (crypto === undefined) throw new MessengerError('no_encryption');
  const me = matrix.getSafeUserId();
  const list = createObservable<readonly Conversation[]>([]);
  let outgoing: ReadonlyMap<string, Outgoing> = new Map();
  /** Deleted here. The answer of the server comes a moment later. */
  const removed = new Set<string>();

  // ---- What is there ----

  const blockOf = (room: Room): SendBlock | null => {
    if (!ONLINE.has(matrix.getSyncState())) return 'offline';
    const own = ownBlock.getSnapshot();
    if (own !== null) return own;
    const hasOthers = room.getJoinedMembers().some(({ userId }) => userId !== me);
    return room.getMyMembership() === 'join' && hasOthers ? null : 'waiting_for_member';
  };
  const receipts = createReceipts(matrix, () => views.touchAll());
  const views = createRoomViews({
    ...{ matrix, receipts, removed },
    outgoingOf: (roomId) => [...outgoing.values()].filter((o) => o.roomId === roomId),
    onChange: () => updateList(),
  });
  const conversationOf = (room: Room): Conversation => {
    const { name, hasNew, firstNewKey, last } = views.of(room.roomId);
    const idsOf = (membership: string): readonly string[] =>
      room
        .getMembers()
        .filter((member) => member.membership === membership)
        .map(({ userId }) => userId)
        .sort();
    const [joinedIds, invitedIds] = [idsOf('join'), idsOf('invite')];
    const isInvitation = room.getMyMembership() === 'invite';
    return {
      roomId: room.roomId,
      kind: kindOf(room),
      name: name?.name ?? null,
      creatorId: room.getCreator() ?? '',
      isInvitation,
      inviterId: isInvitation ? (room.getMember(me)?.events.member?.getSender() ?? null) : null,
      memberIds: [...joinedIds, ...invitedIds].sort(),
      ...{ joinedIds, invitedIds },
      blockedBy: blockOf(room),
      isWaitingForMe: false,
      ...{ hasNew, firstNewKey, last },
    };
  };
  const updateList = (): void =>
    list.set(
      matrix
        .getRooms()
        .filter((room) => ['join', 'invite'].includes(room.getMyMembership()))
        .map(conversationOf),
    );

  matrix.on(ClientEvent.Sync, updateList);
  matrix.on(ClientEvent.Room, (room) => views.touch(room.roomId));
  matrix.on(RoomEvent.MyMembership, (room) => views.touch(room.roomId));
  matrix.on(RoomStateEvent.Events, (event) => views.touch(event.getRoomId()));
  matrix.on(RoomMemberEvent.Membership, (_event, { roomId, userId, membership }) => {
    if (membership === 'join' && userId !== me) sender.joined(roomId, userId);
    views.touch(roomId);
  });
  matrix.on(RoomEvent.Timeline, (event) => views.touch(event.getRoomId()));
  matrix.on(RoomEvent.TimelineReset, (room) => views.touch(room?.roomId));
  matrix.on(RoomEvent.LocalEchoUpdated, (_event, room) => views.touch(room.roomId));
  matrix.on(RoomEvent.Redaction, (_event, room) => views.touch(room.roomId));
  matrix.on(RoomEvent.Receipt, (_event, room) => views.touch(room.roomId));
  matrix.on(MatrixEventEvent.Decrypted, (event) => views.touch(event.getRoomId()));
  ownBlock.subscribe(updateList);

  // ---- Sending ----

  const openRoom = (roomId: string): Room => {
    const room = matrix.getRoom(roomId);
    if (room === null || blockOf(room) !== null) throw new MessengerError('sending_blocked');
    return room;
  };
  const sender = createSender(matrix, crypto, openRoom);

  const change = (key: string, entry: Outgoing | null): void => {
    const roomId = entry?.roomId ?? outgoing.get(key)?.roomId;
    outgoing =
      entry === null
        ? new Map([...outgoing].filter(([k]) => k !== key))
        : new Map([...outgoing, [key, entry]]);
    views.touch(roomId);
    views.flush();
  };
  const setDelivery = (key: string, delivery: Delivery): void => {
    const entry = outgoing.get(key);
    if (entry !== undefined) change(key, { ...entry, delivery });
  };
  const deliver = async ({ key, roomId, content }: Outgoing): Promise<void> => {
    if (!outgoing.has(key)) return; // discarded while it waited
    try {
      setDelivery(key, 'sending');
      await sender.send(roomId, key, content);
      change(key, null);
    } catch {
      // A refusal and an outage look the same (D-18).
      setDelivery(key, 'not_sent');
    }
  };
  const enqueue = (entry: Outgoing): void => {
    change(entry.key, entry);
    void sender.inTurn(entry.roomId, () => deliver(entry));
  };
  /** The message behind the key of an item. An edit that failed belongs to the item it changes. */
  const failedOf = (key: string): Outgoing => {
    const failed = [...outgoing.values()].filter((o) => o.delivery === 'not_sent');
    const isEditOf = ({ roomId, content }: Outgoing): boolean =>
      content.kind === 'edit' &&
      views.of(roomId).items.some((i) => i.key === key && i.eventId === content.target);
    const entry = failed.find((o) => o.key === key) ?? failed.find(isEditOf);
    if (entry === undefined) throw new MessengerError('not_waiting');
    return entry;
  };
  const trail = (roomId: string, eventId: string) => {
    views.flush();
    return trailOf(views.of(roomId).received, me, eventId);
  };
  const checkContent = (roomId: string, content: OutgoingContent): void => {
    if (content.kind !== 'edit') return;
    const target = trail(roomId, content.target);
    if (target?.isMine !== true || target.isRemoved) throw new MessengerError('not_yours');
  };

  const redact = async (roomId: string, eventId: string): Promise<void> => {
    await sender.redact(roomId, eventId);
    removed.add(eventId);
    views.touch(roomId);
  };
  const deleteForEveryone = async (roomId: string, eventId: string): Promise<void> => {
    const target = trail(roomId, eventId);
    if (target?.isMine !== true) throw new MessengerError('not_yours');
    const room = matrix.getRoom(roomId);
    const block = room === null ? 'offline' : blockOf(room);
    if (block === 'offline') throw new MessengerError('no_answer');
    // Whatever else keeps a message from leaving must not keep one from being deleted. Then the
    // others see that it is gone, but no line about it.
    if (!target.isAnnounced && !target.isRemoved && block === null) {
      await sender.send(roomId, newMessageId(), { kind: 'deletion', target: eventId });
    }
    // The edits first: they hold the text too, and only their message leads to them.
    for (const id of target.rest) await redact(roomId, id);
    if (!target.isRemoved) await redact(roomId, eventId);
  };

  /** Loads until there are enough new items, because a reaction or an edit is none. */
  const showEarlier = async (roomId: string): Promise<'more' | 'all'> => {
    const room = matrix.getRoom(roomId);
    if (room === null) throw new MessengerError('no_answer');
    const count = async (): Promise<number> => {
      const events = room.getLiveTimeline().getEvents();
      await Promise.all(
        events.map((e) => (e.isBeingDecrypted() ? e.getDecryptionPromise() : null)),
      );
      views.touch(roomId);
      views.flush();
      return views.of(roomId).items.length;
    };
    const before = await count();
    while (room.oldState.paginationToken !== null) {
      await matrix.scrollback(room, PAGE);
      if ((await count()) - before >= PAGE) break;
    }
    return room.oldState.paginationToken === null ? 'all' : 'more';
  };

  updateList();
  return {
    list,
    timeline: views.timeline,
    createDirect: async (userId) => (await matrix.createRoom(directRoom(userId))).room_id,
    join: async (roomId) => {
      // Whoever has joined gets messages, which a device without keys could never read.
      if (ownBlock.getSnapshot() !== null) throw new MessengerError('sending_blocked');
      await matrix.joinRoom(roomId);
    },
    send: async (roomId, content) => {
      openRoom(roomId);
      checkContent(roomId, content);
      const key = newMessageId();
      enqueue({ key, roomId, content, writtenAt: now(), delivery: 'encrypting' });
      return key;
    },
    retry: async (key) => {
      const entry = failedOf(key);
      openRoom(entry.roomId);
      enqueue({ ...entry, delivery: 'encrypting' });
    },
    discard: async (key) => change(failedOf(key).key, null),
    react: (roomId, eventId, reaction) =>
      sender.inTurn(roomId, async () => {
        const target = trail(roomId, eventId);
        if (target === null || target.isRemoved) throw new MessengerError('not_yours');
        const own = target.reactions.filter((r) => r.reaction === reaction);
        for (const { eventId: id } of own) await redact(roomId, id);
        if (own.length > 0) return;
        await sender.send(roomId, newMessageId(), { kind: 'reaction', target: eventId, reaction });
      }),
    deleteForEveryone: (roomId, eventId) =>
      sender.inTurn(roomId, () => deleteForEveryone(roomId, eventId)),
    showEarlier,
    markRead: async (roomId) => {
      views.flush();
      const shown = views
        .of(roomId)
        .items.filter((i) => i.eventId !== null)
        .at(-1)?.eventId;
      const event = matrix.getRoom(roomId)?.findEventById(shown ?? '');
      if (event !== undefined) await receipts.mark(event);
    },
    readMarks: receipts.readMarks,
    setReadMarks: receipts.setReadMarks,
  };
}
