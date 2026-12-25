import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { constantTimeEqualHex, generateDek, hmacDigest, wrapDek } from '../crypto/envelope.js';
import { generateOpaqueToken } from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';
import type { AccountRecord, DevicePlatform, OAuthProviderName } from '../db/repository.js';
import { notifyOwner } from './owner-notice.js';
import {
  type AuthContext,
  deriveDeviceLabel,
  detectDevicePlatform,
  enrollDeviceForLogin,
  hashClientIp,
  initialDisplayName,
  isSecureCookie,
  issueSessionForDevice,
  normalizeEmail,
  OAUTH_STATE_COOKIE_NAME,
} from './sessions.js';

const OAUTH_STATE_TTL_SECONDS = 10 * 60; // 10 minutes
const GOOGLE_JWKS_URL = new URL('https://www.googleapis.com/oauth2/v3/certs');
const APPLE_JWKS_URL = new URL('https://appleid.apple.com/auth/keys');
const MICROSOFT_LOGIN_BASE = 'https://login.microsoftonline.com';
// One key set serves every tenant (work/school and personal) on the v2.0 endpoint.
const MICROSOFT_JWKS_URL = new URL(`${MICROSOFT_LOGIN_BASE}/common/discovery/v2.0/keys`);
/** Fixed tenant ID that all personal Microsoft accounts (outlook.com, live.com, …) sign in under. */
export const MICROSOFT_CONSUMER_TENANT_ID = '9188040d-6c67-4c5b-b112-36a304b66dad';
const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface VerifiedOAuthProfile {
  readonly provider: OAuthProviderName;
  readonly subject: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly displayName: string | null;
}

export interface OAuthTransport {
  exchangeGoogleCode(input: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
    readonly nonce: string;
    readonly clientId: string;
    readonly clientSecret: string;
  }): Promise<VerifiedOAuthProfile>;

  exchangeAppleCode(input: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
    readonly nonce: string;
    readonly clientId: string;
    readonly teamId: string;
    readonly keyId: string;
    readonly privateKeyPem: string;
    readonly userJson?: string;
  }): Promise<VerifiedOAuthProfile>;

  exchangeMicrosoftCode(input: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
    readonly nonce: string;
    readonly clientId: string;
    readonly clientSecret: string;
    readonly tenant: string;
  }): Promise<VerifiedOAuthProfile>;

  exchangeGitHubCode(input: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
    readonly clientId: string;
    readonly clientSecret: string;
  }): Promise<VerifiedOAuthProfile>;
}

const providerParamSchema = z.object({
  provider: z.enum(['google', 'apple', 'github', 'microsoft']),
});

interface StoredOAuthState {
  readonly provider: OAuthProviderName;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly deviceLabel: string;
  readonly platform: DevicePlatform;
}

function sha256Base64Url(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}

function parseAppleUserDisplayName(userJson?: string): string | null {
  if (!userJson) return null;
  try {
    const parsed = JSON.parse(userJson) as {
      name?: { firstName?: string; lastName?: string };
    };
    const parts = [parsed.name?.firstName, parsed.name?.lastName]
      .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      .map((p) => p.trim());
    return parts.length > 0 ? parts.join(' ').slice(0, 40) : null;
  } catch {
    return null;
  }
}

/**
 * Validate the tenant-specific parts of a Microsoft v2.0 ID token that `jwtVerify` cannot:
 * with `common`/`organizations` the issuer differs per tenant, so it is checked against `tid`.
 */
export function checkMicrosoftIdTokenClaims(
  payload: Readonly<Record<string, unknown>>,
  configuredTenant: string,
): { readonly tenantId: string; readonly emailVerified: boolean } {
  const tid = typeof payload['tid'] === 'string' ? payload['tid'].toLowerCase() : '';
  if (!GUID_RE.test(tid)) {
    throw new Error('Microsoft ID token missing tenant id');
  }
  if (payload['iss'] !== `${MICROSOFT_LOGIN_BASE}/${tid}/v2.0`) {
    throw new Error('Microsoft ID token issuer does not match its tenant');
  }
  const tenant = configuredTenant.toLowerCase();
  const isConsumer = tid === MICROSOFT_CONSUMER_TENANT_ID;
  if (GUID_RE.test(tenant) && tid !== tenant) {
    throw new Error('Microsoft ID token is from a tenant this relay does not accept');
  }
  if (tenant === 'consumers' && !isConsumer) {
    throw new Error('Microsoft ID token is not from a personal account');
  }
  if (tenant === 'organizations' && isConsumer) {
    throw new Error('Microsoft ID token is not from a work or school account');
  }
  // nOAuth defense: Entra's `email` claim is admin-editable and NOT ownership-verified.
  // Trust it only for personal accounts (Microsoft verifies those addresses) or when the
  // `xms_edov` optional claim attests the email domain is verified by the tenant.
  const edov = payload['xms_edov'];
  const emailVerified =
    isConsumer || edov === true || edov === 'true' || edov === '1' || edov === 1;
  return { tenantId: tid, emailVerified };
}

