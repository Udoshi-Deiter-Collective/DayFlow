import { expect, it } from 'vitest';
import { RelayClient } from '../api/relayClient';
import { createMessengerApi } from './messengerApi';

interface Sent {
  readonly method: string | undefined;
  readonly path: string;
  readonly body: unknown;
}

/** `null`: the connection breaks. */
const answering = (status: number | null, body: unknown = {}) => {
  const sent: Sent[] = [];
  const client = new RelayClient({
    fetchImpl: async (path, init) => {
      const text = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : null;
      sent.push({ method: init?.method, path: String(path), body: text });
      if (status === null) throw new TypeError('failed');
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  return { api: createMessengerApi(client), sent };
};
const refusal = (code: string) => ({ error: { code, message: 'No.' } });
const PROFILE = { ageBand: '18+', displayName: 'Ann', isReviewPending: false, isAvailable: true };

it.each([
  [200, { available: true }, true],
  [200, { available: false }, false],
  [200, { available: 'yes' }, 'unknown'],
  [404, refusal('NOT_FOUND'), false],
  [401, refusal('INVALID_TOKEN'), 'unknown'],
  [429, refusal('RATE_LIMITED'), 'unknown'],
  [503, refusal('UNAVAILABLE'), 'unknown'],
  [null, {}, 'unknown'],
])('reads the status %s %j as %s', async (status, body, expected) => {
  const { api, sent } = answering(status, body);
  expect(await api.isOffered()).toBe(expected);
  expect(sent).toEqual([{ method: 'GET', path: '/v1/messenger/status', body: null }]);
});

it.each([
  [200, PROFILE, 'allowed'],
  [200, { ...PROFILE, ageBand: null, displayName: null, isAvailable: false }, 'none'],
  [200, { ...PROFILE, isAvailable: false }, 'not_allowed'],
  [200, { ...PROFILE, ageBand: null, isAvailable: false, isReviewPending: true }, 'not_allowed'],
  [200, { ageBand: '18+' }, 'unknown'],
  [200, 'text', 'unknown'],
  [503, refusal('UNAVAILABLE'), 'unknown'],
  [null, {}, 'unknown'],
])('reads the profile %s %j as %s', async (status, body, expected) => {
  expect(await answering(status, body).api.profile()).toBe(expected);
});

it.each([
  [200, PROFILE, 'allowed'],
  [200, { ...PROFILE, isAvailable: false }, 'not_saved'],
  [400, refusal('MESSENGER_NAME_INVALID'), 'name_refused'],
  [403, refusal('MESSENGER_AGE_BAND_REFUSED'), 'not_saved'],
  [403, refusal('MESSENGER_NOT_AVAILABLE'), 'not_saved'],
  [429, refusal('RATE_LIMITED'), 'not_saved'],
  [503, refusal('UNAVAILABLE'), 'not_saved'],
  [null, {}, 'not_saved'],
])('takes the answer %s %j to a new profile as %s', async (status, body, expected) => {
  expect(await answering(status, body).api.saveProfile('18+', 'Ann')).toBe(expected);
});

it('sends "Under 13" without the name', async () => {
  const { api, sent } = answering(403, refusal('MESSENGER_AGE_BAND_REFUSED'));
  await api.saveProfile('under-13', 'Ann');
  expect(sent.map(({ body }) => body)).toEqual([{ ageBand: 'under-13' }]);
});

const SESSION = {
  homeserverUrl: 'https://matrix.example.test',
  userId: '@a:example.test',
  deviceId: 'd',
  accessToken: 'a',
  refreshToken: 'r',
  expiresAt: '2026-12-24T10:00:00.000Z',
};
it.each([
  [200, SESSION, 'session'],
  [200, { ...SESSION, deviceId: 7 }, 'unreachable'],
  [401, refusal('DEVICE_REVOKED'), 'ended'],
  [401, refusal('MESSENGER_SESSION_ENDED'), 'signed_out'],
  [401, refusal('SESSION_REUSE_DETECTED'), 'signed_out'],
  [401, refusal('INVALID_TOKEN'), 'unreachable'],
  [403, refusal('MESSENGER_NOT_AVAILABLE'), 'refused'],
  [409, refusal('MESSENGER_DEVICE_MISMATCH'), 'mismatch'],
  [409, refusal('MESSENGER_SESSION_REPLACED'), 'replaced'],
  [429, refusal('RATE_LIMITED'), 'unreachable'],
  [503, refusal('MESSENGER_UNAVAILABLE'), 'unreachable'],
  [null, {}, 'unreachable'],
])('reads the session answer %s %j as %s', async (status, body, kind) => {
  const { api, sent } = answering(status, body);
  const port = api.sessionPort(() => expect.unreachable());
  expect((await port.openSession('d')).kind).toBe(kind);
  expect((await port.openSession(null)).kind).toBe(kind);
  expect(sent.map((s) => s.body)).toEqual([{ resumeDeviceId: 'd' }, null]);
});

it('tells when the account is set to be deleted', async () => {
  const { api } = answering(403, refusal('ACCOUNT_DELETION_SCHEDULED'));
  let isScheduled = false;
  const answer = await api
    .sessionPort(() => {
      isScheduled = true;
    })
    .openSession(null);
  expect([answer.kind, isScheduled]).toEqual(['refused', true]);

  const account = (at: string | null) =>
    answering(200, { account: { deletionScheduledFor: at } }).api.isDeletionScheduled();
  expect(await account('2026-12-31T00:00:00.000Z')).toBe(true);
  expect(await account(null)).toBe(false);
});

it('hands on what the refused request said, because the refresh may say less', async () => {
  const codes: string[] = [];
  const client = new RelayClient({
    fetchImpl: async () =>
      new Response(JSON.stringify(refusal('DEVICE_REVOKED')), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    onRefreshToken: async (firstCode) => {
      codes.push(firstCode);
      return null;
    },
  });
  await expect(client.get('/v1/messenger/status')).rejects.toMatchObject({
    code: 'DEVICE_REVOKED',
  });
  expect(codes).toEqual(['DEVICE_REVOKED']);
});
