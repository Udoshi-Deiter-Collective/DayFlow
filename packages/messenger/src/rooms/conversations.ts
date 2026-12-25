import {
  ClientEvent,
  EventStatus,
  type MatrixClient,
  type MatrixEvent,
  MatrixEventEvent,
  MsgType,
  type Room,
  RoomEvent,
  RoomMemberEvent,
  RoomStateEvent,
  SyncState,
} from 'matrix-js-sdk';
import type {
  Conversation,
  MessengerConversations,
  Readable,
  SendBlock,
  TimelineItem,
} from '../contract.js';
import { MessengerError } from '../errors.js';
import { createObservable, isSameData, type Observable } from '../observable.js';
import { directRoom, ROOM_KIND } from './create-room.js';
import { createFreshKeys } from './fresh-keys.js';
import { keyOf, type Outgoing, timelineItems } from './timeline.js';

const ONLINE: ReadonlySet<SyncState | null> = new Set([
  SyncState.Prepared,
  SyncState.Syncing,
  SyncState.Catchup,
]);

/** What works so far. The rest comes with the next steps of plans 04-01 and 04-03. */
export type OpenedConversations = Pick<
  MessengerConversations,
  'list' | 'timeline' | 'createDirect' | 'join' | 'send' | 'retry' | 'discard'
>;

export interface RoomsOptions {
  readonly matrix: MatrixClient;
  readonly now: () => number;
  /** What stands in the way of this device itself, or null. */
  readonly ownBlock: Readable<SendBlock | null>;
}

const kindOf = (room: Room): Conversation['kind'] =>
  room.currentState.getStateEvents('m.room.create', '')?.getContent()[ROOM_KIND] === 'direct'
    ? 'direct'
    : 'group';

