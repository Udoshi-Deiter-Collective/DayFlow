import type { Conversation, TimelineItem } from '@dayflow/messenger';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppConversations } from './clientHolder';
import { createObservable } from './observable';

const stored = new Map<string, string>();
beforeEach(() => {
  vi.useFakeTimers();
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('marks this browser while something waits to be sent, without an ID', async () => {
  const { markUnsent } = await import('./messengerHost');
  const list = createObservable([{ roomId: '!secret' }] as unknown as readonly Conversation[]);
  const items = createObservable<readonly TimelineItem[]>([]);
  const shows = (delivery: string): void => {
    items.set([{ delivery }] as unknown as readonly TimelineItem[]);
    list.set([...list.getSnapshot()]);
  };
  const marked = markUnsent({
    list,
    timeline: () => items,
    send: async () => 'key',
  } as unknown as AppConversations);
  await vi.advanceTimersByTimeAsync(600);
  expect(stored.size).toBe(0);

  void marked.send('!secret', { kind: 'text', text: 'hello' });
  // Before any answer: the page may be closed now.
  expect([...stored]).toEqual([['dayflow-messenger-unsent', '1']]);
  shows('waiting');
  await vi.advanceTimersByTimeAsync(600);
  expect(stored.size).toBe(1);
  shows('not_sent');
  await vi.advanceTimersByTimeAsync(600);
  expect(stored.size).toBe(0);
});
