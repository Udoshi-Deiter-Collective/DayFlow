import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { signAccessToken } from '../crypto/tokens.js';
import { computeTotpAtStep } from '../crypto/totp.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { createVirtualPasskeyAuthenticator, makeValidTestEnv } from '../test-helpers.js';
import type { OAuthTransport } from './oauth.js';
import { issueSessionForDevice, type SignInProof } from './sessions.js';
import {
  authenticateSession,
  openStepUp,
  requireStepUp,
  STEP_UP_PURPOSES,
  type StepUpLimits,
  type StepUpMethod,
  type StepUpPurpose,
  type StepUpResult,
  type StepUpSession,
} from './step-up.js';

const EMAIL = 'owner@example.com';
const MINUTE = 60_000;
const PURPOSES = Object.keys(STEP_UP_PURPOSES) as StepUpPurpose[];

type Reply = { readonly status: number; readonly body: Record<string, unknown>; code: string };

async function createHarness(
  options: { env?: Record<string, string>; oauth?: OAuthTransport } = {},
) {
  const config = loadConfig(makeValidTestEnv(options.env));
  const repo = createMemoryRepository();
  const challenges = createMemoryChallengeStore();
  const mailer = createMemoryMailer();
  const logs: string[] = [];
  const app = await buildServer({
    config,
    checkDb: async () => true,
    checkRedis: async () => true,
    repo,
    challenges,
    mailer,
    logDestination: new Writable({
      write(chunk, _encoding, done) {
        logs.push(String(chunk));
        done();
      },
    }),
    ...(options.oauth ? { oauthTransport: options.oauth } : {}),
  });
  const ctx = { config, repo, challenges, mailer };

  // The relay hands both of these to its own later routes: limits and the full result.
  let limits: StepUpLimits = {};
  let lastResult: StepUpResult | null = null;
  let lastSession: StepUpSession | null = null;
  app.post<{ Body: { purpose: StepUpPurpose } }>('/test/open', async (request, reply) => {
    const session = await authenticateSession(ctx, request, reply);
    if (!session) return;
    lastSession = session;
    return reply.send(await openStepUp(ctx, session, request.body.purpose, limits));
  });
  app.post<{ Body: { purpose: StepUpPurpose; proof?: string } }>(
    '/test/use',
    async (request, reply) => {
      const session = await authenticateSession(ctx, request, reply);
      if (!session) return;
      const { purpose, proof } = request.body;
      lastResult = await requireStepUp(ctx, reply, session, purpose, proof, limits);
      if (lastResult) return reply.send({ ok: true });
    },
  );

  let address = 0;
  const call = async (
    token: string,
    method: 'POST' | 'DELETE' | 'GET',
    url: string,
    payload?: object,
  ): Promise<Reply> => {
    address += 1;
    // Another address each time, so that only the limits per account can stop anything.
    const res = await app.inject({
      method,
      url,
      remoteAddress: `10.1.${address >> 8}.${address & 255}`,
      headers: { authorization: `Bearer ${token}` },
      ...(payload ? { payload } : {}),
    });
    const body = res.json() as { error?: { code: string } } & Record<string, unknown>;
    return { status: res.statusCode, body, code: body.error?.code ?? '' };
  };

  /** A session on its own approved device. `signIn: null` is one that did not just sign in. */
  const openSession = async (email = EMAIL, signIn: SignInProof | null = null) => {
    const { upsertAccountForVerifiedEmail } = await import('./sessions.js');
    const { account } = await upsertAccountForVerifiedEmail(ctx, email);
    const device = await repo.createDevice(account.id, {
      id: `01DEVICE${String(Math.random()).slice(2, 14).padEnd(18, '0')}`,
      label: 'Laptop',
      platform: 'web',
      approvalStatus: 'approved',
      approvedAt: new Date().toISOString(),
    });
    const cookies: Record<string, string> = {};
    const reply = {
      setCookie: (name: string, value: string) => {
        cookies[name] = value;
      },
    } as unknown as Parameters<typeof issueSessionForDevice>[1];
    const session = await issueSessionForDevice(ctx, reply, {
      accountId: account.id,
      device,
      signIn,
    });
    return { token: session.accessToken, accountId: account.id, device, cookies };
  };

  const addPasskey = async (accountId: string) => {
    const authenticator = createVirtualPasskeyAuthenticator('127.0.0.1', 'http://127.0.0.1:5173');
    // Register through the real routes in a session that has just signed in.
    const account = await repo.getAccount(accountId);
    const fresh = await openSession(account?.email, { method: 'passkey', credentialId: 'x' });
    const options = await call(fresh.token, 'POST', '/v1/auth/passkey/register/options');
    const { challenge } = options.body['options'] as { challenge: string };
    const saved = await call(fresh.token, 'POST', '/v1/auth/passkey/register/verify', {
      response: authenticator.createRegistrationResponse(challenge, 1),
    });
    expect(saved.status).toBe(201);
    mailer.sent.length = 0;
    return { authenticator, id: (saved.body['passkey'] as { id: string }).id };
  };

  const addAuthenticator = async (accountId: string) => {
    const account = await repo.getAccount(accountId);
    const fresh = await openSession(account?.email, { method: 'passkey', credentialId: 'x' });
    const setup = await call(fresh.token, 'POST', '/v1/auth/totp/enroll');
    const { secret, recoveryCodes } = setup.body as { secret: string; recoveryCodes: string[] };
    const done = await call(fresh.token, 'POST', '/v1/auth/totp/verify', { code: codeOf(secret) });
    expect(done.status).toBe(200);
    mailer.sent.length = 0;
    return { secret, recoveryCodes };
  };

  const open = (token: string, purpose: StepUpPurpose) =>
    call(token, 'POST', '/v1/auth/step-up', { purpose });

  const proveByEmail = async (token: string, purpose: StepUpPurpose): Promise<string> => {
    const { checkId } = (await open(token, purpose)).body;
    const sent = await call(token, 'POST', '/v1/auth/step-up/email/start', { checkId });
    expect(sent.status).toBe(202);
    const code = mailer.sent.at(-1)?.code;
    const res = await call(token, 'POST', '/v1/auth/step-up/verify', {
      checkId,
      method: 'email',
      code,
    });
    expect(res.status).toBe(200);
    return res.body['proof'] as string;
  };

  const audits = async (accountId: string) => (await repo.listAuditEvents(accountId)).slice();

  return {
    app,
    ctx,
    repo,
    challenges,
    mailer,
    logs,
    call,
    open,
    openSession,
    addPasskey,
    addAuthenticator,
    proveByEmail,
    audits,
    setLimits: (next: StepUpLimits) => {
      limits = next;
    },
    result: () => lastResult,
    session: () => lastSession,
  };
}

