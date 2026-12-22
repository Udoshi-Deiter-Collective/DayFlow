import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { computeTotpAtStep } from '../crypto/totp.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';
import type { OAuthTransport } from './oauth.js';

/** Minimal CBOR encoder for generating real ES256 WebAuthn registration & assertion payloads in tests. */
function cborUint(major: number, n: number): Buffer {
  const m = major << 5;
  if (n < 24) return Buffer.from([m | n]);
  if (n < 256) return Buffer.from([m | 24, n]);
  if (n < 65536) {
    const b = Buffer.alloc(3);
    b[0] = m | 25;
    b.writeUInt16BE(n, 1);
    return b;
  }
  throw new Error('CBOR uint too large for test helper');
}

function cborInt(n: number): Buffer {
  return n >= 0 ? cborUint(0, n) : cborUint(1, -1 - n);
}

function cborBytes(buf: Buffer): Buffer {
  return Buffer.concat([cborUint(2, buf.length), buf]);
}

function cborText(str: string): Buffer {
  const buf = Buffer.from(str, 'utf8');
  return Buffer.concat([cborUint(3, buf.length), buf]);
}

function cborMap(entries: readonly (readonly [Buffer, Buffer])[]): Buffer {
  return Buffer.concat([cborUint(5, entries.length), ...entries.flat()]);
}

function createVirtualPasskeyAuthenticator(rpId: string, origin: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const x = Buffer.from(jwk.x ?? '', 'base64url');
  const y = Buffer.from(jwk.y ?? '', 'base64url');
  const credId = randomBytes(16);
  const credIdB64Url = credId.toString('base64url');
  const rpIdHash = createHash('sha256').update(rpId, 'utf8').digest();

  // COSE EC2 P-256 key map: { 1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y }
  const cosePublicKey = cborMap([
    [cborInt(1), cborInt(2)],
    [cborInt(3), cborInt(-7)],
    [cborInt(-1), cborInt(1)],
    [cborInt(-2), cborBytes(x)],
    [cborInt(-3), cborBytes(y)],
  ]);

  return {
    credIdB64Url,

    createRegistrationResponse(challenge: string, initialCounter = 1) {
      const clientDataJSON = Buffer.from(
        JSON.stringify({ type: 'webauthn.create', challenge, origin, crossOrigin: false }),
        'utf8',
      );
      const flags = Buffer.from([0x45]); // UP (0x01) | UV (0x04) | AT (0x40)
      const signCount = Buffer.alloc(4);
      signCount.writeUInt32BE(initialCounter, 0);
      const aaguid = Buffer.alloc(16, 0);
      const credIdLen = Buffer.alloc(2);
      credIdLen.writeUInt16BE(credId.length, 0);
      const authData = Buffer.concat([
        rpIdHash,
        flags,
        signCount,
        aaguid,
        credIdLen,
        credId,
        cosePublicKey,
      ]);
      const attestationObject = cborMap([
        [cborText('fmt'), cborText('none')],
        [cborText('attStmt'), cborMap([])],
        [cborText('authData'), cborBytes(authData)],
      ]);

      return {
        id: credIdB64Url,
        rawId: credIdB64Url,
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          attestationObject: attestationObject.toString('base64url'),
          transports: ['internal'],
        },
        clientExtensionResults: {},
      };
    },

    createAuthenticationResponse(challenge: string, signCountValue: number) {
      const clientDataJSON = Buffer.from(
        JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }),
        'utf8',
      );
      const clientDataHash = createHash('sha256').update(clientDataJSON).digest();
      const flags = Buffer.from([0x05]); // UP | UV
      const signCount = Buffer.alloc(4);
      signCount.writeUInt32BE(signCountValue, 0);
      const authenticatorData = Buffer.concat([rpIdHash, flags, signCount]);
      const signer = createSign('SHA256');
      signer.update(Buffer.concat([authenticatorData, clientDataHash]));
      const signature = signer.sign(privateKey);

      return {
        id: credIdB64Url,
        rawId: credIdB64Url,
        type: 'public-key',
        response: {
          clientDataJSON: clientDataJSON.toString('base64url'),
          authenticatorData: authenticatorData.toString('base64url'),
          signature: signature.toString('base64url'),
        },
        clientExtensionResults: {},
      };
    },
  };
}

