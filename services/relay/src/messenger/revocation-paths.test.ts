import type { LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMessengerHarness,
  type MessengerHarness,
  type SessionBody,
  type SignedIn,
} from './test-harness.js';

interface World {
  readonly h: MessengerHarness;
  readonly admin: string;
  /** Two devices of one account. */
  readonly phone: SignedIn;
  readonly laptop: SignedIn;
  readonly stranger: SignedIn;
}
type Act = (w: World) => Promise<LightMyRequestResponse>;

const PERSON = 'person@example.test';
const bearer = (who: SignedIn) => ({ authorization: `Bearer ${who.accessToken}` });

const asAdmin =
  (method: 'PATCH' | 'POST' | 'DELETE', path: (w: World) => string, payload?: object): Act =>
  (w) =>
    w.h.app.inject({
      method,
      url: `/v1/admin/users/${w.phone.accountId}${path(w)}`,
      headers: { cookie: w.admin },
      ...(payload ? { payload } : {}),
    });
const refresh: Act = ({ h, phone }) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/auth/refresh',
    headers: { cookie: phone.refreshCookie },
  });
const deleteAccount: Act = ({ h, phone }) =>
  h.app.inject({ method: 'DELETE', url: '/v1/account', headers: bearer(phone) });
const cancelDeletion: Act = ({ h, phone }) =>
  h.app.inject({ method: 'POST', url: '/v1/account/delete/cancel', headers: bearer(phone) });
const suspend = asAdmin('PATCH', () => '', { suspend: true });
const unsuspend = asAdmin('PATCH', () => '', { suspend: false });

/** Every way to lose DayFlow access, whose Matrix sessions it ends, and the relay's answer. */
const PATHS: readonly (readonly [string, 'phone' | 'account', number, Act])[] = [
  [
    'device revoke',
    'phone',
    200,
    ({ h, phone, laptop }) =>
      h.app.inject({
        method: 'DELETE',
        url: `/v1/devices/${phone.deviceId}`,
        headers: bearer(laptop),
      }),
  ],
  ['admin device revoke', 'phone', 200, asAdmin('DELETE', (w) => `/devices/${w.phone.deviceId}`)],
  [
    'sign-out',
    'phone',
    200,
    ({ h, phone }) =>
      h.app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers: { cookie: phone.refreshCookie },
      }),
  ],
  [
    'refresh-token reuse',
    'phone',
    401,
    async (w) => {
      expect((await refresh(w)).statusCode).toBe(200);
      return refresh(w);
    },
  ],
  ['deletion request', 'account', 200, deleteAccount],
  [
    'admin deletion schedule',
    'account',
    200,
    asAdmin('POST', () => '/deletion', { action: 'schedule' }),
  ],
  ['admin purge', 'account', 200, asAdmin('POST', () => '/deletion', { action: 'purge' })],
  ['admin suspend', 'account', 200, suspend],
  ['admin revoke-sessions', 'account', 200, asAdmin('POST', () => '/revoke-sessions')],
];

/** Things that must leave every session alone. */
const HARMLESS: readonly (readonly [string, Act])[] = [
  ['deletion cancel', cancelDeletion],
  ['admin deletion cancel', asAdmin('POST', () => '/deletion', { action: 'cancel' })],
  ['un-suspend', unsuspend],
  [
    'a changed display name',
    ({ h, phone }) =>
      h.app.inject({
        method: 'PATCH',
        url: '/v1/account',
        headers: bearer(phone),
        payload: { displayName: 'New name' },
      }),
  ],
  ['a display name changed by an admin', asAdmin('PATCH', () => '', { displayName: 'New name' })],
  [
    'device approval',
    async (w) => {
      const { deviceId } = await w.h.signIn(PERSON);
      return asAdmin('POST', () => `/devices/${deviceId}/approve`)(w);
    },
  ],
  ['a normal refresh', refresh],
];

const open: MessengerHarness[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((h) => h.app.close()));
});

async function createWorld(
  options: Parameters<typeof createMessengerHarness>[0] = {},
): Promise<World> {
  const h = await createMessengerHarness(options);
  open.push(h);
  return {
    h,
    admin: await h.signInAdmin(),
    phone: await h.signIn(PERSON),
    laptop: await h.signIn(PERSON, { approve: true }),
    stranger: await h.signIn('stranger@example.test'),
  };
}

const isLive = (h: MessengerHarness, s: SessionBody): boolean =>
  h.fake.isLive(s.accessToken) || h.fake.isLive(s.refreshToken);

/** The Matrix devices the relay signed in as to end them. */
const endedDevices = (h: MessengerHarness, from: number): readonly string[] =>
  h.fake.requests
    .slice(from)
    .filter((r) => r.url.endsWith('/login'))
    .map((r) => (r.body as { device_id: string }).device_id);

