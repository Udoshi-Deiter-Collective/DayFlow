import { describe, expect, it } from 'vitest';
import type { Message } from '../api';
import {
  createIds,
  FOREIGN,
  fromEvents,
  type MatrixEvent,
  newestPage,
  unreadAfter,
} from './timeline';

const ACCOUNTS = new Map([
  ['@a:x', 'ann'],
  ['@b:x', 'ben'],
]);
const context = () => ({
  roomId: 'r1',
  accountOf: (userId: string) => ACCOUNTS.get(userId),
  ids: createIds(),
});
const text = (id: string, ts: number, sender = '@a:x', extra = {}): MatrixEvent => ({
  id,
  type: 'm.room.message',
  sender,
  ts,
  content: { msgtype: 'm.text', body: id, ...extra },
});
const react = (id: string, target: string, sender: string, key = '👍'): MatrixEvent => ({
  id,
  type: 'm.reaction',
  sender,
  ts: 9000,
  content: { 'm.relates_to': { rel_type: 'm.annotation', event_id: target, key } },
});

describe('createIds', () => {
  it('orders by time, also between the two sources', () => {
    const ids = createIds();
    const early = ids.matrix('$a', 1000);
    const middle = ids.relay(77, 2000);
    const late = ids.matrix('$b', 3000);
    expect([early, middle, late]).toEqual([early, middle, late].sort((a, b) => a - b));
    expect(Number.isSafeInteger(ids.matrix('$c', Date.parse('2100-01-01')))).toBe(true);
  });

  it('keeps the number of a message, whatever time it is seen with later', () => {
    const ids = createIds();
    const first = ids.matrix('$a', 1000);
    expect(ids.matrix('$a', 1234)).toBe(first);
    expect(ids.find(first)).toEqual({ source: 'matrix', eventId: '$a' });
  });

  it('gives two messages of one moment two numbers', () => {
    const ids = createIds();
    expect(ids.relay(5, 1000)).not.toBe(ids.relay(1005, 1000));
  });
});

describe('fromEvents', () => {
  it('reads words, their writer and the wish for no preview', () => {
    const [message] = fromEvents(
      [text('$a', 1000, '@b:x', { 'my.dayflow.no_preview': true })],
      context(),
    );
    expect(message).toMatchObject({
      roomId: 'r1',
      senderId: 'ben',
      kind: 'text',
      text: '$a',
      noPreview: true,
      file: null,
      at: new Date(1000).toISOString(),
    });
  });

  it('gathers reactions by emoji, one per person', () => {
    const [message] = fromEvents(
      [
        text('$a', 1000),
        react('$r1', '$a', '@b:x'),
        react('$r2', '$a', '@b:x'),
        react('$r3', '$a', '@a:x'),
        react('$r4', '$a', '@a:x', '🔥'),
      ],
      context(),
    );
    expect(message?.reactions).toEqual([
      { emoji: '👍', by: ['ann', 'ben'] },
      { emoji: '🔥', by: ['ann'] },
    ]);
  });

  it('leaves out what was taken back, other kinds of event, and strangers', () => {
    const list = fromEvents(
      [
        { ...text('$gone', 1000), isRedacted: true },
        text('$stranger', 2000, '@z:x'),
        { id: '$m', type: 'm.room.member', sender: '@a:x', ts: 3000, content: {} },
        text('$a', 4000),
        { ...react('$r', '$a', '@b:x'), isRedacted: true },
        react('$s', '$a', '@z:x'),
      ],
      context(),
    );
    expect(list.map((m) => [m.text, m.reactions])).toEqual([['$a', []]]);
  });
});

describe('a message that carries a sealed file', () => {
  it('is shown as that file, and as words when the description is not to be trusted', () => {
    const file = {
      id: 'f1',
      name: 'scan.png',
      mime: 'image/png',
      size: 3,
      chunk: 1024 * 1024,
      key: `${'A'.repeat(43)}=`,
    };
    const [good, bad] = fromEvents(
      [
        text('$1', 1000, '@a:x', { 'my.dayflow.file': file }),
        text('$2', 2000, '@a:x', { 'my.dayflow.file': { ...file, id: '../x' } }),
      ],
      context(),
    );
    expect(good).toMatchObject({
      kind: 'file',
      text: '',
      file: { id: 'f1', name: 'scan.png', url: '', sealed: { key: file.key } },
    });
    expect(bad).toMatchObject({ kind: 'text', file: null });
  });
});

describe('newestPage', () => {
  const message = (id: number): Message => ({
    id,
    roomId: 'r1',
    senderId: 'ann',
    kind: 'text',
    text: '',
    noPreview: false,
    reactions: [],
    file: null,
    clientId: null,
    at: new Date(id).toISOString(),
  });
  /** A history that is loaded two at a time, newest first. */
  const source = (all: number[]) => {
    let loaded = 0;
    return {
      items: () => all.slice(all.length - loaded).map(message),
      hasMore: () => loaded < all.length,
      more: async () => {
        loaded = Math.min(all.length, loaded + 2);
      },
    };
  };
  const ids = async (...args: Parameters<typeof newestPage>) => {
    const page = await newestPage(...args);
    return [page.messages.map((m) => m.id), page.hasMore];
  };

  it('interleaves two histories without a gap, page by page', async () => {
    const sources = [source([1, 2, 3, 10, 11]), source([4, 5, 6, 7, 8, 9])];
    expect(await ids(sources, null, 3)).toEqual([[9, 10, 11], true]);
    expect(await ids(sources, 9, 3)).toEqual([[6, 7, 8], true]);
    expect(await ids(sources, 6, 3)).toEqual([[3, 4, 5], true]);
    expect(await ids(sources, 3, 3)).toEqual([[1, 2], false]);
  });

  it('says there is nothing more when all fits', async () => {
    expect(await ids([source([1]), source([])], null, 3)).toEqual([[1], false]);
  });

  it('stops asking a source that brings nothing new', async () => {
    const stuck = { items: () => [], hasMore: () => true, more: async () => {} };
    expect(await ids([stuck, source([1])], null, 3)).toEqual([[1], true]);
  });
});

describe('unreadAfter', () => {
  const events = [
    text('$a', 1),
    text('$b', 2, '@b:x'),
    react('$r', '$a', '@b:x'),
    text('$c', 3, '@b:x'),
  ];

  it('counts what others wrote since one last wrote or read', () => {
    expect(unreadAfter(events, '@a:x', null)).toBe(2);
    expect(unreadAfter(events, '@a:x', '$b')).toBe(1);
    expect(unreadAfter(events, '@a:x', '$c')).toBe(0);
  });

  it('does not take joining for reading', () => {
    const joined = { id: '$j', type: 'm.room.member', sender: '@a:x', ts: 9, content: {} };
    expect(unreadAfter([text('$b', 1, '@b:x'), joined], '@a:x', null)).toBe(1);
  });

  it('counts everything in a room that was never read', () => {
    expect(unreadAfter(events.slice(1), '@c:x', null)).toBe(2);
  });
});

describe('how a message arrived', () => {
  it('says which were encrypted, and nothing else counts', () => {
    const shown = fromEvents([{ ...text('$a', 1), isEncrypted: true }, text('$b', 2)], context());
    expect(shown.map((m) => m.isEncrypted === true)).toEqual([true, false]);
  });

  it('does not show the words of one that another than its sender encrypted', () => {
    const [shown] = fromEvents(
      [{ ...text('send it here', 1), isEncrypted: true, isForeignSender: true }],
      context(),
    );
    expect(shown?.text).toBe(FOREIGN);
    expect(shown?.file).toBeNull();
  });
});
