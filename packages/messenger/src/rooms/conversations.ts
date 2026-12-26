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
import type { ChatStore } from '../chat/chat-store.js';
import { FILE_MAX_BYTES, isFileExpired, safeFileName } from '../chat/files.js';
import { type OrderedChat, orderChats, waitingSince } from '../chat/order.js';
import { createOutbox } from '../chat/outbox.js';
import type {
  Conversation,
  MessengerConversations,
  MessengerTrust,
  OutgoingContent,
  Readable,
  RelayPort,
  SendBlock,
  Unsent,
} from '../contract.js';
import { MessengerError } from '../errors.js';
import { createObservable } from '../observable.js';
import { createPeople } from '../trust/people.js';
import { newMessageId } from './content.js';
import { directRoom } from './create-room.js';
import type { FileTransfer } from './file-transfer.js';
import { createGroups } from './groups.js';
import { trailOf } from './join-up.js';
import { createNames } from './names.js';
import { createReceipts } from './receipts.js';
import { createRoomViews, kindOf } from './room-views.js';
import { createSender, resultOf } from './sender.js';

const ONLINE: ReadonlySet<SyncState | null> = new Set([
  SyncState.Prepared,
  SyncState.Syncing,
  SyncState.Catchup,
]);
const PAGE = 30;
/** With these one can write, and the message waits. */
const CAN_WAIT: ReadonlySet<SendBlock | null> = new Set([null, 'offline', 'waiting_for_member']);
/** Account data of one room: the newest message when "Nothing to answer" was pressed. */
const ANSWERED = 'my.dayflow.answered';
const SAVE_LIST_AFTER_MS = 1_000;

export interface RoomsOptions {
  readonly matrix: MatrixClient;
  readonly now: () => number;
  /** What stands in the way of this device itself, or null. */
  readonly ownBlock: Readable<SendBlock | null>;
  readonly chat: ChatStore;
  readonly relay: Pick<RelayPort, 'groupNames'>;
  readonly files: FileTransfer;
  readonly stopped: AbortSignal;
}
export interface RunningConversations {
  readonly conversations: MessengerConversations;
  readonly trust: Pick<MessengerTrust, 'person' | 'sendWithoutChecking'>;
  readonly unsent: Readable<Unsent>;
}