function extractCookie(setCookie: string | string[] | undefined, name: string): string | null {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const item of list) {
    if (item.startsWith(`${name}=`)) return item.slice(name.length + 1).split(';')[0] ?? null;
  }
  return null;
}

describe('Slice 3 — Passkeys (WebAuthn), TOTP fallback, and Social OAuth', () => {
  async function createHarness(
    extraEnv: Record<string, string> = {},
    oauthTransport?: OAuthTransport,
  ) {
    const config = loadConfig(makeValidTestEnv(extraEnv));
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
      ...(oauthTransport ? { oauthTransport } : {}),
    });
    return { app, repo, challenges, mailer, config };
  }

  async function signInViaEmail(
    app: Awaited<ReturnType<typeof buildServer>>,
    mailer: ReturnType<typeof createMemoryMailer>,
    email: string,
  ) {
    const start = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/start',
      payload: { email, deviceLabel: 'Primary Device' },
    });
    const code = mailer.sent.at(-1)?.code ?? '';
    const verify = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/verify',
      payload: { challengeId: start.json().challengeId, code },
    });
    return verify.json() as {
      accessToken: string;
      account: { id: string; email: string };
      device: { id: string };
    };
  }

  it('registers a real ES256 passkey, signs in with advancing counter, and blocks sign-count rollback', async () => {
    const { app, mailer, repo } = await createHarness();
    try {
      const session = await signInViaEmail(app, mailer, 'passkey@example.com');
      const auth = createVirtualPasskeyAuthenticator('127.0.0.1', 'http://127.0.0.1:5173');

      // 1. Register passkey
      const regOptsRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/passkey/register/options',
        headers: { authorization: `Bearer ${session.accessToken}` },
      });
      expect(regOptsRes.statusCode).toBe(200);
      const regChallenge = regOptsRes.json().options.challenge as string;

      const regVerifyRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/passkey/register/verify',
        headers: { authorization: `Bearer ${session.accessToken}` },
        payload: {
          label: 'MacBook Touch ID',
          response: auth.createRegistrationResponse(regChallenge, 5),
        },
      });
      expect(regVerifyRes.statusCode).toBe(201);
      const passkeyId = regVerifyRes.json().passkey.id as string;
      expect(regVerifyRes.json().passkey.label).toBe('MacBook Touch ID');

      // 2. Login with advancing counter (5 -> 6) succeeds (2nd device -> pending DF-141)
      const loginOpts1 = await app.inject({
        method: 'POST',
        url: '/v1/auth/passkey/login/options',
        payload: { email: 'passkey@example.com' },
      });
      expect(loginOpts1.statusCode).toBe(200);
      const { challengeId: c1, options: opts1 } = loginOpts1.json();
      expect(opts1.allowCredentials).toHaveLength(1);
      // Single-device 'internal'-only transports are omitted so remote machines can offer hybrid/QR sign-in.
      expect(opts1.allowCredentials[0]).not.toHaveProperty('transports');

      const loginRes1 = await app.inject({
        method: 'POST',
        url: '/v1/auth/passkey/login/verify',
        payload: {
          challengeId: c1,
          deviceLabel: 'Work Laptop',
          response: auth.createAuthenticationResponse(opts1.challenge, 6),
        },
      });
      expect(loginRes1.statusCode).toBe(200);
      expect(loginRes1.json().account.email).toBe('passkey@example.com');
      expect(loginRes1.json().deviceStatus).toBe('pending_approval');

      // 3. Login with rolled-back counter (6 -> 4) is blocked as cloned credential anomaly!
      const loginOpts2 = await app.inject({
        method: 'POST',
        url: '/v1/auth/passkey/login/options',
        payload: {},
      });
      const { challengeId: c2, options: opts2 } = loginOpts2.json();
      const anomalyRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/passkey/login/verify',
        payload: {
          challengeId: c2,
          response: auth.createAuthenticationResponse(opts2.challenge, 4),
        },
      });
      expect(anomalyRes.statusCode).toBe(401);
      expect(anomalyRes.json().error.code).toBe('PASSKEY_COUNTER_ANOMALY');

      const audits = await repo.listAuditEvents(session.account.id);
      expect(audits.some((e) => e.eventType === 'passkey.counter_anomaly')).toBe(true);

      // 4. Delete passkey succeeds because account still has verified email
      const delRes = await app.inject({
        method: 'DELETE',
        url: `/v1/auth/passkeys/${passkeyId}`,
        headers: { authorization: `Bearer ${session.accessToken}` },
      });
      expect(delRes.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('enrolls TOTP, verifies with replay protection, and disables via single-use recovery code', async () => {
    const { app, mailer } = await createHarness();
    try {
      const session = await signInViaEmail(app, mailer, 'totp@example.com');

      const enrollRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/totp/enroll',
        headers: { authorization: `Bearer ${session.accessToken}` },
      });
      expect(enrollRes.statusCode).toBe(200);
      const { otpauthUri, secret, recoveryCodes } = enrollRes.json() as {
        otpauthUri: string;
        secret: string;
        recoveryCodes: string[];
      };
      expect(otpauthUri).toContain('otpauth://totp/DayFlow');
      expect(recoveryCodes).toHaveLength(8);

      const step = Math.floor(Date.now() / 30_000);
      const liveCode = computeTotpAtStep(secret, step);

      const verify1 = await app.inject({
        method: 'POST',
        url: '/v1/auth/totp/verify',
        headers: { authorization: `Bearer ${session.accessToken}` },
        payload: { code: liveCode },
      });
      expect(verify1.statusCode).toBe(200);
      expect(verify1.json().enabled).toBe(true);

      // Replaying exact same 30s TOTP code must be rejected!
      const replay = await app.inject({
        method: 'POST',
        url: '/v1/auth/totp/verify',
        headers: { authorization: `Bearer ${session.accessToken}` },
        payload: { code: liveCode },
      });
      expect(replay.statusCode).toBe(400);
      expect(replay.json().error.code).toBe('TOTP_REPLAYED');

      // Wrong code cannot disable TOTP
      const badDisable = await app.inject({
        method: 'DELETE',
        url: '/v1/auth/totp',
        headers: { authorization: `Bearer ${session.accessToken}` },
        payload: { code: 'WRONG-CODE' },
      });
      expect(badDisable.statusCode).toBe(401);

      // Valid recovery code disables TOTP cleanly
      const disableRes = await app.inject({
        method: 'DELETE',
        url: '/v1/auth/totp',
        headers: { authorization: `Bearer ${session.accessToken}` },
        payload: { code: recoveryCodes[0] },
      });
      expect(disableRes.statusCode).toBe(200);
      expect(disableRes.json().enabled).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('supports Google, Apple (POST form_post), and GitHub OAuth while blocking unverified pre-hijacking', async () => {
    const fakeTransport: OAuthTransport = {
      async exchangeGoogleCode({ code }) {
        if (code === 'unverified-google') {
          return {
            provider: 'google',
            subject: 'g-unverified',
            email: 'preexisting@example.com',
            emailVerified: false,
            displayName: 'Unverified',
          };
        }
        return {
          provider: 'google',
          subject: 'g-sub-123',
          email: 'oauth-user@example.com',
          emailVerified: true,
          displayName: 'Grace Hopper',
        };
      },
      async exchangeAppleCode({ userJson }) {
        return {
          provider: 'apple',
          subject: 'a-sub-456',
          email: 'relay-user@privaterelay.appleid.com',
          emailVerified: true,
          displayName: userJson ? 'Ada Lovelace' : null,
        };
      },
      async exchangeMicrosoftCode() {
        throw new Error('not used in this test');
      },
      async exchangeGitHubCode() {
        return {
          provider: 'github',
          subject: 'gh-789',
          email: 'oauth-user@example.com',
          emailVerified: true,
          displayName: 'grace-gh',
        };
      },
    };

    const { app, repo } = await createHarness(
      {
        GOOGLE_CLIENT_ID: 'g-id',
        GOOGLE_CLIENT_SECRET: 'g-secret-value',
        GITHUB_CLIENT_ID: 'gh-id',
        GITHUB_CLIENT_SECRET: 'gh-secret-value',
        APPLE_CLIENT_ID: 'com.dayflow.web',
        APPLE_TEAM_ID: 'TEAM123456',
        APPLE_KEY_ID: 'KEY1234567',
        APPLE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\ntest\n-----END PRIVATE KEY-----',
      },
      fakeTransport,
    );

    try {
      // 1. Google PKCE start + callback
      const gStart = await app.inject({ method: 'GET', url: '/v1/auth/oauth/google/start' });
      expect(gStart.statusCode).toBe(302);
      const gLoc = new URL(gStart.headers.location as string);
      expect(gLoc.hostname).toBe('accounts.google.com');
      expect(gLoc.searchParams.get('code_challenge_method')).toBe('S256');
      const gState = gLoc.searchParams.get('state') ?? '';
      const gCookie = extractCookie(gStart.headers['set-cookie'], 'df_oauth_state');
      expect(gCookie).toBe(gState);

      // CSRF check: missing state cookie is rejected
      const csrfFail = await app.inject({
        method: 'GET',
        url: `/v1/auth/oauth/google/callback?code=good&state=${gState}`,
      });
      expect(csrfFail.statusCode).toBe(400);
      expect(csrfFail.json().error.code).toBe('INVALID_OAUTH_STATE');

      // Valid callback sets df_refresh cookie and redirects with ZERO tokens in URL
      const gCallback = await app.inject({
        method: 'GET',
        url: `/v1/auth/oauth/google/callback?code=good&state=${gState}`,
        headers: { cookie: `df_oauth_state=${gCookie}` },
      });
      expect(gCallback.statusCode).toBe(302);
      expect(gCallback.headers.location).toBe('http://127.0.0.1:5173/#welcome?oauth=ok');
      expect(extractCookie(gCallback.headers['set-cookie'], 'df_refresh')).toBeTruthy();

      // 2. Apple POST form_post callback
      const aStart = await app.inject({ method: 'GET', url: '/v1/auth/oauth/apple/start' });
      expect(aStart.statusCode).toBe(302);
      const aState = new URL(aStart.headers.location as string).searchParams.get('state') ?? '';
      const aCookie = extractCookie(aStart.headers['set-cookie'], 'df_oauth_state');

      const aCallback = await app.inject({
        method: 'POST',
        url: '/v1/auth/oauth/apple/callback',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          cookie: `df_oauth_state=${aCookie}`,
        },
        payload: new URLSearchParams({
          code: 'apple-code',
          state: aState,
          user: JSON.stringify({ name: { firstName: 'Ada', lastName: 'Lovelace' } }),
        }).toString(),
      });
      expect(aCallback.statusCode).toBe(302);
      expect(aCallback.headers.location).toBe('http://127.0.0.1:5173/#welcome?oauth=ok');
      const appleAcct = await repo.lookupAccountByEmail('relay-user@privaterelay.appleid.com');
      expect(appleAcct).not.toBeNull();

      // 3. GitHub links cleanly to existing verified Google account (2nd device -> pending!)
      const ghStart = await app.inject({ method: 'GET', url: '/v1/auth/oauth/github/start' });
      const ghState = new URL(ghStart.headers.location as string).searchParams.get('state') ?? '';
      const ghCookie = extractCookie(ghStart.headers['set-cookie'], 'df_oauth_state');
      const ghCallback = await app.inject({
        method: 'GET',
        url: `/v1/auth/oauth/github/callback?code=gh-code&state=${ghState}`,
        headers: { cookie: `df_oauth_state=${ghCookie}` },
      });
      expect(ghCallback.statusCode).toBe(302);
      expect(ghCallback.headers.location).toBe('http://127.0.0.1:5173/#welcome?oauth=pending');

      // 4. Anti-pre-hijacking: unverified provider email cannot link to existing account
      await repo.createAccount({
        id: '01PREEXIST0000000000000001',
        email: 'preexisting@example.com',
        displayName: 'Existing',
        emailVerifiedAt: new Date().toISOString(),
        wrappedDek: Buffer.alloc(61, 1),
      });
      const gStart2 = await app.inject({ method: 'GET', url: '/v1/auth/oauth/google/start' });
      const gState2 = new URL(gStart2.headers.location as string).searchParams.get('state') ?? '';
      const gCookie2 = extractCookie(gStart2.headers['set-cookie'], 'df_oauth_state');
      const hijackAttempt = await app.inject({
        method: 'GET',
        url: `/v1/auth/oauth/google/callback?code=unverified-google&state=${gState2}`,
        headers: { cookie: `df_oauth_state=${gCookie2}` },
      });
      expect(hijackAttempt.statusCode).toBe(409);
      expect(hijackAttempt.json().error.code).toBe('ACCOUNT_LINK_REQUIRES_VERIFICATION');
    } finally {
      await app.close();
    }
  });

  it('supports Microsoft sign-in and refuses unverified work-account emails (nOAuth)', async () => {
    const seen: { tenant?: string; clientSecret?: string } = {};
    const fakeTransport: OAuthTransport = {
      async exchangeGoogleCode() {
        throw new Error('not used');
      },
      async exchangeAppleCode() {
        throw new Error('not used');
      },
      async exchangeGitHubCode() {
        throw new Error('not used');
      },
      async exchangeMicrosoftCode({ code, tenant, clientSecret }) {
        seen.tenant = tenant;
        seen.clientSecret = clientSecret;
        if (code === 'work-unverified') {
          return {
            provider: 'microsoft',
            subject: 'ms-work-sub',
            email: 'ceo@victim.example',
            emailVerified: false,
            displayName: 'Spoofed',
          };
        }
        return {
          provider: 'microsoft',
          subject: 'ms-sub-001',
          email: 'msa-user@outlook.com',
          emailVerified: true,
          displayName: 'Satya Example',
        };
      },
    };
    const { app, repo } = await createHarness(
      { MICROSOFT_CLIENT_ID: 'ms-app-id', MICROSOFT_CLIENT_SECRET: 'ms-secret-value' },
      fakeTransport,
    );

    const startFlow = async () => {
      const start = await app.inject({ method: 'GET', url: '/v1/auth/oauth/microsoft/start' });
      expect(start.statusCode).toBe(302);
      const loc = new URL(start.headers.location as string);
      return {
        loc,
        state: loc.searchParams.get('state') ?? '',
        cookie: extractCookie(start.headers['set-cookie'], 'df_oauth_state'),
      };
    };

    try {
      const providers = await app.inject({ method: 'GET', url: '/v1/auth/providers' });
      expect(providers.json().oauth).toMatchObject({ microsoft: true, google: false });

      const ok = await startFlow();
      expect(ok.loc.origin).toBe('https://login.microsoftonline.com');
      expect(ok.loc.pathname).toBe('/common/oauth2/v2.0/authorize');
      expect(ok.loc.searchParams.get('scope')).toBe('openid email profile');
      expect(ok.loc.searchParams.get('code_challenge_method')).toBe('S256');
      expect(ok.loc.searchParams.get('nonce')).toBeTruthy();
      expect(ok.loc.searchParams.get('redirect_uri')).toBe(
        'http://127.0.0.1:8787/v1/auth/oauth/microsoft/callback',
      );

      const cb = await app.inject({
        method: 'GET',
        url: `/v1/auth/oauth/microsoft/callback?code=good&state=${ok.state}`,
        headers: { cookie: `df_oauth_state=${ok.cookie}` },
      });
      expect(cb.statusCode).toBe(302);
      expect(cb.headers.location).toBe('http://127.0.0.1:5173/#welcome?oauth=ok');
      expect(extractCookie(cb.headers['set-cookie'], 'df_refresh')).toBeTruthy();
      expect(seen).toEqual({ tenant: 'common', clientSecret: 'ms-secret-value' });
      const acct = await repo.lookupAccountByEmail('msa-user@outlook.com');
      expect(acct).not.toBeNull();
      const identities = await repo.listOAuthIdentities(acct!.accountId);
      expect(identities.map((i) => i.provider)).toEqual(['microsoft']);

      // A work-account email Microsoft has not verified must neither create nor link an account.
      const bad = await startFlow();
      const refused = await app.inject({
        method: 'GET',
        url: `/v1/auth/oauth/microsoft/callback?code=work-unverified&state=${bad.state}`,
        headers: { cookie: `df_oauth_state=${bad.cookie}` },
      });
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error.code).toBe('OAUTH_EMAIL_UNVERIFIED');
      expect(await repo.lookupAccountByEmail('ceo@victim.example')).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('returns 404 when an unconfigured OAuth provider is requested', async () => {
    const { app } = await createHarness();
    try {
      const res = await app.inject({ method: 'GET', url: '/v1/auth/oauth/google/start' });
      expect(res.statusCode).toBe(404);
      expect(res.json().error.code).toBe('OAUTH_PROVIDER_DISABLED');
    } finally {
      await app.close();
    }
  });
});
