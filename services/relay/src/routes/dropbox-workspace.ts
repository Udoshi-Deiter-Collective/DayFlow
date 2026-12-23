import type { FastifyInstance } from 'fastify';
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
  createDropboxRecentReader,
  DropboxError,
  type DropboxFetch,
  dropboxFileUrl,
} from './dropbox-recent.js';

const PROVIDER_KEY = 'dropbox';
const TOKEN_PURPOSE = 'dropbox-token';
const STATE_COOKIE = 'df_dbx_state';
const STATE_TTL_SECONDS = 10 * 60;
const CALLBACK_PATH = '/v1/integrations/dropbox/callback';
const TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token';
/** Names and dates only: neither scope can read what is inside a file, or change one. */
export const DROPBOX_SCOPES: readonly string[] = ['account_info.read', 'files.metadata.read'];

interface StoredDropboxTokens {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresAt: number;
  readonly email: string | null;
  readonly scopes: readonly string[];
}

interface StoredDropboxState {
  readonly accountId: string;
}

const redirectUri = (publicUrl: string): string =>
  `${publicUrl.replace(/\/+$/, '')}${CALLBACK_PATH}`;

async function loadTokens(
  ctx: AuthContext,
  accountId: string,
): Promise<{ tokens: StoredDropboxTokens; dek: Buffer } | null> {
  const account = await ctx.repo.getAccount(accountId);
  if (!account) return null;
  const record = await ctx.repo.getOAuthToken(accountId, PROVIDER_KEY);
  if (!record) return null;
  const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, accountId);
  try {
    const plain = decryptSecret(dek, record.ciphertext, accountId, TOKEN_PURPOSE);
    return { tokens: JSON.parse(plain.toString('utf8')) as StoredDropboxTokens, dek };
  } catch {
    return null;
  }
}

