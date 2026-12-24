import { Writable } from 'node:stream';
import { expect } from 'vitest';
import { loadConfig } from '../config.js';
import { signAccessToken } from '../crypto/tokens.js';
import { computeTotpAtStep } from '../crypto/totp.js';
import { createMemoryAdminRepository } from '../db/admin-repository.js';
import {
  createMemoryRelayStore,
  createMemoryRepository,
  type DeviceRecord,
} from '../db/repository.js';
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
  type StepUpLimits,
  type StepUpPurpose,
  type StepUpResult,
  type StepUpSession,
} from './step-up.js';

export const EMAIL = 'owner@example.com';

type Reply = { readonly status: number; readonly body: Record<string, unknown>; code: string };

/** The whole relay in memory, with short ways to sign in, prove and change things. */
export async function createHarness(
  options: { env?: Record<string, string>; oauth?: OAuthTransport } = {},
) {
  const config = loadConfig(makeValidTestEnv(options.env));
  const store = createMemoryRelayStore();
  const repo = createMemoryRepository(store);
  const challenges = createMemoryChallengeStore();
  const mailer = createMemoryMailer();
  const logs: string[] = [];
  const app = await buildServer({
    config,
    checkDb: async () => true,
    checkRedis: async () => true,
    repo,
    adminRepo: createMemoryAdminRepository(store),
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
  const openSession = async (
    email = EMAIL,
    signIn: SignInProof | null = null,
    sameDevice?: DeviceRecord,
  ) => {
    const { upsertAccountForVerifiedEmail } = await import('./sessions.js');
    const { account } = await upsertAccountForVerifiedEmail(ctx, email);
    const device =
      sameDevice ??
      (await repo.createDevice(account.id, {
        id: `01DEVICE${String(Math.random()).slice(2, 14).padEnd(18, '0')}`,
        label: 'Laptop',
        platform: 'web',
        approvalStatus: 'approved',
        approvedAt: new Date().toISOString(),
      }));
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

  /** The same session a while later: what a token refresh would return. */
  const renew = async (token: string): Promise<string> => {
    const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()) as {
      readonly sub: string;
      readonly did: string;
      readonly fid: string;
    };
    const { token: next } = await signAccessToken(config.jwtPrivateKey, {
      accountId: claims.sub,
      deviceId: claims.did,
      familyId: claims.fid,
      approvalStatus: 'approved',
    });
    return next;
  };

  /** A passkey that exists only in the database, for a session that signed in with it. */
  const seedPasskey = (accountId: string, credentialId: string) =>
    repo.insertPasskey(accountId, {
      id: `seeded-${credentialId}-0000`,
      credentialId,
      publicKey: Buffer.from('unused'),
      counter: 0,
      deviceType: 'singleDevice',
      backedUp: false,
      transports: [],
      label: 'Seeded',
    });

  const asAdmin = async (method: 'DELETE', url: string): Promise<number> => {
    const login = await app.inject({
      method: 'POST',
      url: '/v1/admin/auth/login',
      payload: { username: 'admin', password: 'sysadmin' },
    });
    const cookie = String([login.headers['set-cookie']].flat()[0]).split(';')[0] ?? '';
    return (await app.inject({ method, url, headers: { cookie } })).statusCode;
  };

  const addPasskey = async (accountId: string) => {
    const authenticator = createVirtualPasskeyAuthenticator('127.0.0.1', 'http://127.0.0.1:5173');
    // Register through the real routes in a session that has just signed in.
    const account = await repo.getAccount(accountId);
    const fresh = await openSession(account?.email, { method: 'email', credentialId: null });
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
    const fresh = await openSession(account?.email, { method: 'email', credentialId: null });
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
    renew,
    seedPasskey,
    asAdmin,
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

export const codeOf = (secret: string, offset = 0): string =>
  computeTotpAtStep(secret, Math.floor(Date.now() / 30_000) + offset);
export const wrongCodeFor = (code: string): string =>
  code.startsWith('111') ? '222-222' : '111-111';
