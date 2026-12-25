import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatStore } from './chat-store.js';
import { createOutbox, type OutboxEntry, type SendResult } from './outbox.js';

function memory(): Pick<ChatStore, 'all' | 'put' | 'remove'> {
  const values = new Map<string, unknown>();
  return {
    all: () => new Map(values),
    put: async (_kind, id, value) => void values.set(id, value),
    remove: async (_kind, id) => void values.delete(id),
  };
}
const text = (words: string) => ({ kind: 'text', text: words }) as const;

let store = memory();
let sent: string[] = [];
let answer: (entry: OutboxEntry) => SendResult | Promise<SendResult> = () => ({ kind: 'done' });
const open = () =>
  createOutbox({
    ...{ store, now: () => 5, onChange: () => undefined },
    send: async (entry) => {
      sent.push(entry.id);
      return answer(entry);
    },
  });
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  store = memory();
  sent = [];
  answer = () => ({ kind: 'done' });
});
afterEach(() => vi.useRealTimers());

describe('the outbox', () => {
  it('stores first, sends in the order written, and forgets what was confirmed', async () => {
    const box = open();
    await Promise.all([box.add('a', 'r', text('1')), box.add('b', 'r', text('2'))]);
    expect(sent).toEqual([]);
    // As after the browser was closed: another one finds both.
    const next = open();
    expect(next.of('r').map((e) => e.id)).toEqual(['a', 'b']);
    next.start();
    await settle();
    expect(sent).toEqual(['a', 'b']);
    expect(next.of('r')).toEqual([]);
    expect(store.all('outbox').size).toBe(0);
  });

  it('rejects if it cannot store, and keeps nothing', async () => {
    const box = open();
    store.put = async () => Promise.reject(new Error('full'));
    await expect(box.add('a', 'r', text('1'))).rejects.toThrow('full');
    expect(box.of('r')).toEqual([]);
  });

  it('a refused message holds back its chat and no other', async () => {
    answer = ({ id }) => ({ kind: id === 'a' ? 'refused' : 'done' });
    const box = open();
    box.start();
    await box.add('a', 'r', text('1'));
    await box.add('b', 'r', text('2'));
    await box.add('c', 'other', text('3'));
    box.wake();
    await settle(120_000);
    expect(sent).toEqual(['a', 'c']);
    expect(box.of('r').map((e) => e.state)).toEqual(['failed', 'waiting']);

    answer = () => ({ kind: 'done' });
    await box.retry('a');
    await settle();
    expect(sent).toEqual(['a', 'c', 'a', 'b']);
    await expect(box.retry('a')).rejects.toMatchObject({ code: 'not_waiting' });
  });

  it('goes on after a discarded one, and discards nothing that may still arrive', async () => {
    answer = () => ({ kind: 'refused' });
    const box = open();
    box.start();
    await box.add('a', 'r', text('1'));
    await box.add('b', 'r', text('2'));
    await settle();
    await expect(box.discard('b')).rejects.toMatchObject({ code: 'not_waiting' });
    answer = () => ({ kind: 'done' });
    await box.discard('a');
    await settle();
    expect(sent).toEqual(['a', 'b']);
  });

  it('repeats by itself, later and later, and at once when something changed', async () => {
    answer = () => ({ kind: 'later' });
    const box = open();
    box.start();
    await box.add('a', 'r', text('1'));
    await settle(1_999);
    expect(sent).toHaveLength(1);
    await settle(1);
    expect(sent).toHaveLength(2);
    await settle(3_999);
    expect(sent).toHaveLength(2);
    box.wake('r');
    await settle();
    expect(sent).toHaveLength(3);
    box.stop();
    await settle(600_000);
    expect(sent).toHaveLength(3);
  });

  it('waits as long as the server asks, whatever changes', async () => {
    answer = () => ({ kind: 'later', afterMs: 9_000 });
    const box = open();
    box.start();
    await box.add('a', 'r', text('1'));
    await settle();
    box.wake();
    await settle(8_999);
    expect(sent).toHaveLength(1);
    await settle(1);
    expect(sent).toHaveLength(2);
    box.stop();
  });

  it('sends one at a time, and looks again if it was woken meanwhile', async () => {
    let finish: (result: SendResult) => void = () => undefined;
    answer = () => new Promise((resolve) => (finish = resolve));
    const box = open();
    box.start();
    await box.add('a', 'r', text('1'));
    await settle();
    expect(box.isSending('a')).toBe(true);
    box.wake('r');
    box.wake('r');
    await settle();
    expect(sent).toHaveLength(1);
    finish({ kind: 'later' });
    await settle();
    expect(sent).toHaveLength(2);
    finish({ kind: 'done' });
    await settle();
    expect(box.of('r')).toEqual([]);
  });

  it('leaves out records that it cannot read', async () => {
    await store.put('outbox', 'x', { id: 'x' });
    await store.put('outbox', 'y', null);
    expect(open().of('r')).toEqual([]);
  });
});
