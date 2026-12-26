import type { MatrixEvent } from 'matrix-js-sdk';
import { describe, expect, it, vi } from 'vitest';
import { CALL_EVENT, RING_MS } from '../calls/signalling.js';
import { waitingSince } from '../chat/order.js';
import { joinUp } from './join-up.js';
import { receivedFrom } from './timeline.js';

const [ME, ANN] = ['@me:test', '@ann:test'];

const event = (id: string, sender: string, content: object, age: number): MatrixEvent =>
  ({
    status: null,
    isRedaction: () => false,
    isState: () => false,
    isEncrypted: () => true,
    getType: () => CALL_EVENT,
    getId: () => id,
    getSender: () => sender,
    getTs: () => 1_000,
    getLocalAge: () => age,
    getContent: () => content,
  }) as unknown as MatrixEvent;

const ring = (age: number, sender = ANN) =>
  event('$ring', sender, { action: 'ring', call_id: 'c1', video: true }, age);

const itemsOf = (events: readonly MatrixEvent[], onRinging?: (msLeft: number) => void) => {
  const options = { me: ME, groupCreator: null, ...(onRinging ? { onRinging } : {}) };
  return joinUp(receivedFrom(events, [], options), { me: ME }).items;
};

// Nothing here asks for quiet hours: they silence the ringing, never the notice. It is read from the
// chat's history, so it is there also when DayFlow was closed while the call rang.
describe('a missed call', () => {
  it('stands in the chat once the ringing is over', () => {
    const items = itemsOf([ring(RING_MS)]);
    expect(items).toMatchObject([{ senderId: ANN, body: { kind: 'missed_call', video: true } }]);
    // It is told apart from a message that waits for an answer: the board counts it by itself.
    expect(waitingSince({ kind: 'direct', items, me: ME, answeredId: null })).toBeNull();
  });

  it('is not told while the call still rings, and says when to look again', () => {
    const onRinging = vi.fn();
    expect(itemsOf([ring(RING_MS - 5_000)], onRinging)).toEqual([]);
    expect(onRinging).toHaveBeenCalledWith(5_000);
  });

  it.each(['answer', 'decline'])('is none after this person’s %s, from any device', (action) => {
    const reply = event('$reply', ME, { action, call_id: 'c1' }, RING_MS);
    expect(itemsOf([ring(RING_MS), reply])).toEqual([]);
  });

  it('stays one when somebody else in a group answered', () => {
    const reply = event('$reply', '@cat:test', { action: 'answer', call_id: 'c1' }, RING_MS);
    expect(itemsOf([ring(RING_MS), reply])).toHaveLength(1);
  });

  it('is never this person’s own call', () => {
    expect(itemsOf([ring(RING_MS, ME)])).toEqual([]);
  });
});
