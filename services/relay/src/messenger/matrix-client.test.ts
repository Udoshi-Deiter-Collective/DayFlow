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
  type MatrixFetch,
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

const unavailable = (status: number | null, errcode: string | null = null) => ({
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