async function openAll({ h, phone, laptop, stranger }: World) {
  return {
    phone: await h.openSession(phone),
    laptop: await h.openSession(laptop),
    stranger: await h.openSession(stranger),
  };
}

/** Without the values that differ from one run to the next. */
const shapeOf = (res: LightMyRequestResponse): unknown => ({
  status: res.statusCode,
  body: res.body
    .replaceAll(/[0-9A-HJKMNP-TV-Z]{26}/g, 'ID')
    .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TIME'),
});

describe.each(PATHS)('%s', (_name, scope, expectedStatus, act) => {
  const ending = (s: Awaited<ReturnType<typeof openAll>>): readonly SessionBody[] =>
    scope === 'phone' ? [s.phone] : [s.phone, s.laptop];
  const staying = (s: Awaited<ReturnType<typeof openAll>>): readonly SessionBody[] =>
    scope === 'phone' ? [s.laptop, s.stranger] : [s.stranger];

  it('ends exactly the right Matrix sessions, without a timer', async () => {
    const world = await createWorld();
    const { h } = world;
    const sessions = await openAll(world);
    const from = h.fake.requests.length;

    expect((await act(world)).statusCode).toBe(expectedStatus);

    await vi.waitFor(() => {
      for (const s of ending(sessions)) expect(isLive(h, s)).toBe(false);
    });
    for (const s of staying(sessions)) expect(isLive(h, s)).toBe(true);
    expect([...endedDevices(h, from)].sort()).toEqual(
      ending(sessions)
        .map((s) => s.deviceId)
        .sort(),
    );
  });

  it('answers as without the messenger while Synapse is down, and finishes later', async () => {
    const world = await createWorld();
    const { h } = world;
    const sessions = await openAll(world);
    const from = h.fake.requests.length;
    h.fake.setMode('down');

    const answer = await act(world);
    expect(shapeOf(answer)).toEqual(shapeOf(await act(await createWorld({ isEnabled: false }))));

    await vi.waitFor(() => expect(endedDevices(h, from)).toHaveLength(ending(sessions).length));
    for (const s of ending(sessions)) expect(isLive(h, s)).toBe(true);
    h.fake.setMode('up');
    await h.drainLater();
    for (const s of ending(sessions)) expect(isLive(h, s)).toBe(false);
    for (const s of staying(sessions)) expect(isLive(h, s)).toBe(true);
  });

  it('answers as without the messenger when the queue fails', async () => {
    const world = await createWorld({
      wrapStore: (store) => ({
        ...store,
        endSessions: async () => {
          throw new Error('database is gone');
        },
      }),
    });
    await openAll(world);
    expect(shapeOf(await act(world))).toEqual(
      shapeOf(await act(await createWorld({ isEnabled: false }))),
    );
  });
});

describe('what ends no session', () => {
  it.each(HARMLESS)('%s', async (_name, act) => {
    const world = await createWorld();
    const { h } = world;
    const sessions = await openAll(world);
    const from = h.fake.requests.length;
    expect((await act(world)).statusCode).toBe(200);
    await h.drainLater(); // finds anything that was queued
    expect(h.fake.requests).toHaveLength(from);
    for (const s of Object.values(sessions)) expect(isLive(h, s)).toBe(true);
  });
});

describe('what brings no session back', () => {
  it('cancelling a deletion', async () => {
    const world = await createWorld();
    const { h, phone } = world;
    const old = await h.openSession(phone);
    await deleteAccount(world);
    await vi.waitFor(() => expect(isLive(h, old)).toBe(false));
    expect((await cancelDeletion(world)).statusCode).toBe(200);

    expect(isLive(h, old)).toBe(false);
    expect((await h.requestSession(phone, { resumeDeviceId: old.deviceId })).statusCode).toBe(409);
    const next = await h.openSession(phone);
    expect(next.deviceId).not.toBe(old.deviceId);
    expect(next.userId).toBe(old.userId);
  });

  it('un-suspending', async () => {
    const world = await createWorld();
    const { h, phone } = world;
    const old = await h.openSession(phone);
    await suspend(world);
    await vi.waitFor(() => expect(isLive(h, old)).toBe(false));
    expect((await unsuspend(world)).statusCode).toBe(200);

    expect(isLive(h, old)).toBe(false);
    // The suspension also signed the device out of DayFlow.
    expect((await h.requestSession(phone)).statusCode).toBe(401);
    const again = await h.signIn(PERSON, { approve: true });
    const next = await h.openSession(again);
    expect(next.deviceId).not.toBe(old.deviceId);
    expect(next.userId).toBe(old.userId);
  });
});
