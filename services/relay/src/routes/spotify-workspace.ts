import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest, isSecureCookie } from '../auth/sessions.js';
import {
  constantTimeEqualHex,
  decryptSecret,
  encryptSecret,
  hmacDigest,
  unwrapDek,
} from '../crypto/envelope.js';
import { generateOpaqueToken } from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';
import {
  createSpotifyClient,
  SpotifyApiError,
  type SpotifyFetch,
  type SpotifyProduct,
} from './spotify-client.js';

const PROVIDER_KEY = 'spotify';
const TOKEN_PURPOSE = 'spotify-token';
const STATE_COOKIE = 'df_sp_state';
const STATE_TTL_SECONDS = 10 * 60;
const CALLBACK_PATH = '/v1/integrations/spotify/callback';
const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';

/**
 * Minimal scopes for a full-featured personal playback, device, playlist, queue & library widget.
 * Never requests playlist-modify or follow/UGC write scopes.
 */
export const SPOTIFY_SCOPES: readonly string[] = [
  'streaming',
  'user-read-private',
  'user-read-email',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'user-read-recently-played',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-library-read',
  'user-library-modify',
];

interface StoredSpotifyTokens {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresAt: number;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly product: SpotifyProduct;
  readonly avatarUrl: string | null;
  readonly scopes: readonly string[];
}

interface StoredSpotifyState {
  readonly accountId: string;
  readonly codeVerifier: string;
  readonly returnTo: 'overview' | 'hub';
}

const SPOTIFY_CONTEXT_URI_RE = /^spotify:(album|artist|playlist|show):[A-Za-z0-9]{10,40}$/;
const SPOTIFY_ITEM_URI_RE = /^spotify:(track|episode):[A-Za-z0-9]{10,40}$/;
const SPOTIFY_ID_RE = /^[A-Za-z0-9]{10,40}$/;
const SPOTIFY_DEVICE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

const startBodySchema = z
  .object({
    returnTo: z.enum(['overview', 'hub']).optional(),
  })
  .optional();

const playBodySchema = z
  .object({
    deviceId: z.string().regex(SPOTIFY_DEVICE_ID_RE).optional(),
    contextUri: z.string().regex(SPOTIFY_CONTEXT_URI_RE).optional(),
    uris: z.array(z.string().regex(SPOTIFY_ITEM_URI_RE)).min(1).max(50).optional(),
    offsetUri: z.string().regex(SPOTIFY_ITEM_URI_RE).optional(),
    positionMs: z.number().int().min(0).max(86_400_000).optional(),
  })
  .optional();

const deviceOnlyBodySchema = z
  .object({
    deviceId: z.string().regex(SPOTIFY_DEVICE_ID_RE).optional(),
  })
  .optional();

const transferBodySchema = z.object({
  deviceId: z.string().regex(SPOTIFY_DEVICE_ID_RE),
  play: z.boolean().optional(),
});

const seekBodySchema = z.object({
  positionMs: z.number().int().min(0).max(86_400_000),
  deviceId: z.string().regex(SPOTIFY_DEVICE_ID_RE).optional(),
});

const volumeBodySchema = z.object({
  volumePercent: z.number().int().min(0).max(100),
  deviceId: z.string().regex(SPOTIFY_DEVICE_ID_RE).optional(),
});

const shuffleBodySchema = z.object({
  state: z.boolean(),
  deviceId: z.string().regex(SPOTIFY_DEVICE_ID_RE).optional(),
});

const repeatBodySchema = z.object({
  state: z.enum(['off', 'context', 'track']),
  deviceId: z.string().regex(SPOTIFY_DEVICE_ID_RE).optional(),
});

const savedBodySchema = z.object({
  trackId: z.string().regex(SPOTIFY_ID_RE),
  saved: z.boolean(),
});

const queueBodySchema = z.object({
  uri: z.string().regex(SPOTIFY_ITEM_URI_RE),
  deviceId: z.string().regex(SPOTIFY_DEVICE_ID_RE).optional(),
});

const redirectUri = (publicUrl: string): string =>
  `${publicUrl.replace(/\/+$/, '')}${CALLBACK_PATH}`;

const pkceChallenge = (verifier: string): string =>
  createHash('sha256').update(verifier).digest('base64url');