export function createDefaultOAuthTransport(): OAuthTransport {
  const googleJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);
  const appleJwks = createRemoteJWKSet(APPLE_JWKS_URL);
  const microsoftJwks = createRemoteJWKSet(MICROSOFT_JWKS_URL);

  return {
    async exchangeGoogleCode(input) {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: input.code,
          redirect_uri: input.redirectUri,
          client_id: input.clientId,
          client_secret: input.clientSecret,
          code_verifier: input.codeVerifier,
        }),
      });
      if (!tokenRes.ok) {
        throw new Error(`Google token exchange failed (${tokenRes.status})`);
      }
      const tokenData = (await tokenRes.json()) as { id_token?: string };
      if (!tokenData.id_token) {
        throw new Error('Google token response missing id_token');
      }
      const { payload } = await jwtVerify(tokenData.id_token, googleJwks, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'],
        audience: input.clientId,
      });
      if (payload['nonce'] !== input.nonce) {
        throw new Error('Google OIDC nonce mismatch');
      }
      if (!payload.sub) {
        throw new Error('Google ID token missing subject');
      }
      const email = typeof payload['email'] === 'string' ? payload['email'] : null;
      const emailVerified = payload['email_verified'] === true;
      const name = typeof payload['name'] === 'string' ? payload['name'] : null;
      return {
        provider: 'google',
        subject: payload.sub,
        email,
        emailVerified,
        displayName: name,
      };
    },

    async exchangeAppleCode(input) {
      const signingKey = await importPKCS8(input.privateKeyPem, 'ES256');
      const clientSecret = await new SignJWT({})
        .setProtectedHeader({ alg: 'ES256', kid: input.keyId })
        .setIssuer(input.teamId)
        .setIssuedAt()
        .setExpirationTime('5m')
        .setAudience('https://appleid.apple.com')
        .setSubject(input.clientId)
        .sign(signingKey);

      const tokenRes = await fetch('https://appleid.apple.com/auth/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: input.code,
          redirect_uri: input.redirectUri,
          client_id: input.clientId,
          client_secret: clientSecret,
          code_verifier: input.codeVerifier,
        }),
      });
      if (!tokenRes.ok) {
        throw new Error(`Apple token exchange failed (${tokenRes.status})`);
      }
      const tokenData = (await tokenRes.json()) as { id_token?: string };
      if (!tokenData.id_token) {
        throw new Error('Apple token response missing id_token');
      }
      const { payload } = await jwtVerify(tokenData.id_token, appleJwks, {
        issuer: 'https://appleid.apple.com',
        audience: input.clientId,
      });
      if (payload['nonce'] !== input.nonce) {
        throw new Error('Apple OIDC nonce mismatch');
      }
      if (!payload.sub) {
        throw new Error('Apple ID token missing subject');
      }
      const email = typeof payload['email'] === 'string' ? payload['email'] : null;
      const ev = payload['email_verified'];
      const emailVerified = ev === true || ev === 'true';
      return {
        provider: 'apple',
        subject: payload.sub,
        email,
        emailVerified,
        displayName: parseAppleUserDisplayName(input.userJson),
      };
    },

    async exchangeMicrosoftCode(input) {
      const tokenRes = await fetch(
        `${MICROSOFT_LOGIN_BASE}/${encodeURIComponent(input.tenant)}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code: input.code,
            redirect_uri: input.redirectUri,
            client_id: input.clientId,
            client_secret: input.clientSecret,
            code_verifier: input.codeVerifier,
            scope: 'openid email profile',
          }),
        },
      );
      if (!tokenRes.ok) {
        throw new Error(`Microsoft token exchange failed (${tokenRes.status})`);
      }
      const tokenData = (await tokenRes.json()) as { id_token?: string };
      if (!tokenData.id_token) {
        throw new Error('Microsoft token response missing id_token');
      }
      // Issuer is validated per-tenant in checkMicrosoftIdTokenClaims.
      const { payload } = await jwtVerify(tokenData.id_token, microsoftJwks, {
        audience: input.clientId,
      });
      if (payload['nonce'] !== input.nonce) {
        throw new Error('Microsoft OIDC nonce mismatch');
      }
      if (!payload.sub) {
        throw new Error('Microsoft ID token missing subject');
      }
      const { emailVerified } = checkMicrosoftIdTokenClaims(payload, input.tenant);
      // `preferred_username` is deliberately ignored: it is mutable and unverified.
      const email = typeof payload['email'] === 'string' ? payload['email'] : null;
      const name = typeof payload['name'] === 'string' ? payload['name'] : null;
      return {
        provider: 'microsoft',
        // `sub` is pairwise per app registration and immutable — the stable link key.
        subject: payload.sub,
        email,
        emailVerified: email !== null && emailVerified,
        displayName: name,
      };
    },

    async exchangeGitHubCode(input) {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          code: input.code,
          redirect_uri: input.redirectUri,
          client_id: input.clientId,
          client_secret: input.clientSecret,
          code_verifier: input.codeVerifier,
        }),
      });
      if (!tokenRes.ok) {
        throw new Error(`GitHub token exchange failed (${tokenRes.status})`);
      }
      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) {
        throw new Error('GitHub token response missing access_token');
      }
      const ghHeaders = {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${tokenData.access_token}`,
        'user-agent': 'dayflow-relay',
      };
      const [userRes, emailsRes] = await Promise.all([
        fetch('https://api.github.com/user', { headers: ghHeaders }),
        fetch('https://api.github.com/user/emails', { headers: ghHeaders }),
      ]);
      if (!userRes.ok) {
        throw new Error(`GitHub user fetch failed (${userRes.status})`);
      }
      const user = (await userRes.json()) as {
        id?: number | string;
        name?: string | null;
        login?: string | null;
        email?: string | null;
      };
      if (user.id === undefined || user.id === null) {
        throw new Error('GitHub user response missing id');
      }
      let email: string | null = null;
      let emailVerified = false;
      if (emailsRes.ok) {
        const emails = (await emailsRes.json()) as {
          email: string;
          primary: boolean;
          verified: boolean;
        }[];
        const primaryVerified = emails.find((e) => e.primary && e.verified);
        const anyVerified = emails.find((e) => e.verified);
        const chosen = primaryVerified ?? anyVerified;
        if (chosen) {
          email = chosen.email;
          emailVerified = chosen.verified;
        }
      }
      return {
        provider: 'github',
        subject: String(user.id),
        email,
        emailVerified,
        displayName: user.name?.trim() || user.login?.trim() || null,
      };
    },
  };
}

