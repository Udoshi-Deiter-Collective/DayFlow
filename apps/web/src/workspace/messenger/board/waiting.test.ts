import { tableTwin } from '@dayflow/forms';
import { describe, expect, it } from 'vitest';
import { chatNamed } from '../chatNamed';
import { matchOpenMessages } from '../openCommand';
import { record, stateOf, usualAt, waitingSignal } from './waiting';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const DAY = 24 * 3_600_000;

/** As a chat of the package looks, with everything that must not come through. */
const chat = {
  isWaitingForMe: true,
  waitingSince: NOW - 2 * 3_600_000,
  roomId: '!secretroom:localhost',
  name: 'Family',
  last: { senderId: '@sam:localhost', text: 'the secret words', at: NOW },
};

describe('People waiting on you', () => {
  it('carries no name, room or text to the board, its Why or its table', () => {
    const state = stateOf([chat], 0, NOW);
    expect(state).toEqual({ waiting: 1, oldestWaitSince: chat.waitingSince, missedCalls: 0 });
    const signal = state && waitingSignal(state, [], NOW);
    expect(signal).not.toBeNull();
    const tables = (signal?.forms ?? []).map((form) =>
      tableTwin(form, {
        staleness: 'current',
        forecast: false,
        confidence: 1,
        provisional: false,
        error: false,
        ageLabel: null,
      }),
    );
    expect(JSON.stringify([signal, tables])).not.toMatch(/Family|secret|sam|localhost/i);
  });

  it('is not on the board when nobody waits', () => {
    const state = stateOf([{ isWaitingForMe: false }], 0, NOW);
    expect(state && waitingSignal(state, [], NOW)).toBeNull();
  });

  it('learns the usual from earlier days at the same hour, and is urgent only above it', () => {
    let history = record([], 0, NOW - 8 * DAY);
    for (let day = 7; day >= 1; day -= 1) history = record(history, 1, NOW - day * DAY);
    expect(usualAt(history, NOW)).toEqual({ median: 1, provisional: false });
    const two = stateOf([chat, chat], 0, NOW);
    expect(two && waitingSignal(two, history, NOW)?.urgent).toBe(true);
    expect(two && waitingSignal(two, history.slice(-2), NOW)?.urgent).toBe(false);
  });
});

describe('opening a chat from Glance', () => {
  it('takes only a command to open, and matches the name here', () => {
    expect(matchOpenMessages('Open my messages')).toEqual({ name: null });
    expect(matchOpenMessages('show chat with Sam')).toEqual({ name: 'Sam' });
    expect(matchOpenMessages('what did Sam write?')).toBeNull();
    const chats = [
      { roomId: 'a', title: 'Sam Lee' },
      { roomId: 'b', title: 'Samira' },
    ];
    expect(chatNamed(chats, 'sam l')).toBe('a');
    expect(chatNamed(chats, 'sam')).toBeNull();
  });
});
