import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { buildServer } from '../server.js';
import { makeMessengerTestEnv } from '../test-helpers.js';
import { DEFAULT_SAFETY } from './config.js';
import type { MatrixFetch } from './matrix-client.js';
import { createMemoryMessengerState, createMemoryMessengerStore } from './memory-store.js';
import { createMemoryReportStore } from './report-store.js';
import type { SafetyStore } from './safety-store.js';
import {
  createMessengerHarness,
  type MessengerHarness,
  type SessionBody,
  type SignedIn,
} from './test-harness.js';

const EMAIL = 'person@example.test';
const MINORS_ON = { DAYFLOW_MESSENGER_MINORS_ENABLED: '1' };
const MINORS_OFF = { DAYFLOW_MESSENGER_MINORS_ENABLED: '0' };
const NOT_AVAILABLE = {
  error: {
    code: 'MESSENGER_NOT_AVAILABLE',
    message: 'Messages are not available for this account.',
  },
};

let h: MessengerHarness;
afterEach(() => h.app.close());

const isLive = (s: Pick<SessionBody, 'accessToken' | 'refreshToken'>): boolean =>
  h.fake.isLive(s.accessToken) || h.fake.isLive(s.refreshToken);
const expectNotAvailable = (res: LightMyRequestResponse): void => {
  expect(res.statusCode).toBe(403);
  expect(res.json()).toEqual(NOT_AVAILABLE);
  expect(res.headers['cache-control']).toBe('no-store');
};
const becomeYounger = (who: SignedIn) =>
  h.safety.setProfile(who.accountId, { ageBand: '16-17', displayName: 'Pat' });

describe('a session needs an allowed age band', () => {
  it('is refused without a band, and Synapse hears nothing', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn(EMAIL, { ageBand: null });
    for (const body of [undefined, { resumeDeviceId: 'a'.repeat(32) }]) {
      const res = await h.requestSession(who, body);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('MESSENGER_AGE_BAND_REQUIRED');
      expect(res.headers['cache-control']).toBe('no-store');
    }
    await h.drainLater();
    expect(h.fake.requests).toHaveLength(0);
  });

  it.each(['13-15', '16-17'] as const)('is refused to %s while minors are off', async (band) => {
    h = await createMessengerHarness();
    expectNotAvailable(await h.requestSession(await h.signIn(EMAIL, { ageBand: band })));
    expect(h.fake.requests).toHaveLength(0);
  });

  it.each(['13-15', '16-17'] as const)('is given to %s when minors are on', async (band) => {
    h = await createMessengerHarness({ env: MINORS_ON });
    expect(isLive(await h.openSession(await h.signIn(EMAIL, { ageBand: band })))).toBe(true);
  });

  it('is refused during a review, although the new band would be allowed', async () => {
    h = await createMessengerHarness({ env: MINORS_ON });
    const who = await h.signIn(EMAIL);
    expect(await becomeYounger(who)).toBe('review');
    expectNotAvailable(await h.requestSession(who));
    expect(h.fake.requests).toHaveLength(0);
  });

  it('is refused when the band cannot be read', async () => {
    h = await createMessengerHarness({
      wrapSafety: (safety) => ({
        ...safety,
        getProfile: () => Promise.reject(new Error('database gone')),
      }),
    });
    expect((await h.requestSession(await h.signIn(EMAIL))).statusCode).toBe(500);
    expect(h.fake.requests).toHaveLength(0);
  });
});

describe('a band withdrawn while the login runs (D-49)', () => {
  const changes: readonly (readonly [string, (who: SignedIn) => Promise<unknown>])[] = [
    ['an adult becomes younger', becomeYounger],
    ['an answer under 13', (who) => h.safety.requireReview(who.accountId)],
    [
      'an admin sets a band that is off',
      (who) => h.safety.adminSetAgeBand(who.accountId, '13-15', 'admin'),
    ],
  ];

  /** What Synapse opened, also the sessions that the relay did not hand out. */
  const opened: Pick<SessionBody, 'accessToken' | 'refreshToken'>[] = [];
  beforeEach(() => {
    opened.length = 0;
  });
  const recordOpened =
    (fetch: MatrixFetch): MatrixFetch =>
    async (input, init) => {
      const res = await fetch(input, init);
      const { access_token, refresh_token } = (await res.clone().json()) as Record<string, string>;
      if (access_token && refresh_token)
        opened.push({ accessToken: access_token, refreshToken: refresh_token });
      return res;
    };

  it.each(changes)('refuses and ends the new session: %s', async (_name, change) => {
    h = await createMessengerHarness({ wrapFetch: recordOpened });
    const who = await h.signIn(EMAIL);
    h.fake.beforeNextLogin(async () => {
      await change(who);
    });
    expectNotAvailable(await h.requestSession(who));
    await h.drainLater();
    expect(opened).toHaveLength(1);
    expect(opened.some(isLive)).toBe(false);
  });

  // The order that openDevice cannot see: the review ends the sessions there are, and only then is
  // the new one written.
  it('refuses when the change falls between the first check and the new session', async () => {
    let change = async (): Promise<void> => {};
    h = await createMessengerHarness({
      wrapFetch: recordOpened,
      wrapStore: (store) => ({
        ...store,
        openDevice: async (...args) => {
          await change();
          return store.openDevice(...args);
        },
      }),
    });
    const who = await h.signIn(EMAIL);
    change = async () => {
      await becomeYounger(who);
    };
    expectNotAvailable(await h.requestSession(who));
    await h.drainLater();
    expect(opened).toHaveLength(1);
    expect(opened.some(isLive)).toBe(false);

    // Nothing is left to resume once an admin has allowed messages again.
    await h.safety.adminSetAgeBand(who.accountId, '18+', 'admin');
    change = async () => {};
    const [first] = h.fake.requests.map((r) => r.body as { device_id: string });
    expect((await h.requestSession(who, { resumeDeviceId: first?.device_id })).statusCode).toBe(
      409,
    );
    expect((await h.requestSession(who)).statusCode).toBe(200);
  });
});

