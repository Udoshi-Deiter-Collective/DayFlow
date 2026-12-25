import { type MatrixClient, MatrixError } from 'matrix-js-sdk';
import type { CryptoApi } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { describe, expect, it } from 'vitest';
import { inspect } from './inspect.js';

const ME = '@ann:test';
const secret = { encrypted: { k1: { iv: 'i', ciphertext: 'c', mac: 'm' } } };
const publicKey = (key: string) => ({ [ME]: { keys: { [`ed25519:${key}`]: key } } });
const keysAnswer = {
  device_keys: { [ME]: { D1: {} } },
  master_keys: publicKey('M'),
  self_signing_keys: publicKey('S'),
  user_signing_keys: publicKey('U'),
};
type Answers = Readonly<Record<string, unknown>>;
const COMPLETE: Answers = {
  '/keys/query': keysAnswer,
  'm.secret_storage.default_key': { key: 'k1' },
  'm.secret_storage.key.k1': { algorithm: 'm.secret_storage.v1.aes-hmac-sha2', name: 'dayflow:M' },
  'm.cross_signing.master': secret,
  'm.cross_signing.self_signing': secret,
  'm.cross_signing.user_signing': secret,
  'm.megolm_backup.v1': secret,
  '/room_keys/version': { version: '3', count: 5 },
};
const NOTHING: Answers = { '/keys/query': { device_keys: { [ME]: { D1: {} } } } };

/** An answer that is an error is thrown; one that is missing is "not found". */
const clientWith = (answers: Answers): MatrixClient => {
  const authedRequest = async (_method: string, path: string): Promise<unknown> => {
    const name = path.split('/account_data/')[1] ?? path;
    const answer = answers[name] ?? new MatrixError({ errcode: 'M_NOT_FOUND' }, 404);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return {
    getSafeUserId: () => ME,
    getDeviceId: () => 'D1',
    http: { authedRequest },
  } as unknown as MatrixClient;
};
const cryptoWith = ({
  held = ['M', 'S', 'U'],
  signed = true,
  had = held.length === 3,
}: {
  readonly held?: readonly string[];
  readonly signed?: boolean;
  readonly had?: boolean;
} = {}): CryptoApi => {
  const order = ['master_key', 'self_signing_key', 'user_signing_key'];
  return {
    userHasCrossSigningKeys: async () => true,
    getCrossSigningKeyId: async (type: string) => held[order.indexOf(type)] ?? null,
    getCrossSigningStatus: async () => ({
      privateKeysCachedLocally: { masterKey: had, selfSigningKey: had, userSigningKey: had },
    }),
    getDeviceVerificationStatus: async () => ({
      signedByOwner: signed,
      crossSigningVerified: signed,
    }),
  } as unknown as CryptoApi;
};
const without = (...names: readonly string[]): Answers =>
  Object.fromEntries(Object.entries(COMPLETE).filter(([name]) => !names.includes(name)));

describe('inspect', () => {
  const marks = { storageKeyId: 'k1', identityKey: 'M', backupVersion: '3' };

  it.each([
    ['ready', cryptoWith()],
    ['unsigned', cryptoWith({ signed: false })],
    ['lacks_keys', cryptoWith({ held: [] })],
    ['other_identity', cryptoWith({ held: [], had: true })],
    ['other_identity', cryptoWith({ held: ['X', 'Y', 'Z'] })],
  ])('complete, this device: %s', async (thisDevice, crypto) => {
    const state = await inspect(clientWith(COMPLETE), crypto);
    expect(state).toEqual({ kind: 'complete', thisDevice, marks });
  });

  it('no keys', async () => {
    expect(await inspect(clientWith(NOTHING), cryptoWith())).toEqual({ kind: 'no_keys' });
  });

  it.each([
    ['one secret is missing', without('m.megolm_backup.v1')],
    ['no storage', without('m.secret_storage.default_key')],
    ['an emptied storage', { ...COMPLETE, 'm.secret_storage.default_key': {} }],
    ['a secret under another key', { ...COMPLETE, 'm.cross_signing.master': { encrypted: {} } }],
    [
      'an old storage beside a new identity',
      { ...COMPLETE, '/keys/query': { ...keysAnswer, master_keys: publicKey('N') } },
    ],
  ])('no usable setup: %s', async (_name, answers) => {
    const held = _name.startsWith('an old') ? ['N', 'S', 'U'] : ['M', 'S', 'U'];
    expect(await inspect(clientWith(answers), cryptoWith({ held }))).toMatchObject({
      kind: 'no_usable_setup',
      holdsKeys: true,
    });
    expect(await inspect(clientWith(answers), cryptoWith({ held: [] }))).toMatchObject({
      kind: 'no_usable_setup',
      holdsKeys: false,
    });
  });

  const failures = {
    'no connection': new Error('offline'),
    'not available': new MatrixError({ errcode: 'M_UNKNOWN' }, 503),
    refused: new MatrixError({ errcode: 'M_FORBIDDEN' }, 403),
    'a 404 that is not from Matrix': new MatrixError({}, 404),
  };
  const requests = Object.keys(COMPLETE);
  it.each(
    Object.entries(failures).flatMap(([name, error]) =>
      requests.map((path) => [name, path, error] as const),
    ),
  )('no answer: %s, %s', async (_name, path, error) => {
    const state = await inspect(clientWith({ ...COMPLETE, [path]: error }), cryptoWith());
    expect(state).toEqual({ kind: 'no_answer' });
  });

  it('no answer: this device is not in it', async () => {
    const answers = { ...NOTHING, '/keys/query': { device_keys: {}, failures: {} } };
    expect(await inspect(clientWith(answers), cryptoWith())).toEqual({ kind: 'no_answer' });
  });
});