const PROVIDER_NAMES: Readonly<Record<OAuthProviderName, string>> = {
  google: 'Google',
  apple: 'Apple',
  microsoft: 'Microsoft',
  github: 'GitHub',
};

function callbackUrl(publicUrl: string, provider: OAuthProviderName): string {
  const base = publicUrl.replace(/\/+$/, '');
  return `${base}/v1/auth/oauth/${provider}/callback`;
}

function buildAuthorizeUrl(
  provider: OAuthProviderName,
  ctx: AuthContext,
  params: {
    readonly state: string;
    readonly nonce: string;
    readonly codeChallenge: string;
    readonly redirectUri: string;
  },
): string | null {
  if (provider === 'google') {
    const cfg = ctx.config.oauth.google;
    if (!cfg) return null;
    const qs = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: params.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: params.state,
      nonce: params.nonce,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${qs.toString()}`;
  }

  if (provider === 'apple') {
    const cfg = ctx.config.oauth.apple;
    if (!cfg) return null;
    const qs = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: params.redirectUri,
      response_type: 'code',
      response_mode: 'form_post',
      scope: 'name email',
      state: params.state,
      nonce: params.nonce,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
    });
    return `https://appleid.apple.com/auth/authorize?${qs.toString()}`;
  }

  if (provider === 'microsoft') {
    const cfg = ctx.config.oauth.microsoft;
    if (!cfg) return null;
    const qs = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: params.redirectUri,
      response_type: 'code',
      response_mode: 'query',
      scope: 'openid email profile',
      state: params.state,
      nonce: params.nonce,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return `${MICROSOFT_LOGIN_BASE}/${encodeURIComponent(cfg.tenant)}/oauth2/v2.0/authorize?${qs.toString()}`;
  }

  const cfg = ctx.config.oauth.github;
  if (!cfg) return null;
  const qs = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: params.redirectUri,
    scope: 'read:user user:email',
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `https://github.com/login/oauth/authorize?${qs.toString()}`;
}

