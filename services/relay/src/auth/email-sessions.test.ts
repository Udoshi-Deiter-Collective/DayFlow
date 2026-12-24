import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';

function extractCookieValue(
  setCookieHeader: string | string[] | undefined,
  name: string,
): string | null {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (const raw of list) {
    if (raw.startsWith(`${name}=`)) {
      return raw.slice(name.length + 1).split(';')[0] ?? null;
    }
  }
  return null;
}

function findRawCookie(
  setCookieHeader: string | string[] | undefined,
  name: string,
): string | null {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  return list.find((c) => c.startsWith(`${name}=`)) ?? null;
}

describe('Slice 2 — Passwordless email auth & rotating sessions', () => {
  async function createHarness(overrides: Record<string, string> = {}) {
    const config = loadConfig({ ...makeValidTestEnv(), ...overrides });
    const repo = createMemoryRepository();
    const challenges = createMemoryChallengeStore();
    const mailer = createMemoryMailer();
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges,
      mailer,
    });
    return { app, repo, challenges, mailer, config };
  }

  it('requires verified registration to create an account and welcomes the new member once', async () => {
    const { app, repo, mailer } = await createHarness();
    const email = 'mira@example.test';

    async function verify(intent: 'sign-in' | 'request-account') {
      const start = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        payload: { email, intent, firstName: 'Mira' },
      });
      expect(start.statusCode).toBe(202);
      const message = [...mailer.sent].reverse().find((entry) => entry.kind === 'challenge');
      const link = new URL(message?.magicLink ?? '');
      expect(link.hash).toMatch(
        intent === 'sign-in' ? /^#login\?token=/ : /^#request-account\?token=/,
      );
      return app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { token: new URLSearchParams(link.hash.split('?')[1]).get('token') },
      });
    }

    try {
      const missing = await verify('sign-in');
      expect(missing.statusCode).toBe(404);
      expect(await repo.lookupAccountByEmail(email)).toBeNull();

      const registered = await verify('request-account');
      expect(registered.statusCode).toBe(200);
      expect(registered.json().account).toMatchObject({ email, displayName: 'Mira' });

      const returning = await verify('sign-in');
      expect(returning.statusCode).toBe(200);
      expect(returning.json().account.id).toBe(registered.json().account.id);
      expect(mailer.sent.filter((entry) => entry.kind === 'welcome')).toEqual([
        { kind: 'welcome', to: email, subject: 'Welcome to DayFlow' },
      ]);
    } finally {
      await app.close();
    }
  });

  it('keeps the test admin and independent sign-ups separate across repeat sign-ins', async () => {
    const { app, mailer } = await createHarness({
      DAYFLOW_TEST_ADMIN_EMAIL: 'owner@example.com',
      DAYFLOW_TEST_ADMIN_NAME: 'Ashok',
    });

    async function signIn(email: string, cookie?: string) {
      const start = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        payload: { email },
      });
      expect(start.statusCode).toBe(202);
      const result = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        headers: cookie ? { cookie } : {},
        payload: { challengeId: start.json().challengeId, code: mailer.sent.at(-1)?.code },
      });
      expect(result.statusCode).toBe(200);
      return result;
    }

    try {
      const owner = await signIn('Owner@example.com');
      const ownerAccount = owner.json().account;
      expect(ownerAccount).toMatchObject({ displayName: 'Ashok', role: 'admin' });
      const deviceCookieName = `df_device_${ownerAccount.id}`;
      const deviceCookie = extractCookieValue(owner.headers['set-cookie'], deviceCookieName);
      expect(deviceCookie).toBeTruthy();
      expect(findRawCookie(owner.headers['set-cookie'], deviceCookieName)).toContain('HttpOnly');

      const member = await signIn('member@example.com', `${deviceCookieName}=${deviceCookie}`);
      expect(member.json().account).toMatchObject({ role: 'member', displayName: 'Member' });
      expect(member.json().account.id).not.toBe(ownerAccount.id);

      const rename = await app.inject({
        method: 'PATCH',
        url: '/v1/account',
        headers: { authorization: `Bearer ${member.json().accessToken}` },
        payload: { displayName: 'Ashok', role: 'admin' },
      });
      expect(rename.json().account).toMatchObject({ role: 'member', displayName: 'Ashok' });

      const returning = await signIn('owner@example.com', `${deviceCookieName}=${deviceCookie}`);
      expect(returning.json()).toMatchObject({
        deviceStatus: 'approved',
        device: { id: owner.json().device.id },
      });
      expect((await signIn('owner@example.com')).json().deviceStatus).toBe('pending_approval');
    } finally {
      await app.close();
    }
  });

  it('completes passwordless email OTP sign-in, sets HttpOnly refresh cookie, and rotates sessions', async () => {
    const { app, mailer } = await createHarness();
    try {
      const startRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        payload: { email: 'Alice@Example.com', deviceLabel: 'Firefox on Linux' },
      });
      expect(startRes.statusCode).toBe(202);
      const { challengeId, expiresInSeconds } = startRes.json();
      expect(challengeId).toHaveLength(26);
      expect(expiresInSeconds).toBe(600);

      expect(mailer.sent).toHaveLength(1);
      const emailMsg = mailer.sent[0];
      expect(emailMsg?.kind).toBe('challenge');
      expect(emailMsg?.to).toBe('alice@example.com');
      expect(emailMsg?.code).toMatch(/^\d{3}-\d{3}$/);

      const verifyRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { challengeId, code: emailMsg?.code },
      });
      expect(verifyRes.statusCode).toBe(200);
      const body = verifyRes.json();
      expect(body.accessToken).toBeTypeOf('string');
      expect(body.expiresInSeconds).toBe(900);
      expect(body.account.email).toBe('alice@example.com');
      expect(body.account.emailVerified).toBe(true);
      expect(body.deviceStatus).toBe('approved');
      expect(body.device.label).toBe('Firefox on Linux');
      expect(body.suggestPasskeyUpgrade).toBe(true);
      // Never leak wrappedDek
      expect(JSON.stringify(body)).not.toContain('wrappedDek');

      const rawCookie = findRawCookie(verifyRes.headers['set-cookie'], 'df_refresh');
      expect(rawCookie).toContain('HttpOnly');
      expect(rawCookie).toContain('SameSite=Lax');
      expect(rawCookie).toContain('Path=/v1/auth');

      const refresh1 = extractCookieValue(verifyRes.headers['set-cookie'], 'df_refresh');
      expect(refresh1).toBeTruthy();

      // Single-use: replaying the same OTP fails
      const replayOtpRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { challengeId, code: emailMsg?.code },
      });
      expect(replayOtpRes.statusCode).toBe(401);

      // Refresh rotation succeeds and returns a brand-new refresh cookie
      const rotateRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: `df_refresh=${refresh1}` },
      });
      expect(rotateRes.statusCode).toBe(200);
      const refresh2 = extractCookieValue(rotateRes.headers['set-cookie'], 'df_refresh');
      expect(refresh2).toBeTruthy();
      expect(refresh2).not.toBe(refresh1);

      // Logout revokes the family and clears the cookie
      const logoutRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers: { cookie: `df_refresh=${refresh2}` },
      });
      expect(logoutRes.statusCode).toBe(200);

      const postLogoutRefresh = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: `df_refresh=${refresh2}` },
      });
      expect(postLogoutRefresh.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('supports single-use magic-link token verification', async () => {
    const { app, mailer } = await createHarness();
    try {
      await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        payload: { email: 'magic@example.com' },
      });
      const magicLink = mailer.sent[0]?.magicLink ?? '';
      const token = new URL(magicLink.replace('#welcome?', '?')).searchParams.get('token');
      expect(token).toBeTruthy();

      const res1 = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { token },
      });
      expect(res1.statusCode).toBe(200);
      expect(res1.json().account.email).toBe('magic@example.com');

      const res2 = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { token },
      });
      expect(res2.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('deletes the email challenge after 5 wrong OTP attempts', async () => {
    const { app, mailer } = await createHarness();
    try {
      const startRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        payload: { email: 'brute@example.com' },
      });
      const { challengeId } = startRes.json();
      const realCode = mailer.sent[0]?.code ?? '';

      for (let i = 0; i < 4; i += 1) {
        const bad = await app.inject({
          method: 'POST',
          url: '/v1/auth/email/verify',
          payload: { challengeId, code: '000-000' === realCode ? '999-999' : '000-000' },
        });
        expect(bad.statusCode).toBe(401);
        expect(bad.json().error.code).toBe('INVALID_CODE');
      }

      const fifth = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { challengeId, code: '000-000' === realCode ? '999-999' : '000-000' },
      });
      expect(fifth.statusCode).toBe(401);
      expect(fifth.json().error.code).toBe('CHALLENGE_LOCKED');

      // Even the real code now fails because the challenge was wiped
      const afterLock = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { challengeId, code: realCode },
      });
      expect(afterLock.statusCode).toBe(401);
      expect(afterLock.json().error.code).toBe('CHALLENGE_EXPIRED');
    } finally {
      await app.close();
    }
  });

  it('enforces per-email hourly rate limit (max 5)', async () => {
    const { app } = await createHarness();
    try {
      for (let i = 0; i < 5; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/auth/email/start',
          payload: { email: 'limited@example.com' },
        });
        expect(res.statusCode).toBe(202);
      }
      const sixth = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        payload: { email: 'limited@example.com' },
      });
      expect(sixth.statusCode).toBe(429);
      expect(sixth.json().error.code).toBe('RATE_LIMITED');
      expect(sixth.json().error.retryAfterSeconds).toBeGreaterThan(0);
    } finally {
      await app.close();
    }
  });

  it('detects refresh token reuse, revokes the entire family, logs audit, and alerts user', async () => {
    const { app, mailer, repo } = await createHarness();
    try {
      const startRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        payload: { email: 'victim@example.com' },
      });
      const verifyRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { challengeId: startRes.json().challengeId, code: mailer.sent[0]?.code },
      });
      const accountId = verifyRes.json().account.id as string;
      const stolenRefresh1 = extractCookieValue(verifyRes.headers['set-cookie'], 'df_refresh');

      // Legitimate client rotates refresh1 -> refresh2
      const rot1 = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: `df_refresh=${stolenRefresh1}` },
      });
      expect(rot1.statusCode).toBe(200);
      const legitimateRefresh2 = extractCookieValue(rot1.headers['set-cookie'], 'df_refresh');

      // Attacker replays already-rotated refresh1 -> REUSE DETECTED!
      const replay = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: `df_refresh=${stolenRefresh1}` },
      });
      expect(replay.statusCode).toBe(401);
      expect(replay.json().error.code).toBe('SESSION_REUSE_DETECTED');

      // Entire family is now revoked, so legitimateRefresh2 must ALSO be rejected
      const afterRevoke = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: `df_refresh=${legitimateRefresh2}` },
      });
      expect(afterRevoke.statusCode).toBe(401);
      expect(afterRevoke.json().error.code).toBe('SESSION_EXPIRED');

      const audits = await repo.listAuditEvents(accountId);
      expect(audits.some((e) => e.eventType === 'session.reuse_detected')).toBe(true);
      expect(
        mailer.sent.some((m) => m.kind === 'security_alert' && /reuse/i.test(m.subject ?? '')),
      ).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('treats a refresh that a sign-out overtakes as signed out, not as a stolen token', async () => {
    const { app, mailer, repo } = await createHarness();
    try {
      const startRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        payload: { email: 'overlap@example.com' },
      });
      const verifyRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { challengeId: startRes.json().challengeId, code: mailer.sent[0]?.code },
      });
      const accountId = verifyRes.json().account.id as string;
      const token = extractCookieValue(verifyRes.headers['set-cookie'], 'df_refresh');

      // The sign-out lands after the refresh has read the session and before it rotates it.
      const rotate = repo.rotateRefreshSession.bind(repo);
      vi.spyOn(repo, 'rotateRefreshSession').mockImplementationOnce(async (id, input) => {
        await repo.revokeRefreshFamily(id, input.familyId, false);
        return rotate(id, input);
      });
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: `df_refresh=${token}` },
      });

      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('SESSION_EXPIRED');
      expect(extractCookieValue(res.headers['set-cookie'], 'df_refresh')).toBe('');
      expect(mailer.sent.some((m) => m.kind === 'security_alert')).toBe(false);
      const audits = await repo.listAuditEvents(accountId);
      expect(audits.some((e) => e.eventType === 'session.reuse_detected')).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('still treats two refreshes with the same token as reuse', async () => {
    const { app, mailer, repo } = await createHarness();
    try {
      const startRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        payload: { email: 'replay@example.com' },
      });
      const verifyRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { challengeId: startRes.json().challengeId, code: mailer.sent[0]?.code },
      });
      const token = extractCookieValue(verifyRes.headers['set-cookie'], 'df_refresh');

      // Another request with the same token rotates the session first.
      const rotate = repo.rotateRefreshSession.bind(repo);
      vi.spyOn(repo, 'rotateRefreshSession').mockImplementationOnce(async (id, input) => {
        await rotate(id, { ...input, newSessionId: 'winner', newTokenHash: 'winner' });
        return rotate(id, input);
      });
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: `df_refresh=${token}` },
      });

      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('SESSION_REUSE_DETECTED');
    } finally {
      await app.close();
    }
  });
});
