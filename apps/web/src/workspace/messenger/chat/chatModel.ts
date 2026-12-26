import type { Conversation, Reaction, TimelineItem } from '@dayflow/messenger';

/** What the chat screens decide, without React, network or clock. */

export const PAGE = 30;
/** The limit of a report, so that every message can be reported whole. */
export const MAX_TEXT = 8192;
export const UNKNOWN_NAME = 'Someone';

// ---- The list ----

export interface ListOrder {
  readonly waiting: readonly string[];
  readonly others: readonly string[];
}

const isGroupInvitation = (c: Conversation): boolean => c.isInvitation && c.kind === 'group';

export const invitationsIn = (list: readonly Conversation[]): readonly Conversation[] =>
  list.filter(isGroupInvitation);

/** The order is that of the package. An invitation to a chat of two is an ordinary chat here. */
export function orderOf(list: readonly Conversation[]): ListOrder {
  const chats = list.filter((c) => !isGroupInvitation(c));
  return {
    waiting: chats.filter((c) => c.isWaitingForMe).map((c) => c.roomId),
    others: chats.filter((c) => !c.isWaitingForMe).map((c) => c.roomId),
  };
}

/** While the list has the focus or the pointer nothing moves: chats only go away, or come last. */
export function frozenOrder(shown: ListOrder, next: ListOrder): ListOrder {
  const there = new Set([...next.waiting, ...next.others]);
  const known = new Set([...shown.waiting, ...shown.others]);
  const added = [...next.waiting, ...next.others].filter((id) => !known.has(id));
  return {
    waiting: shown.waiting.filter((id) => there.has(id)),
    others: [...shown.others.filter((id) => there.has(id)), ...added],
  };
}

/** The other person in a chat of two. After they left, the package names them no more. */
export function partnerOf(c: Conversation, me: string): string | null {
  const candidates = [...c.memberIds, c.inviterId, c.creatorId, c.last?.senderId];
  return candidates.find((id) => id != null && id !== '' && id !== me) ?? null;
}

