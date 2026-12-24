import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionBody } from '../src/messenger/test-harness.js';
import {
  bothEnded,
  createLiveRelay,
  eventually,
  type LiveRelay,
  type Person,
  queuedRows,
  refresh,
  renew,
  whoami,
} from './relay-harness.js';
import { matrix, SYNAPSE_URL } from './support.js';

let relay: LiveRelay;
let admin: string;
beforeAll(async () => {
  relay = await createLiveRelay();
  admin = await relay.signInAdmin();
});
afterAll(() => relay.close());

const bearer = (who: Person) => ({ authorization: `Bearer ${who.accessToken}` });

/** Any run of 6 characters of `source` that also appears in `target`. */
function sharedParts(source: string, target: string): readonly string[] {
  const [from, to] = [source.toLowerCase(), target.toLowerCase()];
  return Array.from({ length: Math.max(from.length - 5, 0) }, (_, at) =>
    from.slice(at, at + 6),
  ).filter((part) => to.includes(part));
}

describe('a session from the relay', () => {
  it('works on Synapse for an approved device, and its refresh token works once', async () => {
    const session = await relay.openSession(await relay.signIn());
    expect(session.homeserverUrl).toBe(SYNAPSE_URL);
    const me = await whoami(session.accessToken);
    expect(me.status).toBe(200);
    expect(me.json).toMatchObject({ user_id: session.userId, device_id: session.deviceId });

    const next = await renew(session);
    expect(next.accessToken).not.toBe(session.accessToken);
    expect(next.refreshToken).not.toBe(session.refreshToken);
    // Synapse retires the old refresh token once the new pair has been used, as `renew` did.
    expect([401, 403]).toContain((await refresh(session.refreshToken)).status);
    expect((await whoami(next.accessToken)).status).toBe(200);
  });

  it('is refused to a pending device, which leaves no trace', async () => {
    const phone = await relay.signIn();
    const laptop = await relay.signIn(phone.email);
    expect(laptop.accountId).toBe(phone.accountId);
    expect((await relay.requestSession(laptop)).statusCode).toBe(403);
    const { rows } = await relay.owner.query('SELECT 1 FROM matrix_devices WHERE account_id = $1', [
      phone.accountId,
    ]);
    expect(rows).toHaveLength(0);
  });

  it('keeps its device when resumed, and gets a new one otherwise', async () => {
    const person = await relay.signIn();
    const first = await relay.openSession(person);
    const resumed = await relay.requestSession(person, { resumeDeviceId: first.deviceId });
    expect(resumed.statusCode).toBe(200);
    const second = resumed.json<SessionBody>();
    expect(second).toMatchObject({ userId: first.userId, deviceId: first.deviceId });
    expect((await whoami(second.accessToken)).status).toBe(200);

    const third = await relay.openSession(person);
    expect(third.userId).toBe(first.userId);
    expect(third.deviceId).not.toBe(first.deviceId);
    await eventually(bothEnded(first));
    await eventually(bothEnded(second));
    expect((await whoami(third.accessToken)).status).toBe(200);
  });

  it('does not come back after sign-out, although the browser had signed in twice', async () => {
    const first = await relay.signIn();
    const second = await relay.signIn(first.email, { cookie: first.deviceCookie });
    expect(second.deviceId).toBe(first.deviceId);
    const pair = await renew(await relay.openSession(second));
    const signOut = await relay.app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      remoteAddress: second.remoteAddress,
      headers: { cookie: second.refreshCookie },
    });
    expect(signOut.statusCode).toBe(200);
    await eventually(bothEnded(pair));
    expect((await relay.requestSession(second)).statusCode).toBe(401);
    expect((await relay.requestSession(first)).statusCode).toBe(200);
  });

  it('reveals nothing from DayFlow in its identifiers or its profile', async () => {
    const person = await relay.signIn();
    const displayName = 'Wilhelmina Kowtowski';
    const renamed = await relay.app.inject({
      method: 'PATCH',
      url: '/v1/account',
      headers: bearer(person),
      payload: { displayName },
    });
    expect(renamed.statusCode).toBe(200);

    const { userId, deviceId, accessToken } = await relay.openSession(person);
    const profile = await matrix(
      'GET',
      `/_matrix/client/v3/profile/${encodeURIComponent(userId)}`,
      { token: accessToken },
    );
    expect(profile.status).toBe(200);
    const visible = [userId, deviceId, JSON.stringify(profile.json)].join(' ');
    for (const own of [person.accountId, person.deviceId, person.email, displayName]) {
      expect(sharedParts(own, visible)).toEqual([]);
    }
  });
});

interface World {
  readonly phone: Person;
  readonly laptop: Person;
}

const asAdmin =
  (method: 'PATCH' | 'POST' | 'DELETE', path: (w: World) => string, payload?: object) =>
  async (w: World): Promise<number> => {
    const res = await relay.app.inject({
      method,
      url: `/v1/admin/users/${w.phone.accountId}${path(w)}`,
      headers: { cookie: admin },
      ...(payload ? { payload } : {}),
    });
    return res.statusCode;
  };
const refreshDayFlow = async ({ phone }: World): Promise<number> => {
  const res = await relay.app.inject({
    method: 'POST',
    url: '/v1/auth/refresh',
    remoteAddress: phone.remoteAddress,
    headers: { cookie: phone.refreshCookie },
  });
  return res.statusCode;
};

