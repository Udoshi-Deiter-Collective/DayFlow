import type { Conversation } from '@dayflow/messenger';
import { describe, expect, it } from 'vitest';
import { blockLabel, sharedChats } from './sharedChats';

const chat = (roomId: string, over: Partial<Conversation>): Conversation => {
  const joinedIds = over.joinedIds ?? ['ben', 'me'];
  const invitedIds = over.invitedIds ?? [];
  return {
    ...{ roomId, kind: 'group', name: roomId, creatorId: 'me', isInvitation: false },
    ...{ inviterId: null, joinedIds, invitedIds, memberIds: [...joinedIds, ...invitedIds] },
    ...{ blockedBy: null, isWaitingForMe: false, hasNew: false, firstNewKey: null, last: null },
    ...over,
  };
};

describe('chats that both have joined', () => {
  const list = [
    chat('two', { kind: 'direct' }),
    chat('group', { joinedIds: ['ben', 'lea', 'me'], invitedIds: ['tom'] }),
    chat('shrunk', { invitedIds: ['tom'] }),
    chat('without', { joinedIds: ['lea', 'me'] }),
    chat('he-is-invited', { joinedIds: ['me'], invitedIds: ['ben'] }),
    chat('i-am-invited', { joinedIds: ['ben'], invitedIds: ['me'], isInvitation: true }),
  ];
  const shared = sharedChats(list, 'ben', (c) => c.name ?? '');

  it('are listed with their size, and which of them end with the contact', () => {
    expect(shared).toEqual([
      { roomId: 'two', name: 'two', people: null, isOnlyUs: true },
      { roomId: 'group', name: 'group', people: 4, isOnlyUs: false },
      { roomId: 'shrunk', name: 'shrunk', people: 3, isOnlyUs: true },
    ]);
  });

  it('give the button its number', () => {
    expect(blockLabel(shared)).toBe('Block and leave 3 chats');
    expect(blockLabel(shared.slice(0, 1))).toBe('Block and leave 1 chat');
    expect(blockLabel([])).toBe('Block');
    expect(blockLabel(null)).toBe('Block');
  });
});
