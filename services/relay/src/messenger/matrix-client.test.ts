import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { decodeJwt, jwtVerify } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SAFETY, type MessengerConfig } from './config.js';
import { createFakeMatrix, FAKE_RETRY_AFTER_MS } from './fake-matrix.js';
import { newMatrixIdentifiers } from './identifiers.js';
import {
  createMatrixClient,
  MATRIX_JWT_AUDIENCE,
  MATRIX_JWT_ISSUER,
  type MatrixClient,
  type MatrixFailure,
  type MatrixFetch,
  type MatrixResult,
  type MatrixSessionActions,
  type RoomOverview,
} from './matrix-client.js';

const NOW = Date.parse('2026-12-24T12:00:00.900Z');
const { privateKey } = generateKeyPairSync('ed25519');
const publicKey = createPublicKey(privateKey);
const config: MessengerConfig = {
  serverName: 'matrix.example.test',
  publicUrl: 'https://matrix.example.test',
  internalUrl: 'http://synapse:8008',
  jwtPrivateKey: privateKey,
  policySecret: 'unused',
  safety: DEFAULT_SAFETY,
};
const device = newMatrixIdentifiers();
const goodAnswer = {
  user_id: `@${device.localpart}:${config.serverName}`,
  device_id: device.matrixDeviceId,
  access_token: 'syt_secret',
  refresh_token: 'syr_secret',
  expires_in_ms: 900_000,
};

const clientWith = (fetch: MatrixFetch): MatrixClient =>
  createMatrixClient({ config, fetch, now: () => NOW });
const newFake = () =>
  createFakeMatrix({ serverName: config.serverName, publicKey, now: () => NOW });
const answer = (status: number, body: unknown): MatrixFetch =>
  vi.fn<MatrixFetch>(async () => new Response(JSON.stringify(body), { status }));
const sentToken = (body: unknown): string => (body as { readonly token: string }).token;

const unavailable = (status: number | null, errcode: string | null = null): MatrixFailure => ({
  ok: false,
  reason: 'unavailable',
  status,
  errcode,
  retryAfterMs: null,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('signed token', () => {
  it('names the user for 60 seconds and claims nothing else', async () => {
    const fake = newFake();
    await clientWith(fake.fetch).startSession(device);
    const token = sentToken(fake.requests[0]?.body);
    const { payload, protectedHeader } = await jwtVerify(token, publicKey, {
      currentDate: new Date(NOW),
    });
    const iat = Math.floor(NOW / 1000);
    expect(protectedHeader).toEqual({ alg: 'EdDSA' });
    expect(payload).toEqual({
      iss: MATRIX_JWT_ISSUER,
      aud: MATRIX_JWT_AUDIENCE,
      sub: device.localpart,
      iat,
      nbf: iat,
      exp: iat + 60,
    });
  });
});

describe('startSession', () => {
  it('logs in on the internal URL and returns the session', async () => {
    const fake = newFake();
    const result = await clientWith(fake.fetch).startSession(device);
    if (!result.ok) throw new Error(result.reason);
    expect(result.value).toEqual({
      userId: goodAnswer.user_id,
      deviceId: device.matrixDeviceId,
      accessToken: expect.any(String),
      refreshToken: expect.any(String),
      expiresInMs: 900_000,
    });
    expect(fake.isLive(result.value.accessToken)).toBe(true);
    expect(fake.isLive(result.value.refreshToken)).toBe(true);
    // The exact body: no display name goes to Synapse.
    expect(fake.requests).toEqual([
      {
        method: 'POST',
        url: 'http://synapse:8008/_matrix/client/v3/login',
        authorization: null,
        body: {
          type: 'org.matrix.login.jwt',
          token: expect.any(String),
          device_id: device.matrixDeviceId,
          refresh_token: true,
        },
      },
    ]);
  });

  it('refuses redirects and gives up after 5 seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetch = vi.fn<MatrixFetch>(async () => new Response(JSON.stringify(goodAnswer)));
    expect(await clientWith(fetch).startSession(device)).toMatchObject({ ok: true });
    expect(timeout).toHaveBeenCalledExactlyOnceWith(5000);
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      redirect: 'error',
      signal: timeout.mock.results[0]?.value,
    });
  });

  it.each([
    ['another user', { ...goodAnswer, user_id: '@other:matrix.example.test' }],
    ['another server', { ...goodAnswer, user_id: `@${device.localpart}:evil.test` }],
    ['another device', { ...goodAnswer, device_id: 'other' }],
    ['no access token', { ...goodAnswer, access_token: undefined }],
    ['no refresh token', { ...goodAnswer, refresh_token: undefined }],
    ['no expiry', { ...goodAnswer, expires_in_ms: undefined }],
    ['a list', []],
  ])('treats an answer with %s as unavailable', async (_name, body) => {
    expect(await clientWith(answer(200, body)).startSession(device)).toEqual(unavailable(200));
  });

  it('treats an answer that is not JSON as unavailable', async () => {
    const fetch: MatrixFetch = async () => new Response('<html>');
    expect(await clientWith(fetch).startSession(device)).toEqual(unavailable(200));
  });
});

