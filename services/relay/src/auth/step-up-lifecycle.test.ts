import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVirtualPasskeyAuthenticator } from '../test-helpers.js';
import type { OAuthTransport } from './oauth.js';
import type { StepUpPurpose } from './step-up.js';
import { codeOf, createHarness, EMAIL, wrongCodeFor } from './step-up-harness.js';

/** What a passed check is worth later: after changes, between sessions, and under attack. */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe('fresh identity check over time', () => {
  let h: Awaited<ReturnType<typeof createHarness>>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    h = await createHarness();
  });
  afterEach(async () => {
    await h.app.close();
    vi.useRealTimers();
  });

  const use = (token: string, purpose: StepUpPurpose, proof?: unknown) =>
    h.call(token, 'POST', '/test/use', { purpose, proof });
  const enroll = (token: string, stepUpProof?: unknown) =>
    h.call(token, 'POST', '/v1/auth/totp/enroll', { stepUpProof });
  const confirm = (token: string, code: string) =>
    h.call(token, 'POST', '/v1/auth/totp/verify', { code });
  const answer = async (
    token: string,
    purpose: StepUpPurpose,
    method: 'totp' | 'recovery_code',
    code: string | undefined,
  ) => {
    const { checkId } = (await h.open(token, purpose)).body;
    return h.call(token, 'POST', '/v1/auth/step-up/verify', { checkId, method, code });
  };
  const proveByPasskey = async (
    token: string,
    purpose: StepUpPurpose,
    passkey: ReturnType<typeof createVirtualPasskeyAuthenticator>,
  ) => {
    const { checkId } = (await h.open(token, purpose)).body;
    const res = await h.call(token, 'POST', '/v1/auth/step-up/passkey/options', { checkId });
    const { challenge } = res.body['options'] as { challenge: string };
    const done = await h.call(token, 'POST', '/v1/auth/step-up/verify', {
      checkId,
      method: 'passkey',
      response: passkey.createAuthenticationResponse(challenge, 7),
    });
    expect(done.status).toBe(200);
    return done.body['proof'];
  };

  describe('signing in with a provider', () => {
    const google = async (env: Record<string, string> = {}) => {
      await h.app.close();
      h = await createHarness({
        env: { GOOGLE_CLIENT_ID: 'g-id', GOOGLE_CLIENT_SECRET: 'g-secret-value', ...env },
        oauth: {
          exchangeGoogleCode: async () => ({
            provider: 'google',
            subject: 'g-1',
            email: EMAIL,
            emailVerified: true,
            displayName: 'Owner',
          }),
        } as unknown as OAuthTransport,
      });
      let device = '';
      return async (): Promise<string> => {
        const cookies = (raw: unknown) =>
          [raw]
            .flat()
            .map((c) => String(c).split(';')[0])
            .join('; ');
        const start = await h.app.inject({ url: '/v1/auth/oauth/google/start' });
        const state = new URL(String(start.headers.location)).searchParams.get('state');
        const back = await h.app.inject({
          url: `/v1/auth/oauth/google/callback?code=good&state=${state}`,
          headers: { cookie: `${cookies(start.headers['set-cookie'])}; ${device}` },
        });
        const session = cookies(back.headers['set-cookie']);
        device = session;
        const refreshed = await h.app.inject({
          method: 'POST',
          url: '/v1/auth/refresh',
          headers: { cookie: session },
        });
        expect(refreshed.json()).toMatchObject({ deviceStatus: 'approved' });
        return (refreshed.json() as { accessToken: string }).accessToken;
      };
    };

    it('counts as recent only when it has just created the account', async () => {
      const signIn = await google();
      expect((await use(await signIn(), 'passkey.add')).status).toBe(200);
      expect((await use(await signIn(), 'passkey.add')).code).toBe('STEP_UP_REQUIRED');
    });

    it('is never offered as the way out, also when email sign-in is off', async () => {
      const signIn = await google({ DAYFLOW_EMAIL_AUTH_ENABLED: '0' });
      const opened = await h.open(await signIn(), 'passkey.add');
      expect(opened.body['methods']).toEqual([]);
      expect(opened.body).not.toHaveProperty('signInAgain');
    });

    it('tells the owner when it is linked to an account that already exists', async () => {
      const signIn = await google();
      await h.openSession();
      // This browser is a new device of the account and has to wait for approval.
      await expect(signIn()).rejects.toThrow('approved');
      expect(h.mailer.sent.map((m) => m.subject)).toContain('Google sign-in was connected');
    });
  });

  describe('a proof rests on what was checked', () => {
    it('ends when the passkey that gave it is removed', async () => {
      const owner = await h.openSession();
      const { authenticator, id } = await h.addPasskey(owner.accountId);
      const proof = await proveByPasskey(owner.token, 'totp.enroll', authenticator);
      const recent = await h.openSession(EMAIL, {
        method: 'passkey',
        credentialId: authenticator.credIdB64Url,
      });
      expect((await use(recent.token, 'totp.enroll')).status).toBe(200);
      const started = await h.call(recent.token, 'POST', '/v1/auth/passkey/register/options');
      const { challenge } = started.body['options'] as { challenge: string };

      await h.repo.deletePasskey(owner.accountId, id);
      expect((await use(owner.token, 'totp.enroll', proof)).code).toBe('STEP_UP_REQUIRED');
      expect((await use(recent.token, 'totp.enroll')).code).toBe('STEP_UP_REQUIRED');
      const other = createVirtualPasskeyAuthenticator('127.0.0.1', 'http://127.0.0.1:5173');
      const saved = await h.call(recent.token, 'POST', '/v1/auth/passkey/register/verify', {
        response: other.createRegistrationResponse(challenge),
      });
      expect(saved.code).toBe('CHALLENGE_EXPIRED');
      expect(await h.repo.listPasskeys(owner.accountId)).toHaveLength(0);
    });

    it.each(['replaced', 'removed'])('ends when the authenticator is %s', async (change) => {
      const thief = await h.openSession();
      const { secret } = await h.addAuthenticator(thief.accountId);
      const proof = (await answer(thief.token, 'totp.enroll', 'totp', codeOf(secret, 1))).body[
        'proof'
      ];
      const current = await h.repo.getTotpFactor(thief.accountId);
      if (!current) throw new Error('No authenticator');
      if (change === 'replaced') {
        await h.repo.activateTotpFactor(thief.accountId, {
          encryptedSecret: Buffer.from('the owner has a new one'),
          recoveryHashes: [],
          replaces: current.encryptedSecret,
        });
      } else {
        await h.asAdmin('DELETE', `/v1/admin/users/${thief.accountId}/totp`);
      }
      expect((await enroll(thief.token, proof)).code).toBe('STEP_UP_REQUIRED');
    });

    it('ends for a recovery code when another one is used, but the last one still works', async () => {
      const owner = await h.openSession();
      const { recoveryCodes } = await h.addAuthenticator(owner.accountId);
      const prove = async (code: string | undefined) =>
        (await answer(owner.token, 'passkey.add', 'recovery_code', code)).body['proof'];
      const first = await prove(recoveryCodes[0]);
      const second = await prove(recoveryCodes[1]);
      expect((await use(owner.token, 'passkey.add', first)).code).toBe('STEP_UP_REQUIRED');
      expect((await use(owner.token, 'passkey.add', second)).status).toBe(200);
      vi.setSystemTime(Date.now() + 16 * MINUTE);
      owner.token = await h.renew(owner.token);
      for (const code of recoveryCodes.slice(2, 7)) await prove(code);
      const last = await prove(recoveryCodes[7]);
      expect((await h.repo.getTotpFactor(owner.accountId))?.recoveryHashes).toEqual([]);
      expect((await use(owner.token, 'passkey.add', last)).status).toBe(200);
    });
  });

  describe('confirming a new authenticator', () => {
    const openReplacement = async () => {
      const thief = await h.openSession();
      const old = await h.addAuthenticator(thief.accountId);
      const { body } = await answer(thief.token, 'totp.enroll', 'totp', codeOf(old.secret, 1));
      const started = await enroll(thief.token, body['proof']);
      expect(started.status).toBe(200);
      return { thief, old, code: codeOf(String(started.body['secret'])) };
    };

    it('refuses a setup by email code when an authenticator was confirmed in between', async () => {
      const owner = await h.openSession();
      const proof = await h.proveByEmail(owner.token, 'totp.enroll');
      // The owner confirms one exactly between the check and the next step of this request.
      const consume = h.challenges.consumeJson.bind(h.challenges);
      vi.spyOn(h.challenges, 'consumeJson').mockImplementation(async (key: string) => {
        const value = await consume(key);
        if (key.startsWith('step_up_proof:')) {
          const get = h.repo.getTotpFactor.bind(h.repo);
          vi.spyOn(h.repo, 'getTotpFactor').mockImplementationOnce(async (id) => {
            const before = await get(id);
            await h.repo.activateTotpFactor(id, {
              encryptedSecret: Buffer.from('confirmed by the owner'),
              recoveryHashes: [],
              replaces: null,
            });
            return before;
          });
        }
        return value as never;
      });
      const started = await enroll(owner.token, proof);
      const res = await confirm(owner.token, codeOf(String(started.body['secret'])));
      expect(res).toMatchObject({ status: 409, code: 'TOTP_CHANGED' });
      const factor = await h.repo.getTotpFactor(owner.accountId);
      expect(factor?.encryptedSecret.toString()).toBe('confirmed by the owner');
    });

    it('refuses an open replacement after an administrator reset', async () => {
      const { thief, code } = await openReplacement();
      expect(await h.asAdmin('DELETE', `/v1/admin/users/${thief.accountId}/totp`)).toBe(200);
      expect(await confirm(thief.token, code)).toMatchObject({ status: 409, code: 'TOTP_CHANGED' });
      expect(await h.repo.getTotpFactor(thief.accountId)).toBeNull();
    });

    it('refuses an open replacement after the owner turned the authenticator off', async () => {
      const { thief, old, code } = await openReplacement();
      const owner = await h.openSession();
      const off = await h.call(owner.token, 'DELETE', '/v1/auth/totp', {
        code: old.recoveryCodes[0],
      });
      expect(off.status).toBe(200);
      expect(await confirm(thief.token, code)).toMatchObject({ status: 409, code: 'TOTP_CHANGED' });
      expect(await h.repo.getTotpFactor(thief.accountId)).toBeNull();
    });

    it('does not turn off a new authenticator with a code from the old one', async () => {
      const owner = await h.openSession();
      const { secret } = await h.addAuthenticator(owner.accountId);
      const old = await h.repo.getTotpFactor(owner.accountId);
      const once = h.challenges.setIfNotExists.bind(h.challenges);
      vi.spyOn(h.challenges, 'setIfNotExists').mockImplementation(async (key, value, ttl) => {
        // The code was right. Before the authenticator is turned off, another window replaces it.
        await h.repo.activateTotpFactor(owner.accountId, {
          encryptedSecret: Buffer.from('new'),
          recoveryHashes: [],
          replaces: old?.encryptedSecret ?? null,
        });
        return once(key, value, ttl);
      });
      const off = await h.call(owner.token, 'DELETE', '/v1/auth/totp', { code: codeOf(secret, 1) });
      expect(off).toMatchObject({ status: 409, code: 'TOTP_CHANGED' });
      const factor = await h.repo.getTotpFactor(owner.accountId);
      expect(factor?.encryptedSecret.toString()).toBe('new');
    });

    it('cancels only the setup it names', async () => {
      const owner = await h.openSession();
      const first = await enroll(owner.token, await h.proveByEmail(owner.token, 'totp.enroll'));
      const second = await enroll(owner.token, await h.proveByEmail(owner.token, 'totp.enroll'));
      expect(second.body['setupId']).not.toBe(first.body['setupId']);
      await h.call(owner.token, 'DELETE', '/v1/auth/totp/enroll', {
        setupId: first.body['setupId'],
      });
      const done = await confirm(owner.token, codeOf(String(second.body['secret'])));
      expect(done.status).toBe(200);
    });
  });

  it('answers a wrong code for turning off with 400, because clients send a 401 again', async () => {
    const owner = await h.openSession();
    const { secret } = await h.addAuthenticator(owner.accountId);
    const off = (code: string) => h.call(owner.token, 'DELETE', '/v1/auth/totp', { code });
    expect(await off(wrongCodeFor(codeOf(secret)))).toMatchObject({
      status: 400,
      code: 'TOTP_INVALID',
    });
  });

  it('does not take codes from a session that has signed out', async () => {
    const owner = await h.openSession();
    const { secret } = await h.addAuthenticator(owner.accountId);
    const cookie = Object.entries(owner.cookies)
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    await h.app.inject({ method: 'POST', url: '/v1/auth/logout', headers: { cookie } });
    const off = await h.call(owner.token, 'DELETE', '/v1/auth/totp', { code: codeOf(secret, 1) });
    expect(off).toMatchObject({ status: 401, code: 'SESSION_EXPIRED' });
  });

  it('tells the owner when an administrator resets a sign-in method', async () => {
    const owner = await h.openSession();
    const { id } = await h.addPasskey(owner.accountId);
    await h.addAuthenticator(owner.accountId);
    expect(await h.asAdmin('DELETE', `/v1/admin/users/${owner.accountId}/totp`)).toBe(200);
    expect(await h.asAdmin('DELETE', `/v1/admin/users/${owner.accountId}/passkeys/${id}`)).toBe(
      200,
    );
    expect(h.mailer.sent.map((m) => [m.to, m.subject])).toEqual([
      [EMAIL, 'An administrator turned off your authenticator app'],
      [EMAIL, 'An administrator removed a passkey'],
    ]);
  });

  describe('limits', () => {
    const guess = (token: string, secret: string) =>
      answer(token, 'passkey.add', 'totp', wrongCodeFor(codeOf(secret)));

    /** Guess for a whole day as fast as one device may. Returns how many codes were compared. */
    const guessAllDay = async (token: string, secret: string): Promise<number> => {
      let compared = 0;
      let current = token;
      for (let quarter = 0; quarter < 8; quarter += 1) {
        for (let i = 0; i < 12; i += 1) {
          if ((await guess(current, secret)).code === 'STEP_UP_FAILED') compared += 1;
        }
        vi.setSystemTime(Date.now() + 15 * MINUTE + 1000);
        current = await h.renew(current);
      }
      return compared;
    };

    it('leaves the owner their own guesses while a thief uses up those of another device', async () => {
      const thief = await h.openSession();
      const owner = await h.openSession();
      const { secret } = await h.addAuthenticator(owner.accountId);
      expect(await guessAllDay(thief.token, secret)).toBe(20);
      const token = await h.renew(owner.token);
      expect((await answer(token, 'passkey.add', 'totp', codeOf(secret))).status).toBe(200);
    });

    it('gives a device no new guesses for signing out and in again', async () => {
      const thief = await h.openSession();
      const { secret } = await h.addAuthenticator(thief.accountId);
      for (let i = 0; i < 10; i += 1) await guess(thief.token, secret);
      const again = await h.openSession(EMAIL, null, thief.device);
      expect((await guess(again.token, secret)).status).toBe(429);
    });

    it('stops at 100 guesses a day for the account, whatever the number of devices', async () => {
      const first = await h.openSession();
      const { secret } = await h.addAuthenticator(first.accountId);
      let compared = 0;
      for (let i = 0; i < 7; i += 1) {
        const { token } = await h.openSession();
        for (let half = 0; half < 2; half += 1) {
          const current = await h.renew(token);
          for (let n = 0; n < 10; n += 1) {
            if ((await guess(current, secret)).code === 'STEP_UP_FAILED') compared += 1;
          }
          vi.setSystemTime(Date.now() + 15 * MINUTE + 1000);
        }
      }
      expect(compared).toBe(100);
      vi.setSystemTime(Date.now() + DAY);
      expect((await guess(await h.renew(first.token), secret)).code).toBe('STEP_UP_FAILED');
    });

    /** Five devices use up what the whole account may guess in a day. */
    const useUpAccount = async (secret: string) => {
      const devices = [];
      for (let i = 0; i < 5; i += 1) devices.push(await h.openSession());
      for (let half = 0; half < 2; half += 1) {
        for (const { token } of devices) {
          const current = await h.renew(token);
          for (let n = 0; n < 10; n += 1) await guess(current, secret);
        }
        vi.setSystemTime(Date.now() + 15 * MINUTE + 1000);
      }
      return devices;
    };

    it('forgets the guesses of a revoked device, but not those of the account', async () => {
      const owner = await h.openSession();
      const { secret } = await h.addAuthenticator(owner.accountId);
      const [thief] = await useUpAccount(secret);
      if (!thief) throw new Error('No device');
      const token = await h.renew(owner.token);
      const key = `rl:step_up_code:${owner.accountId}:${thief.device.id}:${DAY / 1000}`;
      expect(await h.challenges.getJson(key)).toBe(20);
      expect((await h.call(token, 'DELETE', `/v1/devices/${thief.device.id}`)).status).toBe(200);
      expect(await h.challenges.getJson(key)).toBeNull();
      // Any session can revoke devices, so this must not give a thief new guesses.
      expect((await answer(token, 'passkey.add', 'totp', codeOf(secret))).status).toBe(429);
    });

    it('gives the account its guesses back when an administrator revokes a device', async () => {
      const owner = await h.openSession();
      const { secret } = await h.addAuthenticator(owner.accountId);
      const [thief] = await useUpAccount(secret);
      const token = await h.renew(owner.token);
      expect((await answer(token, 'passkey.add', 'totp', codeOf(secret))).status).toBe(429);
      const url = `/v1/admin/users/${owner.accountId}/devices/${thief?.device.id}`;
      expect(await h.asAdmin('DELETE', url)).toBe(200);
      expect((await answer(token, 'passkey.add', 'totp', codeOf(secret))).status).toBe(200);
    });

    it('does not count codes that were right', async () => {
      const owner = await h.openSession();
      const { secret } = await h.addAuthenticator(owner.accountId);
      for (let i = 0; i < 13; i += 1) {
        vi.setSystemTime(Date.now() + 31_000);
        expect((await answer(owner.token, 'passkey.add', 'totp', codeOf(secret))).status).toBe(200);
      }
    });

    it('lets a thief use up neither the checks nor the emails of the owner', async () => {
      const thief = await h.openSession();
      const owner = await h.openSession();
      for (let i = 0; i < 45; i += 1) await h.open(thief.token, 'passkey.add');
      expect((await h.open(thief.token, 'passkey.add')).status).toBe(429);
      const other = await h.openSession();
      const { checkId } = (await h.open(other.token, 'passkey.add')).body;
      for (let i = 0; i < 6; i += 1) {
        await h.call(other.token, 'POST', '/v1/auth/step-up/email/start', { checkId });
      }
      await h.proveByEmail(owner.token, 'passkey.add');
    });
  });

  it('keeps every code valid that was sent for one check', async () => {
    const owner = await h.openSession();
    const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
    const send = () => h.call(owner.token, 'POST', '/v1/auth/step-up/email/start', { checkId });
    await send();
    const first = h.mailer.sent.at(-1)?.code;
    await send();
    vi.spyOn(h.mailer, 'sendIdentityCheck').mockRejectedValue(new Error('timeout'));
    expect((await send()).code).toBe('STEP_UP_EMAIL_FAILED');
    const res = await h.call(owner.token, 'POST', '/v1/auth/step-up/verify', {
      checkId,
      method: 'email',
      code: first,
    });
    expect(res.status).toBe(200);
  });
});