async function resolveAccountForOAuth(
  ctx: AuthContext,
  profile: VerifiedOAuthProfile,
): Promise<
  | {
      readonly ok: true;
      readonly account: AccountRecord;
      readonly linkedNew: boolean;
      readonly isNew: boolean;
    }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string }
> {
  // 1. Existing identity link always wins (stable immutable provider subject).
  const linked = await ctx.repo.lookupOAuthIdentity(profile.provider, profile.subject);
  if (linked) {
    const account = await ctx.repo.getAccount(linked.accountId);
    if (!account) {
      return {
        ok: false,
        status: 401,
        code: 'ACCOUNT_NOT_FOUND',
        message: 'Linked account could not be loaded.',
      };
    }
    return { ok: true, account, linkedNew: false, isNew: false };
  }

  // 2. No existing link — require an email and enforce strict anti-pre-hijacking rules.
  if (!profile.email) {
    return {
      ok: false,
      status: 400,
      code: 'OAUTH_EMAIL_REQUIRED',
      message: `Your ${profile.provider} account did not share an email address.`,
    };
  }
  const normalizedEmail = normalizeEmail(profile.email);
  const existing = await ctx.repo.lookupAccountByEmail(normalizedEmail);

  if (existing) {
    // Anti-pre-hijacking: NEVER auto-link unless BOTH provider and local account emails are verified.
    if (!profile.emailVerified || existing.emailVerifiedAt === null) {
      return {
        ok: false,
        status: 409,
        code: 'ACCOUNT_LINK_REQUIRES_VERIFICATION',
        message:
          'An account with this email already exists and requires verified email ownership before linking.',
      };
    }
    const account = await ctx.repo.getAccount(existing.accountId);
    if (!account) {
      return {
        ok: false,
        status: 401,
        code: 'ACCOUNT_NOT_FOUND',
        message: 'Account could not be loaded.',
      };
    }
    await ctx.repo.linkOAuthIdentity(account.id, {
      id: newUlid(),
      provider: profile.provider,
      providerSubject: profile.subject,
      providerEmail: normalizedEmail,
      emailVerified: true,
    });
    return { ok: true, account, linkedNew: true, isNew: false };
  }

  // 3. Brand-new user — require verified email from provider.
  if (!profile.emailVerified) {
    return {
      ok: false,
      status: 409,
      code: 'OAUTH_EMAIL_UNVERIFIED',
      message:
        profile.provider === 'microsoft'
          ? 'Your Microsoft work or school account did not confirm ownership of its email address. Sign in with a personal Microsoft account, or ask your administrator to enable the verified-domain (xms_edov) claim.'
          : `Please verify your email address with ${profile.provider} before signing in.`,
    };
  }

  const accountId = newUlid();
  const dek = generateDek();
  const wrappedDek = wrapDek(ctx.config.masterKey, dek, accountId);
  const account = await ctx.repo.createAccount({
    id: accountId,
    email: normalizedEmail,
    displayName: initialDisplayName(ctx.config, normalizedEmail, profile.displayName),
    emailVerifiedAt: new Date().toISOString(),
    wrappedDek,
  });
  await ctx.repo.linkOAuthIdentity(account.id, {
    id: newUlid(),
    provider: profile.provider,
    providerSubject: profile.subject,
    providerEmail: normalizedEmail,
    emailVerified: true,
  });

  return { ok: true, account, linkedNew: true, isNew: true };
}