export function titleOf(c: Conversation, me: string, nameOf: (userId: string) => string): string {
  if (c.kind === 'direct') {
    const partner = partnerOf(c, me);
    return partner === null ? UNKNOWN_NAME : nameOf(partner);
  }
  if (c.name !== null) return c.name;
  const names = c.memberIds.filter((id) => id !== me).map(nameOf);
  if (names.length === 0) return 'Group';
  if (names.length === 1) return names[0] ?? 'Group';
  if (names.length === 2) return names.join(' and ');
  const more = names.length - 2;
  return `${names.slice(0, 2).join(', ')} and ${more} ${more === 1 ? 'other' : 'others'}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
export function agoOf(at: number, now: number): string {
  const ago = now - at;
  if (ago < MINUTE) return 'now';
  if (ago < HOUR) return `${Math.floor(ago / MINUTE)} min`;
  return ago < DAY ? `${Math.floor(ago / HOUR)} h` : `${Math.floor(ago / DAY)} d`;
}

// ---- The conversation ----

export const clockTime = (at: number): string =>
  new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

const midnight = (at: number, days = 0): number => {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
};
export function dayOf(at: number, now: number): string {
  if (midnight(at) === midnight(now)) return 'Today';
  if (midnight(at) === midnight(now, -1)) return 'Yesterday';
  const isThisYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(isThisYear ? {} : { year: 'numeric' }),
  });
}

/** The first message to show at the opening: the last 30, and always the "New" line. */
export function firstShown(items: readonly TimelineItem[], newKey: string | null): string | null {
  const news = items.findIndex(({ key }) => key === newKey);
  const last = Math.max(0, items.length - PAGE);
  return items[news === -1 ? last : Math.min(last, news)]?.key ?? null;
}
export function shownFrom(
  items: readonly TimelineItem[],
  fromKey: string | null,
): readonly TimelineItem[] {
  const index = items.findIndex(({ key }) => key === fromKey);
  return index === -1 ? items.slice(-PAGE) : items.slice(index);
}
/** Thirty more, out of what is loaded. */
export function earlierKey(items: readonly TimelineItem[], fromKey: string | null): string | null {
  const index = items.findIndex(({ key }) => key === fromKey);
  return items[Math.max(0, index - PAGE)]?.key ?? null;
}

export interface Placed {
  readonly item: TimelineItem;
  /** A heading before it. */
  readonly day: string | null;
  readonly isFirstNew: boolean;
  /** Another person than before, or another day. */
  readonly startsRun: boolean;
  /** The last of this minute, so its time is shown. */
  readonly endsMinute: boolean;
}
const EVENTS: ReadonlySet<string> = new Set(['joined', 'left', 'renamed', 'missed_call']);
export const isLine = ({ body }: TimelineItem): boolean => EVENTS.has(body.kind);

export function place(
  items: readonly TimelineItem[],
  newKey: string | null,
  now: number,
): readonly Placed[] {
  return items.map((item, index) => {
    const [before, after] = [items[index - 1], items[index + 1]];
    const isNewDay = before === undefined || midnight(before.sentAt) !== midnight(item.sentAt);
    const isFirstNew = item.key === newKey;
    return {
      item,
      day: isNewDay ? dayOf(item.sentAt, now) : null,
      isFirstNew,
      startsRun: isNewDay || isFirstNew || isLine(before) || before.senderId !== item.senderId,
      endsMinute:
        after === undefined ||
        after.senderId !== item.senderId ||
        after.key === newKey ||
        isLine(after) ||
        clockTime(after.sentAt) !== clockTime(item.sentAt) ||
        midnight(after.sentAt) !== midnight(item.sentAt),
    };
  });
}

/** "Read" stands only under the last of my messages that was read. */
export const lastRead = (items: readonly TimelineItem[]): TimelineItem | null =>
  [...items].reverse().find(({ isMine, readBy }) => isMine && readBy.length > 0) ?? null;

/** What came from others since `lastKey` was the end. Nothing if the end is not known. */
export function arrivedAfter(
  items: readonly TimelineItem[],
  lastKey: string | null,
): readonly TimelineItem[] {
  const index = items.findIndex(({ key }) => key === lastKey);
  return index === -1 ? [] : items.slice(index + 1).filter((item) => !item.isMine && !isLine(item));
}

const NEAR_PX = 48;
export const isNearEnd = (box: {
  readonly scrollTop: number;
  readonly clientHeight: number;
  readonly scrollHeight: number;
}): boolean => box.scrollHeight - box.scrollTop - box.clientHeight <= NEAR_PX;

/** What the messages do when their list has changed. */
export type Move =
  | 'to_new' // the "New" line on top
  | 'to_end'
  | 'keep' // earlier ones came in above
  | 'offer' // "New messages below"
  | 'stay';
export function moveFor(
  before: { readonly first: string | null; readonly last: string | null; readonly atEnd: boolean },
  items: readonly TimelineItem[],
  newKey: string | null,
): Move {
  const [first, last] = [items[0], items.at(-1)];
  if (first === undefined || last === undefined) return 'stay';
  if (before.last === null) return items.some(({ key }) => key === newKey) ? 'to_new' : 'to_end';
  if (last.key !== before.last) {
    if (before.atEnd || last.isMine) return 'to_end';
    // One that was removed is no news.
    return arrivedAfter(items, before.last).length > 0 ? 'offer' : 'stay';
  }
  if (first.key !== before.first) return 'keep';
  return before.atEnd ? 'to_end' : 'stay';
}

export const REACTIONS: Readonly<Record<Reaction, string>> = {
  thumbs_up: 'Thumbs up',
  heart: 'Heart',
  laughing: 'Laughing',
  surprised: 'Surprised',
  sad: 'Sad',
  thank_you: 'Thank you',
};
/** "Thumbs up, 2 people, you too". */
export function reactionName(reaction: Reaction, count: number, isMineToo: boolean): string {
  const people = `${count} ${count === 1 ? 'person' : 'people'}`;
  return [REACTIONS[reaction], people, ...(isMineToo ? ['you too'] : [])].join(', ');
}

// ---- The menu of a message ----

export type MessageAction =
  | 'try_again'
  | 'discard'
  | 'reply'
  | 'react'
  | 'copy'
  | 'edit'
  | 'delete'
  | 'report'
  | 'block'
  | 'leave'
  | 'people';

export interface MenuGroup {
  readonly actions: readonly MessageAction[];
}

/** M2, "The menu". What cannot be done with this message is left out; the ways out never are. */
export function actionsFor(
  { isMine, eventId, body, delivery }: TimelineItem,
  canWrite: boolean,
): readonly [readonly MessageAction[], readonly MessageAction[]] {
  const isText = body.kind === 'text';
  const isThere = eventId !== null && (isText || body.kind === 'file');
  const failed: readonly MessageAction[] = delivery === 'not_sent' ? ['try_again', 'discard'] : [];
  const own: readonly MessageAction[] = [
    ...failed,
    ...(isThere && canWrite ? (['reply', 'react'] as const) : []),
    ...(isText ? (['copy'] as const) : []),
    ...(isMine && isThere && isText && canWrite ? (['edit'] as const) : []),
    ...(isMine && eventId !== null && body.kind !== 'deleted' ? (['delete'] as const) : []),
  ];
  return [own, isMine ? ['leave', 'people'] : ['report', 'block', 'leave']];
}
