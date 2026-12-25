import { EventStatus, type MatrixClient, MatrixEvent, type Room } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { describe, expect, it } from 'vitest';
import type { SentContent } from './content.js';
import { directRoom } from './create-room.js';
import { joinUp } from './join-up.js';
import { createSender } from './sender.js';
import { type Outgoing, receivedFrom } from './timeline.js';

const ME = '@ann:test';
const KEY = 'a'.repeat(32);
const event = (over: object): MatrixEvent =>
  new MatrixEvent({
    ...{ type: 'm.room.encrypted', sender: '@ben:test', room_id: '!r', event_id: '$1' },
    ...{ content: { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'x' }, origin_server_ts: 5 },
    ...over,
  });
const items = (events: readonly MatrixEvent[], outgoing: readonly Outgoing[] = []) =>
  joinUp(receivedFrom(events, outgoing, { me: ME, groupCreator: '@cem:test' }), { me: ME }).items;
const waiting = (over: Partial<Outgoing> = {}): Outgoing => ({
  ...{ key: KEY, roomId: '!r', writtenAt: 9, delivery: 'waiting' },
  ...{ content: { kind: 'text', text: 'Hi' }, ...over },
});
const decrypted = async (clear: object, over: object = {}): Promise<MatrixEvent> => {
  const made = event(over);
  await made.attemptDecryption({
    decryptEvent: async () => ({ clearEvent: { room_id: '!r', ...clear } }),
  } as unknown as Parameters<MatrixEvent['attemptDecryption']>[0]);
  return made;
};

describe('a new room', () => {
  it('has the only body that the policy accepts', () => {
    const state = (type: string, content: object) => ({ type, state_key: '', content });
    expect(directRoom('@ben:test')).toEqual({
      preset: 'private_chat',
      visibility: 'private',
      is_direct: true,
      invite: ['@ben:test'],
      creation_content: { 'my.dayflow.room_kind': 'direct' },
      initial_state: [
        state('m.room.guest_access', { guest_access: 'forbidden' }),
        state('m.room.encryption', { algorithm: 'm.megolm.v1.aes-sha2' }),
        state('m.room.history_visibility', { history_visibility: 'joined' }),
      ],
    });
  });
});

describe('the timeline', () => {
  it('shows a decrypted text', async () => {
    const content = { msgtype: 'm.text', body: 'Hello' };
    expect(items([await decrypted({ type: 'm.room.message', content })])).toMatchObject([
      {
        ...{ key: '$1', eventId: '$1', senderId: '@ben:test', isMine: false, sentAt: 5 },
        ...{ body: { kind: 'text', text: 'Hello' }, delivery: null },
      },
    ]);
  });

  it('flags what came unencrypted and drops its text (D-19)', () => {
    const plain = event({ type: 'm.room.message', content: { msgtype: 'm.text', body: 'canary' } });
    const shown = items([plain]);
    expect(shown).toMatchObject([{ body: { kind: 'unprotected' } }]);
    expect(JSON.stringify(shown)).not.toContain('canary');
  });

  it('marks what it does not know, and leaves out state', async () => {
    const image = await decrypted({
      type: 'm.room.message',
      content: { msgtype: 'm.image', body: 'x' },
    });
    const state = event({ type: 'm.room.topic', state_key: '', content: { topic: 'x' } });
    expect(items([state, image]).map((i) => i.body.kind)).toEqual(['unsupported']);
  });

  it.each([
    ['MEGOLM_UNKNOWN_INBOUND_SESSION_ID', 'waiting_for_key'],
    ['HISTORICAL_MESSAGE_WORKING_BACKUP', 'waiting_for_key'],
    ['UNKNOWN_SENDER_DEVICE', 'waiting_for_key'],
    ['HISTORICAL_MESSAGE_USER_NOT_JOINED', 'unreadable'],
    ['MEGOLM_KEY_WITHHELD', 'unreadable'],
  ])('%s: %s', (reason, kind) => {
    const failed = event({});
    Object.defineProperty(failed, 'decryptionFailureReason', { value: reason });
    failed.isDecryptionFailure = () => true;
    expect(items([failed])).toMatchObject([{ body: { kind } }]);
  });

  it('keeps one key for a message of ours from writing to sent', async () => {
    const base = { key: KEY, body: { kind: 'text', text: 'Hi' }, isMine: true };
    expect(items([], [waiting()])).toMatchObject([{ ...base, delivery: 'waiting' }]);
    // The SDK's own copy on its way is not a second message.
    const local = event({ type: 'm.room.message', sender: ME, event_id: '~!r:t1', content: {} });
    local.setStatus(EventStatus.ENCRYPTING);
    expect(items([local], [waiting()])).toHaveLength(1);
    const content = { msgtype: 'm.text', body: 'Hi', 'my.dayflow.id': KEY };
    const arrived = await decrypted({ type: 'm.room.message', content }, { sender: ME });
    expect(items([arrived], [waiting()])).toMatchObject([
      { ...base, eventId: '$1', delivery: 'sent' },
    ]);
  });

  it('shows who joined and left a group, but not that somebody made it', () => {
    const member = (state_key: string, membership: string, before?: string) =>
      event({
        ...{ type: 'm.room.member', state_key, content: { membership } },
        unsigned: before === undefined ? {} : { prev_content: { membership: before } },
      });
    const shown = items([
      member('@cem:test', 'join'),
      member('@ben:test', 'invite'),
      member('@ben:test', 'join', 'invite'),
      member('@ben:test', 'join', 'join'),
      member('@ben:test', 'leave', 'join'),
      member('@dan:test', 'leave', 'invite'),
    ]);
    expect(shown.map((i) => i.body)).toEqual([
      { kind: 'joined', userId: '@ben:test' },
      { kind: 'left', userId: '@ben:test' },
    ]);
  });
});

describe('what the SDK gets to send', () => {
  const contents: readonly SentContent[] = [
    { kind: 'text', text: 'x', replyTo: '$1' },
    { kind: 'edit', text: 'x', target: '$1' },
    { kind: 'reaction', reaction: 'heart', target: '$1' },
    { kind: 'deletion', target: '$1' },
    { kind: 'group_name', name: 'x', setAt: 1 },
  ];
  it.each(contents)('$kind: no readable relation, and no names', async (content) => {
    const sent: unknown[] = [];
    const room = {
      hasEncryptionStateEvent: () => true,
      getLiveTimeline: () => ({ getEvents: () => [] }),
    };
    const matrix = {
      ...{ getSafeUserId: () => ME, getRoom: () => room },
      sendMessage: async (...args: unknown[]) => void sent.push(args),
    } as unknown as MatrixClient;
    const sender = createSender(
      matrix,
      {} as CryptoApi,
      () => room as unknown as Room,
      async () => undefined,
    );
    await sender.send('!r', KEY, content);
    const [roomId, body, id] = sent[0] as [string, object, string];
    expect([roomId, id]).toEqual(['!r', KEY]);
    expect(Object.keys(body)).not.toContain('m.relates_to');
    expect(Object.keys(body)).not.toContain('m.mentions');
    expect(body).toMatchObject({ 'my.dayflow.id': KEY });
  });
});
