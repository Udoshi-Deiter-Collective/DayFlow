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

export type GoogleWorkspaceFetch = typeof fetch;

const GOOGLE_PROVIDER_KEY = 'google_workspace';
const TOKEN_PURPOSE = 'google-workspace-token';
const STATE_COOKIE = 'df_gws_state';
const STATE_TTL_SECONDS = 10 * 60;

export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
export const GOOGLE_GMAIL_METADATA_SCOPE = 'https://www.googleapis.com/auth/gmail.metadata';
export const GOOGLE_DRIVE_METADATA_SCOPE =
  'https://www.googleapis.com/auth/drive.metadata.readonly';
export const GOOGLE_CLASSROOM_COURSES_SCOPE =
  'https://www.googleapis.com/auth/classroom.courses.readonly';
export const GOOGLE_CLASSROOM_COURSEWORK_SCOPE =
  'https://www.googleapis.com/auth/classroom.coursework.me.readonly';

function extractMeetingUrl(...texts: Array<string | undefined>): string {
  for (const raw of texts) {
    if (!raw) continue;
    const match = raw.match(
      /https:\/\/(?:meet\.google\.com\/[a-z0-9-]+|(?:[a-z0-9-]+\.)?zoom\.us\/[jw]\/[^\s<>"']+|teams\.microsoft\.com\/l\/meetup-join\/[^\s<>"']+|webex\.com\/[^\s<>"']+)/i,
    );
    if (match?.[0]) return match[0];
  }
  return '';
}

interface StoredGoogleTokens {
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
  returnTo?: 'hub' | 'glance';
}

const createEventSchema = z.object({
  summary: z.string().trim().min(1).max(200),
  start: z.string().trim().min(10).max(40),
  end: z.string().trim().min(10).max(40),
  description: z.string().trim().max(1000).optional(),
  location: z.string().trim().max(200).optional(),
  timeZone: z.string().trim().max(64).optional(),
});

function sha256Base64Url(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('base64url');
}

function callbackUri(publicUrl: string): string {
  return `${publicUrl.replace(/\/+$/, '')}/v1/integrations/google/callback`;
}

async function loadTokens(
  ctx: AuthContext,
  accountId: string,
): Promise<{ tokens: StoredGoogleTokens; dek: Buffer } | null> {
  const account = await ctx.repo.getAccount(accountId);
  if (!account) return null;
  const record = await ctx.repo.getOAuthToken(accountId, GOOGLE_PROVIDER_KEY);
  if (!record) return null;
  const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, accountId);
  try {
    const plain = decryptSecret(dek, record.ciphertext, accountId, TOKEN_PURPOSE);
    const tokens = JSON.parse(plain.toString('utf8')) as StoredGoogleTokens;
    return { tokens, dek };
  } catch {
    return null;
  }
}

async function saveTokens(
  ctx: AuthContext,
  accountId: string,
  dek: Buffer,
  tokens: StoredGoogleTokens,
): Promise<void> {
  const ciphertext = encryptSecret(
    dek,
    Buffer.from(JSON.stringify(tokens), 'utf8'),
    accountId,
    TOKEN_PURPOSE,
  );
  await ctx.repo.upsertOAuthToken(accountId, {
    provider: GOOGLE_PROVIDER_KEY,
    ciphertext,
    scopes: tokens.scopes,
  });
}

async function ensureFreshAccessToken(
  ctx: AuthContext,
  accountId: string,
  fetchFn: GoogleWorkspaceFetch,
): Promise<StoredGoogleTokens | null> {
  const loaded = await loadTokens(ctx, accountId);
  if (!loaded) return null;
  const { tokens, dek } = loaded;
  if (tokens.expiresAt > Date.now() + 60_000) {
    return tokens;
  }
  const googleCfg = ctx.config.oauth.google;
  if (!tokens.refreshToken || !googleCfg) {
    return tokens;
  }
  const res = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: tokens.refreshToken,
      client_id: googleCfg.clientId,
      client_secret: googleCfg.clientSecret,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`Google token refresh failed (${res.status})`);
  }
  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) {
    throw new Error('Google refresh response missing access_token');
  }
  const updated: StoredGoogleTokens = {
    ...tokens,
    accessToken: data.access_token,
    expiresAt: Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000,
    scopes: data.scope ? data.scope.split(/\s+/).filter(Boolean) : tokens.scopes,
  };
  await saveTokens(ctx, accountId, dek, updated);
  return updated;
}

export function registerGoogleWorkspaceRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  fetchFn: GoogleWorkspaceFetch = fetch,
): void {
  // Reports whether Google OAuth is configured on the relay and connected for this user.
  app.get(
    '/v1/integrations/google/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const configured = Boolean(ctx.config.oauth.google);
      const authHeader = request.headers.authorization;
      if (!authHeader?.startsWith('Bearer ')) {
        return reply.code(200).send({
          configured,
          connected: false,
          email: null,
          calendar: false,
          gmail: false,
          drive: false,
          classroom: false,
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
          calendar: false,
          gmail: false,
          drive: false,
          classroom: false,
        });
      }
      const scopes = new Set(loaded.tokens.scopes);
      return reply.code(200).send({
        configured,
        connected: true,
        email: loaded.tokens.email,
        calendar: scopes.has(GOOGLE_CALENDAR_SCOPE),
        gmail: scopes.has(GOOGLE_GMAIL_METADATA_SCOPE),
        drive: scopes.has(GOOGLE_DRIVE_METADATA_SCOPE),
        classroom:
          scopes.has(GOOGLE_CLASSROOM_COURSES_SCOPE) &&
          scopes.has(GOOGLE_CLASSROOM_COURSEWORK_SCOPE),
      });
    },
  );

  // Starts Google Workspace OAuth (Calendar events + optional Gmail metadata).
  app.post(
    '/v1/integrations/google/start',
    { config: { rateLimit: { max: 15, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const googleCfg = ctx.config.oauth.google;
      if (!googleCfg) {
        return reply.code(503).send({
          error: {
            code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
            message:
              'Google OAuth is not configured on this relay. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.',
          },
        });
      }

      const body = (request.body ?? {}) as {
        calendar?: unknown;
        gmail?: unknown;
        drive?: unknown;
        classroom?: unknown;
        returnTo?: unknown;
      };
      const wantCalendar = body.calendar !== false;
      const wantGmail = body.gmail !== false;
      const wantDrive = body.drive === true;
      const wantClassroom = body.classroom === true;
      const returnTo: 'hub' | 'glance' = body.returnTo === 'hub' ? 'hub' : 'glance';
      const scopes = ['openid', 'email'];
      if (wantCalendar) scopes.push(GOOGLE_CALENDAR_SCOPE);
      if (wantGmail) scopes.push(GOOGLE_GMAIL_METADATA_SCOPE);
      if (wantDrive) scopes.push(GOOGLE_DRIVE_METADATA_SCOPE);
      if (wantClassroom) {
        scopes.push(GOOGLE_CLASSROOM_COURSES_SCOPE, GOOGLE_CLASSROOM_COURSEWORK_SCOPE);
      }

      const state = generateOpaqueToken(32);
      const codeVerifier = generateOpaqueToken(32);
      const codeChallenge = sha256Base64Url(codeVerifier);

      const stored: StoredConnectState = {
        accountId: principal.accountId,
        codeVerifier,
        scopes,
        returnTo,
      };
      await ctx.challenges.setJson(`gws_state:${state}`, stored, STATE_TTL_SECONDS);

      const secure = isSecureCookie(ctx.config);
      reply.setCookie(STATE_COOKIE, state, {
        httpOnly: true,
        path: '/v1/integrations/google',
        sameSite: 'lax',
        secure,
        maxAge: STATE_TTL_SECONDS,
      });

      const qs = new URLSearchParams({
        client_id: googleCfg.clientId,
        redirect_uri: callbackUri(ctx.config.publicUrl),
        response_type: 'code',
        scope: scopes.join(' '),
        access_type: 'offline',
        include_granted_scopes: 'true',
        prompt: 'consent',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      });

      return reply.code(200).send({
        authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${qs.toString()}`,
      });
    },
  );

  // OAuth callback: exchanges authorization code, stores encrypted tokens, redirects to Orbit.
  app.get(
    '/v1/integrations/google/callback',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const googleCfg = ctx.config.oauth.google;
      const query = (request.query ?? {}) as Record<string, unknown>;
      const state = typeof query['state'] === 'string' ? query['state'] : '';
      const code = typeof query['code'] === 'string' ? query['code'] : '';
      const oauthError = typeof query['error'] === 'string' ? query['error'] : '';

      const secure = isSecureCookie(ctx.config);
      reply.clearCookie(STATE_COOKIE, {
        httpOnly: true,
        path: '/v1/integrations/google',
        sameSite: 'lax',
        secure,
      });

      if (oauthError) {
        const storedErr = state
          ? await ctx.challenges.consumeJson<StoredConnectState>(`gws_state:${state}`)
          : null;
        const hashTarget = storedErr?.returnTo === 'hub' ? 'hub' : 'glance';
        return reply.redirect(
          `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}#${hashTarget}?google=cancelled`,
          302,
        );
      }

      const stateCookie = request.cookies[STATE_COOKIE] ?? '';
      if (
        !googleCfg ||
        !state ||
        !stateCookie ||
        !constantTimeEqualHex(
          hmacDigest(ctx.config.tokenHmacKey, state),
          hmacDigest(ctx.config.tokenHmacKey, stateCookie),
        )
      ) {
        return reply.code(400).send({
          error: { code: 'INVALID_OAUTH_STATE', message: 'Google Workspace OAuth state mismatch.' },
        });
      }

      const stored = await ctx.challenges.consumeJson<StoredConnectState>(`gws_state:${state}`);
      if (!stored || !code) {
        return reply.code(400).send({
          error: {
            code: 'EXPIRED_OAUTH_STATE',
            message: 'Google Workspace OAuth session expired.',
          },
        });
      }

      const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: callbackUri(ctx.config.publicUrl),
          client_id: googleCfg.clientId,
          client_secret: googleCfg.clientSecret,
          code_verifier: stored.codeVerifier,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!tokenRes.ok) {
        return reply.code(502).send({
          error: {
            code: 'GOOGLE_TOKEN_EXCHANGE_FAILED',
            message: 'Could not exchange Google authorization code.',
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
            code: 'GOOGLE_TOKEN_MISSING',
            message: 'Google did not return an access token.',
          },
        });
      }

      let email: string | null = null;
      try {
        const userRes = await fetchFn('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
          signal: AbortSignal.timeout(10_000),
        });
        if (userRes.ok) {
          const info = (await userRes.json()) as { email?: string };
          if (typeof info.email === 'string') email = info.email;
        }
      } catch {}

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
        eventType: 'integration.google.connected',
        ipHash: null,
        metadata: { scopes: grantedScopes },
      });

      const hashTarget = stored.returnTo === 'hub' ? 'hub' : 'glance';
      return reply.redirect(
        `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}#${hashTarget}?google=ok`,
        302,
      );
    },
  );

  // Disconnect Google Workspace & delete encrypted token.
  app.delete(
    '/v1/integrations/google/disconnect',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const loaded = await loadTokens(ctx, principal.accountId);
      if (loaded?.tokens.accessToken) {
        void fetchFn(
          `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(loaded.tokens.refreshToken ?? loaded.tokens.accessToken)}`,
          { method: 'POST', signal: AbortSignal.timeout(5000) },
        ).catch(() => {});
      }
      await ctx.repo.deleteOAuthToken(principal.accountId, GOOGLE_PROVIDER_KEY);
      return reply.code(200).send({ disconnected: true });
    },
  );

  // List upcoming Google Calendar events.
  app.get(
    '/v1/integrations/google/calendar/events',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      let tokens: StoredGoogleTokens | null;
      try {
        tokens = await ensureFreshAccessToken(ctx, principal.accountId, fetchFn);
      } catch {
        return reply.code(502).send({
          error: { code: 'GOOGLE_AUTH_EXPIRED', message: 'Please reconnect your Google account.' },
        });
      }
      if (!tokens || !tokens.scopes.includes(GOOGLE_CALENDAR_SCOPE)) {
        return reply.code(404).send({
          error: {
            code: 'GOOGLE_CALENDAR_NOT_CONNECTED',
            message: 'Google Calendar is not connected for this account.',
          },
        });
      }

      const q = (request.query ?? {}) as Record<string, unknown>;
      const days = Math.min(30, Math.max(1, Number(q['days'] ?? 7) || 7));
      const now = new Date();
      const timeMin = typeof q['timeMin'] === 'string' ? q['timeMin'] : now.toISOString();
      const timeMax =
        typeof q['timeMax'] === 'string'
          ? q['timeMax']
          : new Date(now.getTime() + days * 86_400_000).toISOString();

      const qs = new URLSearchParams({
        timeMin,
        timeMax,
        singleEvents: 'true',
        orderBy: 'startTime',
        maxResults: '25',
      });
      const res = await fetchFn(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events?${qs.toString()}`,
        {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!res.ok) {
        return reply.code(502).send({
          error: { code: 'GOOGLE_CALENDAR_ERROR', message: 'Could not read Google Calendar.' },
        });
      }
      const data = (await res.json()) as {
        items?: Array<{
          id?: string;
          summary?: string;
          description?: string;
          location?: string;
          htmlLink?: string;
          hangoutLink?: string;
          conferenceData?: { entryPoints?: Array<{ uri?: string; entryPointType?: string }> };
          start?: { dateTime?: string; date?: string };
          end?: { dateTime?: string; date?: string };
        }>;
      };
      const events = (data.items ?? []).map((item) => {
        const videoEntry = item.conferenceData?.entryPoints?.find(
          (ep) => ep.entryPointType === 'video' && typeof ep.uri === 'string',
        )?.uri;
        const meetingUrl =
          item.hangoutLink || videoEntry || extractMeetingUrl(item.location, item.description);
        return {
          id: item.id ?? newUlid(),
          title: item.summary ?? 'Untitled event',
          start: item.start?.dateTime ?? item.start?.date ?? '',
          end: item.end?.dateTime ?? item.end?.date ?? '',
          allDay: Boolean(item.start?.date && !item.start?.dateTime),
          location: item.location ?? '',
          description: (item.description ?? '').slice(0, 280),
          url: item.htmlLink ?? '',
          meetingUrl,
          source: 'google',
        };
      });
      return reply.code(200).send({ events });
    },
  );

  // Create a Google Calendar event.
  app.post(
    '/v1/integrations/google/calendar/events',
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

      let tokens: StoredGoogleTokens | null;
      try {
        tokens = await ensureFreshAccessToken(ctx, principal.accountId, fetchFn);
      } catch {
        return reply.code(502).send({
          error: { code: 'GOOGLE_AUTH_EXPIRED', message: 'Please reconnect your Google account.' },
        });
      }
      if (!tokens || !tokens.scopes.includes(GOOGLE_CALENDAR_SCOPE)) {
        return reply.code(404).send({
          error: {
            code: 'GOOGLE_CALENDAR_NOT_CONNECTED',
            message: 'Google Calendar is not connected.',
          },
        });
      }

      const ev = parsed.data;
      const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(ev.start);
      const body = {
        summary: ev.summary,
        description: ev.description,
        location: ev.location,
        start: isDateOnly
          ? { date: ev.start }
          : { dateTime: ev.start, ...(ev.timeZone ? { timeZone: ev.timeZone } : {}) },
        end: isDateOnly
          ? { date: ev.end }
          : { dateTime: ev.end, ...(ev.timeZone ? { timeZone: ev.timeZone } : {}) },
      };

      const res = await fetchFn('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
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
            code: 'GOOGLE_CALENDAR_ERROR',
            message: 'Could not create Google Calendar event.',
          },
        });
      }
      const created = (await res.json()) as {
        id?: string;
        summary?: string;
        htmlLink?: string;
        start?: { dateTime?: string; date?: string };
        end?: { dateTime?: string; date?: string };
      };
      return reply.code(201).send({
        event: {
          id: created.id ?? newUlid(),
          title: created.summary ?? ev.summary,
          start: created.start?.dateTime ?? created.start?.date ?? ev.start,
          end: created.end?.dateTime ?? created.end?.date ?? ev.end,
          url: created.htmlLink ?? '',
          source: 'google',
        },
      });
    },
  );

  // Fetch recent unread Gmail metadata (headers + snippet only, per privacy spec).
  app.get(
    '/v1/integrations/google/gmail/summary',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      let tokens: StoredGoogleTokens | null;
      try {
        tokens = await ensureFreshAccessToken(ctx, principal.accountId, fetchFn);
      } catch {
        return reply.code(502).send({
          error: { code: 'GOOGLE_AUTH_EXPIRED', message: 'Please reconnect your Google account.' },
        });
      }
      if (!tokens || !tokens.scopes.includes(GOOGLE_GMAIL_METADATA_SCOPE)) {
        return reply.code(404).send({
          error: {
            code: 'GMAIL_NOT_CONNECTED',
            message: 'Gmail metadata access is not connected.',
          },
        });
      }

      const listRes = await fetchFn(
        'https://gmail.googleapis.com/gmail/v1/users/me/messages?labelIds=INBOX&labelIds=UNREAD&maxResults=8',
        {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!listRes.ok) {
        return reply.code(502).send({
          error: { code: 'GMAIL_API_ERROR', message: 'Could not read Gmail metadata.' },
        });
      }
      const listData = (await listRes.json()) as {
        messages?: Array<{ id: string }>;
        resultSizeEstimate?: number;
      };
      const ids = (listData.messages ?? []).slice(0, 6);
      const messages = await Promise.all(
        ids.map(async ({ id }) => {
          const msgRes = await fetchFn(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
            {
              headers: { Authorization: `Bearer ${tokens.accessToken}` },
              signal: AbortSignal.timeout(10_000),
            },
          );
          if (!msgRes.ok) return null;
          const m = (await msgRes.json()) as {
            id?: string;
            snippet?: string;
            payload?: { headers?: Array<{ name?: string; value?: string }> };
          };
          const header = (name: string) =>
            m.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ??
            '';
          return {
            id: m.id ?? id,
            from: header('From').slice(0, 140),
            subject: header('Subject').slice(0, 200) || '(No subject)',
            date: header('Date').slice(0, 64),
            snippet: (m.snippet ?? '').slice(0, 200),
          };
        }),
      );
      return reply.code(200).send({
        unreadEstimate: listData.resultSizeEstimate ?? ids.length,
        messages: messages.filter((m): m is NonNullable<typeof m> => m !== null),
      });
    },
  );

  // Fetch recently modified Google Drive files (metadata only — zero file contents stored).
  app.get(
    '/v1/integrations/google/drive/recent',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      let tokens: StoredGoogleTokens | null;
      try {
        tokens = await ensureFreshAccessToken(ctx, principal.accountId, fetchFn);
      } catch {
        return reply.code(502).send({
          error: { code: 'GOOGLE_AUTH_EXPIRED', message: 'Please reconnect your Google account.' },
        });
      }
      if (!tokens || !tokens.scopes.includes(GOOGLE_DRIVE_METADATA_SCOPE)) {
        return reply.code(404).send({
          error: {
            code: 'GOOGLE_DRIVE_NOT_CONNECTED',
            message: 'Google Drive metadata access is not connected.',
          },
        });
      }

      const qs = new URLSearchParams({
        orderBy: 'modifiedTime desc',
        pageSize: '10',
        q: 'trashed = false',
        fields: 'files(id,name,mimeType,modifiedTime,webViewLink,owners(displayName))',
      });
      const res = await fetchFn(`https://www.googleapis.com/drive/v3/files?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        return reply.code(502).send({
          error: { code: 'GOOGLE_DRIVE_ERROR', message: 'Could not read recent Drive files.' },
        });
      }
      const data = (await res.json()) as {
        files?: Array<{
          id?: string;
          name?: string;
          mimeType?: string;
          modifiedTime?: string;
          webViewLink?: string;
          owners?: Array<{ displayName?: string }>;
        }>;
      };
      const files = (data.files ?? []).map((f) => ({
        id: f.id ?? newUlid(),
        name: (f.name ?? 'Untitled file').slice(0, 180),
        mimeType: f.mimeType ?? 'application/octet-stream',
        modifiedTime: f.modifiedTime ?? '',
        url: f.webViewLink ?? '',
        owner: f.owners?.[0]?.displayName?.slice(0, 80) ?? '',
        source: 'google-drive',
      }));
      return reply.code(200).send({ files });
    },
  );

  // Fetch upcoming Google Classroom coursework across active courses (Edu suite).
  app.get(
    '/v1/integrations/google/classroom/upcoming',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      let tokens: StoredGoogleTokens | null;
      try {
        tokens = await ensureFreshAccessToken(ctx, principal.accountId, fetchFn);
      } catch {
        return reply.code(502).send({
          error: { code: 'GOOGLE_AUTH_EXPIRED', message: 'Please reconnect your Google account.' },
        });
      }
      if (
        !tokens ||
        !tokens.scopes.includes(GOOGLE_CLASSROOM_COURSES_SCOPE) ||
        !tokens.scopes.includes(GOOGLE_CLASSROOM_COURSEWORK_SCOPE)
      ) {
        return reply.code(404).send({
          error: {
            code: 'GOOGLE_CLASSROOM_NOT_CONNECTED',
            message: 'Google Classroom access is not connected.',
          },
        });
      }

      const coursesRes = await fetchFn(
        'https://classroom.googleapis.com/v1/courses?courseStates=ACTIVE&pageSize=8',
        {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!coursesRes.ok) {
        return reply.code(502).send({
          error: {
            code: 'GOOGLE_CLASSROOM_ERROR',
            message: 'Could not read Google Classroom courses.',
          },
        });
      }
      const coursesData = (await coursesRes.json()) as {
        courses?: Array<{ id?: string; name?: string; alternateLink?: string }>;
      };
      const courses = (coursesData.courses ?? []).filter(
        (c): c is { id: string; name?: string; alternateLink?: string } => typeof c.id === 'string',
      );

      const itemsNested = await Promise.all(
        courses.slice(0, 6).map(async (course) => {
          const cwRes = await fetchFn(
            `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(course.id)}/courseWork?orderBy=dueDate%20asc&pageSize=6`,
            {
              headers: { Authorization: `Bearer ${tokens.accessToken}` },
              signal: AbortSignal.timeout(10_000),
            },
          );
          if (!cwRes.ok) return [];
          const cwData = (await cwRes.json()) as {
            courseWork?: Array<{
              id?: string;
              title?: string;
              alternateLink?: string;
              dueDate?: { year?: number; month?: number; day?: number };
              dueTime?: { hours?: number; minutes?: number };
            }>;
          };
          return (cwData.courseWork ?? []).map((cw) => {
            let dueAt = '';
            if (cw.dueDate?.year && cw.dueDate.month && cw.dueDate.day) {
              const dt = new Date(
                Date.UTC(
                  cw.dueDate.year,
                  cw.dueDate.month - 1,
                  cw.dueDate.day,
                  cw.dueTime?.hours ?? 23,
                  cw.dueTime?.minutes ?? 59,
                ),
              );
              dueAt = dt.toISOString();
            }
            return {
              id: cw.id ?? newUlid(),
              courseId: course.id,
              courseName: (course.name ?? 'Course').slice(0, 100),
              title: (cw.title ?? 'Assignment').slice(0, 180),
              dueAt,
              url: cw.alternateLink ?? course.alternateLink ?? '',
              source: 'google-classroom',
            };
          });
        }),
      );

      const assignments = itemsNested
        .flat()
        .sort((a, b) => {
          if (!a.dueAt && !b.dueAt) return 0;
          if (!a.dueAt) return 1;
          if (!b.dueAt) return -1;
          return a.dueAt.localeCompare(b.dueAt);
        })
        .slice(0, 15);

      return reply.code(200).send({
        courses: courses.map((c) => ({
          id: c.id,
          name: (c.name ?? 'Course').slice(0, 100),
          url: c.alternateLink ?? '',
        })),
        assignments,
      });
    },
  );
}
