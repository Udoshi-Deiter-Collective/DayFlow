import { decodeJwt, SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FAKE_RETRY_AFTER_MS, type FakeMatrixRequest } from './fake-matrix.js';
import { createMessengerHarness, type MessengerHarness, type SignedIn } from './test-harness.js';

const EMAIL = 'person@example.test';
const OTHER_ID = '0123456789abcdef0123456789abcdef';

let h: MessengerHarness;
afterEach(async () => {
  vi.restoreAllMocks();
  await h.app.close();
});

const send = (method: 'GET' | 'POST' | 'DELETE', url: string, who?: SignedIn) =>
  h.app.inject({
    method,
    url,
    ...(who ? { headers: { authorization: `Bearer ${who.accessToken}` } } : {}),
  });
const status = (who?: SignedIn) => send('GET', '/v1/messenger/status', who);
const end = (who?: SignedIn) => send('DELETE', '/v1/messenger/session', who);
const jwtOf = ({ body }: FakeMatrixRequest): string => (body as { token: string }).token;

describe('messenger routes with the flag off', () => {
  it('report unavailable, hide the rest and never touch Synapse', async () => {
    const timers = vi.spyOn(globalThis, 'setInterval');
    h = await createMessengerHarness({
      isEnabled: false,
      options: { enableMessengerWorker: true },
    });
    expect(timers).not.toHaveBeenCalled();
    const who = await h.signIn(EMAIL);

    const res = await status(who);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ available: false });
    expect((await status()).statusCode).toBe(401);

    for (const hidden of [
      await h.requestSession(who),
      await end(who),
      await send('POST', '/v1/messenger/session'),
      await send('DELETE', '/v1/messenger/session'),
      await send('POST', '/v1/internal/messenger/policy'),
    ]) {
      expect(hidden.statusCode).toBe(404);
      expect(hidden.json().error.code).toBe('NOT_FOUND');
    }
    // Not even a broken body shows that something is there.
    const broken = await h.app.inject({
      method: 'POST',
      url: '/v1/messenger/session',
      headers: { 'content-type': 'application/json' },
      payload: '{',
    });
    expect(broken.statusCode).toBe(404);
    expect(h.fake.requests).toHaveLength(0);
  });
});