async function saveTokens(
  ctx: AuthContext,
  accountId: string,
  dek: Buffer,
  tokens: StoredDropboxTokens,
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

/** Returns null when not connected; throws when Dropbox will not renew the sign-in. */
async function freshAccessToken(
  ctx: AuthContext,
  accountId: string,
  fetchFn: DropboxFetch,
): Promise<string | null> {
  const loaded = await loadTokens(ctx, accountId);
  if (!loaded) return null;
  const { tokens, dek } = loaded;
  const cfg = ctx.config.oauth.dropbox;
  if (tokens.expiresAt > Date.now() + 60_000 || !tokens.refreshToken || !cfg) {
    return tokens.accessToken;
  }
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  // Dropbox answers 400 when the sign-in was withdrawn; anything else may be a passing fault.
  if (!res.ok) throw new DropboxError(res.status === 400 ? 401 : res.status);
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new DropboxError(502);
  // The user may have disconnected while Dropbox was answering; do not bring the sign-in back.
  if (!(await ctx.repo.getOAuthToken(accountId, PROVIDER_KEY))) return null;
  await saveTokens(ctx, accountId, dek, {
    ...tokens,
    accessToken: data.access_token,
    expiresAt: Date.now() + Math.max(60, data.expires_in ?? 14_400) * 1000,
  });
  return data.access_token;
}

export function registerDropboxWorkspaceRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  fetchFn: DropboxFetch = fetch,
): void {
  const recent = createDropboxRecentReader(fetchFn);

  app.get(
    '/v1/integrations/dropbox/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const configured = Boolean(ctx.config.oauth.dropbox);
      if (!request.headers.authorization?.startsWith('Bearer ')) {
        return reply.code(200).send({ configured, connected: false, email: null });
      }
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const loaded = await loadTokens(ctx, principal.accountId);
      return reply.code(200).send({
        configured,
        connected: Boolean(loaded),
        email: loaded?.tokens.email ?? null,
      });
    },
  );

  app.post(
    '/v1/integrations/dropbox/start',
    { config: { rateLimit: { max: 15, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const cfg = ctx.config.oauth.dropbox;
      if (!cfg) {
        return reply.code(503).send({
          error: {
            code: 'DROPBOX_NOT_CONFIGURED',
            message: 'Dropbox is not set up on this DayFlow server yet.',
          },
        });
      }
      const state = generateOpaqueToken(32);
      await ctx.challenges.setJson(
        `dbx_state:${state}`,
        { accountId: principal.accountId } satisfies StoredDropboxState,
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
        redirect_uri: redirectUri(ctx.config.publicUrl),
        response_type: 'code',
        token_access_type: 'offline',
        scope: DROPBOX_SCOPES.join(' '),
        state,
      });
      return reply.code(200).send({
        authUrl: `https://www.dropbox.com/oauth2/authorize?${params.toString()}`,
      });
    },
  );

  app.get<{ Querystring: { code?: string; state?: string } }>(
    CALLBACK_PATH,
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const finish = (status: 'ok' | 'cancelled') =>
        reply.redirect(
          `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}#hub?dropbox=${status}`,
          302,
        );
      const cfg = ctx.config.oauth.dropbox;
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
      const stored = await ctx.challenges.consumeJson<StoredDropboxState>(`dbx_state:${state}`);
      const account = stored ? await ctx.repo.getAccount(stored.accountId) : null;
      if (!account) return finish('cancelled');

      try {
        const tokenRes = await fetchFn(TOKEN_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri(ctx.config.publicUrl),
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!tokenRes.ok) throw new DropboxError(tokenRes.status);
        const data = (await tokenRes.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
          scope?: string;
        };
        if (!data.access_token) throw new DropboxError(502);

        // The address is only a label in the connections list, so failing to read it is harmless.
        const email = await fetchFn('https://api.dropboxapi.com/2/users/get_current_account', {
          method: 'POST',
          headers: { Authorization: `Bearer ${data.access_token}` },
          signal: AbortSignal.timeout(8_000),
        })
          .then(async (res) => (res.ok ? ((await res.json()) as { email?: unknown }).email : null))
          .catch(() => null);

        const scopes = data.scope?.split(/\s+/).filter(Boolean) ?? DROPBOX_SCOPES;
        recent.forget(account.id); // It may be a different Dropbox account this time.
        await saveTokens(
          ctx,
          account.id,
          unwrapDek(ctx.config.masterKey, account.wrappedDek, account.id),
          {
            accessToken: data.access_token,
            refreshToken: data.refresh_token ?? null,
            expiresAt: Date.now() + Math.max(60, data.expires_in ?? 14_400) * 1000,
            email: typeof email === 'string' ? email : null,
            scopes,
          },
        );
        await ctx.repo.appendAuditEvent(account.id, {
          id: newUlid(),
          deviceId: null,
          eventType: 'integration.dropbox.connected',
          ipHash: null,
          metadata: { scopes: [...scopes] },
        });
        return finish('ok');
      } catch (err) {
        request.log.warn(
          { status: err instanceof DropboxError ? err.status : null },
          'Dropbox sign-in could not be completed',
        );
        return finish('cancelled');
      }
    },
  );

  app.delete(
    '/v1/integrations/dropbox/disconnect',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      // An expired token cannot withdraw access, so renew it first where possible.
      const token = await freshAccessToken(ctx, principal.accountId, fetchFn).catch(() => null);
      await ctx.repo.deleteOAuthToken(principal.accountId, PROVIDER_KEY);
      recent.forget(principal.accountId);
      if (token) {
        void fetchFn('https://api.dropboxapi.com/2/auth/token/revoke', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(5_000),
        }).catch(() => {});
      }
      return reply.code(200).send({ disconnected: true });
    },
  );

  app.get(
    '/v1/integrations/dropbox/recent',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      try {
        const token = await freshAccessToken(ctx, principal.accountId, fetchFn);
        if (!token) {
          return reply.code(404).send({
            error: { code: 'DROPBOX_NOT_CONNECTED', message: 'Dropbox is not connected.' },
          });
        }
        const { files, complete } = await recent.read(principal.accountId, token);
        return reply.code(200).send({
          complete,
          files: files.map((file) => ({
            id: file.id,
            name: file.name,
            mimeType: 'application/octet-stream', // Dropbox does not report a type.
            modifiedTime: file.modifiedTime,
            url: dropboxFileUrl(file.path),
            owner: '',
            source: 'dropbox',
          })),
        });
      } catch (err) {
        // Not a 401: the web app reads that as its own session having ended.
        const signInEnded = err instanceof DropboxError && err.status === 401;
        return reply.code(502).send({
          error: signInEnded
            ? { code: 'DROPBOX_AUTH_EXPIRED', message: 'Please reconnect Dropbox.' }
            : { code: 'DROPBOX_ERROR', message: 'Could not read recent Dropbox files.' },
        });
      }
    },
  );
}
