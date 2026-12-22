import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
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

export type MicrosoftWorkspaceFetch = typeof fetch;

const MS_PROVIDER_KEY = 'microsoft_365';
const TOKEN_PURPOSE = 'microsoft-365-token';
const STATE_COOKIE = 'df_ms365_state';
const STATE_TTL_SECONDS = 10 * 60;

export const MS_MAIL_SCOPE = 'Mail.Read';
export const MS_CALENDAR_SCOPE = 'Calendars.ReadWrite';
export const MS_FILES_SCOPE = 'Files.Read';
export const MS_TEAMS_CHAT_SCOPE = 'Chat.Read';

interface StoredMicrosoftTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  email: string | null;
  scopes: string[];
}

interface StoredConnectState {
  accountId: string;
  codeVerifier: string;
  scopes: string[];
}

const createEventSchema = z.object({
  summary: z.string().trim().min(1).max(200),
  start: z.string().trim().min(10).max(40),
  end: z.string().trim().min(10).max(40),
  location: z.string().trim().max(200).optional(),
  isOnlineMeeting: z.boolean().optional(),
});

function sha256Base64Url(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}

function callbackUri(publicUrl: string): string {
  return `${publicUrl.replace(/\/+$/, '')}/v1/integrations/microsoft/callback`;
}

function extractMeetingUrl(...texts: Array<string | undefined>): string {
  for (const raw of texts) {
    if (!raw) continue;
    const match = raw.match(
      /https:\/\/(?:teams\.microsoft\.com\/l\/meetup-join\/[^\s<>"']+|meet\.google\.com\/[a-z0-9-]+|(?:[a-z0-9-]+\.)?zoom\.us\/[jw]\/[^\s<>"']+|webex\.com\/[^\s<>"']+)/i,
    );
    if (match?.[0]) return match[0];
  }
  return '';
}

function hasScope(scopes: readonly string[], target: string): boolean {
  const lower = target.toLowerCase();
  return scopes.some((s) => s.toLowerCase() === lower || s.toLowerCase().endsWith(`/${lower}`));
}

async function loadTokens(
  ctx: AuthContext,
  accountId: string,
): Promise<{ tokens: StoredMicrosoftTokens; dek: Buffer } | null> {
  const account = await ctx.repo.getAccount(accountId);
  if (!account) return null;
  const record = await ctx.repo.getOAuthToken(accountId, MS_PROVIDER_KEY);
  if (!record) return null;
  const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, accountId);
  try {
    const plain = decryptSecret(dek, record.ciphertext, accountId, TOKEN_PURPOSE);
    const tokens = JSON.parse(plain.toString('utf8')) as StoredMicrosoftTokens;
    return { tokens, dek };
  } catch {
    return null;
  }
}

async function saveTokens(
  ctx: AuthContext,
  accountId: string,
  dek: Buffer,
  tokens: StoredMicrosoftTokens,
): Promise<void> {
  const ciphertext = encryptSecret(
    dek,
    Buffer.from(JSON.stringify(tokens), 'utf8'),
    accountId,
    TOKEN_PURPOSE,
  );
  await ctx.repo.upsertOAuthToken(accountId, {
    provider: MS_PROVIDER_KEY,
    ciphertext,
    scopes: tokens.scopes,
  });
}