describe('messenger routes with the flag on', () => {
  it('report available to signed-in people only', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const res = await status(who);
    expect(res.json()).toEqual({ available: true });
    expect(res.headers['cache-control']).toBe('no-store');
    expect((await status()).statusCode).toBe(401);
    expect((await send('POST', '/v1/messenger/session')).statusCode).toBe(401);
    expect((await end()).statusCode).toBe(401);
    expect(h.fake.requests).toHaveLength(0);
  });

  it('look switched off to accounts that are not on the list of a trial', async () => {
    h = await createMessengerHarness();
    const [listed, other] = [await h.signIn(EMAIL), await h.signIn('other@example.test')];
    h = await h.restart({ DAYFLOW_MESSENGER_ACCOUNTS: listed.accountId });
    expect((await status(listed)).json()).toEqual({ available: true });
    expect((await status(other)).json()).toEqual({ available: false });
    expect((await h.requestSession(listed)).statusCode).toBe(200);
    const asked = h.fake.requests.length;
    const refused = await h.requestSession(other);
    expect([refused.statusCode, refused.json().error.code]).toEqual([
      403,
      'MESSENGER_NOT_AVAILABLE',
    ]);
    expect(h.fake.requests).toHaveLength(asked);
  });

  it('give an approved device a session, and never the signed token', async () => {
    h = await createMessengerHarness();
    const res = await h.requestSession(await h.signIn(EMAIL));
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual([
      'accessToken',
      'deviceId',
      'expiresAt',
      'homeserverUrl',
      'refreshToken',
      'userId',
    ]);
    expect(body.homeserverUrl).toBe(h.config.messenger?.publicUrl);
    expect(body.deviceId).toMatch(/^[0-9a-f]{32}$/);
    expect(h.fake.isLive(body.accessToken)).toBe(true);
    expect(h.fake.isLive(body.refreshToken)).toBe(true);
    expect(Date.parse(body.expiresAt)).toBeGreaterThan(Date.now());
    const signed = h.fake.requests.map(jwtOf);
    expect(signed).toEqual([expect.stringMatching(/^eyJ/)]);
    expect(res.body).not.toContain(signed[0]);
  });

  it('refuse a pending, revoked, suspended or leaving person without asking Synapse', async () => {
    h = await createMessengerHarness();
    const admin = { cookie: await h.signInAdmin() };
    const first = await h.signIn(EMAIL);
    const second = await h.signIn(EMAIL);
    const pending = await h.requestSession(second);
    expect(pending.statusCode).toBe(403);
    expect(pending.json().error.code).toBe('DEVICE_PENDING_APPROVAL');

    await h.repo.revokeDevice(second.accountId, second.deviceId);
    expect((await h.requestSession(second)).statusCode).toBe(401);

    await h.repo.requestAccountDeletion(first.accountId, new Date(Date.now() + 86_400_000));
    const leaving = await h.requestSession(first);
    expect(leaving.statusCode).toBe(403);
    expect(leaving.json().error.code).toBe('ACCOUNT_DELETION_SCHEDULED');

    const suspended = await h.signIn('other@example.test');
    await h.app.inject({
      method: 'PATCH',
      url: `/v1/admin/users/${suspended.accountId}`,
      headers: admin,
      payload: { suspend: true },
    });
    const refused = await h.requestSession(suspended);
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe('ACCOUNT_SUSPENDED');
    expect(h.fake.requests).toHaveLength(0);
  });

  it('refuse a signed-out device whose access token is still valid', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    await h.app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { cookie: who.refreshCookie },
    });
    expect((await status(who)).statusCode).toBe(200);
    const res = await h.requestSession(who);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('MESSENGER_SESSION_ENDED');
    expect(h.fake.requests).toHaveLength(0);
  });

  it('refuse a signed-out session although the browser had signed in twice', async () => {
    h = await createMessengerHarness();
    const first = await h.signIn(EMAIL);
    const second = await h.signIn(EMAIL, { cookie: first.deviceCookie });
    expect(second.deviceId).toBe(first.deviceId);
    const session = await h.openSession(second);
    const signOut = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: { cookie: second.refreshCookie },
    });
    expect(signOut.statusCode).toBe(200);
    await vi.waitFor(() => expect(h.fake.isLive(session.accessToken)).toBe(false));

    const asked = h.fake.requests.length;
    for (const body of [undefined, { resumeDeviceId: session.deviceId }]) {
      const res = await h.requestSession(second, body);
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('MESSENGER_SESSION_ENDED');
    }
    expect(h.fake.requests).toHaveLength(asked);
    // The other sign-in has not ended.
    expect((await h.requestSession(first)).statusCode).toBe(200);
  });

  it('refuse a token from before the claim until the next refresh, and only here', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const { fid, ...claims } = decodeJwt(who.accessToken);
    expect(fid).toEqual(expect.any(String));
    const accessToken = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'EdDSA' })
      .sign(h.config.jwtPrivateKey);
    const old = { ...who, accessToken };

    expect((await send('GET', '/v1/account', old)).statusCode).toBe(200);
    expect((await status(old)).json()).toEqual({ available: true });
    const refused = await h.requestSession(old);
    expect(refused.statusCode).toBe(401);
    expect(refused.json().error.code).toBe('MESSENGER_SESSION_ENDED');
    expect(h.fake.requests).toHaveLength(0);

    const refreshed = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      headers: { cookie: who.refreshCookie },
    });
    const next = { ...who, accessToken: refreshed.json().accessToken };
    expect((await h.requestSession(next)).statusCode).toBe(200);
  });

  it('answer 409 when another tab replaced the session during the login', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    h.fake.beforeNextLogin(async () => {
      await end(who);
    });
    const res = await h.requestSession(who);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('MESSENGER_SESSION_REPLACED');
  });

  it('resume only the current Matrix device', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const { deviceId } = await h.openSession(who);
    const resumed = await h.requestSession(who, { resumeDeviceId: deviceId });
    expect(resumed.statusCode).toBe(200);
    expect(resumed.json().deviceId).toBe(deviceId);

    const other = await h.requestSession(who, { resumeDeviceId: OTHER_ID });
    expect(other.statusCode).toBe(409);
    expect(other.json().error.code).toBe('MESSENGER_DEVICE_MISMATCH');
    expect(h.fake.isLive(resumed.json().accessToken)).toBe(true);
  });

  it.each([
    ['an empty object', {}],
    ['a short ID', { resumeDeviceId: 'abc' }],
    ['an uppercase ID', { resumeDeviceId: OTHER_ID.toUpperCase() }],
    ['an extra key', { resumeDeviceId: OTHER_ID, extra: 1 }],
    ['a list', []],
  ])('refuse %s as the body', async (_name, body) => {
    h = await createMessengerHarness();
    const res = await h.requestSession(await h.signIn(EMAIL), body);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('INVALID_REQUEST');
    expect(h.fake.requests).toHaveLength(0);
  });

  it('do not quote a broken body back', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/messenger/session',
      headers: { authorization: `Bearer ${who.accessToken}`, 'content-type': 'application/json' },
      payload: `{"resumeDeviceId":"${OTHER_ID}"x`,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('INVALID_REQUEST');
    expect(res.body).not.toContain(OTHER_ID.slice(-4));
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answer 503 when Synapse is down or busy', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    h.fake.setMode('down');
    const down = await h.requestSession(who);
    expect(down.statusCode).toBe(503);
    expect(down.json().error).toEqual({
      code: 'MESSENGER_UNAVAILABLE',
      message: expect.any(String),
    });
    h.fake.setMode('rate_limited');
    const busy = await h.requestSession(who);
    expect(busy.statusCode).toBe(503);
    expect(busy.json().error.retryAfterSeconds).toBe(Math.ceil(FAKE_RETRY_AFTER_MS / 1000));
  });

  it('answer 500 without details when the database fails', async () => {
    const secret = 'Key (localpart)=(abc) already exists';
    h = await createMessengerHarness({
      wrapStore: (store) => ({
        ...store,
        openDevice: async () => {
          throw Object.assign(new Error(secret), { code: '23505', detail: secret });
        },
      }),
    });
    const res = await h.requestSession(await h.signIn(EMAIL));
    expect(res.statusCode).toBe(500);
    expect(res.json().error.code).toBe('INTERNAL_ERROR');
    expect(res.body).not.toContain('localpart');
  });

  it('end the session, repeatedly and while Synapse is down', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    const session = await h.openSession(who);
    for (let i = 0; i < 2; i += 1) {
      const res = await end(who);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true });
    }
    await vi.waitFor(() => expect(h.fake.isLive(session.accessToken)).toBe(false));

    const next = await h.openSession(who);
    h.fake.setMode('down');
    expect((await end(who)).statusCode).toBe(200);
    expect(h.fake.isLive(next.accessToken)).toBe(true);
    h.fake.setMode('up');
    await h.drainLater();
    expect(h.fake.isLive(next.accessToken)).toBe(false);
  });

  it('answer 500 without details when the session could not be ended, so it can be retried', async () => {
    const secret = 'Key (localpart)=(abc) is locked';
    let isBroken = true;
    h = await createMessengerHarness({
      wrapStore: (store) => ({
        ...store,
        endSessions: async (...args) => {
          if (isBroken) throw Object.assign(new Error(secret), { code: '57014', detail: secret });
          await store.endSessions(...args);
        },
      }),
    });
    const who = await h.signIn(EMAIL);
    const session = await h.openSession(who);
    const res = await end(who);
    expect(res.statusCode).toBe(500);
    expect(res.json().error).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(h.fake.isLive(session.accessToken)).toBe(true);

    isBroken = false;
    expect((await end(who)).statusCode).toBe(200);
    await vi.waitFor(() => expect(h.fake.isLive(session.accessToken)).toBe(false));
  });

  it('allow 10 session requests per minute', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL);
    for (let i = 0; i < 10; i += 1) expect((await h.requestSession(who)).statusCode).toBe(200);
    const res = await h.requestSession(who);
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('RATE_LIMITED');
    expect(res.json().error.retryAfterSeconds).toBeGreaterThan(0);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('start the timers only when asked, and stop them on close', async () => {
    const start = vi.spyOn(globalThis, 'setInterval');
    const stop = vi.spyOn(globalThis, 'clearInterval');
    const plain = await createMessengerHarness();
    expect(start).not.toHaveBeenCalled();
    await plain.app.close();

    h = await createMessengerHarness({ options: { enableMessengerWorker: true } });
    // One each for revocations, rooms, old reports, erasures and the emails about starting again.
    expect(start).toHaveBeenCalledTimes(5);
    await h.app.close();
    for (const { value } of start.mock.results) expect(stop).toHaveBeenCalledWith(value);
  });
});