const codeOf = (secret: string, offset = 0): string =>
  computeTotpAtStep(secret, Math.floor(Date.now() / 30_000) + offset);
const wrongCodeFor = (code: string): string => (code.startsWith('111') ? '222-222' : '111-111');

describe('fresh identity check', () => {
  let h: Awaited<ReturnType<typeof createHarness>>;
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    h = await createHarness();
  });
  afterEach(async () => {
    await h.app.close();
    vi.useRealTimers();
  });

  /** The three protected actions, each with whatever has to exist first. */
  const protectedAction = async (purpose: StepUpPurpose, accountId: string) => {
    if (purpose === 'passkey.add') {
      return (token: string, stepUpProof?: string) =>
        h.call(token, 'POST', '/v1/auth/passkey/register/options', { stepUpProof });
    }
    if (purpose === 'passkey.remove') {
      const { id } = await h.addPasskey(accountId);
      return (token: string, stepUpProof?: string) =>
        h.call(token, 'DELETE', `/v1/auth/passkeys/${id}`, { stepUpProof });
    }
    return (token: string, stepUpProof?: string) =>
      h.call(token, 'POST', '/v1/auth/totp/enroll', { stepUpProof });
  };

  describe.each(PURPOSES)('%s', (purpose) => {
    it('refuses a session alone and accepts a proof once', async () => {
      const owner = await h.openSession();
      const act = await protectedAction(purpose, owner.accountId);
      expect(await act(owner.token)).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });

      const proof = await h.proveByEmail(owner.token, purpose);
      expect((await act(owner.token, proof)).status).toBe(200);
      const again = await h.call(owner.token, 'POST', '/test/use', { purpose, proof });
      expect(again).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });
    });

    it('accepts only one of several requests that bring the same proof together', async () => {
      const owner = await h.openSession();
      const proof = await h.proveByEmail(owner.token, purpose);
      const results = await Promise.all(
        Array.from({ length: 6 }, () =>
          h.call(owner.token, 'POST', '/test/use', { purpose, proof }),
        ),
      );
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(results.filter((r) => r.code === 'STEP_UP_REQUIRED')).toHaveLength(5);
    });

    it('refuses a proof from another account, session or purpose, without using it up', async () => {
      const owner = await h.openSession();
      const otherSession = await h.openSession();
      const stranger = await h.openSession('stranger@example.com');
      const act = await protectedAction(purpose, owner.accountId);
      const proof = await h.proveByEmail(owner.token, purpose);

      for (const token of [otherSession.token, stranger.token]) {
        const res = await h.call(token, 'POST', '/test/use', { purpose, proof });
        expect(res).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });
      }
      for (const other of PURPOSES.filter((p) => p !== purpose)) {
        const res = await h.call(owner.token, 'POST', '/test/use', { purpose: other, proof });
        expect(res).toMatchObject({ status: 403, code: 'STEP_UP_REQUIRED' });
      }
      expect((await act(owner.token, proof)).status).toBe(200);
    });

    it('lets a proof expire after five minutes', async () => {
      const owner = await h.openSession();
      const act = await protectedAction(purpose, owner.accountId);
      const proof = await h.proveByEmail(owner.token, purpose);
      vi.setSystemTime(Date.now() + 5 * MINUTE + 1);
      expect(await act(owner.token, proof)).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    });
  });

  it('refuses the open check, its code and its challenge in another session or account', async () => {
    const owner = await h.openSession();
    const other = await h.openSession();
    const stranger = await h.openSession('stranger@example.com');
    const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
    await h.call(owner.token, 'POST', '/v1/auth/step-up/email/start', { checkId });
    const code = h.mailer.sent.at(-1)?.code;
    for (const { token } of [other, stranger]) {
      const res = await h.call(token, 'POST', '/v1/auth/step-up/verify', {
        checkId,
        method: 'email',
        code,
      });
      expect(res).toMatchObject({ status: 400, code: 'STEP_UP_EXPIRED' });
    }
  });

  it('makes one proof when the right answer arrives several times at once', async () => {
    const owner = await h.openSession();
    const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
    await h.call(owner.token, 'POST', '/v1/auth/step-up/email/start', { checkId });
    const answer = { checkId, method: 'email', code: h.mailer.sent.at(-1)?.code };
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        h.call(owner.token, 'POST', '/v1/auth/step-up/verify', answer),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
  });

  describe('passkey', () => {
    it('names the passkey in the result and requires user verification', async () => {
      const owner = await h.openSession();
      const { authenticator } = await h.addPasskey(owner.accountId);
      const answerWith = async (userVerified: boolean, counter: number) => {
        const { checkId } = (await h.open(owner.token, 'totp.enroll')).body;
        const res = await h.call(owner.token, 'POST', '/v1/auth/step-up/passkey/options', {
          checkId,
        });
        const options = res.body['options'] as { challenge: string; userVerification: string };
        expect(options.userVerification).toBe('required');
        return h.call(owner.token, 'POST', '/v1/auth/step-up/verify', {
          checkId,
          method: 'passkey',
          response: authenticator.createAuthenticationResponse(
            options.challenge,
            counter,
            userVerified,
          ),
        });
      };
      expect(await answerWith(false, 2)).toMatchObject({ status: 400, code: 'STEP_UP_FAILED' });
      const passed = await answerWith(true, 3);
      expect(passed.status).toBe(200);

      await h.call(owner.token, 'POST', '/test/use', {
        purpose: 'totp.enroll',
        proof: passed.body['proof'],
      });
      expect(h.result()).toEqual({
        accountId: owner.accountId,
        familyId: expect.any(String),
        purpose: 'totp.enroll',
        source: 'check',
        method: 'passkey',
        credentialId: authenticator.credIdB64Url,
      });
    });

    it('refuses a passkey of another account', async () => {
      const owner = await h.openSession();
      const stranger = await h.openSession('stranger@example.com');
      await h.addPasskey(owner.accountId);
      const { authenticator } = await h.addPasskey(stranger.accountId);
      const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
      const res = await h.call(owner.token, 'POST', '/v1/auth/step-up/passkey/options', {
        checkId,
      });
      const { challenge } = res.body['options'] as { challenge: string };
      const answer = await h.call(owner.token, 'POST', '/v1/auth/step-up/verify', {
        checkId,
        method: 'passkey',
        response: authenticator.createAuthenticationResponse(challenge, 5),
      });
      expect(answer).toMatchObject({ status: 400, code: 'STEP_UP_FAILED' });
    });

    it('keeps sign-in challenges and identity checks apart in both directions', async () => {
      const owner = await h.openSession();
      const { authenticator } = await h.addPasskey(owner.accountId);

      const signIn = await h.call('', 'POST', '/v1/auth/passkey/login/options', { email: EMAIL });
      const signInOptions = signIn.body['options'] as { challenge: string };
      const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
      const res = await h.call(owner.token, 'POST', '/v1/auth/step-up/passkey/options', {
        checkId,
      });
      const checkOptions = res.body['options'] as { challenge: string };

      // Each id with the other challenge, and each id at the other route.
      const signInAnswer = authenticator.createAuthenticationResponse(signInOptions.challenge, 5);
      const checkAnswer = authenticator.createAuthenticationResponse(checkOptions.challenge, 6);
      const signInId = signIn.body['challengeId'];
      const verify = (id: unknown, response: object) =>
        h.call(owner.token, 'POST', '/v1/auth/step-up/verify', {
          checkId: id,
          method: 'passkey',
          response,
        });
      const login = (id: unknown, response: object) =>
        h.call('', 'POST', '/v1/auth/passkey/login/verify', { challengeId: id, response });
      expect((await verify(signInId, signInAnswer)).code).toBe('STEP_UP_EXPIRED');
      expect((await login(checkId, checkAnswer)).code).toBe('CHALLENGE_EXPIRED');
      expect((await login(signInId, checkAnswer)).code).toBe('PASSKEY_VERIFICATION_FAILED');
      expect((await verify(checkId, signInAnswer)).code).toBe('STEP_UP_FAILED');
    });
  });

  it('keeps email sign-in codes and identity check codes apart in both directions', async () => {
    const owner = await h.openSession();
    const signIn = await h.call('', 'POST', '/v1/auth/email/start', { email: EMAIL });
    const signInCode = h.mailer.sent.at(-1)?.code;
    const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
    await h.call(owner.token, 'POST', '/v1/auth/step-up/email/start', { checkId });
    const checkCode = h.mailer.sent.at(-1)?.code;
    const { challengeId } = signIn.body;
    const verify = (id: unknown, code: unknown) =>
      h.call(owner.token, 'POST', '/v1/auth/step-up/verify', {
        checkId: id,
        method: 'email',
        code,
      });
    const login = (id: unknown, code: unknown) =>
      h.call('', 'POST', '/v1/auth/email/verify', { challengeId: id, code });
    expect((await verify(challengeId, signInCode)).code).toBe('STEP_UP_EXPIRED');
    expect((await login(checkId, checkCode)).code).toBe('CHALLENGE_EXPIRED');
    if (signInCode !== checkCode) {
      expect((await verify(checkId, signInCode)).code).toBe('STEP_UP_FAILED');
      expect((await login(challengeId, checkCode)).code).toBe('INVALID_CODE');
    }
  });

  describe('which methods count', () => {
    it('offers email to an account with a passkey but without an authenticator', async () => {
      const owner = await h.openSession();
      await h.addPasskey(owner.accountId);
      expect((await h.open(owner.token, 'passkey.add')).body['methods']).toEqual([
        'passkey',
        'email',
      ]);
    });

    it('never accepts email once an authenticator exists', async () => {
      const owner = await h.openSession();
      const earlier = await h.proveByEmail(owner.token, 'passkey.add');
      const { checkId: earlierCheck } = (await h.open(owner.token, 'passkey.add')).body;
      await h.addAuthenticator(owner.accountId);

      const { checkId, methods } = (await h.open(owner.token, 'passkey.add')).body;
      expect(methods).toEqual(['totp', 'recovery_code']);
      const start = await h.call(owner.token, 'POST', '/v1/auth/step-up/email/start', { checkId });
      expect(start).toMatchObject({ status: 400, code: 'STEP_UP_METHOD_NOT_ALLOWED' });

      // Neither a proof nor a check from before the authenticator gets around it.
      const use = (proof: unknown) =>
        h.call(owner.token, 'POST', '/test/use', { purpose: 'passkey.add', proof });
      expect((await use(earlier)).code).toBe('STEP_UP_REQUIRED');
      await h.call(owner.token, 'POST', '/v1/auth/step-up/email/start', { checkId: earlierCheck });
      const late = await h.call(owner.token, 'POST', '/v1/auth/step-up/verify', {
        checkId: earlierCheck,
        method: 'email',
        code: h.mailer.sent.at(-1)?.code,
      });
      expect((await use(late.body['proof'])).code).toBe('STEP_UP_REQUIRED');
    });

    it('accepts an authenticator code once, and a recovery code uses that code up', async () => {
      const owner = await h.openSession();
      const { secret, recoveryCodes } = await h.addAuthenticator(owner.accountId);
      const prove = async (method: StepUpMethod, code: string | undefined) => {
        const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
        return h.call(owner.token, 'POST', '/v1/auth/step-up/verify', { checkId, method, code });
      };
      const next = codeOf(secret, 1);
      expect((await prove('totp', next)).status).toBe(200);
      expect((await prove('totp', next)).code).toBe('STEP_UP_FAILED');
      expect((await prove('totp', recoveryCodes[0])).code).toBe('STEP_UP_FAILED');
      expect((await prove('recovery_code', recoveryCodes[0])).status).toBe(200);
      expect((await prove('recovery_code', recoveryCodes[0])).code).toBe('STEP_UP_FAILED');
      const factor = await h.repo.getTotpFactor(owner.accountId);
      expect(factor?.recoveryHashes).toHaveLength(7);
    });

    it('lets the relay limit methods and passkeys before the check and when it is used', async () => {
      const owner = await h.openSession();
      const first = await h.addPasskey(owner.accountId);
      const second = await h.addPasskey(owner.accountId);
      const credentialIds = [second.authenticator.credIdB64Url];
      const purpose = 'passkey.add';
      h.setLimits({ methods: ['passkey'], credentialIds });

      const opened = await h.call(owner.token, 'POST', '/test/open', { purpose });
      expect(opened.body).toMatchObject({ methods: ['passkey'], signInAgain: false });
      const { checkId } = opened.body;
      const answerWith = async (authenticator: typeof first.authenticator, id: unknown) => {
        const res = await h.call(owner.token, 'POST', '/v1/auth/step-up/passkey/options', {
          checkId: id,
        });
        const options = res.body['options'] as {
          challenge: string;
          allowCredentials: { id: string }[];
        };
        const answer = await h.call(owner.token, 'POST', '/v1/auth/step-up/verify', {
          checkId: id,
          method: 'passkey',
          response: authenticator.createAuthenticationResponse(options.challenge, 9),
        });
        return { offered: options.allowCredentials.map((c) => c.id), answer };
      };
      const refused = await answerWith(first.authenticator, checkId);
      expect(refused.offered).toEqual(credentialIds);
      expect(refused.answer.code).toBe('STEP_UP_FAILED');

      // A check the browser opened itself has no limits, but its proof still has to meet them.
      const wide = (await h.open(owner.token, purpose)).body['checkId'];
      const wideProof = (await answerWith(first.authenticator, wide)).answer.body['proof'];
      const use = (proof: unknown) => h.call(owner.token, 'POST', '/test/use', { purpose, proof });
      expect((await use(wideProof)).code).toBe('STEP_UP_REQUIRED');
      expect((await use(await h.proveByEmail(owner.token, purpose))).code).toBe('STEP_UP_REQUIRED');

      const { answer } = await answerWith(second.authenticator, checkId);
      expect((await use(answer.body['proof'])).status).toBe(200);
      expect(h.result()?.credentialId).toBe(second.authenticator.credIdB64Url);
    });

    it('says what is left when an account has no usable method', async () => {
      await h.app.close();
      h = await createHarness({ env: { DAYFLOW_EMAIL_AUTH_ENABLED: '0' } });
      const owner = await h.openSession();
      const none = await h.open(owner.token, 'passkey.add');
      expect(none.body).toMatchObject({ methods: [], signInAgain: false });
      await h.repo.linkOAuthIdentity(owner.accountId, {
        id: 'identity-1',
        provider: 'google',
        providerSubject: 'g-1',
        providerEmail: EMAIL,
        emailVerified: true,
      });
      const linked = await h.open(owner.token, 'passkey.add');
      expect(linked.body).toMatchObject({ methods: [], signInAgain: true });
    });
  });

  describe('recent sign-in', () => {
    const signUp = async () => {
      const start = await h.call('', 'POST', '/v1/auth/email/start', { email: 'new@example.com' });
      const res = await h.app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        payload: { challengeId: start.body['challengeId'], code: h.mailer.sent.at(-1)?.code },
      });
      const cookie = [res.headers['set-cookie']]
        .flat()
        .map((c) => String(c).split(';')[0])
        .join('; ');
      const { accessToken, account } = res.json() as {
        accessToken: string;
        account: { id: string };
      };
      return { token: accessToken, accountId: account.id, cookie };
    };
    const refresh = async (cookie: string): Promise<string> => {
      const res = await h.app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie },
      });
      return (res.json() as { accessToken: string }).accessToken;
    };
    const add = (token: string) => h.call(token, 'POST', '/v1/auth/passkey/register/options');

    it('lets a new person add a passkey for ten minutes after signing up', async () => {
      const person = await signUp();
      expect((await add(person.token)).status).toBe(200);
      vi.setSystemTime(Date.now() + 10 * MINUTE + 1);
      expect((await add(person.token)).code).toBe('STEP_UP_REQUIRED');
    });

    it('does not count a token refresh as a sign-in', async () => {
      const person = await signUp();
      vi.setSystemTime(Date.now() + 9 * MINUTE);
      const refreshed = await refresh(person.cookie);
      expect((await add(refreshed)).status).toBe(200);
      vi.setSystemTime(Date.now() + 2 * MINUTE);
      expect((await add(refreshed)).code).toBe('STEP_UP_REQUIRED');
    });

    it('counts only for the session that signed in', async () => {
      const person = await signUp();
      const elsewhere = await h.openSession('new@example.com');
      expect((await add(person.token)).status).toBe(200);
      expect((await add(elsewhere.token)).code).toBe('STEP_UP_REQUIRED');
    });

    it.each(['email', 'oauth'] as const)(
      'does not count %s once an authenticator exists',
      async (method) => {
        const owner = await h.openSession(EMAIL, { method, credentialId: null });
        expect((await add(owner.token)).status).toBe(200);
        await h.addAuthenticator(owner.accountId);
        expect((await add(owner.token)).code).toBe('STEP_UP_REQUIRED');
      },
    );

    it('does not count a sign-in on a device that still waits for approval', async () => {
      await h.openSession('new@example.com');
      const pending = await signUp();
      await h.repo.approveDevice(
        pending.accountId,
        (await h.repo.listDevices(pending.accountId)).find((d) => d.approvalStatus === 'pending')
          ?.id ?? '',
        null,
      );
      expect((await add(pending.token)).code).toBe('STEP_UP_REQUIRED');
    });

    it('does not count a passkey sign-in without user verification', async () => {
      const owner = await h.openSession();
      const { authenticator } = await h.addPasskey(owner.accountId);
      const trusted = Object.entries(owner.cookies)
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      const signIn = async (counter: number, verified: boolean): Promise<string> => {
        const res = await h.call('', 'POST', '/v1/auth/passkey/login/options', { email: EMAIL });
        const { challenge } = res.body['options'] as { challenge: string };
        const done = await h.app.inject({
          method: 'POST',
          url: '/v1/auth/passkey/login/verify',
          headers: { cookie: trusted },
          payload: {
            challengeId: res.body['challengeId'],
            response: authenticator.createAuthenticationResponse(challenge, counter, verified),
          },
        });
        expect(done.json()).toMatchObject({ deviceStatus: 'approved' });
        return (done.json() as { accessToken: string }).accessToken;
      };
      expect((await add(await signIn(2, false))).code).toBe('STEP_UP_REQUIRED');
      expect((await add(await signIn(3, true))).status).toBe(200);
    });

    it('ends with the session, although the access token is still valid', async () => {
      const person = await signUp();
      expect((await add(person.token)).status).toBe(200);
      await h.app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers: { cookie: person.cookie },
      });
      expect(await add(person.token)).toMatchObject({ status: 401, code: 'SESSION_EXPIRED' });
    });
  });

  describe('replacing an authenticator', () => {
    const disable = (token: string, code: string) =>
      h.call(token, 'DELETE', '/v1/auth/totp', { code });
    const start = async (token: string, stepUpProof?: string) =>
      h.call(token, 'POST', '/v1/auth/totp/enroll', { stepUpProof });
    const totpProof = async (token: string, secret: string): Promise<string> => {
      const { checkId } = (await h.open(token, 'totp.enroll')).body;
      const res = await h.call(token, 'POST', '/v1/auth/step-up/verify', {
        checkId,
        method: 'totp',
        code: codeOf(secret, 1),
      });
      expect(res.status).toBe(200);
      return res.body['proof'] as string;
    };

    it('keeps the old one working until the new one is confirmed, then swaps', async () => {
      const owner = await h.openSession();
      const old = await h.addAuthenticator(owner.accountId);
      const before = await h.repo.getTotpFactor(owner.accountId);
      const started = await start(owner.token, await totpProof(owner.token, old.secret));
      expect(started.body['replacesCurrent']).toBe(true);
      const { secret, recoveryCodes } = started.body as { secret: string; recoveryCodes: string[] };
      expect(await h.repo.getTotpFactor(owner.accountId)).toEqual(before);

      // The new code proves nothing yet, and a wrong confirmation changes nothing.
      expect((await disable(owner.token, codeOf(secret))).status).toBe(401);
      const wrong = await h.call(owner.token, 'POST', '/v1/auth/totp/verify', {
        code: wrongCodeFor(codeOf(secret)),
      });
      expect(wrong.status).toBe(400);
      expect(await h.repo.getTotpFactor(owner.accountId)).toEqual(before);

      const done = await h.call(owner.token, 'POST', '/v1/auth/totp/verify', {
        code: codeOf(secret),
      });
      expect(done.body).toEqual({ enabled: true });
      expect((await disable(owner.token, old.recoveryCodes[0] ?? '')).status).toBe(401);
      expect((await disable(owner.token, recoveryCodes[0] ?? '')).status).toBe(200);
    });

    it('leaves the old one alone after an abandoned attempt', async () => {
      const owner = await h.openSession();
      const old = await h.addAuthenticator(owner.accountId);
      const started = await start(owner.token, await totpProof(owner.token, old.secret));
      await h.call(owner.token, 'POST', '/test/open', { purpose: 'totp.enroll' });
      const familyId = h.session()?.familyId ?? '';
      vi.setSystemTime(Date.now() + 15 * MINUTE + 1);
      const refreshed = await signAccessToken(h.ctx.config.jwtPrivateKey, {
        accountId: owner.accountId,
        deviceId: owner.device.id,
        familyId,
        approvalStatus: 'approved',
      });
      const late = await h.call(refreshed.token, 'POST', '/v1/auth/totp/verify', {
        code: codeOf(String(started.body['secret'])),
      });
      expect(late.code).toBe('TOTP_NOT_ENROLLED');
      expect((await disable(refreshed.token, codeOf(old.secret))).status).toBe(200);
    });

    it('does not confirm in another session, and stores the setup only encrypted', async () => {
      const written: string[] = [];
      const original = h.challenges.setJson.bind(h.challenges);
      vi.spyOn(h.challenges, 'setJson').mockImplementation(async (key, value, ttl) => {
        written.push(JSON.stringify(value));
        return original(key, value, ttl);
      });
      const owner = await h.openSession();
      const other = await h.openSession();
      const started = await start(owner.token, await h.proveByEmail(owner.token, 'totp.enroll'));
      const { secret, recoveryCodes } = started.body as { secret: string; recoveryCodes: string[] };
      const res = await h.call(other.token, 'POST', '/v1/auth/totp/verify', {
        code: codeOf(secret),
      });
      expect(res.code).toBe('TOTP_NOT_ENROLLED');
      for (const plain of [secret, ...recoveryCodes])
        expect(written.join('\n')).not.toContain(plain);
    });

    it('does not let a setup from before overwrite an authenticator added meanwhile', async () => {
      const owner = await h.openSession();
      const started = await start(owner.token, await h.proveByEmail(owner.token, 'totp.enroll'));
      await h.addAuthenticator(owner.accountId);
      const before = await h.repo.getTotpFactor(owner.accountId);
      const res = await h.call(owner.token, 'POST', '/v1/auth/totp/verify', {
        code: codeOf(String(started.body['secret'])),
      });
      expect(res).toMatchObject({ status: 409, code: 'TOTP_CHANGED' });
      expect(await h.repo.getTotpFactor(owner.accountId)).toEqual(before);
    });

    it('drops a passkey registration that email allowed before an authenticator existed', async () => {
      const owner = await h.openSession();
      const proof = await h.proveByEmail(owner.token, 'passkey.add');
      const res = await h.call(owner.token, 'POST', '/v1/auth/passkey/register/options', {
        stepUpProof: proof,
      });
      const { challenge } = res.body['options'] as { challenge: string };
      await h.addAuthenticator(owner.accountId);
      const passkey = createVirtualPasskeyAuthenticator('127.0.0.1', 'http://127.0.0.1:5173');
      const saved = await h.call(owner.token, 'POST', '/v1/auth/passkey/register/verify', {
        response: passkey.createRegistrationResponse(challenge),
      });
      expect(saved.code).toBe('CHALLENGE_EXPIRED');
      expect(await h.repo.listPasskeys(owner.accountId)).toHaveLength(0);
    });

    it('records first setup, replacement, completion and abandonment apart', async () => {
      const owner = await h.openSession();
      const totpEvents = async () =>
        (await h.audits(owner.accountId))
          .filter((e) => e.eventType.startsWith('totp.'))
          .map((e) =>
            [e.eventType, e.metadata['kind'], e.metadata['reason']].filter(Boolean).join(' '),
          )
          .sort();
      await start(owner.token, await h.proveByEmail(owner.token, 'totp.enroll'));
      await h.call(owner.token, 'DELETE', '/v1/auth/totp/enroll');
      expect(await totpEvents()).toEqual([
        'totp.enrollment_abandoned first cancelled',
        'totp.enrollment_started first',
      ]);

      await start(owner.token, await h.proveByEmail(owner.token, 'totp.enroll'));
      const again = await start(owner.token, await h.proveByEmail(owner.token, 'totp.enroll'));
      const secret = String(again.body['secret']);
      await h.call(owner.token, 'POST', '/v1/auth/totp/verify', { code: codeOf(secret) });
      const replaced = await start(owner.token, await totpProof(owner.token, secret));
      await h.call(owner.token, 'POST', '/v1/auth/totp/verify', {
        code: codeOf(String(replaced.body['secret'])),
      });
      expect(await totpEvents()).toEqual([
        'totp.enabled',
        'totp.enrollment_abandoned first cancelled',
        'totp.enrollment_abandoned first restarted',
        'totp.enrollment_started first',
        'totp.enrollment_started first',
        'totp.enrollment_started first',
        'totp.enrollment_started replacement',
        'totp.replaced',
      ]);
      const events = await h.audits(owner.accountId);
      const done = events.find((e) => e.eventType === 'totp.replaced');
      expect(done?.metadata['verifiedVia']).toBe('totp');
      expect(
        events.some(
          (e) =>
            e.eventType === 'totp.enrollment_started' &&
            e.metadata['setupId'] === done?.metadata['setupId'],
        ),
      ).toBe(true);
    });
  });

  describe('owner notices', () => {
    /** Every change that has to reach the owner, in one run. */
    const changeEverything = async () => {
      const owner = await h.openSession(EMAIL, { method: 'passkey', credentialId: 'x' });
      const statuses: number[] = [];
      const passkey = createVirtualPasskeyAuthenticator('127.0.0.1', 'http://127.0.0.1:5173');
      const options = await h.call(owner.token, 'POST', '/v1/auth/passkey/register/options');
      const added = await h.call(owner.token, 'POST', '/v1/auth/passkey/register/verify', {
        response: passkey.createRegistrationResponse(
          (options.body['options'] as { challenge: string }).challenge,
        ),
      });
      const { id } = added.body['passkey'] as { id: string };
      const removed = await h.call(owner.token, 'DELETE', `/v1/auth/passkeys/${id}`);
      statuses.push(added.status, removed.status);
      let recovery = '';
      for (let i = 0; i < 2; i += 1) {
        const setup = await h.call(owner.token, 'POST', '/v1/auth/totp/enroll');
        recovery = (setup.body['recoveryCodes'] as string[])[0] ?? '';
        const code = codeOf(String(setup.body['secret']));
        statuses.push((await h.call(owner.token, 'POST', '/v1/auth/totp/verify', { code })).status);
      }
      const off = await h.call(owner.token, 'DELETE', '/v1/auth/totp', { code: recovery });
      statuses.push(off.status);
      return statuses;
    };

    it('writes to the owner about every change', async () => {
      expect(await changeEverything()).toEqual([201, 200, 200, 200, 200]);
      expect(h.mailer.sent.map((m) => [m.kind, m.to, m.subject])).toEqual([
        ['security_alert', EMAIL, 'A passkey was added'],
        ['security_alert', EMAIL, 'A passkey was removed'],
        ['security_alert', EMAIL, 'Authenticator app turned on'],
        ['security_alert', EMAIL, 'Your authenticator app was replaced'],
        ['security_alert', EMAIL, 'Authenticator app turned off'],
      ]);
    });

    it('makes the change when the email fails, and logs no personal data', async () => {
      await h.app.close();
      h = await createHarness({ env: { LOG_LEVEL: 'info' } });
      vi.spyOn(h.mailer, 'sendSecurityAlert').mockRejectedValue(new Error(`refused <${EMAIL}>`));
      expect(await changeEverything()).toEqual([201, 200, 200, 200, 200]);
      const log = h.logs.join('');
      expect(log.match(/Security email could not be sent/g)).toHaveLength(5);
      expect(log).not.toContain(EMAIL);
    });

    it('says so when the code itself cannot be sent, and logs no personal data', async () => {
      await h.app.close();
      h = await createHarness({ env: { LOG_LEVEL: 'info' } });
      vi.spyOn(h.mailer, 'sendIdentityCheck').mockRejectedValue(new Error(`refused <${EMAIL}>`));
      const owner = await h.openSession();
      const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
      const res = await h.call(owner.token, 'POST', '/v1/auth/step-up/email/start', { checkId });
      expect(res).toMatchObject({ status: 503, code: 'STEP_UP_EMAIL_FAILED' });
      expect(h.logs.join('')).not.toContain(EMAIL);
    });
  });

  describe('limits per account', () => {
    it('stops guesses that arrive together from different addresses', async () => {
      const owner = await h.openSession();
      const { secret } = await h.addAuthenticator(owner.accountId);
      const wrong = wrongCodeFor(codeOf(secret));
      const guess = async () => {
        const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
        return h.call(owner.token, 'POST', '/v1/auth/step-up/verify', {
          checkId,
          method: 'totp',
          code: wrong,
        });
      };
      const results = await Promise.all(Array.from({ length: 16 }, guess));
      expect(results.filter((r) => r.code === 'STEP_UP_FAILED')).toHaveLength(10);
      expect(results.filter((r) => r.status === 429)).toHaveLength(6);
      // Turning the authenticator off would test the same secret, so it shares the budget.
      const off = await h.call(owner.token, 'DELETE', '/v1/auth/totp', { code: codeOf(secret, 1) });
      expect(off.status).toBe(429);
    });

    it('closes a check after five wrong codes', async () => {
      const owner = await h.openSession();
      const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
      await h.call(owner.token, 'POST', '/v1/auth/step-up/email/start', { checkId });
      const code = h.mailer.sent.at(-1)?.code ?? '';
      const verify = (candidate: string) =>
        h.call(owner.token, 'POST', '/v1/auth/step-up/verify', {
          checkId,
          method: 'email',
          code: candidate,
        });
      for (let i = 0; i < 5; i += 1) {
        expect((await verify(wrongCodeFor(code))).code).toBe('STEP_UP_FAILED');
      }
      expect((await verify(code)).code).toBe('STEP_UP_EXPIRED');
    });

    it('sends at most five codes an hour, also when they are requested together', async () => {
      const owner = await h.openSession();
      const results = await Promise.all(
        Array.from({ length: 9 }, async () => {
          const { checkId } = (await h.open(owner.token, 'passkey.add')).body;
          return h.call(owner.token, 'POST', '/v1/auth/step-up/email/start', { checkId });
        }),
      );
      expect(results.filter((r) => r.status === 202)).toHaveLength(5);
      expect(results.filter((r) => r.status === 429)).toHaveLength(4);
      expect(h.mailer.sent.filter((m) => m.kind === 'identity_check')).toHaveLength(5);
    });
  });

  it('answers a token without a refresh family so that the client refreshes it', async () => {
    const owner = await h.openSession();
    const { SignJWT } = await import('jose');
    const old = await new SignJWT({ did: owner.device.id, apv: 'approved' })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuer('dayflow-relay')
      .setAudience('dayflow-client')
      .setSubject(owner.accountId)
      .setJti('01JTI')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(h.ctx.config.jwtPrivateKey);
    expect(await h.open(old, 'passkey.add')).toMatchObject({ status: 401, code: 'INVALID_TOKEN' });
    expect((await h.call(old, 'GET', '/v1/account')).status).toBe(200);
  });
});