const basicAuthHeader = (clientId: string, clientSecret: string): string =>
  `Basic ${Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')}`;

async function loadTokens(
  ctx: AuthContext,
  accountId: string,
): Promise<{ tokens: StoredSpotifyTokens; dek: Buffer } | null> {
  const account = await ctx.repo.getAccount(accountId);
  if (!account) return null;
  const record = await ctx.repo.getOAuthToken(accountId, PROVIDER_KEY);
  if (!record) return null;
  const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, accountId);
  try {
    const plain = decryptSecret(dek, record.ciphertext, accountId, TOKEN_PURPOSE);
    return { tokens: JSON.parse(plain.toString('utf8')) as StoredSpotifyTokens, dek };
  } catch {
    return null;
  }
}

async function saveTokens(
  ctx: AuthContext,
  accountId: string,
  dek: Buffer,
  tokens: StoredSpotifyTokens,
): Promise<void> {
  await ctx.repo.upsertOAuthToken(accountId, {
    provider: PROVIDER_KEY,
    ciphertext: encryptSecret(
      dek,
      Buffer.from(JSON.stringify(tokens), 'utf8'),
      accountId,
      TOKEN_PURPOSE,
    ),
    scopes: [...tokens.scopes],
  });
}

async function freshSession(
  ctx: AuthContext,
  accountId: string,
  fetchFn: SpotifyFetch,
): Promise<{ accessToken: string; tokens: StoredSpotifyTokens } | null> {
  const loaded = await loadTokens(ctx, accountId);
  if (!loaded) return null;
  const { tokens, dek } = loaded;
  const cfg = ctx.config.oauth.spotify;
  if (tokens.expiresAt > Date.now() + 60_000 || !tokens.refreshToken || !cfg) {
    return { accessToken: tokens.accessToken, tokens };
  }
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      Authorization: basicAuthHeader(cfg.clientId, cfg.clientSecret),
    },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: cfg.clientId,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new SpotifyApiError(
      res.status === 400 ? 401 : res.status,
      'Spotify session expired. Please reconnect Spotify.',
      res.status === 400 ? 'RECONNECT_REQUIRED' : null,
    );
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) {
    throw new SpotifyApiError(502, 'Spotify token refresh returned no access token.');
  }
  // Guard against disconnect racing with refresh.
  if (!(await ctx.repo.getOAuthToken(accountId, PROVIDER_KEY))) return null;
  const updated: StoredSpotifyTokens = {
    ...tokens,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? tokens.refreshToken,
    expiresAt: Date.now() + Math.max(60, data.expires_in ?? 3_600) * 1000,
    scopes: data.scope ? data.scope.split(/\s+/).filter(Boolean) : tokens.scopes,
  };
  await saveTokens(ctx, accountId, dek, updated);
  return { accessToken: updated.accessToken, tokens: updated };
}

function sendSpotifyError(
  request: { log: { warn: (obj: unknown, msg: string) => void } },
  reply: FastifyReply,
  err: unknown,
): FastifyReply {
  if (err instanceof SpotifyApiError) {
    request.log.warn(
      { status: err.status, reason: err.reason, message: err.message },
      'Spotify upstream API error',
    );
    if (err.status === 401) {
      return reply.code(401).send({
        error: {
          code: 'SPOTIFY_RECONNECT_REQUIRED',
          message: 'Spotify session expired. Reconnect Spotify to continue.',
        },
      });
    }
    if (err.reason === 'PREMIUM_REQUIRED') {
      return reply.code(403).send({
        error: {
          code: 'SPOTIFY_PREMIUM_REQUIRED',
          message: 'Playback controls require a Spotify Premium account.',
        },
      });
    }
    if (err.reason === 'NO_ACTIVE_DEVICE') {
      return reply.code(404).send({
        error: {
          code: 'SPOTIFY_NO_ACTIVE_DEVICE',
          message: 'No active Spotify device found. Open Spotify on any device first.',
        },
      });
    }
    if (err.status === 429) {
      return reply.code(429).send({
        error: {
          code: 'SPOTIFY_RATE_LIMITED',
          message: 'Spotify rate limit reached. Try again shortly.',
          ...(err.retryAfterSeconds !== null ? { retryAfterSeconds: err.retryAfterSeconds } : {}),
        },
      });
    }
    if (err.status === 403) {
      return reply.code(403).send({
        error: {
          code: 'SPOTIFY_FORBIDDEN',
          message:
            err.message ||
            'Spotify rejected this request (check allowlist or Premium status in Development Mode).',
        },
      });
    }
    return reply.code(502).send({
      error: {
        code: 'SPOTIFY_UPSTREAM_ERROR',
        message: err.message || 'Spotify could not complete this request.',
      },
    });
  }
  request.log.warn({ err }, 'Unexpected Spotify proxy error');
  return reply.code(502).send({
    error: {
      code: 'SPOTIFY_UPSTREAM_ERROR',
      message: 'Could not reach Spotify right now.',
    },
  });
}