export function createConversations(options: RoomsOptions): RunningConversations {
  const { matrix, now, ownBlock, chat, relay, files, stopped } = options;
  const crypto = matrix.getCrypto();
  if (crypto === undefined) throw new MessengerError('no_encryption');
  const me = matrix.getSafeUserId();
  // Until the first sync has told more, the list is the one of last time.
  const list = createObservable<readonly Conversation[]>(readList(chat.get('list', '')));
  /** Deleted here. The answer of the server comes a moment later. */
  const removed = new Set<string>();
  /** Left here. The server says so a moment later. */
  const left = new Set<string>();
  const senders = new Map<string, string>();
  const askedSenders = new Set<string>();

  // ---- What is there ----

  const people = createPeople({ matrix, crypto, chat, now, onChange: () => updateList() });
  const idsOf = (room: Room, membership: string): readonly string[] =>
    room
      .getMembers()
      .filter((member) => member.membership === membership)
      .map(({ userId }) => userId)
      .sort();
  const joinedOthers = (room: Room | null): readonly string[] =>
    room === null ? [] : idsOf(room, 'join').filter((userId) => userId !== me);

  const blockOf = (room: Room): SendBlock | null => {
    if (!ONLINE.has(matrix.getSyncState())) return 'offline';
    const own = ownBlock.getSnapshot();
    if (own !== null) return own;
    const others = joinedOthers(room);
    if (room.getMyMembership() !== 'join') return 'waiting_for_member';
    if (others.length === 0) {
      return idsOf(room, 'invite').length === 0 ? 'left_alone' : 'waiting_for_member';
    }
    return others.some(people.mustBeChecked) ? 'check_contact' : null;
  };
  const receipts = createReceipts(matrix, () => views.touchAll());
  const views = createRoomViews({
    ...{ matrix, receipts, removed, senders },
    outgoingOf: (roomId) =>
      outbox.of(roomId).map(({ id, content, writtenAt, state }) => {
        const waiting = outbox.isSending(id) ? 'sending' : 'waiting';
        const delivery = state === 'failed' ? 'not_sent' : waiting;
        return { ...{ key: id, roomId, content, writtenAt }, delivery };
      }),
    onChange: () => updateList(),
  });
  /** Whose message a reply answers, if it is not loaded: the server says who, never what. */
  const askForSenders = (roomId: string): void => {
    for (const { isMine, replyTo } of views.of(roomId).items) {
      if (isMine || replyTo === null || replyTo.senderId !== null) continue;
      const { eventId } = replyTo;
      if (askedSenders.has(eventId)) continue;
      askedSenders.add(eventId);
      matrix.fetchRoomEvent(roomId, eventId).then(
        ({ sender: senderId }) => {
          if (senderId === undefined) return;
          senders.set(eventId, senderId);
          views.touch(roomId);
        },
        () => undefined,
      );
    }
  };
  const answeredIn = (room: Room): string | null => {
    const id: unknown = room.getAccountData(ANSWERED as never)?.getContent()['event_id'];
    return typeof id === 'string' ? id : null;
  };
  const chatOf = (room: Room): OrderedChat => {
    const { roomId } = room;
    const kind = kindOf(room);
    const view = views.of(roomId);
    const { items, received, name, hasNew, firstNewKey, last, missedCalls } = view;
    const [joinedIds, invitedIds] = [idsOf(room, 'join'), idsOf(room, 'invite')];
    const isInvitation = room.getMyMembership() === 'invite';
    const since = isInvitation
      ? null
      : waitingSince({ kind, items, me, answeredId: answeredIn(room) });
    if (kind === 'group' && !isInvitation) {
      askForSenders(roomId);
      names.look(roomId, joinedIds);
      groups.tell(room, received, name);
    }
    return {
      waitingSince: since,
      conversation: {
        ...{ roomId, kind, isInvitation },
        name: kind === 'group' ? (groups.nameOf(roomId, name)?.name ?? null) : null,
        creatorId: room.getCreator() ?? '',
        inviterId: isInvitation ? (room.getMember(me)?.events.member?.getSender() ?? null) : null,
        memberIds: [...joinedIds, ...invitedIds].sort(),
        ...{ joinedIds, invitedIds },
        blockedBy: blockOf(room),
        isWaitingForMe: since !== null,
        ...(since === null ? {} : { waitingSince: since }),
        ...{ hasNew, firstNewKey, last },
        ...(missedCalls === 0 ? {} : { missedCalls }),
      },
    };
  };
  const isShown = (room: Room): boolean =>
    ['join', 'invite'].includes(room.getMyMembership()) &&
    !left.has(room.roomId) &&
    chat.get('hidden', room.roomId) !== true;

  const updateList = (): void => {
    if (!matrix.isInitialSyncComplete() || stopped.aborted) return;
    const before = new Map(list.getSnapshot().map((c) => [c.roomId, c.blockedBy]));
    list.set(orderChats(matrix.getRooms().filter(isShown).map(chatOf)));
    outbox.start();
    for (const { roomId, blockedBy } of list.getSnapshot()) {
      if (blockedBy === null && before.get(roomId) !== null) outbox.wake(roomId);
    }
  };
  let saving: ReturnType<typeof setTimeout> | undefined;
  let savedRooms = '';
  const save = (): void => {
    clearTimeout(saving);
    saving = undefined;
    savedRooms = roomsNow();
    void chat.put('list', '', list.getSnapshot()).catch(() => undefined);
  };
  const roomsNow = (): string =>
    JSON.stringify(
      list
        .getSnapshot()
        .map((c) => c.roomId)
        .sort(),
    );
  list.subscribe(() => {
    // One can only write before the first sync in a chat that is in the stored list.
    if (roomsNow() !== savedRooms) save();
    else saving ??= setTimeout(save, SAVE_LIST_AFTER_MS);
  });

  matrix.on(ClientEvent.Sync, updateList);
  matrix.on(ClientEvent.Room, (room) => views.touch(room.roomId));
  matrix.on(RoomEvent.MyMembership, (room, membership) => {
    if (membership !== 'join' && membership !== 'invite') void forget(room.roomId);
    views.touch(room.roomId);
  });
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
  matrix.on(RoomEvent.AccountData, (_event, room) => views.touch(room.roomId));
  matrix.on(MatrixEventEvent.Decrypted, (event) => views.touch(event.getRoomId()));
  ownBlock.subscribe(updateList);

  // ---- Sending ----

  const openRoom = (roomId: string): Room => {
    const room = matrix.getRoom(roomId);
    if (room === null || blockOf(room) !== null) throw new MessengerError('sending_blocked');
    return room;
  };
  const sender = createSender(matrix, crypto, openRoom, (roomId) =>
    people.refresh(joinedOthers(matrix.getRoom(roomId))),
  );
  const outbox = createOutbox({
    ...{ store: chat, now },
    send: ({ id, roomId, content }) =>
      sender
        .inTurn(roomId, () => sender.send(roomId, id, content))
        .then(() => ({ kind: 'done' }) as const, resultOf),
    onChange: (roomId) => {
      countUnsent();
      views.touch(roomId);
      views.flush();
    },
  });
  const unsent = createObservable<Unsent>({ messages: 0, drafts: 0 });
  const countUnsent = (): void => {
    const drafts = [...chat.all('draft').values()].filter(
      (text) => typeof text === 'string' && text.trim() !== '',
    );
    unsent.set({ messages: outbox.count(), drafts: drafts.length });
  };
  countUnsent();
  const names = createNames({ chat, relay, stopped });
  const groups = createGroups({ matrix, chat, sender, now, stopped });
  stopped.addEventListener('abort', () => {
    outbox.stop();
    clearTimeout(saving);
  });

  /** Nothing of a chat stays that I have left. The list goes with the next change. */
  const forget = async (roomId: string): Promise<void> => {
    left.delete(roomId);
    const kinds = ['draft', 'hidden', 'group_name'] as const;
    const all = [outbox.forget(roomId), ...kinds.map((kind) => chat.remove(kind, roomId))];
    await Promise.allSettled(all);
    countUnsent();
  };

  /** The entry behind the key of an item. An edit that failed belongs to the item it changes. */
  const failedOf = (key: string): string => {
    const byItem = [...views.known()].flatMap(([roomId, { items }]) => {
      const eventId = items.find((item) => item.key === key)?.eventId;
      return outbox
        .of(roomId)
        .filter(
          ({ id, content, state }) =>
            state === 'failed' &&
            (id === key || (content.kind === 'edit' && content.target === eventId)),
        );
    });
    const entry = byItem[0];
    if (entry === undefined) throw new MessengerError('not_waiting');
    return entry.id;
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
  /** Whether a message may at least wait here. */
  const checkRoom = (roomId: string): void => {
    const room = matrix.getRoom(roomId);
    const isKnown = room !== null || list.getSnapshot().some((c) => c.roomId === roomId);
    if (!isKnown || !CAN_WAIT.has(room === null ? 'offline' : blockOf(room))) {
      throw new MessengerError('sending_blocked');
    }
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

  /** A chat of two that both are in or invited to. */
  const directWith = (userId: string): Room | undefined =>
    matrix.getRooms().find((room) => {
      const isThere = [...idsOf(room, 'join'), ...idsOf(room, 'invite')].includes(userId);
      return isShown(room) && kindOf(room) === 'direct' && isThere;
    });
  const groupOf = (roomId: string): Room => {
    const room = matrix.getRoom(roomId);
    if (room === null || kindOf(room) !== 'group') throw new MessengerError('not_possible');
    return room;
  };

  updateList();
  const conversations: MessengerConversations = {
    list,
    timeline: views.timeline,
    createDirect: async (userId) =>
      directWith(userId)?.roomId ?? (await matrix.createRoom(directRoom(userId))).room_id,
    join: async (roomId) => {
      // Whoever has joined gets messages, which a device without keys could never read.
      if (ownBlock.getSnapshot() !== null) throw new MessengerError('sending_blocked');
      await matrix.joinRoom(roomId);
    },
    send: async (roomId, content) => {
      checkRoom(roomId);
      checkContent(roomId, content);
      const id = newMessageId();
      await outbox.add(id, roomId, content);
      return id;
    },
    sendFile: async (roomId, { file, name, text, replyTo }, onProgress, stop) => {
      if (file.size > FILE_MAX_BYTES) throw new MessengerError('file_too_large');
      checkRoom(roomId);
      const locked = await files.send(file, onProgress, stop);
      // The upload took its time: the chat may be left by now, or the person has pressed "Stop".
      checkRoom(roomId);
      if (stop.aborted) throw new MessengerError('stopped');
      const id = newMessageId();
      // File and text are one message, and it is written only now that the server has the file.
      await outbox.add(id, roomId, {
        ...{ kind: 'file', name: safeFileName(name), text, ...locked },
        ...(replyTo === undefined ? {} : { replyTo }),
      });
      return id;
    },
    openFile: async (roomId, eventId, onProgress, stop) => {
      views.flush();
      const found = views.of(roomId).received.find((r) => r.eventId === eventId);
      if (found?.content.kind !== 'file') throw new MessengerError('not_possible');
      // The server may still have it, but nobody was promised more.
      if (isFileExpired(found.at, now())) throw new MessengerError('expired');
      return files.open(found.content, onProgress, stop);
    },
    retry: async (key) => outbox.retry(failedOf(key)),
    discard: async (key) => outbox.discard(failedOf(key)),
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
    nothingToAnswer: async (roomId) => {
      const newest = views
        .of(roomId)
        .items.filter((i) => i.eventId !== null)
        .at(-1);
      if (newest === undefined) return;
      const content = { event_id: newest.eventId };
      await matrix.setRoomAccountData(roomId, ANSWERED as never, content as never);
    },
    createGroup: groups.create,
    renameGroup: async (roomId, name) => {
      await groups.rename(groupOf(roomId).roomId, name, views.of(roomId).name);
      updateList();
    },
    invite: async (roomId, userId) => void (await matrix.invite(groupOf(roomId).roomId, userId)),
    removeFromGroup: async (roomId, userId) => {
      if (groupOf(roomId).getCreator() !== me || userId === me) {
        throw new MessengerError('not_possible');
      }
      // Without a reason: the server refuses one, because everybody could read it.
      await matrix.kick(roomId, userId);
    },
    leave: async (roomId) => {
      await matrix.leave(roomId);
      left.add(roomId);
      updateList();
    },
    hide: async (roomIds) => {
      await Promise.all(roomIds.map((roomId) => chat.put('hidden', roomId, true)));
      updateList();
    },
    names: names.names,
    rememberNames: names.remember,
    draft: async (roomId) => {
      const text = chat.get('draft', roomId);
      return typeof text === 'string' ? text : '';
    },
    setDraft: async (roomId, text) => {
      await (text === '' ? chat.remove('draft', roomId) : chat.put('draft', roomId, text));
      countUnsent();
    },
  };
  return {
    conversations,
    unsent,
    trust: { person: people.person, sendWithoutChecking: people.sendWithoutChecking },
  };
}

/** Written by this package, encrypted. Nothing can be sent before the first sync. */
const readList = (value: unknown): readonly Conversation[] =>
  Array.isArray(value)
    ? (value as readonly Conversation[]).map((c) => ({ ...c, blockedBy: 'offline' }))
    : [];
