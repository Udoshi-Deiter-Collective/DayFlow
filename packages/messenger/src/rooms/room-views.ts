import type { MatrixClient, Room } from 'matrix-js-sdk';
import type { Conversation, Readable, TimelineBody, TimelineItem } from '../contract.js';
import { createObservable, isSameData, type Observable } from '../observable.js';
import { ROOM_KIND } from './create-room.js';
import { type GroupName, joinUp, type Received } from './join-up.js';
import type { Receipts } from './receipts.js';
import { type Outgoing, receivedFrom } from './timeline.js';

/** What a room shows, worked out once for each change. */
export interface RoomView {
  readonly received: readonly Received[];
  readonly items: readonly TimelineItem[];
  readonly name: GroupName | null;
  readonly hasNew: boolean;
  readonly missedCalls: number;
  readonly firstNewKey: string | null;
  readonly last: Conversation['last'];
}

/** Lines about people and names, and what is gone, make nothing new. */
const NO_MESSAGE: ReadonlySet<TimelineBody['kind']> = new Set([
  ...(['joined', 'left', 'renamed', 'deleted'] as const),
]);
export const isMessage = ({ body }: TimelineItem): boolean => !NO_MESSAGE.has(body.kind);

/** Of a file: what was written to go with it, or else its name. */
const textOfLast = (body: TimelineBody): string | null => {
  if (body.kind === 'text') return body.text;
  if (body.kind === 'missed_call') return 'Missed call';
  if (body.kind !== 'file') return null;
  return body.text.trim() === '' ? body.name : body.text;
};

export const kindOf = (room: Room): Conversation['kind'] =>
  room.currentState.getStateEvents('m.room.create', '')?.getContent()[ROOM_KIND] === 'direct'
    ? 'direct'
    : 'group';

export interface RoomViewsOptions {
  readonly matrix: MatrixClient;
  readonly receipts: Pick<Receipts, 'readsOf' | 'myPosition'>;
  readonly outgoingOf: (roomId: string) => readonly Outgoing[];
  readonly removed: ReadonlySet<string>;
  readonly senders: ReadonlyMap<string, string>;
  /** After the views have changed. */
  readonly onChange: () => void;
}

export interface RoomViews {
  of(roomId: string): RoomView;
  known(): ReadonlyMap<string, RoomView>;
  timeline(roomId: string): Readable<readonly TimelineItem[]>;
  /** Something in this room changed. Many changes in a row are worked out once. */
  touch(roomId: string | undefined): void;
  touchAll(): void;
  /** Works out now what `touch` has put off. */
  flush(): void;
}

export function createRoomViews(options: RoomViewsOptions): RoomViews {
  const { matrix, receipts, outgoingOf, removed, senders, onChange } = options;
  const me = matrix.getSafeUserId();
  const views = new Map<string, RoomView>();
  const timelines = new Map<string, Observable<readonly TimelineItem[]>>();
  let touched: ReadonlySet<string> = new Set();
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** By room. At most as long as a call rings. */
  const ringing = new Map<string, ReturnType<typeof setTimeout>>();

  const workOut = (roomId: string): RoomView => {
    const room = matrix.getRoom(roomId);
    // Before the first sync there is no room yet, but there may be messages that wait.
    const events = room?.getLiveTimeline().getEvents() ?? [];
    const groupCreator = room && kindOf(room) === 'group' ? (room.getCreator() ?? '') : null;
    // A call that rings now is worked out again when the ringing is over.
    clearTimeout(ringing.get(roomId));
    const onRinging = (msLeft: number): void => {
      clearTimeout(ringing.get(roomId));
      ringing.set(
        roomId,
        setTimeout(() => touch(roomId), msLeft),
      );
    };
    const received = receivedFrom(events, outgoingOf(roomId), {
      ...{ me, groupCreator, removed, onRinging },
    });
    const positionOf = new Map(
      received.flatMap((r) => (r.eventId === null ? [] : [[r.eventId, r.position] as const])),
    );
    for (const [index, event] of events.entries()) positionOf.set(event.getId() ?? '', index);
    const reads = room === null ? [] : receipts.readsOf(room, positionOf);
    const joined = joinUp(received, { me, reads, senders });

    // An item that did not change stays the same object, so that only the others are drawn again.
    const old = new Map(views.get(roomId)?.items.map((item) => [item.key, item]));
    const items = joined.items.map((item) => {
      const same = old.get(item.key);
      return same !== undefined && isSameData(same, item) ? same : item;
    });
    const mine = room === null ? -1 : receipts.myPosition(room, positionOf);
    const firstNew = items.find(
      (item) =>
        !item.isMine && isMessage(item) && (positionOf.get(item.eventId ?? '') ?? -1) > mine,
    );
    const last = items.filter(isMessage).at(-1);
    const missedCalls = items.filter(
      (item) =>
        item.body.kind === 'missed_call' && (positionOf.get(item.eventId ?? '') ?? -1) > mine,
    ).length;
    return {
      ...{ received, items, name: joined.name, missedCalls },
      ...{ hasNew: firstNew !== undefined, firstNewKey: firstNew?.key ?? null },
      last:
        last === undefined
          ? null
          : {
              senderId: last.senderId,
              text: textOfLast(last.body),
              at: last.sentAt,
            },
    };
  };
  const touch = (roomId: string | undefined): void => {
    if (roomId === undefined) return;
    touched = new Set([...touched, roomId]);
    schedule();
  };
  const of = (roomId: string): RoomView => {
    const known = views.get(roomId);
    if (known !== undefined) return known;
    const made = workOut(roomId);
    views.set(roomId, made);
    return made;
  };
  const flush = (): void => {
    clearTimeout(timer);
    timer = undefined;
    const rooms = touched;
    touched = new Set();
    for (const roomId of rooms) {
      const view = workOut(roomId);
      views.set(roomId, view);
      timelines.get(roomId)?.set(view.items);
    }
    onChange();
  };
  const schedule = (): void => {
    timer ??= setTimeout(flush, 0);
  };

  return {
    of,
    known: () => views,
    flush,
    timeline: (roomId) => {
      const known = timelines.get(roomId);
      if (known !== undefined) return known;
      const made = createObservable(of(roomId).items);
      timelines.set(roomId, made);
      return made;
    },
    touch,
    touchAll: () => {
      touched = new Set([...touched, ...views.keys()]);
      schedule();
    },
  };
}
