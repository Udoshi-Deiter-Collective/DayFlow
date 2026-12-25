import type { FastifyReply } from 'fastify';
import { decodeJwt } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';
import { hmacDigest } from '../crypto/envelope.js';
import {
  cookieFrom,
  createMessengerHarness,
  type MessengerHarness,
} from '../messenger/test-harness.js';
import { type AuthContext, issueSessionForDevice } from './sessions.js';

const EMAIL = 'person@example.test';

let h: MessengerHarness;
afterEach(() => h.app.close());

const familyOf = async (refreshToken: string): Promise<string | undefined> => {
  const hash = hmacDigest(h.config.tokenHmacKey, refreshToken);
  return (await h.repo.lookupRefreshSessionByHash(hash))?.familyId;
};
const cookieValue = (cookie: string): string => cookie.slice(cookie.indexOf('=') + 1);

describe('the refresh family in access tokens', () => {
  it('is that of the refresh cookie after sign-in, for approved and pending devices', async () => {
    h = await createMessengerHarness({ isEnabled: false });
    const people = [await h.signIn(EMAIL), await h.signIn(EMAIL)];
    const families = people.map((who) => decodeJwt(who.accessToken)['fid']);
    expect(families).toEqual(
      await Promise.all(people.map((who) => familyOf(cookieValue(who.refreshCookie)))),
    );
    expect(families).toEqual([expect.any(String), expect.any(String)]);
    expect(new Set(families).size).toBe(2);
  });

  it('stays the same when the refresh token rotates', async () => {
    h = await createMessengerHarness({ isEnabled: false });
    const who = await h.signIn(EMAIL);
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      headers: { cookie: who.refreshCookie },
    });
    const { fid } = decodeJwt(res.json().accessToken);
    expect(fid).toBe(decodeJwt(who.accessToken)['fid']);
    expect(fid).toBe(await familyOf(cookieFrom(res, 'df_refresh')));
  });

  // Passkey and OAuth sign-ins issue their session with this function, as email does.
  it('is set by issueSessionForDevice', async () => {
    h = await createMessengerHarness({ isEnabled: false });
    const { accountId, deviceId } = await h.signIn(EMAIL);
    const device = await h.repo.getDevice(accountId, deviceId);
    if (!device) throw new Error('no device');
    const cookies = new Map<string, string>();
    const reply = { setCookie: (name: string, value: string) => cookies.set(name, value) };
    const { accessToken } = await issueSessionForDevice(
      { config: h.config, repo: h.repo } as AuthContext,
      reply as unknown as FastifyReply,
      { accountId, device, signIn: null },
    );
    const { fid } = decodeJwt(accessToken);
    expect(fid).toEqual(expect.any(String));
    expect(fid).toBe(await familyOf(cookies.get('df_refresh') ?? ''));
  });
});
