import { EventStatus, MatrixEvent } from 'matrix-js-sdk';
import { describe, expect, it } from 'vitest';
import { directRoom } from './create-room.js';
import { type Outgoing, timelineItems } from './timeline.js';

const ME = '@ann:test';
const event = (over: object): MatrixEvent =>
  new MatrixEvent({
    ...{ type: 'm.room.encrypted', sender: '@ben:test', room_id: '!r', event_id: '$1' },
    ...{ content: { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'x' }, origin_server_ts: 5 },
    ...over,
  });
const items = (events: readonly MatrixEvent[], outgoing: readonly Outgoing[] = []) =>
  timelineItems(events, new Map(outgoing.map((o) => [o.key, o])), '!r', ME);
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
    // Also if it claims to be the echo of a message of ours.
    const echo = event({
      ...{ type: 'm.room.message', sender: ME, unsigned: { transaction_id: 'k' } },
      content: { msgtype: 'm.text', body: 'canary' },
    });
    const outgoing = { key: 'k', roomId: '!r', text: 'mine', writtenAt: 1, hasFailed: false };
    expect(items([echo], [outgoing])).toMatchObject([{ body: { kind: 'unprotected' } }]);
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

  it('keeps one key for a message of ours from writing to sent, also after a failure', () => {
    const outgoing = { key: 't1', roomId: '!r', text: 'Hi', writtenAt: 9, hasFailed: false };
    const other = { ...outgoing, key: 't2', roomId: '!other' };
    const base = { key: 't1', body: { kind: 'text', text: 'Hi' }, isMine: true };
    expect(items([], [outgoing, other])).toMatchObject([{ ...base, delivery: 'encrypting' }]);
    expect(items([], [{ ...outgoing, hasFailed: true }])).toMatchObject([
      { ...base, delivery: 'not_sent' },
    ]);
    const local = event({ type: 'm.room.message', sender: ME, event_id: '~!r:t1', content: {} });
    local.setTxnId('t1');
    local.setStatus(EventStatus.ENCRYPTING);
    expect(items([local], [outgoing])).toMatchObject([
      { ...base, eventId: null, delivery: 'encrypting' },
    ]);
    local.setStatus(EventStatus.NOT_SENT);
    expect(items([local], [{ ...outgoing, hasFailed: true }])).toMatchObject([
      { ...base, delivery: 'not_sent' },
    ]);
  });
});
