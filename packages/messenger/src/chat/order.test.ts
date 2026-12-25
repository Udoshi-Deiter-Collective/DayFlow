import { describe, expect, it } from 'vitest';
import type { Conversation, TimelineItem } from '../contract.js';
import { isWaitingForMe, orderChats, waitingSince } from './order.js';

const [ANN, BEN, CEM] = ['@ann:t', '@ben:t', '@cem:t'];
let count = 0;
const item = (senderId: string, over: Partial<TimelineItem> = {}): TimelineItem => {
  const eventId = `$${++count}`;
  return {
    ...{ key: eventId, eventId, senderId, isMine: senderId === ANN, sentAt: count },
    ...{ body: { kind: 'text', text: 'x' }, delivery: null, replyTo: null, isEdited: false },
    ...{ readBy: [], reactions: [], ...over },
  };
};
const replyTo = (senderId: string) => ({ replyTo: { eventId: '$0', senderId, text: null } });
const waits = (
  kind: Conversation['kind'],
  items: readonly TimelineItem[],
  answeredId: string | null = null,
) => isWaitingForMe({ kind, items, me: ANN, answeredId });

describe('waiting for me', () => {
  it('between two: when the other wrote last', () => {
    expect(waits('direct', [])).toBe(false);
    expect(waits('direct', [item(ANN), item(BEN)])).toBe(true);
    expect(waits('direct', [item(BEN), item(ANN)])).toBe(false);
  });

  it('in a group: only after a reply to me, until I write', () => {
    expect(waits('group', [item(ANN), item(BEN)])).toBe(false);
    expect(waits('group', [item(ANN), item(BEN, replyTo(CEM))])).toBe(false);
    expect(waits('group', [item(ANN), item(BEN, replyTo(ANN)), item(CEM)])).toBe(true);
    expect(waits('group', [item(BEN, replyTo(ANN)), item(ANN)])).toBe(false);
  });

  it.each(['deleted', 'unprotected', 'left'] as const)('never because of %s', (kind) => {
    const body = { kind, userId: BEN } as TimelineItem['body'];
    expect(waits('direct', [item(ANN), item(BEN, { body })])).toBe(false);
  });

  it('not after "Nothing to answer", until the next message', () => {
    const [first, second] = [item(BEN), item(BEN)];
    expect(waits('direct', [first], first.eventId)).toBe(false);
    expect(waits('direct', [first, second], first.eventId)).toBe(true);
    expect(waits('direct', [second], '$not loaded')).toBe(true);
  });

  it('counts from the first message without an answer', () => {
    const [before, mine, first, second] = [item(BEN), item(ANN), item(BEN), item(BEN)];
    const items = [before, mine, first, second];
    expect(waitingSince({ kind: 'direct', items, me: ANN, answeredId: null })).toBe(first.sentAt);
  });
});

describe('the order of the list', () => {
  const chat = (roomId: string, since: number | null, at: number | null, isInvitation = false) => ({
    waitingSince: since,
    conversation: {
      ...{ roomId, isInvitation },
      last: at === null ? null : { senderId: BEN, text: 'x', at },
    } as Conversation,
  });
  it('is: longest wait, then newest, then invitations', () => {
    const chats = [
      chat('invitation', null, null, true),
      chat('old', null, 10),
      chat('newer wait', 30, 40),
      chat('new', null, 20),
      chat('longest wait', 5, 50),
      chat('b empty', null, null),
      chat('a empty', null, null),
    ];
    const order = ['longest wait', 'newer wait', 'a empty', 'b empty', 'new', 'old', 'invitation'];
    expect(orderChats(chats).map((c) => c.roomId)).toEqual(order);
    expect(orderChats([...chats].reverse()).map((c) => c.roomId)).toEqual(order);
  });
});