export function createConversations({ matrix, now, ownBlock }: RoomsOptions): OpenedConversations {
  const crypto = matrix.getCrypto();
  if (crypto === undefined) throw new MessengerError('no_encryption');
  const me = matrix.getSafeUserId();
  const freshKeys = createFreshKeys(matrix, crypto);
  const list = createObservable<readonly Conversation[]>([]);
  const timelines = new Map<string, Observable<readonly TimelineItem[]>>();
  let outgoing: ReadonlyMap<string, Outgoing> = new Map();
  /** One message of a room after the other, so that they arrive in the order they were written. */
  const queues = new Map<string, Promise<void>>();

  // ---- What is there ----

  const joinedOthers = (room: Room): boolean =>
    room.getJoinedMembers().some(({ userId }) => userId !== me);
  const blockOf = (room: Room): SendBlock | null => {
    if (!ONLINE.has(matrix.getSyncState())) return 'offline';
    const own = ownBlock.getSnapshot();
    if (own !== null) return own;
    return room.getMyMembership() === 'join' && joinedOthers(room) ? null : 'waiting_for_member';
  };
  const conversationOf = (room: Room): Conversation => ({
    roomId: room.roomId,
    kind: kindOf(room),
    name: null,
    creatorId: room.getCreator() ?? '',
    inviterId: null,
    joinedIds: [],
    invitedIds: [],
    ...{ isWaitingForMe: false, hasNew: false, firstNewKey: null, last: null },
    isInvitation: room.getMyMembership() === 'invite',
    memberIds: room
      .getMembers()
      .filter(({ membership }) => membership === 'join' || membership === 'invite')
      .map(({ userId }) => userId)
      .sort(),
    blockedBy: blockOf(room),
  });
  const updateList = (): void =>
    list.set(
      matrix
        .getRooms()
        .filter((room) => ['join', 'invite'].includes(room.getMyMembership()))
        .map(conversationOf),
    );

  const itemsOf = (roomId: string, before: readonly TimelineItem[]): readonly TimelineItem[] => {
    const events = matrix.getRoom(roomId)?.getLiveTimeline().getEvents() ?? [];
    const old = new Map(before.map((item) => [item.key, item]));
    // An item that did not change stays the same object, so that only the others are drawn again.
    return timelineItems(events, outgoing, roomId, me).map((item) => {
      const same = old.get(item.key);
      return same !== undefined && isSameData(same, item) ? same : item;
    });
  };
  const updateTimeline = (roomId: string | undefined): void => {
    if (roomId === undefined) return;
    const timeline = timelines.get(roomId);
    timeline?.set(itemsOf(roomId, timeline.getSnapshot()));
  };
  const timeline = (roomId: string): Readable<readonly TimelineItem[]> => {
    const known = timelines.get(roomId);
    if (known !== undefined) return known;
    const made = createObservable(itemsOf(roomId, []));
    timelines.set(roomId, made);
    return made;
  };

  matrix.on(ClientEvent.Sync, updateList);
  matrix.on(ClientEvent.Room, updateList);
  matrix.on(RoomEvent.MyMembership, updateList);
  matrix.on(RoomStateEvent.Events, updateList);
  matrix.on(RoomMemberEvent.Membership, (_event, { roomId, userId, membership }) => {
    if (membership === 'join' && userId !== me) freshKeys.joined(roomId, userId);
    updateList();
  });
  matrix.on(RoomEvent.Timeline, (event) => updateTimeline(event.getRoomId()));
  matrix.on(RoomEvent.TimelineReset, (room) => updateTimeline(room?.roomId));
  matrix.on(RoomEvent.LocalEchoUpdated, (_event, room) => updateTimeline(room.roomId));
  matrix.on(RoomEvent.Redaction, (_event, room) => updateTimeline(room.roomId));
  matrix.on(MatrixEventEvent.Decrypted, (event) => updateTimeline(event.getRoomId()));
  ownBlock.subscribe(updateList);

  // ---- Sending ----

  const change = (key: string, entry: Outgoing | null): void => {
    const roomId = entry?.roomId ?? outgoing.get(key)?.roomId;
    const others = [...outgoing].filter(([k]) => k !== key);
    outgoing = new Map(entry === null ? others : [...others, [key, entry]]);
    updateTimeline(roomId);
  };
  const eventOf = ({ key, roomId }: Outgoing): MatrixEvent | undefined =>
    matrix
      .getRoom(roomId)
      ?.getLiveTimeline()
      .getEvents()
      .find((event) => event.getSender() === me && keyOf(event) === key);

  /** The room, if a message may leave now. */
  const openRoom = (roomId: string): Room => {
    const room = matrix.getRoom(roomId);
    if (room === null || blockOf(room) !== null) throw new MessengerError('sending_blocked');
    // The SDK sends plain text to a room that it does not take for encrypted.
    if (!room.hasEncryptionStateEvent()) throw new MessengerError('sending_blocked');
    return room;
  };

  const deliver = async (entry: Outgoing): Promise<void> => {
    if (!outgoing.has(entry.key)) return; // discarded while it waited
    try {
      openRoom(entry.roomId);
      await freshKeys.prepare(entry.roomId);
      const room = openRoom(entry.roomId);
      if (!outgoing.has(entry.key)) return;
      const event = eventOf(entry);
      // The key is the transaction ID, so a message that arrived the first time stays one message.
      if (event === undefined) {
        const content = { msgtype: MsgType.Text as const, body: entry.text };
        await matrix.sendMessage(entry.roomId, content, entry.key);
      } else if (event.status === EventStatus.NOT_SENT) {
        await matrix.resendEvent(event, room);
      }
      change(entry.key, null);
    } catch {
      // A refusal and an outage look the same (D-18).
      if (outgoing.has(entry.key)) change(entry.key, { ...entry, hasFailed: true });
    }
  };
  const enqueue = (entry: Outgoing): void => {
    change(entry.key, entry);
    const before = queues.get(entry.roomId) ?? Promise.resolve();
    queues.set(
      entry.roomId,
      before.then(() => deliver(entry)),
    );
  };

  updateList();
  return {
    list,
    timeline,
    createDirect: async (userId) => (await matrix.createRoom(directRoom(userId))).room_id,
    join: async (roomId) => {
      // Whoever has joined gets messages, which a device without keys could never read.
      if (ownBlock.getSnapshot() !== null) throw new MessengerError('sending_blocked');
      await matrix.joinRoom(roomId);
    },
    send: async (roomId, { text }) => {
      openRoom(roomId);
      const key = matrix.makeTxnId();
      enqueue({ key, roomId, text, writtenAt: now(), hasFailed: false });
      return key;
    },
    retry: async (key) => {
      const entry = outgoing.get(key);
      if (entry?.hasFailed !== true) throw new MessengerError('not_waiting');
      openRoom(entry.roomId);
      enqueue({ ...entry, hasFailed: false });
    },
    discard: async (key) => {
      const entry = outgoing.get(key);
      if (entry?.hasFailed !== true) throw new MessengerError('not_waiting');
      const event = eventOf(entry);
      if (event?.status === EventStatus.NOT_SENT) matrix.cancelPendingEvent(event);
      change(key, null);
    },
  };
}
