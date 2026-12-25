import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cookieFrom,
  createMessengerHarness,
  type MessengerHarness,
} from '../messenger/test-harness.js';

const DAY_MS = 24 * 60 * 60 * 1000;
let h: MessengerHarness;
afterEach(async () => {
  vi.useRealTimers();
  await h.app.close();
});

const refresh = (cookie: string) =>
  h.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: { cookie } });

/** How often a sign-in ends by itself decides how often messages must be restored (D-16). */
describe('a sign-in', () => {
  it('lasts as long as DayFlow is opened once within 30 days, without an upper limit', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    h = await createMessengerHarness({ isEnabled: true });
    let cookie = (await h.signIn('person@example.test')).refreshCookie;
    for (let i = 0; i < 26; i += 1) {
      vi.setSystemTime(Date.now() + 29 * DAY_MS);
      const res = await refresh(cookie);
      expect(res.statusCode).toBe(200);
      cookie = `df_refresh=${cookieFrom(res, 'df_refresh')}`;
    }
    vi.setSystemTime(Date.now() + 30 * DAY_MS);
    const res = await refresh(cookie);
    expect([res.statusCode, res.json().error.code]).toEqual([401, 'SESSION_EXPIRED']);
  });

  it.each([
    [true, 'DEVICE_REVOKED'],
    [false, 'SESSION_EXPIRED'],
  ])('of a revoked device, messenger on: %s, is answered with %s', async (isEnabled, code) => {
    h = await createMessengerHarness({ isEnabled });
    const { accountId, deviceId, refreshCookie } = await h.signIn('person@example.test');
    await h.repo.revokeDevice(accountId, deviceId);
    const res = await refresh(refreshCookie);
    expect([res.statusCode, res.json().error.code]).toEqual([401, code]);
  });
});
