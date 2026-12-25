import { expect, vi } from 'vitest';
import type { OAuthTransport } from '../auth/oauth.js';
import { codeOf } from '../auth/step-up-harness.js';
import { signAccessToken } from '../crypto/tokens.js';
import { createVirtualPasskeyAuthenticator } from '../test-helpers.js';
import { newMasterKey } from './reset-store-cases.js';
import {
  cookieFrom,
  createMessengerHarness,
  deviceCookieFrom,
  type MessengerHarness,
  type SignedIn,
} from './test-harness.js';

/** Test support, not part of the relay: people who prove who they are, through HTTP only. */

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const CHECK = '/v1/messenger/identity-check';
export const PERMISSIONS = '/v1/messenger/reset-permissions';
export const NOW = { way: 'now' } as const;

export interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly code: string;
}
export type Passkey = ReturnType<typeof createVirtualPasskeyAuthenticator>;
export type Who = SignedIn & { readonly email: string };

type HarnessOptions = NonNullable<Parameters<typeof createMessengerHarness>[0]>;

export interface IdentityHarness extends MessengerHarness {
  call(
    who: Pick<SignedIn, 'accessToken'> | null,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    payload?: object,
  ): Promise<Answer>;
  /** A complete sign-in by email, on a new device. The first device of an account is approved. */
  enter(email: string): Promise<Who>;
  /** A complete new sign-in on the same device: another session, begun now. */
  enterAgain(who: Who): Promise<Who>;
  /**
   * A complete sign-in through a provider that vouches for this address. With `who`, on that
   * person's device; without, on a new one, which is approved only if it is the account's first.
   */
  enterWithProvider(email: string, who?: Who): Promise<Who>;
  /** A complete new sign-in with a passkey, on the same device. */
  enterWithPasskey(who: Who, passkey: Passkey): Promise<Who>;
  /** The same sign-in a while later: what a token refresh returns. */
  renew(who: Who): Promise<Who>;
  /** Let time pass for everything. Access tokens run out; use `renew` or `enterAgain`. */
  later(ms: number): void;
  /** Through the real routes. Works within 10 minutes after `enter`, or with a proof. */
  addPasskey(who: Who, stepUpProof?: string): Promise<{ passkey: Passkey; id: string }>;
  addAuthenticator(
    who: Who,
    stepUpProof?: string,
  ): Promise<{ secret: string; recoveryCodes: readonly string[] }>;
  choice(who: Who): Promise<Record<string, unknown>>;
  /** Opens the check for starting again. */
  start(who: Who): Promise<Answer>;
  /** Answers an open check with a passkey, and returns what the shared route said. */
  answerWithPasskey(who: Who, checkId: unknown, passkey: Passkey): Promise<Answer>;
  answerWithCode(
    who: Who,
    checkId: unknown,
    method: 'totp' | 'recovery_code' | 'email',
    code: string,
  ): Promise<Answer>;
  /** The whole way to a proof, or the test fails. */
  proveWithPasskey(who: Who, passkey: Passkey): Promise<string>;
  proveWithCode(who: Who, secret: string): Promise<string>;
  /** A proof by email for one of the shared purposes. */
  proveByEmail(who: Who, purpose: string): Promise<string>;
  /** A proof for one of the shared purposes, by a passkey or by the secret of an authenticator. */
  proveFor(who: Who, purpose: string, by: Passkey | string): Promise<string>;
  permit(who: Who, stepUpProof: string): Promise<Answer>;
  tie(who: Who, permissionId: unknown, masterKey?: string): Promise<Answer>;
  /** Someone whose passkey counts: older than a day, and than the sign-in that is returned. */
  settledPasskey(email: string): Promise<{ who: Who; passkey: Passkey; id: string }>;
  settledAuthenticator(
    email: string,
  ): Promise<{ who: Who; secret: string; recoveryCodes: readonly string[] }>;
  /**
   * Close the relay and start it again on the same data. Redis is kept only if the harness was
   * given a challenge store; otherwise it comes back empty.
   */
  restartRelay(): Promise<IdentityHarness>;
  /** How many permissions exist, whatever their state. */
  permissionCount(): number;
  audits(who: Who): Promise<readonly string[]>;
}

/** The relay with the messenger on and memory stores. Call it with the clock of the test faked. */
export async function createIdentityHarness(
  options: HarnessOptions = {},
): Promise<IdentityHarness> {
  const never = async (): Promise<never> => {
    throw new Error('not used');
  };
  // The provider vouches for whatever address the code names.
  const oauthTransport: OAuthTransport = {
    exchangeGoogleCode: async ({ code }) => ({
      provider: 'google',
      subject: `g-${code}`,
      email: code,
      emailVerified: true,
      displayName: null,
    }),
    exchangeAppleCode: never,
    exchangeMicrosoftCode: never,
    exchangeGitHubCode: never,
  };
  const h = await createMessengerHarness({
    ...options,
    env: { GOOGLE_CLIENT_ID: 'g-id', GOOGLE_CLIENT_SECRET: 'g-secret-value', ...options.env },
    options: { oauthTransport, ...options.options },
  });
  return identityOver(h, { address: 0, counter: 1 });
}