describe('sessions that exist', () => {
  it('end on every device when an adult becomes younger', async () => {
    h = await createMessengerHarness({ env: MINORS_ON });
    const phone = await h.signIn(EMAIL);
    const laptop = await h.signIn(EMAIL, { approve: true });
    const other = await h.openSession(await h.signIn('other@example.test'));
    const sessions = [await h.openSession(phone), await h.openSession(laptop)];
    expect(await becomeYounger(phone)).toBe('review');
    await h.drainLater();
    expect(sessions.map(isLive)).toEqual([false, false]);
    expect(isLive(other)).toBe(true);
  });

  it('of minors end when the relay starts with minors off, and those of adults stay', async () => {
    h = await createMessengerHarness({ env: MINORS_ON });
    const minor = await h.signIn('minor@example.test', { ageBand: '13-15' });
    const adult = await h.signIn(EMAIL);
    const [ofMinor, ofAdult] = [await h.openSession(minor), await h.openSession(adult)];

    h = await h.restart(MINORS_ON);
    await h.drainLater();
    expect([ofMinor, ofAdult].map(isLive)).toEqual([true, true]);

    h = await h.restart(MINORS_OFF);
    await h.drainLater();
    expect([ofMinor, ofAdult].map(isLive)).toEqual([false, true]);
    expectNotAvailable(await h.requestSession(minor));
    expect((await h.requestSession(adult, { resumeDeviceId: ofAdult.deviceId })).statusCode).toBe(
      200,
    );

    // The mapping is gone too: with minors on again there is nothing to resume.
    h = await h.restart(MINORS_ON);
    const resumed = await h.requestSession(minor, { resumeDeviceId: ofMinor.deviceId });
    expect(resumed.json().error.code).toBe('MESSENGER_DEVICE_MISMATCH');
  });
});

describe('the start of the relay', () => {
  const failing = (safety: SafetyStore): SafetyStore => ({
    ...safety,
    endDisallowedSessions: () => Promise.reject(new Error('database gone')),
  });

  it('fails when sessions could not be ended, and starts no timer', async () => {
    h = await createMessengerHarness();
    const timers = vi.spyOn(globalThis, 'setInterval');
    await expect(
      createMessengerHarness({ wrapSafety: failing, options: { enableMessengerWorker: true } }),
    ).rejects.toThrow('database gone');
    expect(timers).not.toHaveBeenCalled();
    timers.mockRestore();
  });

  it('asks nothing of the store with the flag off', async () => {
    h = await createMessengerHarness({ isEnabled: false, wrapSafety: failing });
    expect((await h.app.inject('/v1/health')).statusCode).toBe(200);
  });

  // Otherwise the other store would quietly be a memory one, without the bands of real people.
  it('fails with only some of the three stores', async () => {
    h = await createMessengerHarness();
    const base = {
      config: loadConfig(makeMessengerTestEnv()),
      checkDb: async () => true,
      checkRedis: async () => true,
    };
    const messengerStore = createMemoryMessengerStore();
    const reportStore = createMemoryReportStore({
      state: createMemoryMessengerState(),
      settings: DEFAULT_SAFETY,
    });
    for (const stores of [
      { messengerStore },
      { safetyStore: h.safety },
      { reportStore },
      { messengerStore, safetyStore: h.safety },
    ]) {
      await expect(buildServer({ ...base, ...stores })).rejects.toThrow('together');
    }
  });

  it('without any store lets nobody start a session', async () => {
    h = await createMessengerHarness();
    const app = await buildServer({
      config: h.config,
      checkDb: async () => true,
      checkRedis: async () => true,
      repo: h.repo,
      adminRepo: h.adminRepo,
      matrixFetch: h.fake.fetch,
    });
    const who = await h.signIn(EMAIL);
    const res = await app.inject({
      method: 'POST',
      url: '/v1/messenger/session',
      headers: { authorization: `Bearer ${who.accessToken}` },
    });
    await app.close();
    expect(res.json().error.code).toBe('MESSENGER_AGE_BAND_REQUIRED');
  });
});