async function ensureFreshAccessToken(
  ctx: AuthContext,
  accountId: string,
  fetchFn: MicrosoftWorkspaceFetch,
): Promise<StoredMicrosoftTokens | null> {
  const loaded = await loadTokens(ctx, accountId);
  if (!loaded) return null;
  const { tokens, dek } = loaded;
  if (tokens.expiresAt > Date.now() + 60_000) {
    return tokens;
  }
  const msCfg = ctx.config.oauth.microsoft;
  if (!tokens.refreshToken || !msCfg) {
    return tokens;
  }
  const tenant = encodeURIComponent(msCfg.tenant || 'common');
  const res = await fetchFn(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: msCfg.clientId,
      client_secret: msCfg.clientSecret,
      scope: tokens.scopes.join(' '),
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Microsoft token refresh failed (${res.status})`);
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) {
    throw new Error('Microsoft refresh response missing access_token');
  }
  const updated: StoredMicrosoftTokens = {
    ...tokens,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? tokens.refreshToken,
    expiresAt: Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000,
    scopes: data.scope ? data.scope.split(/\s+/).filter(Boolean) : tokens.scopes,
  };
  await saveTokens(ctx, accountId, dek, updated);
  return updated;
}

export function registerMicrosoftWorkspaceRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  fetchFn: MicrosoftWorkspaceFetch = fetch,
): void {
  // Reports Microsoft 365 configuration & connection status for this account.
  app.get(
    '/v1/integrations/microsoft/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const configured = Boolean(ctx.config.oauth.microsoft);
      const authHeader = request.headers.authorization;
      if (!authHeader?.startsWith('Bearer ')) {
        return reply.code(200).send({
          configured,
          connected: false,
          email: null,
          mail: false,
          calendar: false,
          drive: false,
          teams: false,
        });
      }
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const loaded = await loadTokens(ctx, principal.accountId);
      if (!loaded) {
        return reply.code(200).send({
          configured,
          connected: false,
          email: null,
          mail: false,
          calendar: false,
          drive: false,
          teams: false,
        });
      }
      return reply.code(200).send({
        configured,
        connected: true,
        email: loaded.tokens.email,
        mail: hasScope(loaded.tokens.scopes, MS_MAIL_SCOPE),
        calendar: hasScope(loaded.tokens.scopes, MS_CALENDAR_SCOPE),
        drive: hasScope(loaded.tokens.scopes, MS_FILES_SCOPE),
        teams: hasScope(loaded.tokens.scopes, MS_TEAMS_CHAT_SCOPE),
      });
    },
  );

  // Starts Microsoft 365 Graph PKCE OAuth flow.
  app.post(
    '/v1/integrations/microsoft/start',
    { config: { rateLimit: { max: 15, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const msCfg = ctx.config.oauth.microsoft;
      if (!msCfg) {
        return reply.code(503).send({
          error: {
            code: 'MICROSOFT_OAUTH_NOT_CONFIGURED',
            message:
              'Microsoft 365 OAuth is not configured on this relay. Set MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET in .env.',
          },
        });
      }

      const body = (request.body ?? {}) as {
        mail?: unknown;
        calendar?: unknown;
        drive?: unknown;
        teams?: unknown;
      };
      const scopes = ['openid', 'email', 'offline_access', 'User.Read'];
      if (body.mail !== false) scopes.push(MS_MAIL_SCOPE);
      if (body.calendar !== false) scopes.push(MS_CALENDAR_SCOPE);
      if (body.drive === true) scopes.push(MS_FILES_SCOPE);
      if (body.teams === true) scopes.push(MS_TEAMS_CHAT_SCOPE);

      const state = generateOpaqueToken(32);
      const codeVerifier = generateOpaqueToken(32);
      const codeChallenge = sha256Base64Url(codeVerifier);

      const stored: StoredConnectState = {
        accountId: principal.accountId,
        codeVerifier,
        scopes,
      };
      await ctx.challenges.setJson(`ms365_state:${state}`, stored, STATE_TTL_SECONDS);

      const secure = isSecureCookie(ctx.config);
      reply.setCookie(STATE_COOKIE, state, {
        httpOnly: true,
        path: '/v1/integrations/microsoft',
        sameSite: 'lax',
        secure,
        maxAge: STATE_TTL_SECONDS,
      });

      const tenant = encodeURIComponent(msCfg.tenant || 'common');
      const qs = new URLSearchParams({
        client_id: msCfg.clientId,
        redirect_uri: callbackUri(ctx.config.publicUrl),
        response_type: 'code',
        response_mode: 'query',
        scope: scopes.join(' '),
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });

      return reply.code(200).send({
        authUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize?${qs.toString()}`,
      });
    },
  );

  // OAuth callback: exchanges code, encrypts tokens in account_oauth_tokens, redirects to Hub.
  app.get(
    '/v1/integrations/microsoft/callback',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const msCfg = ctx.config.oauth.microsoft;
      const query = (request.query ?? {}) as Record<string, unknown>;
      const state = typeof query['state'] === 'string' ? query['state'] : '';
      const code = typeof query['code'] === 'string' ? query['code'] : '';
      const oauthError = typeof query['error'] === 'string' ? query['error'] : '';

      const secure = isSecureCookie(ctx.config);
      reply.clearCookie(STATE_COOKIE, {
        httpOnly: true,
        path: '/v1/integrations/microsoft',
        sameSite: 'lax',
        secure,
      });

      if (oauthError) {
        return reply.redirect(
          `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}#hub?microsoft=cancelled`,
          302,
        );
      }

      const stateCookie = request.cookies[STATE_COOKIE] ?? '';
      if (
        !msCfg ||
        !state ||
        !stateCookie ||
        !constantTimeEqualHex(
          hmacDigest(ctx.config.tokenHmacKey, state),
          hmacDigest(ctx.config.tokenHmacKey, stateCookie),
        )
      ) {
        return reply.code(400).send({
          error: { code: 'INVALID_OAUTH_STATE', message: 'Microsoft 365 OAuth state mismatch.' },
        });
      }

      const stored = await ctx.challenges.consumeJson<StoredConnectState>(`ms365_state:${state}`);
      if (!stored || !code) {
        return reply.code(400).send({
          error: {
            code: 'EXPIRED_OAUTH_STATE',
            message: 'Microsoft 365 OAuth session expired.',
          },
        });
      }

      const tenant = encodeURIComponent(msCfg.tenant || 'common');
      const tokenRes = await fetchFn(
        `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: callbackUri(ctx.config.publicUrl),
            client_id: msCfg.clientId,
            client_secret: msCfg.clientSecret,
            code_verifier: stored.codeVerifier,
          }),
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!tokenRes.ok) {
        const errBody = (await tokenRes.json().catch(() => ({}))) as {
          error?: string;
          error_description?: string;
          error_codes?: number[];
        };
        const msCode = errBody.error ?? `http_${tokenRes.status}`;
        const msFirstCode = Array.isArray(errBody.error_codes) ? errBody.error_codes[0] : undefined;
        request.log.warn(
          {
            msError: msCode,
            msErrorCode: msFirstCode,
            msDesc: errBody.error_description?.slice(0, 240),
          },
          'Microsoft OAuth token exchange failed',
        );
        const hint =
          msCode === 'invalid_client' || msFirstCode === 7000215
            ? 'Microsoft rejected the Client Secret — in Admin → Hub & OAuth, make sure you pasted the Secret Value (not the Secret ID).'
            : msFirstCode === 9002325 || msFirstCode === 7000218
              ? 'Microsoft rejected the app platform — make sure the redirect URI is registered under Web (not Single-page application) in Entra ID.'
              : `Could not exchange Microsoft authorization code (${msCode}${msFirstCode ? ` / AADSTS${msFirstCode}` : ''}).`;
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_TOKEN_EXCHANGE_FAILED',
            message: hint,
          },
        });
      }
      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
      };
      if (!tokenData.access_token) {
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_TOKEN_MISSING',
            message: 'Microsoft did not return an access token.',
          },
        });
      }

      let email: string | null = null;
      try {
        const meRes = await fetchFn(
          'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName',
          {
            headers: { Authorization: `Bearer ${tokenData.access_token}` },
            signal: AbortSignal.timeout(10_000),
          },
        );
        if (meRes.ok) {
          const me = (await meRes.json()) as { mail?: string; userPrincipalName?: string };
          email = me.mail || me.userPrincipalName || null;
        }
      } catch {
        // Optional display email
      }

      const account = await ctx.repo.getAccount(stored.accountId);
      if (!account) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }
      const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, account.id);
      const grantedScopes = tokenData.scope
        ? tokenData.scope.split(/\s+/).filter(Boolean)
        : stored.scopes;

      const existing = await loadTokens(ctx, account.id);
      await saveTokens(ctx, account.id, dek, {
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token ?? existing?.tokens.refreshToken ?? null,
        expiresAt: Date.now() + Math.max(60, tokenData.expires_in ?? 3600) * 1000,
        email: email ?? existing?.tokens.email ?? null,
        scopes: grantedScopes,
      });

      await ctx.repo.appendAuditEvent(account.id, {
        id: newUlid(),
        deviceId: null,
        eventType: 'integration.microsoft.connected',
        ipHash: null,
        metadata: { scopes: grantedScopes },
      });

      return reply.redirect(
        `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}#hub?microsoft=ok`,
        302,
      );
    },
  );

  // Disconnect Microsoft 365 & delete encrypted token.
  app.delete(
    '/v1/integrations/microsoft/disconnect',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      await ctx.repo.deleteOAuthToken(principal.accountId, MS_PROVIDER_KEY);
      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: null,
        eventType: 'integration.microsoft.disconnected',
        ipHash: null,
        metadata: {},
      });
      return reply.code(200).send({ disconnected: true });
    },
  );

  // Unread Outlook Mail summary (headers + bodyPreview only — never persisted).
  app.get(
    '/v1/integrations/microsoft/mail/summary',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      let tokens: StoredMicrosoftTokens | null;
      try {
        tokens = await ensureFreshAccessToken(ctx, principal.accountId, fetchFn);
      } catch {
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_AUTH_EXPIRED',
            message: 'Please reconnect your Microsoft 365 account.',
          },
        });
      }
      if (!tokens || !hasScope(tokens.scopes, MS_MAIL_SCOPE)) {
        return reply.code(404).send({
          error: { code: 'OUTLOOK_MAIL_NOT_CONNECTED', message: 'Outlook Mail is not connected.' },
        });
      }

      const qs = new URLSearchParams({
        $filter: 'isRead eq false',
        $top: '8',
        $orderby: 'receivedDateTime desc',
        $select: 'id,subject,from,receivedDateTime,bodyPreview,webLink',
      });
      const res = await fetchFn(
        `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?${qs.toString()}`,
        {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!res.ok) {
        return reply.code(502).send({
          error: { code: 'MICROSOFT_MAIL_ERROR', message: 'Could not read Outlook Mail.' },
        });
      }
      const data = (await res.json()) as {
        value?: Array<{
          id?: string;
          subject?: string;
          receivedDateTime?: string;
          bodyPreview?: string;
          webLink?: string;
          from?: { emailAddress?: { name?: string; address?: string } };
        }>;
      };
      const messages = (data.value ?? []).map((m) => {
        const sender = m.from?.emailAddress;
        const fromLabel = sender?.name
          ? `${sender.name}${sender.address ? ` <${sender.address}>` : ''}`
          : (sender?.address ?? 'Unknown sender');
        return {
          id: m.id ?? newUlid(),
          from: fromLabel.slice(0, 140),
          subject: (m.subject ?? '(No subject)').slice(0, 200),
          date: (m.receivedDateTime ?? '').slice(0, 64),
          snippet: (m.bodyPreview ?? '').slice(0, 200),
          url: m.webLink ?? 'https://outlook.office.com/mail/',
        };
      });
      return reply.code(200).send({
        unreadEstimate: messages.length,
        messages,
      });
    },
  );

  // Upcoming Outlook Calendar events with Teams/Zoom/Meet join links.
  app.get(
    '/v1/integrations/microsoft/calendar/events',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      let tokens: StoredMicrosoftTokens | null;
      try {
        tokens = await ensureFreshAccessToken(ctx, principal.accountId, fetchFn);
      } catch {
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_AUTH_EXPIRED',
            message: 'Please reconnect your Microsoft 365 account.',
          },
        });
      }
      if (!tokens || !hasScope(tokens.scopes, MS_CALENDAR_SCOPE)) {
        return reply.code(404).send({
          error: {
            code: 'OUTLOOK_CALENDAR_NOT_CONNECTED',
            message: 'Outlook Calendar is not connected.',
          },
        });
      }

      const q = (request.query ?? {}) as Record<string, unknown>;
      const days = Math.min(30, Math.max(1, Number(q['days'] ?? 14) || 14));
      const now = new Date();
      const startDateTime = now.toISOString();
      const endDateTime = new Date(now.getTime() + days * 86_400_000).toISOString();

      const qs = new URLSearchParams({
        startDateTime,
        endDateTime,
        $orderby: 'start/dateTime',
        $top: '25',
        $select: 'id,subject,start,end,isAllDay,location,webLink,onlineMeeting,bodyPreview',
      });
      const res = await fetchFn(
        `https://graph.microsoft.com/v1.0/me/calendarView?${qs.toString()}`,
        {
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            Prefer: 'outlook.timezone="UTC"',
          },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!res.ok) {
        return reply.code(502).send({
          error: { code: 'MICROSOFT_CALENDAR_ERROR', message: 'Could not read Outlook Calendar.' },
        });
      }
      const data = (await res.json()) as {
        value?: Array<{
          id?: string;
          subject?: string;
          isAllDay?: boolean;
          webLink?: string;
          bodyPreview?: string;
          location?: { displayName?: string };
          onlineMeeting?: { joinUrl?: string };
          start?: { dateTime?: string };
          end?: { dateTime?: string };
        }>;
      };
      const events = (data.value ?? []).map((ev) => {
        const startRaw = ev.start?.dateTime ?? '';
        const endRaw = ev.end?.dateTime ?? '';
        const startIso = startRaw && !startRaw.endsWith('Z') ? `${startRaw}Z` : startRaw;
        const endIso = endRaw && !endRaw.endsWith('Z') ? `${endRaw}Z` : endRaw;
        const loc = ev.location?.displayName ?? '';
        const meetingUrl = ev.onlineMeeting?.joinUrl || extractMeetingUrl(loc, ev.bodyPreview);
        return {
          id: ev.id ?? newUlid(),
          title: (ev.subject ?? 'Untitled event').slice(0, 180),
          start: startIso,
          end: endIso,
          allDay: Boolean(ev.isAllDay),
          location: loc.slice(0, 160),
          url: ev.webLink ?? 'https://outlook.office.com/calendar/',
          meetingUrl,
          source: 'microsoft',
        };
      });
      return reply.code(200).send({ events });
    },
  );

  // Create an Outlook Calendar event.
  app.post(
    '/v1/integrations/microsoft/calendar/events',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = createEventSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_EVENT',
            message: parsed.error.issues[0]?.message ?? 'Invalid calendar event.',
          },
        });
      }

      let tokens: StoredMicrosoftTokens | null;
      try {
        tokens = await ensureFreshAccessToken(ctx, principal.accountId, fetchFn);
      } catch {
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_AUTH_EXPIRED',
            message: 'Please reconnect your Microsoft 365 account.',
          },
        });
      }
      if (!tokens || !hasScope(tokens.scopes, MS_CALENDAR_SCOPE)) {
        return reply.code(404).send({
          error: {
            code: 'OUTLOOK_CALENDAR_NOT_CONNECTED',
            message: 'Outlook Calendar is not connected.',
          },
        });
      }

      const ev = parsed.data;
      const body = {
        subject: ev.summary,
        start: { dateTime: ev.start, timeZone: 'UTC' },
        end: { dateTime: ev.end, timeZone: 'UTC' },
        ...(ev.location ? { location: { displayName: ev.location } } : {}),
        ...(ev.isOnlineMeeting ? { isOnlineMeeting: true } : {}),
      };
      const res = await fetchFn('https://graph.microsoft.com/v1.0/me/events', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_CALENDAR_ERROR',
            message: 'Could not create Outlook Calendar event.',
          },
        });
      }
      const created = (await res.json()) as {
        id?: string;
        subject?: string;
        webLink?: string;
        onlineMeeting?: { joinUrl?: string };
      };
      return reply.code(201).send({
        event: {
          id: created.id ?? newUlid(),
          title: created.subject ?? ev.summary,
          start: ev.start,
          end: ev.end,
          url: created.webLink ?? 'https://outlook.office.com/calendar/',
          meetingUrl: created.onlineMeeting?.joinUrl ?? '',
          source: 'microsoft',
        },
      });
    },
  );

  // Recent OneDrive / SharePoint Office documents (metadata only).
  app.get(
    '/v1/integrations/microsoft/drive/recent',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      let tokens: StoredMicrosoftTokens | null;
      try {
        tokens = await ensureFreshAccessToken(ctx, principal.accountId, fetchFn);
      } catch {
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_AUTH_EXPIRED',
            message: 'Please reconnect your Microsoft 365 account.',
          },
        });
      }
      if (!tokens || !hasScope(tokens.scopes, MS_FILES_SCOPE)) {
        return reply.code(404).send({
          error: { code: 'ONEDRIVE_NOT_CONNECTED', message: 'OneDrive access is not connected.' },
        });
      }

      const res = await fetchFn('https://graph.microsoft.com/v1.0/me/drive/recent?$top=10', {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        return reply.code(502).send({
          error: { code: 'ONEDRIVE_ERROR', message: 'Could not read recent OneDrive files.' },
        });
      }
      const data = (await res.json()) as {
        value?: Array<{
          id?: string;
          name?: string;
          lastModifiedDateTime?: string;
          webUrl?: string;
          file?: { mimeType?: string };
          lastModifiedBy?: { user?: { displayName?: string } };
        }>;
      };
      const files = (data.value ?? []).map((f) => ({
        id: f.id ?? newUlid(),
        name: (f.name ?? 'Untitled document').slice(0, 180),
        mimeType: f.file?.mimeType ?? 'application/octet-stream',
        modifiedTime: f.lastModifiedDateTime ?? '',
        url: f.webUrl ?? 'https://onedrive.live.com/',
        owner: f.lastModifiedBy?.user?.displayName?.slice(0, 80) ?? '',
        source: 'onedrive',
      }));
      return reply.code(200).send({ files });
    },
  );

  // Optional Microsoft Teams recent chats triage (gracefully degrades if org restricts Chat.Read).
  app.get(
    '/v1/integrations/microsoft/teams/summary',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      let tokens: StoredMicrosoftTokens | null;
      try {
        tokens = await ensureFreshAccessToken(ctx, principal.accountId, fetchFn);
      } catch {
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_AUTH_EXPIRED',
            message: 'Please reconnect your Microsoft 365 account.',
          },
        });
      }
      if (!tokens || !hasScope(tokens.scopes, MS_TEAMS_CHAT_SCOPE)) {
        return reply.code(200).send({ available: false, chats: [] });
      }

      const res = await fetchFn(
        'https://graph.microsoft.com/v1.0/me/chats?$top=8&$expand=lastMessagePreview',
        {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!res.ok) {
        // Enterprise tenants may restrict Chat.Read on personal/unapproved apps; degrade gracefully.
        return reply.code(200).send({ available: false, chats: [] });
      }
      const data = (await res.json()) as {
        value?: Array<{
          id?: string;
          topic?: string | null;
          chatType?: string;
          webUrl?: string;
          lastMessagePreview?: {
            createdDateTime?: string;
            body?: { content?: string };
            from?: { user?: { displayName?: string } };
          };
        }>;
      };
      const chats = (data.value ?? []).map((c) => {
        const rawPreview = c.lastMessagePreview?.body?.content ?? '';
        const cleanPreview = rawPreview
          .replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        return {
          id: c.id ?? newUlid(),
          title: (c.topic || c.lastMessagePreview?.from?.user?.displayName || 'Teams chat').slice(
            0,
            100,
          ),
          preview: cleanPreview.slice(0, 180),
          sender: (c.lastMessagePreview?.from?.user?.displayName ?? '').slice(0, 80),
          updatedAt: c.lastMessagePreview?.createdDateTime ?? '',
          url: c.webUrl ?? 'https://teams.microsoft.com/',
          source: 'teams',
        };
      });
      return reply.code(200).send({ available: true, chats });
    },
  );
}
