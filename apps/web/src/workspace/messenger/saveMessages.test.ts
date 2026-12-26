import type { MessengerConversations, TimelineItem } from '@dayflow/messenger';
import { describe, expect, it, vi } from 'vitest';
import { collectChats } from './saveMessages';

const item = (body: TimelineItem['body'], eventId: string): TimelineItem =>
  ({ key: eventId, eventId, senderId: 'ann', isMine: false, sentAt: 0, body }) as TimelineItem;

const file = (name: string): TimelineItem['body'] => ({
  kind: 'file',
  name,
  size: 1,
  shows: 'download',
  mayRun: false,
  until: 0,
  text: '',
});

describe('saving the chats', () => {
  it('reads each chat to its start, saves files and counts what cannot be opened', async () => {
    const earlier = vi.fn().mockResolvedValueOnce('more').mockResolvedValue('all');
    const items = [
      item({ kind: 'text', text: 'hello' }, '$1'),
      item(file('a/b.txt'), '$2'),
      item(file('gone.txt'), '$3'),
      item({ kind: 'waiting_for_key' }, '$4'),
    ];
    const conversations = {
      list: { getSnapshot: () => [{ roomId: '!r' }] },
      timeline: () => ({ getSnapshot: () => items }),
      showEarlier: earlier,
      openFile: async (_room: string, eventId: string) => {
        if (eventId === '$3') throw new Error('expired');
        return new Blob(['x']);
      },
    } as unknown as MessengerConversations;

    const saved = await collectChats(
      conversations,
      () => 'Ben',
      () => 'Ann',
      new AbortController().signal,
    );
    expect(earlier).toHaveBeenCalledTimes(2);
    expect(saved.files.map((f) => f.path)).toEqual(['files/1-a b.txt']);
    expect(saved.missing).toBe(2);
    expect(saved.text).toContain('hello');
    expect(saved.text).toContain('Ben');
  });
});