describe('endSession', () => {
  it('logs in on the device without a refresh token, then logs out', async () => {
    const fake = newFake();
    const client = clientWith(fake.fetch);
    const session = await client.startSession(device);
    if (!session.ok) throw new Error(session.reason);

    expect(await client.endSession(device)).toEqual({ ok: true, value: null });
    expect(fake.isLive(session.value.accessToken)).toBe(false);
    expect(fake.isLive(session.value.refreshToken)).toBe(false);
    const [, login, logout] = fake.requests;
    expect(login?.body).toMatchObject({ device_id: device.matrixDeviceId, refresh_token: false });
    expect(logout).toMatchObject({
      method: 'POST',
      url: 'http://synapse:8008/_matrix/client/v3/logout',
      authorization: expect.stringMatching(/^Bearer syt_/),
    });
  });

  it('leaves other devices of the user alone', async () => {
    const fake = newFake();
    const client = clientWith(fake.fetch);
    const other = { ...device, matrixDeviceId: 'other' };
    const session = await client.startSession(other);
    if (!session.ok) throw new Error(session.reason);
    await client.endSession(device);
    expect(fake.isLive(session.value.accessToken)).toBe(true);
  });

  it.each([401, 500])('fails if the logout answers %i', async (status) => {
    const fetch: MatrixFetch = async (input) =>
      String(input).endsWith('/logout')
        ? new Response(JSON.stringify({ errcode: 'M_UNKNOWN' }), { status })
        : new Response(JSON.stringify(goodAnswer));
    expect(await clientWith(fetch).endSession(device)).toEqual(unavailable(status, 'M_UNKNOWN'));
  });

  it('does not log out if the login failed', async () => {
    const fetch = answer(403, { errcode: 'M_FORBIDDEN' });
    expect(await clientWith(fetch).endSession(device)).toMatchObject({ reason: 'rejected' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('failures', () => {
  const actions = ['startSession', 'endSession'] as const;

  it.each(actions)('%s reports a rate limit with its delay', async (action) => {
    const fake = newFake();
    fake.setMode('rate_limited');
    expect(await clientWith(fake.fetch)[action](device)).toEqual({
      ok: false,
      reason: 'rate_limited',
      status: 429,
      errcode: 'M_LIMIT_EXCEEDED',
      retryAfterMs: FAKE_RETRY_AFTER_MS,
    });
  });

  it.each([undefined, -1, 'soon'])('ignores the delay %s', async (retry_after_ms) => {
    const fetch = answer(429, { errcode: 'M_LIMIT_EXCEEDED', retry_after_ms });
    expect(await clientWith(fetch).startSession(device)).toMatchObject({
      reason: 'rate_limited',
      errcode: 'M_LIMIT_EXCEEDED',
      retryAfterMs: null,
    });
  });

  it.each(actions)('%s reports 403 as rejected', async (action) => {
    const fetch = answer(403, { errcode: 'M_FORBIDDEN' });
    expect(await clientWith(fetch)[action](device)).toEqual({
      ok: false,
      reason: 'rejected',
      status: 403,
      errcode: 'M_FORBIDDEN',
      retryAfterMs: null,
    });
  });

  it.each([302, 404, 500, 503])('reports %i as unavailable', async (status) => {
    expect(await clientWith(answer(status, {})).startSession(device)).toEqual(unavailable(status));
  });

  it.each(actions)('%s reports a network error as unavailable', async (action) => {
    const fake = newFake();
    fake.setMode('down');
    expect(await clientWith(fake.fetch)[action](device)).toEqual(unavailable(null));
  });

  it('reports a timeout as unavailable', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new Error('timeout')));
    const fetch: MatrixFetch = async (_input, init) => {
      init?.signal?.throwIfAborted();
      return new Response(JSON.stringify(goodAnswer));
    };
    expect(await clientWith(fetch).startSession(device)).toEqual(unavailable(null));
  });

  it('reports a key that cannot sign as unavailable', async () => {
    const jwtPrivateKey = generateKeyPairSync('x25519').privateKey;
    const fetch = answer(200, goodAnswer);
    const client = createMatrixClient({
      config: { ...config, jwtPrivateKey },
      fetch,
      now: () => NOW,
    });
    expect(await client.startSession(device)).toEqual(unavailable(null));
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(actions)('%s returns nothing that Synapse or fetch echoed', async (action) => {
    const fake = newFake();
    fake.setMode('echo_error');
    const result = await clientWith(fake.fetch)[action](device);
    const token = sentToken(fake.requests[0]?.body);
    expect(decodeJwt(token).sub).toBe(device.localpart);
    expect(result).toEqual(unavailable(500));

    const throwing: MatrixFetch = async (_input, init) => {
      throw new Error(String(init?.body));
    };
    expect(await clientWith(throwing)[action](device)).toEqual(unavailable(null));
  });

  it('drops the token if the logout echoes it', async () => {
    const fetch: MatrixFetch = async (input) =>
      String(input).endsWith('/logout')
        ? new Response(JSON.stringify({ errcode: 'syt_secret', error: 'syt_secret' }), {
            status: 403,
          })
        : new Response(JSON.stringify(goodAnswer));
    expect(await clientWith(fetch).endSession(device)).toEqual({
      ok: false,
      reason: 'rejected',
      status: 403,
      errcode: null,
      retryAfterMs: null,
    });
  });
});

describe('withSession', () => {
  const me = goodAnswer.user_id;
  const other = '@other:matrix.example.test';
  const ok = { ok: true, value: null } as const;
  const V3 = 'http://synapse:8008/_matrix/client/v3';
  const paths = (fake: ReturnType<typeof newFake>) =>
    fake.requests.map(({ method, url }) => `${method} ${url.slice(V3.length + 1).split('?')[0]}`);
  /** Runs one action and returns its result. */
  async function act<T>(
    fetch: MatrixFetch,
    action: (actions: MatrixSessionActions) => Promise<T>,
  ): Promise<T | undefined> {
    let result: T | undefined;
    await clientWith(fetch).withSession(device, async (actions) => {
      result = await action(actions);
      return ok;
    });
    return result;
  }
  /** A good login and logout, and `body` for everything between. */
  const answering =
    (body: unknown, status = 200): MatrixFetch =>
    async (input) => {
      const path = String(input);
      if (path.endsWith('/login')) return new Response(JSON.stringify(goodAnswer));
      if (path.endsWith('/logout')) return new Response('{}');
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    };

  it('signs in on the fixed device without a refresh token, works, and signs out', async () => {
    const fake = newFake();
    const work = vi.fn(async () => {
      expect(fake.openDevices()).toEqual([{ userId: me, deviceId: device.matrixDeviceId }]);
      return ok;
    });
    expect(await clientWith(fake.fetch).withSession(device, work)).toEqual(ok);
    expect(work).toHaveBeenCalledTimes(1);
    expect(fake.requests[0]?.body).toMatchObject({
      device_id: device.matrixDeviceId,
      refresh_token: false,
    });
    expect(paths(fake)).toEqual(['POST login', 'POST logout']);
    expect(fake.openDevices()).toEqual([]);
  });

  it.each([
    ['fails', async () => unavailable(500), unavailable(500)],
    [
      'throws',
      async () => {
        throw new Error('syt_secret');
      },
      unavailable(null),
    ],
  ] as const)('signs out although the work %s', async (_name, work, expected) => {
    const fake = newFake();
    expect(await clientWith(fake.fetch).withSession(device, work)).toEqual(expected);
    expect(fake.openDevices()).toEqual([]);
  });

  it('fails when the logout fails, and the next session removes what was left', async () => {
    const fake = newFake();
    let isLost = true;
    const client = clientWith(async (input, init) => {
      if (isLost && String(input).endsWith('/logout')) throw new TypeError('fetch failed');
      return fake.fetch(input, init);
    });
    expect(await client.withSession(device, async () => ok)).toEqual(unavailable(null));
    expect(fake.openDevices()).toHaveLength(1);
    isLost = false;
    expect(await client.withSession(device, async () => ok)).toEqual(ok);
    expect(fake.openDevices()).toEqual([]);
  });

  it('does no work without a session', async () => {
    const work = vi.fn(async () => ok);
    const refused = answer(403, { errcode: 'M_FORBIDDEN' });
    expect(await clientWith(refused).withSession(device, work)).toMatchObject({
      reason: 'rejected',
    });
    expect(work).not.toHaveBeenCalled();
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it('lists rooms with kind and members, and invitations with their sender', async () => {
    const fake = newFake();
    const direct = fake.addRoom({ kind: 'direct', members: { [me]: 'join', [other]: 'invite' } });
    const group = fake.addRoom({ kind: 'group', members: { [me]: 'join' } });
    const bare = fake.addRoom({ kind: undefined, members: { [me]: 'join' } });
    const odd = fake.addRoom({ kind: ['direct'], members: { [me]: 'join' } });
    const invited = fake.addRoom({
      kind: 'direct',
      members: { [other]: 'join', [me]: 'invite' },
      inviterId: other,
    });
    fake.addRoom({ kind: 'direct', members: { [me]: 'leave', [other]: 'join' } });

    const mine = { userId: me, membership: 'join' };
    expect(await act(fake.fetch, (a) => a.overview())).toEqual({
      ok: true,
      value: {
        joined: [
          {
            roomId: direct,
            kind: 'direct',
            members: [mine, { userId: other, membership: 'invite' }],
          },
          { roomId: group, kind: 'group', members: [mine] },
          { roomId: bare, kind: null, members: [mine] },
          { roomId: odd, kind: null, members: [mine] },
        ],
        invited: [{ roomId: invited, kind: 'direct', inviterId: other }],
      } satisfies RoomOverview,
    });
  });

  it('asks for no message, and allows a sync 15 seconds', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fake = newFake();
    await act(fake.fetch, (a) => a.overview());
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([5000, 15_000, 5000]);
    const { searchParams } = new URL(fake.requests[1]?.url ?? '');
    expect(searchParams.get('timeout')).toBe('0');
    expect(JSON.parse(searchParams.get('filter') ?? '')).toEqual({
      presence: { types: [] },
      account_data: { types: ['m.ignored_user_list'] },
      room: {
        account_data: { types: [] },
        ephemeral: { types: [] },
        timeline: { limit: 1, types: ['m.room.create'] },
        state: { types: ['m.room.create', 'm.room.member'] },
      },
    });
  });

  it('reads past odd events, which other people can write', async () => {
    const events = [
      null,
      7,
      { type: 'm.room.member' },
      { type: 'm.room.member', state_key: 5, content: { membership: 'join' } },
      { type: 'm.room.member', state_key: '@x:y', content: { membership: ['join'] } },
      { type: 'm.room.member', state_key: '@x:y', content: 'join' },
      { type: 'm.room.create', state_key: '', content: { 'my.dayflow.room_kind': 'direct' } },
      { type: 'm.room.member', state_key: other, content: { membership: 'join' } },
    ];
    const body = {
      next_batch: 's1',
      rooms: { join: { '!r:x': { state: { events }, timeline: { events: [] } } } },
    };
    expect(await act(answering(body), (a) => a.overview())).toEqual({
      ok: true,
      value: {
        joined: [
          { roomId: '!r:x', kind: 'direct', members: [{ userId: other, membership: 'join' }] },
        ],
        invited: [],
      },
    });
  });

  it('takes an answer without rooms as no rooms, and any other odd answer as unavailable', async () => {
    const overview = (body: unknown) => act(answering(body), (a) => a.overview());
    expect(await overview({ next_batch: 's1' })).toEqual({
      ok: true,
      value: { joined: [], invited: [] },
    });
    // Read as "no rooms", these would end the job with nothing done.
    for (const body of [
      {},
      [],
      '<html>',
      { next_batch: 's1', rooms: [] },
      { next_batch: 's1', rooms: { join: [] } },
      { next_batch: 's1', rooms: { join: { '!r:x': {} } } },
      { next_batch: 's1', rooms: { invite: { '!r:x': { invite_state: {} } } } },
    ]) {
      expect(await overview(body), JSON.stringify(body)).toEqual(unavailable(200));
    }
  });

  it('leaves a room and rejects an invitation with the same empty request', async () => {
    const fake = newFake();
    const joined = fake.addRoom({ kind: 'direct', members: { [me]: 'join' } });
    const invited = fake.addRoom({ kind: 'group', members: { [me]: 'invite' }, inviterId: other });
    await act(fake.fetch, async (a) => {
      expect(await a.leave(joined)).toEqual(ok);
      expect(await a.leave(invited)).toEqual(ok);
    });
    expect([fake.membershipOf(joined, me), fake.membershipOf(invited, me)]).toEqual([
      'leave',
      'leave',
    ]);
    const sent = fake.requests.filter(({ url }) => url.endsWith('/leave'));
    expect(sent.map(({ body }) => body)).toEqual([{}, {}]);
    expect(sent[0]?.url).toBe(`${V3}/rooms/${encodeURIComponent(joined)}/leave`);
  });

  it('reads and replaces the whole ignore list', async () => {
    const fake = newFake();
    const list = { ignored_users: { [other]: { note: 1 } }, extra: true };
    await act(fake.fetch, async (a) => {
      expect(await a.ignoredUsers()).toEqual({ ok: true, value: {} });
      expect(await a.setIgnoredUsers(list)).toEqual(ok);
      expect(await a.ignoredUsers()).toEqual({ ok: true, value: list });
    });
    expect(fake.ignoreListOf(me)).toEqual(list);
  });

  it('takes only M_NOT_FOUND as an absent list', async () => {
    const read = (body: unknown, status: number) =>
      act(answering(body, status), (a) => a.ignoredUsers());
    expect(await read({ errcode: 'M_UNRECOGNIZED' }, 404)).toMatchObject({ ok: false });
    expect(await read({ errcode: 'M_NOT_FOUND' }, 500)).toMatchObject({ ok: false });
    expect(await read('[]', 200)).toEqual(unavailable(200));
  });

  it('refuses redirects in every request', async () => {
    const fake = newFake();
    const roomId = fake.addRoom({ kind: 'direct', members: { [me]: 'join' } });
    const fetch = vi.fn<MatrixFetch>(fake.fetch);
    await act(fetch, async (a) => {
      await a.overview();
      await a.leave(roomId);
      await a.ignoredUsers();
      await a.setIgnoredUsers({});
    });
    expect(fetch).toHaveBeenCalledTimes(6);
    for (const [, init] of fetch.mock.calls) expect(init?.redirect).toBe('error');
  });

  it('returns nothing that Synapse or fetch echoed', async () => {
    const leaks = `${me} !r:x syt_secret`;
    const echo = answering({ errcode: leaks, error: leaks }, 500);
    const actions: readonly ((a: MatrixSessionActions) => Promise<MatrixResult<unknown>>)[] = [
      (a) => a.overview(),
      (a) => a.leave('!r:x'),
      (a) => a.ignoredUsers(),
      (a) => a.setIgnoredUsers({}),
    ];
    for (const action of actions) {
      expect(await act(echo, action)).toEqual(unavailable(500));
      const throwing: MatrixFetch = async (input, init) => {
        if (/log(in|out)$/.test(String(input))) return answering({})(input, init);
        throw new Error(leaks);
      };
      expect(await act(throwing, action)).toEqual(unavailable(null));
    }
  });
});
