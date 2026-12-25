import type { Conversation, TimelineItem } from '@dayflow/messenger';
import { describe, expect, it } from 'vitest';
import {
  actionsFor,
  agoOf,
  arrivedAfter,
  dayOf,
  earlierKey,
  firstShown,
  frozenOrder,
  invitationsIn,
  lastRead,
  moveFor,
  orderOf,
  partnerOf,
  place,
  reactionName,
  shownFrom,
  titleOf,
} from './chatModel';

const at = (day: number, hour: number, minute = 0): number =>
  new Date(2026, 11, day, hour, minute).getTime();
const item = (key: string, more: Partial<TimelineItem> = {}): TimelineItem => ({
  key,
  eventId: `$${key}`,
  senderId: 'ben',
  isMine: more.senderId === 'me',
  sentAt: at(24, 12),
  body: { kind: 'text', text: key },
  delivery: null,
  replyTo: null,
  isEdited: false,
  readBy: [],
  reactions: [],
  ...more,
});
const many = (count: number): readonly TimelineItem[] =>
  Array.from({ length: count }, (_, i) => item(`k${i}`));
const keys = (items: readonly TimelineItem[]): readonly string[] => items.map(({ key }) => key);
const chat = (roomId: string, more: Partial<Conversation> = {}): Conversation => ({
  roomId,
  kind: 'direct',
  name: null,
  creatorId: 'me',
  isInvitation: false,
  inviterId: null,
  memberIds: ['ben', 'me'],
  joinedIds: ['ben', 'me'],
  invitedIds: [],
  blockedBy: null,
  isWaitingForMe: false,
  hasNew: false,
  firstNewKey: null,
  last: null,
  ...more,
});

describe('the list', () => {
  it('has the waiting chats first, in the order of the package', () => {
    const group = chat('g', { kind: 'group', isInvitation: true });
    const list = [
      chat('a', { isWaitingForMe: true }),
      chat('b'),
      chat('c', { isWaitingForMe: true }),
      group,
      chat('d', { isInvitation: true }),
    ];
    expect(orderOf(list)).toEqual({ waiting: ['a', 'c'], others: ['b', 'd'] });
    expect(invitationsIn(list)).toEqual([group]);
  });

  it('does not move while it is frozen: chats only go, or come last', () => {
    const shown = { waiting: ['a'], others: ['b', 'c'] };
    expect(frozenOrder(shown, { waiting: ['c', 'x'], others: ['b'] })).toEqual({
      waiting: [],
      others: ['b', 'c', 'x'],
    });
  });

  it('names a chat, also after the other person left', () => {
    const nameOf = (id: string): string => id.toUpperCase();
    expect(titleOf(chat('a'), 'me', nameOf)).toBe('BEN');
    const left = chat('a', { memberIds: ['me'], creatorId: 'ben' });
    expect(titleOf(left, 'me', nameOf)).toBe('BEN');
    const wrote = { senderId: 'ben', text: 'x', at: 1 };
    expect(partnerOf(chat('a', { memberIds: ['me'], last: wrote }), 'me')).toBe('ben');
    expect(titleOf(chat('a', { memberIds: ['me'] }), 'me', nameOf)).toBe('Someone');
    const group = (...memberIds: string[]) =>
      titleOf(chat('g', { kind: 'group', memberIds }), 'me', nameOf);
    expect(group('ann', 'ben', 'me')).toBe('ANN and BEN');
    expect(group('ann', 'ben', 'cem', 'me')).toBe('ANN, BEN and 1 other');
    expect(group('a', 'b', 'c', 'd', 'e', 'me')).toBe('A, B and 3 others');
  });

  it('says how long ago', () => {
    const ago = (ms: number) => agoOf(0, ms);
    expect([ago(-5), ago(59_000), ago(120_000), ago(7_200_000), ago(200_000_000)]).toEqual([
      'now',
      'now',
      '2 min',
      '2 h',
      '2 d',
    ]);
  });
});

