import { describe, expect, it } from 'vitest';
import { parseMessengerState } from './messenger.js';

const state = { waiting: 2, oldestWaitSince: 1_000, missedCalls: 0 };

describe('parseMessengerState', () => {
  it('accepts counts and a time', () => {
    expect(parseMessengerState(state)).toEqual(state);
    expect(
      parseMessengerState({ waiting: 0, oldestWaitSince: null, missedCalls: 1 }),
    ).not.toBeNull();
  });

  it.each([
    ['a sender name', { ...state, senderName: 'Sam' }],
    ['a body', { ...state, body: 'hello' }],
    ['a room name', { ...state, roomName: 'Family' }],
    ['text in place of a count', { ...state, waiting: 'Sam' }],
    ['text in place of the time', { ...state, oldestWaitSince: 'since lunch' }],
    ['a list of rooms', { ...state, missedCalls: ['!a:x'] }],
    ['a missing key', { waiting: 1, oldestWaitSince: 1 }],
    ['a wait without anyone', { waiting: 0, oldestWaitSince: 5, missedCalls: 0 }],
    ['not an object', 'waiting'],
  ])('refuses %s', (_, input) => {
    expect(parseMessengerState(input)).toBeNull();
  });
});
