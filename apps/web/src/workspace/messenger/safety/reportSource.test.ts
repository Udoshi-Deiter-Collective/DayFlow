import type { Conversation, TimelineItem } from '@dayflow/messenger';
import { describe, expect, it } from 'vitest';
import { sourceFor, sourceFrom } from './reportSource';

const item = (senderId: string, more: Partial<TimelineItem> = {}): TimelineItem => ({
  key: 'k',
  eventId: `$${senderId}`,
  senderId,
  isMine: senderId === 'me',
  sentAt: 0,
  body: { kind: 'text', text: 'Hello' },
  delivery: null,
  replyTo: null,
  isEdited: false,
  readBy: [],
  reactions: [],
  ...more,
});
const chat = (roomId: string, kind: 'direct' | 'group'): Conversation => ({
  ...{ roomId, kind, name: null, creatorId: 'me', isInvitation: false, inviterId: null },
  ...{ memberIds: [], joinedIds: [], invitedIds: [], blockedBy: null, isWaitingForMe: false },
  ...{ hasNew: false, firstNewKey: null, last: null },
});
const CHATS = [chat('club', 'group'), chat('hiking', 'group'), chat('ben', 'direct')];

describe('what a report starts from', () => {
  it('ticks the message whose menu was opened, but none without a text', () => {
    expect(sourceFrom('ben', item('ben'))).toEqual({ roomId: 'ben', eventId: '$ben' });
    const unreadable = item('ben', { body: { kind: 'unreadable' } });
    expect(sourceFrom('ben', unreadable)).toEqual({ roomId: 'ben', eventId: null });
  });

  it('takes the chat at hand, then the chat of two, then another', () => {
    const everywhere = () => [item('ben')];
    expect(sourceFor(CHATS, everywhere, 'ben', 'hiking')?.roomId).toBe('hiking');
    expect(sourceFor(CHATS, everywhere, 'ben', null)?.roomId).toBe('ben');
    const inClub = (roomId: string) => (roomId === 'club' ? [item('ben')] : [item('me')]);
    expect(sourceFor(CHATS, inClub, 'ben', 'hiking')?.roomId).toBe('club');
  });

  it('is nothing without a readable message of this person', () => {
    const gone = () => [item('me'), item('ben', { body: { kind: 'deleted' } })];
    expect(sourceFor(CHATS, gone, 'ben', 'ben')).toBeNull();
  });
});