describe('the conversation', () => {
  it('opens with 30 messages, or at the "New" line', () => {
    const items = many(75);
    expect(firstShown(items, null)).toBe('k45');
    expect(firstShown(items, 'k10')).toBe('k10');
    expect(firstShown(items, 'k70')).toBe('k45');
    expect(firstShown([], null)).toBeNull();
    expect(shownFrom(items, 'k45')).toHaveLength(30);
    expect(earlierKey(items, 'k45')).toBe('k15');
    expect(earlierKey(items, 'k15')).toBe('k0');
  });

  it('puts days, the "New" line and times where they belong', () => {
    const now = at(24, 18);
    const placed = place(
      [
        item('a', { sentAt: at(22, 9) }),
        item('b', { sentAt: at(23, 9) }),
        item('c', { sentAt: at(24, 9, 1) }),
        item('d', { sentAt: at(24, 9, 1) }),
        item('e', { sentAt: at(24, 9, 2) }),
      ],
      'e',
      now,
    );
    expect(placed.map(({ day }) => day)).toEqual([
      dayOf(at(22, 9), now),
      'Yesterday',
      'Today',
      null,
      null,
    ]);
    expect(placed.map(({ endsMinute }) => endsMinute)).toEqual([true, true, false, true, true]);
    expect(placed.map(({ startsRun }) => startsRun)).toEqual([true, true, true, false, true]);
    expect(placed.at(-1)?.isFirstNew).toBe(true);
    expect(dayOf(at(22, 9), now)).toMatch(/22/);
  });

  it('keeps the place of the reader', () => {
    const before = { first: 'k0', last: 'k2', atEnd: false };
    const items = many(3);
    const mine = item('m', { senderId: 'me' });
    expect(moveFor({ ...before, last: null }, items, null)).toBe('to_end');
    expect(moveFor({ ...before, last: null }, items, 'k1')).toBe('to_new');
    expect(moveFor(before, items, null)).toBe('stay');
    expect(moveFor(before, many(4), null)).toBe('offer');
    expect(moveFor({ ...before, atEnd: true }, many(4), null)).toBe('to_end');
    expect(moveFor(before, [...items, mine], null)).toBe('to_end');
    expect(moveFor(before, [item('older'), ...items], null)).toBe('keep');
    expect(moveFor(before, many(2), null)).toBe('stay');
  });

  it('announces only what others wrote after the end', () => {
    const items = [
      item('a'),
      item('b'),
      item('m', { senderId: 'me' }),
      item('j', { body: { kind: 'joined', userId: 'cem' } }),
    ];
    expect(keys(arrivedAfter(items, 'a'))).toEqual(['b']);
    expect(arrivedAfter(items, null)).toEqual([]);
    expect(arrivedAfter(items, 'unknown')).toEqual([]);
  });

  it('shows "Read" once', () => {
    const mine = (key: string, ...readBy: string[]) => item(key, { senderId: 'me', readBy });
    expect(lastRead([mine('a', 'ben'), mine('b', 'ben'), mine('c')])?.key).toBe('b');
    expect(lastRead([mine('c')])).toBeNull();
  });

  it('names a reaction with its number', () => {
    expect(reactionName('thumbs_up', 2, true)).toBe('Thumbs up, 2 people, you too');
    expect(reactionName('heart', 1, false)).toBe('Heart, 1 person');
  });
});

describe('the menu of a message', () => {
  const mine = { senderId: 'me', delivery: 'sent' } as const;
  const file = {
    body: {
      kind: 'file',
      name: 'a.jpg',
      size: 1,
      shows: 'picture',
      mayRun: false,
      until: 0,
      text: '',
    },
  } as const;
  it.each([
    ['a file of others', file, true, ['reply', 'react']],
    [
      'a file of mine: its text cannot be changed',
      { ...mine, ...file },
      true,
      ['reply', 'react', 'delete'],
    ],
    ['of others', {}, true, ['reply', 'react', 'copy']],
    ['of mine', mine, true, ['reply', 'react', 'copy', 'edit', 'delete']],
    ['after the chat has ended', mine, false, ['copy', 'delete']],
    [
      'not sent',
      { ...mine, delivery: 'not_sent', eventId: null },
      true,
      ['try_again', 'discard', 'copy'],
    ],
    ['on its way', { ...mine, delivery: 'waiting', eventId: null }, true, ['copy']],
    ['deleted', { ...mine, body: { kind: 'deleted' } }, true, []],
    ['unprotected', { body: { kind: 'unprotected' } }, true, []],
    ['unreadable', { body: { kind: 'unreadable' } }, true, []],
  ] as const)('%s', (_name, more, canWrite, expected) => {
    const message = item('a', more);
    const [first, waysOut] = actionsFor(message, canWrite);
    expect(first).toEqual(expected);
    // Never missing, whatever the message is.
    expect(waysOut).toEqual(message.isMine ? ['leave', 'people'] : ['report', 'block', 'leave']);
  });
});
