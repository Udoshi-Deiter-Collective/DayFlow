import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newUlid } from '../crypto/ulid.js';
import { createRefreshWarnings } from './device-routes.js';
import { createIdentityHarness, HOUR, type IdentityHarness } from './identity-check-harness.js';
import type { ResetStore } from './reset-store.js';
import { cookieFrom, createMessengerHarness, type SignedIn } from './test-harness.js';

const ANN = 'ann@example.test';
const REFRESH_KEYS = ['accessToken', 'account', 'device', 'deviceStatus', 'expiresInSeconds'];

const open: { readonly app: { close(): Promise<unknown> } }[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((made) => made.app.close()));
  vi.useRealTimers();
});

interface Browser {
  readonly who: SignedIn;
  cookie: string;
}
/** What the app does at every start and while it runs. Each cookie works once. */
async function refresh(h: Pick<IdentityHarness, 'app'>, browser: Browser) {
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/auth/refresh',
    headers: { cookie: browser.cookie },
  });
  expect(res.statusCode, res.body).toBe(200);
  browser.cookie = `df_refresh=${cookieFrom(res, 'df_refresh')}`;
  return res.json() as Record<string, unknown>;
}
const browserOf = (who: SignedIn): Browser => ({ who, cookie: who.refreshCookie });

async function twoDevices(options?: Parameters<typeof createIdentityHarness>[0]) {
  const h = await createIdentityHarness(options);
  open.push(h);
  const laptop = browserOf(await h.enter(ANN));
  const tablet = browserOf(await h.signIn(ANN, { approve: true }));
  h.later(HOUR);
  const startAgain = (by: Browser): string => {
    const id = newUlid();
    h.resetData.marks.set(id, {
      id,
      accountId: by.who.accountId,
      deviceId: by.who.deviceId,
      createdAt: Date.now(),
      answers: new Map(),
    });
    return id;
  };
  return { h, laptop, tablet, startAgain };
}

describe('the answer to a sign-in refresh', () => {
  it('has no new field while there is nothing to say', async () => {
    const { h, laptop, tablet } = await twoDevices();
    for (const browser of [laptop, tablet]) {
      expect(Object.keys(await refresh(h, browser)).sort()).toEqual(REFRESH_KEYS);
    }
  });

  it('tells every device that must answer that messages were started again, and no other', async () => {
    const { h, laptop, tablet, startAgain } = await twoDevices();
    const id = startAgain(laptop);
    const at = new Date().toISOString();
    h.later(HOUR);
    const phone = browserOf(await h.signIn(ANN, { approve: true }));
    const pending = browserOf(await h.signIn(ANN));

    const told = await refresh(h, tablet);
    expect(told['startedAgain']).toEqual({ id, at });
    expect(Object.keys(told).sort()).toEqual([...REFRESH_KEYS, 'startedAgain'].sort());
    // The device that did it, one approved later, and one that is not approved at all.
    for (const browser of [laptop, phone, pending]) {
      expect(Object.keys(await refresh(h, browser)).sort()).toEqual(REFRESH_KEYS);
    }

    // Until it has answered, whatever the answer; a newer mark asks again.
    expect(await refresh(h, tablet)).toHaveProperty('startedAgain');
    const { accessToken } = await refresh(h, tablet);
    const said = await h.call(
      { accessToken: String(accessToken) },
      'PUT',
      `/v1/messenger/restart-mark/${id}/answer`,
      { answer: 'not_me' },
    );
    expect(said.status).toBe(200);
    expect(await refresh(h, tablet)).not.toHaveProperty('startedAgain');
    h.later(HOUR);
    const next = startAgain(laptop);
    expect((await refresh(h, tablet))['startedAgain']).toMatchObject({ id: next });
  });

  it('succeeds without the field when the mark cannot be read', async () => {
    let failures = 0;
    const { h, laptop, tablet, startAgain } = await twoDevices({
      wrapReset: (store): ResetStore => ({
        ...store,
        readMark: async () => {
          failures += 1;
          throw new Error('the database is away');
        },
      }),
    });
    startAgain(laptop);
    expect(Object.keys(await refresh(h, tablet)).sort()).toEqual(REFRESH_KEYS);
    expect(failures).toBe(1);
  });

  it('logs a failed lookup without the account or the device', async () => {
    const lines: unknown[][] = [];
    const warnings = createRefreshWarnings({
      reset: {
        readMark: async () => {
          throw new TypeError('acct_secret dev_secret');
        },
      },
      log: { warn: (...line: unknown[]) => lines.push(line) },
    });
    expect(await warnings('acct_secret', 'dev_secret')).toEqual({});
    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines)).not.toMatch(/secret/);
  });

  // That no store is asked with the messenger off is in flag-off.test.ts, which refreshes too.
  it('has the same fields with the messenger off as with it on and nothing to say', async () => {
    const on = await createMessengerHarness();
    const off = await createMessengerHarness({ isEnabled: false });
    open.push(on, off);
    const [withMessages, without] = [
      await refresh(on, browserOf(await on.signIn(ANN))),
      await refresh(off, browserOf(await off.signIn(ANN))),
    ];
    expect(Object.keys(without)).toEqual(Object.keys(withMessages));
    expect(Object.keys(without).sort()).toEqual(REFRESH_KEYS);
  });
});