export function registerOAuthRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  transport: OAuthTransport = createDefaultOAuthTransport(),
): void {
  // Parse application/x-www-form-urlencoded for Apple's response_mode=form_post callback
  // without adding any third-party dependency.
  if (!app.hasContentTypeParser('application/x-www-form-urlencoded')) {
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_req, body, done) => {
        const out: Record<string, string> = {};
        const params = new URLSearchParams(typeof body === 'string' ? body : String(body));
        for (const [k, v] of params.entries()) {
          out[k] = v;
        }
        done(null, out);
      },
    );
  }

  app.get(
    '/v1/auth/oauth/:provider/start',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const parsedParams = providerParamSchema.safeParse(request.params);
      if (!parsedParams.success) {
        return reply.code(404).send({
          error: { code: 'UNKNOWN_OAUTH_PROVIDER', message: 'Unknown OAuth provider.' },
        });
      }
      const { provider } = parsedParams.data;

      const state = generateOpaqueToken(32);
      const nonce = generateOpaqueToken(24);
      const codeVerifier = generateOpaqueToken(32);
      const codeChallenge = sha256Base64Url(codeVerifier);
      const redirectUri = callbackUrl(ctx.config.publicUrl, provider);

      const authUrl = buildAuthorizeUrl(provider, ctx, {
        state,
        nonce,
        codeChallenge,
        redirectUri,
      });
      if (!authUrl) {
        return reply.code(404).send({
          error: {
            code: 'OAUTH_PROVIDER_DISABLED',
            message: `${provider} sign-in is not configured on this relay.`,
          },
        });
      }

      const query = request.query as Record<string, unknown>;
      const explicitLabel = typeof query['deviceLabel'] === 'string' ? query['deviceLabel'] : null;
      const stored: StoredOAuthState = {
        provider,
        nonce,
        codeVerifier,
        deviceLabel: deriveDeviceLabel(explicitLabel, request.headers['user-agent']),
        platform: detectDevicePlatform(undefined, request.headers['user-agent']),
      };
      await ctx.challenges.setJson(`oauth_state:${state}`, stored, OAUTH_STATE_TTL_SECONDS);

      const secure = isSecureCookie(ctx.config);
      reply.setCookie(OAUTH_STATE_COOKIE_NAME, state, {
        httpOnly: true,
        path: '/v1/auth/oauth',
        sameSite: provider === 'apple' && secure ? 'none' : 'lax',
        secure,
        maxAge: OAUTH_STATE_TTL_SECONDS,
      });

      return reply.redirect(authUrl, 302);
    },
  );

  const handleCallback = async (request: FastifyRequest, reply: FastifyReply) => {
    const parsedParams = providerParamSchema.safeParse(request.params);
    if (!parsedParams.success) {
      return reply.code(404).send({
        error: { code: 'UNKNOWN_OAUTH_PROVIDER', message: 'Unknown OAuth provider.' },
      });
    }
    const { provider } = parsedParams.data;

    const raw =
      request.method === 'POST'
        ? ((request.body ?? {}) as Record<string, unknown>)
        : ((request.query ?? {}) as Record<string, unknown>);

    const state = typeof raw['state'] === 'string' ? raw['state'] : '';
    const code = typeof raw['code'] === 'string' ? raw['code'] : '';
    const oauthError = typeof raw['error'] === 'string' ? raw['error'] : '';
    const userJson = typeof raw['user'] === 'string' ? raw['user'] : undefined;

    const secure = isSecureCookie(ctx.config);
    reply.clearCookie(OAUTH_STATE_COOKIE_NAME, {
      httpOnly: true,
      path: '/v1/auth/oauth',
      sameSite: provider === 'apple' && secure ? 'none' : 'lax',
      secure,
    });

    if (oauthError) {
      return reply.redirect(
        `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}#welcome?oauth=error&reason=cancelled`,
        302,
      );
    }

    const stateCookie = request.cookies[OAUTH_STATE_COOKIE_NAME] ?? '';
    if (
      !state ||
      !stateCookie ||
      !constantTimeEqualHex(
        hmacDigest(ctx.config.tokenHmacKey, state),
        hmacDigest(ctx.config.tokenHmacKey, stateCookie),
      )
    ) {
      return reply.code(400).send({
        error: { code: 'INVALID_OAUTH_STATE', message: 'OAuth state verification failed.' },
      });
    }

    const stored = await ctx.challenges.consumeJson<StoredOAuthState>(`oauth_state:${state}`);
    if (!stored || stored.provider !== provider || !code) {
      return reply.code(400).send({
        error: {
          code: 'EXPIRED_OAUTH_STATE',
          message: 'OAuth sign-in session expired or is invalid.',
        },
      });
    }

    const redirectUri = callbackUrl(ctx.config.publicUrl, provider);
    let profile: VerifiedOAuthProfile;
    try {
      if (provider === 'google') {
        const cfg = ctx.config.oauth.google;
        if (!cfg) throw new Error('Google disabled');
        profile = await transport.exchangeGoogleCode({
          code,
          codeVerifier: stored.codeVerifier,
          redirectUri,
          nonce: stored.nonce,
          clientId: cfg.clientId,
          clientSecret: cfg.clientSecret,
        });
      } else if (provider === 'apple') {
        const cfg = ctx.config.oauth.apple;
        if (!cfg) throw new Error('Apple disabled');
        profile = await transport.exchangeAppleCode({
          code,
          codeVerifier: stored.codeVerifier,
          redirectUri,
          nonce: stored.nonce,
          clientId: cfg.clientId,
          teamId: cfg.teamId,
          keyId: cfg.keyId,
          privateKeyPem: cfg.privateKeyPem,
          ...(userJson ? { userJson } : {}),
        });
      } else if (provider === 'microsoft') {
        const cfg = ctx.config.oauth.microsoft;
        if (!cfg) throw new Error('Microsoft disabled');
        profile = await transport.exchangeMicrosoftCode({
          code,
          codeVerifier: stored.codeVerifier,
          redirectUri,
          nonce: stored.nonce,
          clientId: cfg.clientId,
          clientSecret: cfg.clientSecret,
          tenant: cfg.tenant,
        });
      } else {
        const cfg = ctx.config.oauth.github;
        if (!cfg) throw new Error('GitHub disabled');
        profile = await transport.exchangeGitHubCode({
          code,
          codeVerifier: stored.codeVerifier,
          redirectUri,
          clientId: cfg.clientId,
          clientSecret: cfg.clientSecret,
        });
      }
    } catch {
      return reply.code(502).send({
        error: {
          code: 'OAUTH_EXCHANGE_FAILED',
          message: `Could not complete ${provider} sign-in. Please try again.`,
        },
      });
    }

    const resolved = await resolveAccountForOAuth(ctx, profile);
    if (!resolved.ok) {
      return reply.code(resolved.status).send({
        error: { code: resolved.code, message: resolved.message },
      });
    }

    const ipHash = hashClientIp(ctx.config, request.ip);
    const { device } = await enrollDeviceForLogin(ctx, request, {
      account: resolved.account,
      deviceLabel: stored.deviceLabel,
      platform: stored.platform,
      ipHash,
    });

    await issueSessionForDevice(ctx, reply, {
      accountId: resolved.account.id,
      device,
      // The provider may answer from its own open session without asking anyone, so on an unlocked
      // laptop this shows nothing. Only a new account counts: there is nothing in it to take over.
      signIn: resolved.isNew ? { method: 'oauth', credentialId: null } : null,
    });

    await ctx.repo.appendAuditEvent(resolved.account.id, {
      id: newUlid(),
      deviceId: device.id,
      eventType: 'login.oauth',
      ipHash,
      metadata: {
        provider,
        linkedNew: resolved.linkedNew,
        deviceStatus: device.approvalStatus,
      },
    });

    if (resolved.linkedNew && !resolved.isNew) {
      const name = PROVIDER_NAMES[provider];
      notifyOwner(ctx, request.log, resolved.account, {
        event: 'oauth.linked',
        subject: `${name} sign-in was connected`,
        summary: `Your DayFlow account can now be opened with the ${name} account that has the same email address. If you did not do this, open Account & Devices and revoke any device you do not recognize.`,
      });
    }

    const destination =
      device.approvalStatus === 'approved'
        ? `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}#welcome?oauth=ok`
        : `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}#welcome?oauth=pending`;
    return reply.redirect(destination, 302);
  };

  app.get(
    '/v1/auth/oauth/:provider/callback',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    handleCallback,
  );
  app.post(
    '/v1/auth/oauth/:provider/callback',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    handleCallback,
  );
}
