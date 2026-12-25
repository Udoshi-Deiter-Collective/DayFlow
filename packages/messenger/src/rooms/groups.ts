import type { MatrixClient, Room } from 'matrix-js-sdk';
import type { ChatStore } from '../chat/chat-store.js';
import { MessengerError } from '../errors.js';
import { groupNameOf, newMessageId } from './content.js';
import { groupRoom } from './create-room.js';
import type { GroupName, Received } from './join-up.js';
import type { Sender } from './sender.js';

const MOST_PEOPLE = 10;
const TRY_AGAIN_MS = 30_000;

/** The name of a group is a message. Whoever joins later could not read it, so it is sent again. */
export interface Groups {
  create(name: string, userIds: readonly string[]): Promise<string>;
  /** The newest name that this device has seen. */
  nameOf(roomId: string, shown: GroupName | null): GroupName | null;
  /**
   * Gives the group another name, as a message that only its people can read. Everybody in the
   * group may: the chat says who it was. The same name again does nothing.
   */
  rename(roomId: string, name: string, shown: GroupName | null): Promise<void>;
  /** Sends the name if somebody whom I invited has joined since it was sent last. */
  tell(room: Room, received: readonly Received[], shown: GroupName | null): void;
}

export interface GroupsOptions {
  readonly matrix: MatrixClient;
  readonly chat: Pick<ChatStore, 'get' | 'put'>;
  readonly sender: Pick<Sender, 'inTurn' | 'send'>;
  readonly now: () => number;
  readonly stopped: AbortSignal;
}

const readName = (value: unknown): GroupName | null => {
  const name = value as GroupName | null | undefined;
  return typeof name?.name === 'string' && typeof name.setAt === 'number' ? name : null;
};

/** The last one whom I invited and who has joined after the name was sent. */
export function joinedWithoutName(
  room: Pick<Room, 'getLiveTimeline' | 'getMember'>,
  received: readonly Received[],
  me: string,
): string | null {
  const names = received.filter((r) => r.eventId !== null && r.content.kind === 'group_name');
  const lastName = Math.max(-1, ...names.map(({ position }) => position));
  const joined = room
    .getLiveTimeline()
    .getEvents()
    .filter((event, position) => {
      if (position <= lastName || event.getType() !== 'm.room.member') return false;
      const { prev_sender: inviter } = event.getUnsigned() as { readonly prev_sender?: unknown };
      const isJoin =
        event.getContent()['membership'] === 'join' &&
        event.getPrevContent()['membership'] === 'invite';
      const userId = event.getStateKey() ?? '';
      return isJoin && inviter === me && room.getMember(userId)?.membership === 'join';
    });
  return joined.at(-1)?.getId() ?? null;
}

export function createGroups({ matrix, chat, sender, now, stopped }: GroupsOptions): Groups {
  const me = matrix.getSafeUserId();
  /** By room: the join after which the name was sent, or is being sent. */
  const told = new Map<string, string>();

  const nameOf = (roomId: string, shown: GroupName | null): GroupName | null => {
    const stored = readName(chat.get('group_name', roomId));
    if (shown === null || (stored !== null && stored.setAt >= shown.setAt)) return stored;
    void chat.put('group_name', roomId, shown).catch(() => undefined);
    return shown;
  };

  const tell: Groups['tell'] = (room, received, shown) => {
    const { roomId } = room;
    const name = nameOf(roomId, shown);
    const join = joinedWithoutName(room, received, me);
    if (name === null || join === null || told.get(roomId) === join || stopped.aborted) return;
    told.set(roomId, join);
    void sender
      .inTurn(roomId, () => sender.send(roomId, newMessageId(), { kind: 'group_name', ...name }))
      .catch(() => {
        const timer = setTimeout(() => {
          told.delete(roomId);
          tell(room, received, shown);
        }, TRY_AGAIN_MS);
        stopped.addEventListener('abort', () => clearTimeout(timer), { once: true });
      });
  };

  return {
    nameOf,
    tell,
    rename: async (roomId, name, shown) => {
      const given = groupNameOf(name);
      if (given === '' || stopped.aborted) throw new MessengerError('not_possible');
      const current = nameOf(roomId, shown);
      if (current?.name === given) return;
      // Newer than the name before, whatever this device's clock says.
      const next = { name: given, setAt: Math.max(now(), (current?.setAt ?? 0) + 1) };
      await sender.inTurn(roomId, () =>
        sender.send(roomId, newMessageId(), { kind: 'group_name', ...next }),
      );
      await chat.put('group_name', roomId, next);
    },
    create: async (name, userIds) => {
      const people = [...new Set(userIds)].filter((userId) => userId !== me);
      if (people.length === 0 || people.length > MOST_PEOPLE) {
        throw new MessengerError('not_possible');
      }
      const { room_id: roomId } = await matrix.createRoom(groupRoom(people));
      const given = groupNameOf(name);
      if (given !== '') await chat.put('group_name', roomId, { name: given, setAt: now() });
      return roomId;
    },
  };
}