/** Counted across restarts: addresses for the rate limits, and the counter of the passkeys. */
interface Counts {
  address: number;
  counter: number;
}

function identityOver(h: MessengerHarness, counts: Counts): IdentityHarness {
  const call: IdentityHarness['call'] = async (who, method, url, payload) => {
    counts.address += 1;
    // Another address each time, so that only the limits per account and device can stop anything.
    const res = await h.app.inject({
      method,
      url,
      remoteAddress: `10.9.${counts.address >> 8}.${counts.address & 255}`,
      headers: who ? { authorization: `Bearer ${who.accessToken}` } : {},
      ...(payload ? { payload } : {}),
    });
    const body = res.json() as { error?: { code: string } } & Record<string, unknown>;
    return { status: res.statusCode, body, code: body.error?.code ?? '' };
  };
  const enter = async (email: string, cookie?: string): Promise<Who> => ({
    ...(await h.signIn(email, cookie ? { cookie } : {})),
    email,
  });
  const renew: IdentityHarness['renew'] = async (who) => {
    const claims = JSON.parse(
      Buffer.from(who.accessToken.split('.')[1] ?? '', 'base64url').toString(),
    ) as { readonly sub: string; readonly did: string; readonly fid: string };
    const { token } = await signAccessToken(h.config.jwtPrivateKey, {
      accountId: claims.sub,
      deviceId: claims.did,
      familyId: claims.fid,
      approvalStatus: 'approved',
    });
    return { ...who, accessToken: token };
  };

  const start: IdentityHarness['start'] = (who) => call(who, 'POST', CHECK, NOW);
  const answerWithPasskey: IdentityHarness['answerWithPasskey'] = async (who, checkId, passkey) => {
    const options = await call(who, 'POST', '/v1/auth/step-up/passkey/options', { checkId });
    if (options.status !== 200) return options;
    const { challenge } = options.body['options'] as { challenge: string };
    counts.counter += 1;
    return call(who, 'POST', '/v1/auth/step-up/verify', {
      checkId,
      method: 'passkey',
      response: passkey.createAuthenticationResponse(challenge, counts.counter),
    });
  };
  const answerWithCode: IdentityHarness['answerWithCode'] = (who, checkId, method, code) =>
    call(who, 'POST', '/v1/auth/step-up/verify', { checkId, method, code });
  const proofOf = (answer: Answer): string => {
    expect(answer, JSON.stringify(answer.body)).toMatchObject({ status: 200 });
    return answer.body['proof'] as string;
  };
  const opened = async (who: Who): Promise<unknown> => {
    const check = await start(who);
    expect(check, JSON.stringify(check.body)).toMatchObject({ status: 200 });
    return check.body['checkId'];
  };

  const later = (ms: number): void => {
    vi.setSystemTime(Date.now() + ms);
  };
  const addPasskey: IdentityHarness['addPasskey'] = async (who, stepUpProof) => {
    const passkey = createVirtualPasskeyAuthenticator('127.0.0.1', 'http://127.0.0.1:5173');
    const options = await call(who, 'POST', '/v1/auth/passkey/register/options', {
      ...(stepUpProof ? { stepUpProof } : {}),
    });
    expect(options, JSON.stringify(options.body)).toMatchObject({ status: 200 });
    const { challenge } = options.body['options'] as { challenge: string };
    const saved = await call(who, 'POST', '/v1/auth/passkey/register/verify', {
      response: passkey.createRegistrationResponse(challenge, 1),
    });
    expect(saved, JSON.stringify(saved.body)).toMatchObject({ status: 201 });
    return { passkey, id: (saved.body['passkey'] as { id: string }).id };
  };
  const addAuthenticator: IdentityHarness['addAuthenticator'] = async (who, stepUpProof) => {
    const setup = await call(who, 'POST', '/v1/auth/totp/enroll', {
      ...(stepUpProof ? { stepUpProof } : {}),
    });
    expect(setup, JSON.stringify(setup.body)).toMatchObject({ status: 200 });
    const { secret, recoveryCodes } = setup.body as {
      secret: string;
      recoveryCodes: readonly string[];
    };
    const done = await call(who, 'POST', '/v1/auth/totp/verify', { code: codeOf(secret) });
    expect(done, JSON.stringify(done.body)).toMatchObject({ status: 200 });
    return { secret, recoveryCodes };
  };
  const enterAgain = (who: Who): Promise<Who> => enter(who.email, who.deviceCookie);

  return {
    ...h,
    restartRelay: async () => identityOver(await h.restart({}), counts),
    call,
    enter: (email) => enter(email),
    enterAgain,
    enterWithProvider: async (email, who) => {
      const started = await h.app.inject({ url: '/v1/auth/oauth/google/start' });
      const state = new URL(String(started.headers.location)).searchParams.get('state') ?? '';
      const back = await h.app.inject({
        url: `/v1/auth/oauth/google/callback?code=${encodeURIComponent(email)}&state=${state}`,
        headers: {
          cookie: [`df_oauth_state=${cookieFrom(started, 'df_oauth_state')}`, who?.deviceCookie]
            .filter(Boolean)
            .join('; '),
        },
      });
      expect(back.statusCode, back.body).toBe(302);
      const refreshed = await h.app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: `df_refresh=${cookieFrom(back, 'df_refresh')}` },
      });
      expect(refreshed.statusCode, refreshed.body).toBe(200);
      const { accessToken, account, device } = refreshed.json() as {
        accessToken: string;
        account: { id: string };
        device: { id: string };
      };
      return {
        email,
        accountId: account.id,
        deviceId: device.id,
        accessToken,
        refreshCookie: `df_refresh=${cookieFrom(refreshed, 'df_refresh')}`,
        deviceCookie: who?.deviceCookie ?? deviceCookieFrom(back, account.id),
      };
    },
    enterWithPasskey: async (who, passkey) => {
      counts.address += 1;
      const remoteAddress = `10.8.${counts.address >> 8}.${counts.address & 255}`;
      const asked = await h.app.inject({
        method: 'POST',
        url: '/v1/auth/passkey/login/options',
        remoteAddress,
        payload: { email: who.email },
      });
      const { challengeId, options: asking } = asked.json() as {
        challengeId: string;
        options: { challenge: string };
      };
      counts.counter += 1;
      const verified = await h.app.inject({
        method: 'POST',
        url: '/v1/auth/passkey/login/verify',
        remoteAddress,
        headers: { cookie: who.deviceCookie },
        payload: {
          challengeId,
          response: passkey.createAuthenticationResponse(asking.challenge, counts.counter),
        },
      });
      expect(verified.statusCode, verified.body).toBe(200);
      const { accessToken } = verified.json() as { accessToken: string };
      return {
        ...who,
        accessToken,
        refreshCookie: `df_refresh=${cookieFrom(verified, 'df_refresh')}`,
      };
    },
    renew,
    later,
    addPasskey,
    addAuthenticator,
    settledPasskey: async (email) => {
      const first = await enter(email);
      const added = await addPasskey(first);
      later(25 * HOUR);
      return { who: await enterAgain(first), ...added };
    },
    settledAuthenticator: async (email) => {
      const first = await enter(email);
      const added = await addAuthenticator(first);
      later(25 * HOUR);
      return { who: await enterAgain(first), ...added };
    },
    choice: async (who) => {
      const res = await call(who, 'GET', CHECK);
      expect(res.status).toBe(200);
      return res.body['choice'] as Record<string, unknown>;
    },
    start,
    answerWithPasskey,
    answerWithCode,
    proveWithPasskey: async (who, passkey) =>
      proofOf(await answerWithPasskey(who, await opened(who), passkey)),
    proveWithCode: async (who, secret) =>
      proofOf(await answerWithCode(who, await opened(who), 'totp', codeOf(secret))),
    proveByEmail: async (who, purpose) => {
      const check = await call(who, 'POST', '/v1/auth/step-up', { purpose });
      const { checkId } = check.body;
      const sent = await call(who, 'POST', '/v1/auth/step-up/email/start', { checkId });
      expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 202 });
      const code = h.mailer.sent.filter((m) => m.kind === 'identity_check').at(-1)?.code ?? '';
      return proofOf(await answerWithCode(who, checkId, 'email', code));
    },
    proveFor: async (who, purpose, by) => {
      const { checkId } = (await call(who, 'POST', '/v1/auth/step-up', { purpose })).body;
      return proofOf(
        typeof by === 'string'
          ? await answerWithCode(who, checkId, 'totp', codeOf(by))
          : await answerWithPasskey(who, checkId, by),
      );
    },
    permit: (who, stepUpProof) => call(who, 'POST', PERMISSIONS, { ...NOW, stepUpProof }),
    tie: (who, permissionId, masterKey = newMasterKey()) =>
      call(who, 'PUT', `${PERMISSIONS}/${String(permissionId)}/key`, { masterKey }),
    permissionCount: () => h.resetData.permissions.size,
    audits: async (who) =>
      (await h.repo.listAuditEvents(who.accountId, 200))
        .map((event) => event.eventType)
        .filter((type) => type.startsWith('messenger.')),
  };
}