function notConnectedReply(reply: FastifyReply): FastifyReply {
  return reply.code(404).send({
    error: {
      code: 'SPOTIFY_NOT_CONNECTED',
      message: 'Connect your Spotify account first.',
    },
  });
}

export function registerSpotifyWorkspaceRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  fetchFn: SpotifyFetch = fetch,
): void {
  const spotify = createSpotifyClient(fetchFn);

  app.get(
    '/v1/integrations/spotify/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const configured = Boolean(ctx.config.oauth.spotify);
      if (!request.headers.authorization?.startsWith('Bearer ')) {
        return reply.code(200).send({
          configured,
          connected: false,
          displayName: null,
          email: null,
          product: null,
          avatarUrl: null,
          canStream: false,
        });
      }
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const loaded = await loadTokens(ctx, principal.accountId);
      return reply.code(200).send({
        configured,
        connected: Boolean(loaded),
        displayName: loaded?.tokens.displayName ?? null,
        email: loaded?.tokens.email ?? null,
        product: loaded?.tokens.product ?? null,
        avatarUrl: loaded?.tokens.avatarUrl ?? null,
        canStream: Boolean(loaded?.tokens.scopes.includes('streaming')),
      });
    },
  );

  app.post(
    '/v1/integrations/spotify/start',
    { config: { rateLimit: { max: 15, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const cfg = ctx.config.oauth.spotify;
      if (!cfg) {
        return reply.code(503).send({
          error: {
            code: 'SPOTIFY_NOT_CONFIGURED',
            message: 'Spotify is not configured on this DayFlow server yet.',
          },
        });
      }
      const parsedBody = startBodySchema.safeParse(request.body);
      const returnTo = parsedBody.success ? (parsedBody.data?.returnTo ?? 'overview') : 'overview';

      const state = generateOpaqueToken(32);
      const codeVerifier = generateOpaqueToken(48);
      await ctx.challenges.setJson(
        `sp_state:${state}`,
        {
          accountId: principal.accountId,
          codeVerifier,
          returnTo,
        } satisfies StoredSpotifyState,
        STATE_TTL_SECONDS,
      );
      reply.setCookie(STATE_COOKIE, state, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecureCookie(ctx.config),
        path: CALLBACK_PATH,
        maxAge: STATE_TTL_SECONDS,
      });

      const params = new URLSearchParams({
        client_id: cfg.clientId,
        response_type: 'code',
        redirect_uri: redirectUri(ctx.config.publicUrl),
        scope: SPOTIFY_SCOPES.join(' '),
        state,
        code_challenge_method: 'S256',
        code_challenge: pkceChallenge(codeVerifier),
        show_dialog: 'true',
      });
      return reply.code(200).send({
        authUrl: `${AUTHORIZE_URL}?${params.toString()}`,
      });
    },
  );

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    CALLBACK_PATH,
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const finish = (status: 'ok' | 'cancelled', target: 'overview' | 'hub' = 'overview') =>
        reply.redirect(
          `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}#${target}?spotify=${status}`,
          302,
        );

      const cfg = ctx.config.oauth.spotify;
      const { code, state } = request.query;
      const cookie = request.cookies[STATE_COOKIE];
      reply.clearCookie(STATE_COOKIE, { path: CALLBACK_PATH });
      if (!cfg || typeof code !== 'string' || typeof state !== 'string' || !cookie) {
        return finish('cancelled');
      }
      const sameBrowser = constantTimeEqualHex(
        hmacDigest(ctx.config.tokenHmacKey, state),
        hmacDigest(ctx.config.tokenHmacKey, cookie),
      );
      if (!sameBrowser) return finish('cancelled');

      const stored = await ctx.challenges.consumeJson<StoredSpotifyState>(`sp_state:${state}`);
      const account = stored ? await ctx.repo.getAccount(stored.accountId) : null;
      if (!stored || !account) return finish('cancelled');

      try {
        const tokenRes = await fetchFn(TOKEN_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            Authorization: basicAuthHeader(cfg.clientId, cfg.clientSecret),
          },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri(ctx.config.publicUrl),
            client_id: cfg.clientId,
            code_verifier: stored.codeVerifier,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!tokenRes.ok) {
          throw new SpotifyApiError(tokenRes.status, 'Spotify token exchange failed.');
        }
        const data = (await tokenRes.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
          scope?: string;
        };
        if (!data.access_token) {
          throw new SpotifyApiError(502, 'Spotify returned no access token.');
        }

        const profile = await spotify.getProfile(data.access_token).catch(() => ({
          id: null,
          displayName: null,
          email: null,
          product: null as SpotifyProduct,
          avatarUrl: null,
        }));

        const scopes = data.scope?.split(/\s+/).filter(Boolean) ?? SPOTIFY_SCOPES;
        await saveTokens(
          ctx,
          account.id,
          unwrapDek(ctx.config.masterKey, account.wrappedDek, account.id),
          {
            accessToken: data.access_token,
            refreshToken: data.refresh_token ?? null,
            expiresAt: Date.now() + Math.max(60, data.expires_in ?? 3_600) * 1000,
            displayName: profile.displayName,
            email: profile.email,
            product: profile.product,
            avatarUrl: profile.avatarUrl,
            scopes,
          },
        );

        await ctx.repo.appendAuditEvent(account.id, {
          id: newUlid(),
          deviceId: null,
          eventType: 'integration.spotify.connected',
          ipHash: null,
          metadata: { scopes: [...scopes], product: profile.product },
        });
        return finish('ok', stored.returnTo);
      } catch (err) {
        request.log.warn(
          { status: err instanceof SpotifyApiError ? err.status : null },
          'Spotify sign-in could not be completed',
        );
        return finish('cancelled', stored.returnTo);
      }
    },
  );

  app.delete(
    '/v1/integrations/spotify/disconnect',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      await ctx.repo.deleteOAuthToken(principal.accountId, PROVIDER_KEY);
      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: principal.deviceId,
        eventType: 'integration.spotify.disconnected',
        ipHash: null,
        metadata: {},
      });
      return reply.code(200).send({ disconnected: true });
    },
  );

  /**
   * Returns a short-lived user access token exclusively for Spotify's browser Web Playback SDK
   * so the user's local DayFlow tab can register itself as a Spotify Connect audio device.
   * Refresh tokens and client secrets never leave the relay.
   */
  app.get(
    '/v1/integrations/spotify/player-token',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        if (session.tokens.product && session.tokens.product !== 'premium') {
          return reply.code(403).send({
            error: {
              code: 'SPOTIFY_PREMIUM_REQUIRED',
              message: 'In-browser Spotify playback requires a Spotify Premium account.',
            },
          });
        }
        if (!session.tokens.scopes.includes('streaming')) {
          return reply.code(403).send({
            error: {
              code: 'SPOTIFY_STREAMING_SCOPE_REQUIRED',
              message: 'Reconnect Spotify once to enable playback in this browser.',
            },
          });
        }
        return reply.code(200).send({
          accessToken: session.accessToken,
          expiresAt: session.tokens.expiresAt,
        });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.get(
    '/v1/integrations/spotify/playback',
    { config: { rateLimit: { max: 90, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        const playback = await spotify.getPlayback(session.accessToken, session.tokens.product);
        return reply.code(200).send(playback);
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.get(
    '/v1/integrations/spotify/devices',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        const devices = await spotify.getDevices(session.accessToken);
        return reply.code(200).send({ devices });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.put(
    '/v1/integrations/spotify/transfer',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = transferBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_BODY', message: 'A valid Spotify deviceId is required.' },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        await spotify.transferPlayback(session.accessToken, parsed.data.deviceId, parsed.data.play);
        return reply.code(200).send({ ok: true });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.put(
    '/v1/integrations/spotify/play',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = playBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_BODY', message: 'Invalid Spotify play parameters.' },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        const body = parsed.data;
        await spotify.play(session.accessToken, {
          ...(body?.deviceId ? { deviceId: body.deviceId } : {}),
          ...(body?.contextUri ? { contextUri: body.contextUri } : {}),
          ...(body?.uris ? { uris: body.uris } : {}),
          ...(body?.offsetUri ? { offsetUri: body.offsetUri } : {}),
          ...(typeof body?.positionMs === 'number' ? { positionMs: body.positionMs } : {}),
        });
        return reply.code(200).send({ ok: true });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.put(
    '/v1/integrations/spotify/pause',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = deviceOnlyBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_BODY', message: 'Invalid deviceId.' },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        await spotify.pause(session.accessToken, parsed.data?.deviceId);
        return reply.code(200).send({ ok: true });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.post(
    '/v1/integrations/spotify/next',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = deviceOnlyBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_BODY', message: 'Invalid deviceId.' },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        await spotify.next(session.accessToken, parsed.data?.deviceId);
        return reply.code(200).send({ ok: true });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.post(
    '/v1/integrations/spotify/previous',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = deviceOnlyBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_BODY', message: 'Invalid deviceId.' },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        await spotify.previous(session.accessToken, parsed.data?.deviceId);
        return reply.code(200).send({ ok: true });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.put(
    '/v1/integrations/spotify/seek',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = seekBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_BODY', message: 'positionMs must be a non-negative integer.' },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        await spotify.seek(session.accessToken, parsed.data.positionMs, parsed.data.deviceId);
        return reply.code(200).send({ ok: true });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.put(
    '/v1/integrations/spotify/volume',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = volumeBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_BODY', message: 'volumePercent must be between 0 and 100.' },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        await spotify.setVolume(
          session.accessToken,
          parsed.data.volumePercent,
          parsed.data.deviceId,
        );
        return reply.code(200).send({ ok: true });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.put(
    '/v1/integrations/spotify/shuffle',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = shuffleBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_BODY', message: 'state must be a boolean.' },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        await spotify.setShuffle(session.accessToken, parsed.data.state, parsed.data.deviceId);
        return reply.code(200).send({ ok: true });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.put(
    '/v1/integrations/spotify/repeat',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = repeatBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_BODY', message: 'state must be off, context, or track.' },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        await spotify.setRepeat(session.accessToken, parsed.data.state, parsed.data.deviceId);
        return reply.code(200).send({ ok: true });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.put(
    '/v1/integrations/spotify/saved',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = savedBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_BODY', message: 'trackId and saved boolean are required.' },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        await spotify.setTrackSaved(session.accessToken, parsed.data.trackId, parsed.data.saved);
        return reply.code(200).send({ ok: true, saved: parsed.data.saved });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.get(
    '/v1/integrations/spotify/playlists',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        const playlists = await spotify.getPlaylists(session.accessToken, 24);
        return reply.code(200).send({ playlists });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.get(
    '/v1/integrations/spotify/queue',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        const queue = await spotify.getQueue(session.accessToken);
        return reply.code(200).send(queue);
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.post(
    '/v1/integrations/spotify/queue',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const parsed = queueBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_BODY',
            message: 'A valid Spotify track or episode URI is required.',
          },
        });
      }
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        await spotify.addToQueue(session.accessToken, parsed.data.uri, parsed.data.deviceId);
        return reply.code(200).send({ ok: true });
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );

  app.get<{ Querystring: { q?: string; limit?: string } }>(
    '/v1/integrations/spotify/search',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const q = typeof request.query.q === 'string' ? request.query.q.trim() : '';
      if (q.length < 1 || q.length > 120) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_QUERY',
            message: 'Enter between 1 and 120 characters to search.',
          },
        });
      }
      const rawLimit = request.query.limit ? Number.parseInt(request.query.limit, 10) : 8;
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(10, rawLimit)) : 8;
      try {
        const session = await freshSession(ctx, principal.accountId, fetchFn);
        if (!session) return notConnectedReply(reply);
        const result = await spotify.search(session.accessToken, q, limit);
        return reply.code(200).send(result);
      } catch (err) {
        return sendSpotifyError(request, reply, err);
      }
    },
  );
}