/** Ways to lose DayFlow access, what they end, the relay's answer, and how to do it. */
const PATHS: readonly (readonly [
  string,
  'phone' | 'account',
  number,
  (w: World) => Promise<number>,
])[] = [
  [
    'device revoke by the user',
    'phone',
    200,
    async ({ phone, laptop }) => {
      const res = await relay.app.inject({
        method: 'DELETE',
        url: `/v1/devices/${phone.deviceId}`,
        remoteAddress: laptop.remoteAddress,
        headers: bearer(laptop),
      });
      return res.statusCode;
    },
  ],
  [
    'sign-out',
    'phone',
    200,
    async ({ phone }) => {
      const res = await relay.app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        remoteAddress: phone.remoteAddress,
        headers: { cookie: phone.refreshCookie },
      });
      return res.statusCode;
    },
  ],
  [
    'account deletion request',
    'account',
    200,
    async ({ phone }) => {
      const res = await relay.app.inject({
        method: 'DELETE',
        url: '/v1/account',
        remoteAddress: phone.remoteAddress,
        headers: bearer(phone),
      });
      return res.statusCode;
    },
  ],
  ['admin device revoke', 'phone', 200, asAdmin('DELETE', (w) => `/devices/${w.phone.deviceId}`)],
  ['admin suspend', 'account', 200, asAdmin('PATCH', () => '', { suspend: true })],
  ['admin revoke-sessions', 'account', 200, asAdmin('POST', () => '/revoke-sessions')],
  ['admin purge', 'account', 200, asAdmin('POST', () => '/deletion', { action: 'purge' })],
  [
    // No route and so no call to the messenger: only the trigger and the timer can end it.
    'purge in the database, without the route',
    'account',
    200,
    async ({ phone }) =>
      (await relay.adminRepo.manageAccountDeletion(phone.accountId, 'purge')) ? 200 : 404,
  ],
  [
    'admin deletion schedule',
    'account',
    200,
    asAdmin('POST', () => '/deletion', { action: 'schedule' }),
  ],
  [
    'refresh-token reuse',
    'phone',
    401,
    async (w) => {
      expect(await refreshDayFlow(w)).toBe(200);
      return refreshDayFlow(w);
    },
  ],
];

describe('losing DayFlow access ends the Matrix session within 60 seconds', () => {
  const times: string[] = [];
  afterAll(() => {
    console.log(`Milliseconds from the request until both tokens failed:\n${times.join('\n')}`);
  });

  it.each(PATHS)('%s', async (name, scope, expectedStatus, act) => {
    const phone = await relay.signIn();
    const laptop = await relay.signIn(phone.email, { approve: true });
    const [onPhone, onLaptop] = [await relay.openSession(phone), await relay.openSession(laptop)];
    // From here on the pairs are the latest ones, and neither refresh token has been used.
    const [phonePair, laptopPair] = [await renew(onPhone), await renew(onLaptop)];

    const since = performance.now();
    expect(await act({ phone, laptop })).toBe(expectedStatus);
    const ended = [await eventually(bothEnded(phonePair), { since })];
    if (scope === 'account') ended.push(await eventually(bothEnded(laptopPair), { since }));
    times.push(`  ${Math.max(...ended)}  ${name}`);
    // The DayFlow token has minutes left, but opens no new session.
    expect([401, 403]).toContain((await relay.requestSession(phone)).statusCode);

    const devices = scope === 'account' ? [onPhone, onLaptop] : [onPhone];
    const ids = devices.map(({ deviceId }) => deviceId);
    await eventually(async () => (await queuedRows(relay.owner, ids)).length === 0, { since });
    if (scope === 'phone') {
      expect((await whoami(laptopPair.accessToken)).status).toBe(200);
      await renew(laptopPair);
    }
  });
});

describe('an expired DayFlow sign-in', () => {
  it('ends the Matrix session at the next look, and no other', async () => {
    const [person, other] = [await relay.signIn(), await relay.signIn()];
    const pair = await renew(await relay.openSession(person));
    const untouched = await relay.openSession(other);
    // As if 30 days had passed for this device.
    await relay.owner.query('UPDATE refresh_sessions SET expires_at = NOW() WHERE device_id = $1', [
      person.deviceId,
    ]);
    await relay.owner.query(
      'UPDATE matrix_devices SET expiry_check_at = NOW() WHERE device_id = $1',
      [person.deviceId],
    );
    // The relay looks once a minute.
    const ms = await eventually(bothEnded(pair), { timeoutMs: 75_000 });
    console.log(`Milliseconds from the expiry until both tokens failed: ${ms}`);
    expect((await relay.requestSession(person)).statusCode).toBe(401);
    expect((await whoami(untouched.accessToken)).status).toBe(200);
  });
});

// Last, so that the log holds everything above.
describe('the log', () => {
  it('holds no token and no Matrix identifier', () => {
    const log = relay.logText();
    expect(log).toContain('/v1/messenger/session');
    expect(log).toContain('/v1/account');
    // Around 30 sessions, each with several values: the recording worked.
    expect(relay.exchanged.size).toBeGreaterThan(100);
    // Counted, so that a failure does not print what it found.
    expect([...relay.exchanged].filter((value) => log.includes(value))).toHaveLength(0);
  });
});
