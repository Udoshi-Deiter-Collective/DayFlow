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
export const GOOGLE_GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const GOOGLE_GMAIL_MODIFY_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
export const GOOGLE_GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
export const GOOGLE_DRIVE_METADATA_SCOPE =
  'https://www.googleapis.com/auth/drive.metadata.readonly';
export const GOOGLE_CLASSROOM_COURSES_SCOPE =
  'https://www.googleapis.com/auth/classroom.courses.readonly';
export const GOOGLE_CLASSROOM_COURSEWORK_SCOPE =
  'https://www.googleapis.com/auth/classroom.coursework.me.readonly';

function hasGmailAnyScope(scopes: readonly string[]): boolean {
  return (
    scopes.includes(GOOGLE_GMAIL_MODIFY_SCOPE) ||
    scopes.includes(GOOGLE_GMAIL_READONLY_SCOPE) ||
    scopes.includes(GOOGLE_GMAIL_METADATA_SCOPE)
  );
}

function hasGmailFullScope(scopes: readonly string[]): boolean {
  return scopes.includes(GOOGLE_GMAIL_MODIFY_SCOPE) || scopes.includes(GOOGLE_GMAIL_READONLY_SCOPE);
}

function hasGmailModifyScope(scopes: readonly string[]): boolean {
  return scopes.includes(GOOGLE_GMAIL_MODIFY_SCOPE);
}

function hasGmailSendScope(scopes: readonly string[]): boolean {
  return scopes.includes(GOOGLE_GMAIL_SEND_SCOPE);
}

interface GmailMimePart {
  readonly mimeType?: string;
  readonly filename?: string;
  readonly headers?: Array<{ name?: string; value?: string }>;
  readonly body?: { data?: string; attachmentId?: string; size?: number };
  readonly parts?: GmailMimePart[];
}

function decodeBase64UrlToUtf8(raw: string): string {
  const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized, 'base64').toString('utf8');
}

function decodeBase64UrlToBase64(raw: string): string {
  const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  return pad === 0 ? normalized : normalized + '='.repeat(4 - pad);
}

function extractGmailMimeParts(root?: GmailMimePart): {
  html: string;
  text: string;
  inlineCids: Array<{ cid: string; mimeType: string; attachmentId?: string; data?: string }>;
  attachments: Array<{ id: string; name: string; mimeType: string; size: number }>;
} {
  let html = '';
  let text = '';
  const inlineCids: Array<{
    cid: string;
    mimeType: string;
    attachmentId?: string;
    data?: string;
  }> = [];
  const attachments: Array<{ id: string; name: string; mimeType: string; size: number }> = [];

  const getHeader = (part: GmailMimePart, name: string): string =>
    part.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';

  const walk = (part?: GmailMimePart): void => {
    if (!part) return;
    const mime = (part.mimeType ?? '').toLowerCase();
    const contentId = getHeader(part, 'Content-ID').replace(/^<|>$/g, '').trim();
    const disposition = getHeader(part, 'Content-Disposition').toLowerCase();

    if (mime === 'text/html' && part.body?.data && !html) {
      html = decodeBase64UrlToUtf8(part.body.data);
    } else if (mime === 'text/plain' && part.body?.data && !text) {
      text = decodeBase64UrlToUtf8(part.body.data);
    } else if (contentId && mime.startsWith('image/')) {
      inlineCids.push({
        cid: contentId,
        mimeType: mime,
        ...(part.body?.attachmentId ? { attachmentId: part.body.attachmentId } : {}),
        ...(part.body?.data ? { data: part.body.data } : {}),
      });
    } else if (part.filename && (part.body?.attachmentId || disposition.includes('attachment'))) {
      attachments.push({
        id: part.body?.attachmentId ?? part.filename,
        name: part.filename.slice(0, 160),
        mimeType: mime || 'application/octet-stream',
        size: Number(part.body?.size ?? 0),
      });
    }

    if (Array.isArray(part.parts)) {
      for (const child of part.parts) {
        walk(child);
      }
    }
  };

  walk(root);
  return { html, text, inlineCids, attachments };
}

const mailAttachmentSchema = z.object({
  filename: z.string().trim().min(1).max(180),
  contentType: z.string().trim().min(1).max(120).default('application/octet-stream'),
  contentBase64: z.string().min(1).max(14_000_000),
});

function wrapBase64Lines(b64: string): string {
  const clean = b64.replace(/\s+/g, '');
  const chunks: string[] = [];
  for (let i = 0; i < clean.length; i += 76) {
    chunks.push(clean.slice(i, i + 76));
  }
  return chunks.join('\r\n');
}

function sanitizeDownloadFilename(name: string): string {
  const cleaned = name
    .replace(/[\r\n"\\]/g, '_')
    .replace(/[^\x20-\x7E]/g, '_')
    .trim()
    .slice(0, 160);
  return cleaned || 'attachment';
}

function buildMimeRawMessage(input: {
  to: string;
  cc?: string | undefined;
  subject: string;
  text: string;
  html?: string | undefined;
  inReplyTo?: string | undefined;
  attachments?:
    | ReadonlyArray<{ filename: string; contentType: string; contentBase64: string }>
    | undefined;
}): string {
  const cleanHeader = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
  const altBoundary = `df_alt_${newUlid()}`;
  const mixedBoundary = `df_mix_${newUlid()}`;
  const hasAttachments = Array.isArray(input.attachments) && input.attachments.length > 0;

  const headers = [
    `To: ${cleanHeader(input.to)}`,
    ...(input.cc?.trim() ? [`Cc: ${cleanHeader(input.cc)}`] : []),
    `Subject: ${cleanHeader(input.subject)}`,
    ...(input.inReplyTo?.trim()
      ? [
          `In-Reply-To: ${cleanHeader(input.inReplyTo)}`,
          `References: ${cleanHeader(input.inReplyTo)}`,
        ]
      : []),
    'MIME-Version: 1.0',
  ];

  const textPart = [
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64Lines(Buffer.from(input.text, 'utf8').toString('base64')),
  ].join('\r\n');

  const contentSection = input.html?.trim()
    ? [
        `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
        '',
        `--${altBoundary}`,
        textPart,
        `--${altBoundary}`,
        'Content-Type: text/html; charset="UTF-8"',
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64Lines(Buffer.from(input.html, 'utf8').toString('base64')),
        `--${altBoundary}--`,
      ].join('\r\n')
    : textPart;

  let fullMessage: string;
  if (hasAttachments && input.attachments) {
    headers.push(`Content-Type: multipart/mixed; boundary="${mixedBoundary}"`);
    const parts: string[] = [`--${mixedBoundary}\r\n${contentSection}`];
    for (const att of input.attachments) {
      const safeName = sanitizeDownloadFilename(att.filename);
      const safeMime = cleanHeader(att.contentType || 'application/octet-stream');
      parts.push(
        [
          `--${mixedBoundary}`,
          `Content-Type: ${safeMime}; name="${safeName}"`,
          `Content-Disposition: attachment; filename="${safeName}"`,
          'Content-Transfer-Encoding: base64',
          '',
          wrapBase64Lines(att.contentBase64),
        ].join('\r\n'),
      );
    }
    parts.push(`--${mixedBoundary}--`);
    fullMessage = `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`;
  } else if (input.html?.trim()) {
    fullMessage = `${headers.join('\r\n')}\r\n${contentSection}`;
  } else {
    fullMessage = `${headers.join('\r\n')}\r\n${contentSection}`;
  }

  return Buffer.from(fullMessage, 'utf8').toString('base64url');
}

const mailActionSchema = z.object({
  action: z.enum(['markRead', 'markUnread', 'star', 'unstar', 'archive', 'trash']),
});

const sendMailSchema = z.object({
  to: z.string().trim().min(3).max(400),
  cc: z.string().trim().max(400).optional(),
  subject: z.string().trim().min(1).max(240),
  text: z.string().max(40_000),
  html: z.string().max(120_000).optional(),
  threadId: z.string().trim().max(128).optional(),
  inReplyTo: z.string().trim().max(256).optional(),
  attachments: z.array(mailAttachmentSchema).max(8).optional(),
});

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
  description: z.string().trim().max(2000).optional(),
  location: z.string().trim().max(200).optional(),
  timeZone: z.string().trim().max(64).optional(),
  allDay: z.boolean().optional(),
  attendees: z.array(z.string().trim().email()).max(20).optional(),
  addMeet: z.boolean().optional(),
});

const updateEventSchema = z.object({
  summary: z.string().trim().min(1).max(200).optional(),
  start: z.string().trim().min(10).max(40).optional(),
  end: z.string().trim().min(10).max(40).optional(),
  description: z.string().trim().max(2000).optional(),
  location: z.string().trim().max(200).optional(),
  timeZone: z.string().trim().max(64).optional(),
  allDay: z.boolean().optional(),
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
          gmailFull: false,
          gmailSend: false,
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
          gmailFull: false,
          gmailSend: false,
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
        gmail: hasGmailAnyScope(loaded.tokens.scopes),
        gmailFull: hasGmailFullScope(loaded.tokens.scopes),
        gmailSend: hasGmailSendScope(loaded.tokens.scopes),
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
      if (wantGmail) {
        scopes.push(GOOGLE_GMAIL_MODIFY_SCOPE, GOOGLE_GMAIL_SEND_SCOPE);
      }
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
      const days = Math.min(90, Math.max(1, Number(q['days'] ?? 30) || 30));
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
        maxResults: '100',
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
          colorId?: string;
          status?: string;
          organizer?: { displayName?: string; email?: string };
          attendees?: Array<{
            displayName?: string;
            email?: string;
            responseStatus?: string;
            self?: boolean;
          }>;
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
          description: (item.description ?? '').slice(0, 1200),
          url: item.htmlLink ?? '',
          meetingUrl,
          organizer: item.organizer?.displayName || item.organizer?.email || '',
          attendees: (item.attendees ?? []).slice(0, 20).map((a) => ({
            name: (a.displayName ?? '').slice(0, 80),
            email: (a.email ?? '').slice(0, 120),
            status: a.responseStatus ?? 'needsAction',
            self: Boolean(a.self),
          })),
          colorId: item.colorId ?? '',
          status: item.status ?? 'confirmed',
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
      const isDateOnly = Boolean(ev.allDay) || /^\d{4}-\d{2}-\d{2}$/.test(ev.start);
      const startDateOnly = ev.start.slice(0, 10);
      const endDateOnly = ev.end.slice(0, 10);
      const body: Record<string, unknown> = {
        summary: ev.summary,
        description: ev.description,
        location: ev.location,
        start: isDateOnly
          ? { date: startDateOnly }
          : { dateTime: ev.start, ...(ev.timeZone ? { timeZone: ev.timeZone } : {}) },
        end: isDateOnly
          ? { date: endDateOnly }
          : { dateTime: ev.end, ...(ev.timeZone ? { timeZone: ev.timeZone } : {}) },
      };
      if (ev.attendees && ev.attendees.length > 0) {
        body['attendees'] = ev.attendees.map((email) => ({ email }));
      }
      if (ev.addMeet) {
        body['conferenceData'] = {
          createRequest: {
            requestId: newUlid(),
            conferenceSolutionKey: { type: 'hangoutsMeet' },
          },
        };
      }

      const endpoint = ev.addMeet
        ? 'https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1'
        : 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
      const res = await fetchFn(endpoint, {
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
        hangoutLink?: string;
        location?: string;
        description?: string;
        start?: { dateTime?: string; date?: string };
        end?: { dateTime?: string; date?: string };
      };
      return reply.code(201).send({
        event: {
          id: created.id ?? newUlid(),
          title: created.summary ?? ev.summary,
          start: created.start?.dateTime ?? created.start?.date ?? ev.start,
          end: created.end?.dateTime ?? created.end?.date ?? ev.end,
          allDay: isDateOnly,
          location: created.location ?? ev.location ?? '',
          description: created.description ?? ev.description ?? '',
          url: created.htmlLink ?? '',
          meetingUrl: created.hangoutLink ?? '',
          source: 'google',
        },
      });
    },
  );

  // Update / reschedule / resize a Google Calendar event.
  app.patch(
    '/v1/integrations/google/calendar/events/:eventId',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const eventId = ((request.params ?? {}) as { eventId?: string }).eventId?.trim() ?? '';
      if (!eventId || eventId.length > 256) {
        return reply.code(400).send({
          error: { code: 'INVALID_EVENT_ID', message: 'Invalid Google Calendar event ID.' },
        });
      }

      const parsed = updateEventSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_EVENT',
            message: parsed.error.issues[0]?.message ?? 'Invalid event update payload.',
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
      const body: Record<string, unknown> = {};
      if (ev.summary !== undefined) body['summary'] = ev.summary;
      if (ev.description !== undefined) body['description'] = ev.description;
      if (ev.location !== undefined) body['location'] = ev.location;
      if (ev.start !== undefined) {
        const isDateOnly = Boolean(ev.allDay) || /^\d{4}-\d{2}-\d{2}$/.test(ev.start);
        body['start'] = isDateOnly
          ? { date: ev.start.slice(0, 10) }
          : { dateTime: ev.start, ...(ev.timeZone ? { timeZone: ev.timeZone } : {}) };
      }
      if (ev.end !== undefined) {
        const isDateOnly = Boolean(ev.allDay) || /^\d{4}-\d{2}-\d{2}$/.test(ev.end);
        body['end'] = isDateOnly
          ? { date: ev.end.slice(0, 10) }
          : { dateTime: ev.end, ...(ev.timeZone ? { timeZone: ev.timeZone } : {}) };
      }

      const res = await fetchFn(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!res.ok) {
        return reply.code(502).send({
          error: {
            code: 'GOOGLE_CALENDAR_ERROR',
            message: 'Could not update Google Calendar event.',
          },
        });
      }
      const updated = (await res.json()) as {
        id?: string;
        summary?: string;
        location?: string;
        description?: string;
        htmlLink?: string;
        hangoutLink?: string;
        start?: { dateTime?: string; date?: string };
        end?: { dateTime?: string; date?: string };
      };
      return reply.code(200).send({
        event: {
          id: updated.id ?? eventId,
          title: updated.summary ?? ev.summary ?? 'Untitled event',
          start: updated.start?.dateTime ?? updated.start?.date ?? ev.start ?? '',
          end: updated.end?.dateTime ?? updated.end?.date ?? ev.end ?? '',
          allDay: Boolean(updated.start?.date && !updated.start?.dateTime),
          location: updated.location ?? ev.location ?? '',
          description: (updated.description ?? ev.description ?? '').slice(0, 1200),
          url: updated.htmlLink ?? '',
          meetingUrl:
            updated.hangoutLink ?? extractMeetingUrl(updated.location, updated.description),
          source: 'google',
        },
      });
    },
  );

  // Delete a Google Calendar event.
  app.delete(
    '/v1/integrations/google/calendar/events/:eventId',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const eventId = ((request.params ?? {}) as { eventId?: string }).eventId?.trim() ?? '';
      if (!eventId || eventId.length > 256) {
        return reply.code(400).send({
          error: { code: 'INVALID_EVENT_ID', message: 'Invalid Google Calendar event ID.' },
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

      const res = await fetchFn(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!res.ok && res.status !== 204 && res.status !== 410) {
        return reply.code(502).send({
          error: {
            code: 'GOOGLE_CALENDAR_ERROR',
            message: 'Could not delete Google Calendar event.',
          },
        });
      }
      return reply.code(200).send({ deleted: true, id: eventId });
    },
  );

  // Fetch recent Gmail metadata (headers + snippet only, per privacy spec).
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
      if (!tokens || !hasGmailAnyScope(tokens.scopes)) {
        return reply.code(404).send({
          error: {
            code: 'GMAIL_NOT_CONNECTED',
            message: 'Gmail access is not connected.',
          },
        });
      }

      const q = (request.query ?? {}) as Record<string, unknown>;
      const rawFolder = typeof q['folder'] === 'string' ? q['folder'].toLowerCase() : 'unread';
      const folder =
        rawFolder === 'inbox' || rawFolder === 'starred' || rawFolder === 'sent'
          ? rawFolder
          : 'unread';
      const maxCount = Math.min(
        25,
        Math.max(1, Number(q['max'] ?? (folder === 'unread' ? 8 : 20)) || 20),
      );

      const labelParams =
        folder === 'inbox'
          ? `labelIds=INBOX&maxResults=${maxCount}`
          : folder === 'starred'
            ? `labelIds=STARRED&maxResults=${maxCount}`
            : folder === 'sent'
              ? `labelIds=SENT&maxResults=${maxCount}`
              : `labelIds=INBOX&labelIds=UNREAD&maxResults=${maxCount}`;

      const listRes = await fetchFn(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?${labelParams}`,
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
      const ids = (listData.messages ?? []).slice(0, maxCount);
      const messages = await Promise.all(
        ids.map(async ({ id }) => {
          const msgRes = await fetchFn(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=List-Unsubscribe`,
            {
              headers: { Authorization: `Bearer ${tokens.accessToken}` },
              signal: AbortSignal.timeout(10_000),
            },
          );
          if (!msgRes.ok) return null;
          const m = (await msgRes.json()) as {
            id?: string;
            threadId?: string;
            snippet?: string;
            labelIds?: string[];
            payload?: { headers?: Array<{ name?: string; value?: string }> };
          };
          const header = (name: string) =>
            m.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ??
            '';
          const labelIds = Array.isArray(m.labelIds) ? m.labelIds : [];
          return {
            id: m.id ?? id,
            threadId: m.threadId ?? m.id ?? id,
            from: header('From').slice(0, 140),
            to: header('To').slice(0, 200),
            cc: header('Cc').slice(0, 200),
            subject: header('Subject').slice(0, 200) || '(No subject)',
            date: header('Date').slice(0, 64),
            snippet: (m.snippet ?? '').slice(0, 300),
            unread: labelIds.length > 0 ? labelIds.includes('UNREAD') : folder === 'unread',
            starred: labelIds.includes('STARRED'),
            labels: labelIds.slice(0, 12),
            hasUnsubscribe: Boolean(header('List-Unsubscribe')),
          };
        }),
      );
      const validMessages = messages.filter((m): m is NonNullable<typeof m> => m !== null);
      const unreadEstimate =
        folder === 'unread'
          ? (listData.resultSizeEstimate ?? ids.length)
          : validMessages.filter((m) => m.unread).length;
      return reply.code(200).send({
        unreadEstimate,
        messages: validMessages,
      });
    },
  );

  // On-demand full Gmail HTML + text body reader with inline cid: image resolution (never persisted).
  app.get(
    '/v1/integrations/google/gmail/messages/:messageId',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const messageId = ((request.params ?? {}) as { messageId?: string }).messageId?.trim() ?? '';
      if (!messageId || messageId.length > 256) {
        return reply.code(400).send({
          error: { code: 'INVALID_MESSAGE_ID', message: 'Invalid Gmail message ID.' },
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
      if (!tokens || !hasGmailFullScope(tokens.scopes)) {
        return reply.code(403).send({
          error: {
            code: 'GMAIL_FULL_SCOPE_REQUIRED',
            message:
              'Reconnect Google Workspace to enable full rich HTML email reading and direct actions.',
          },
        });
      }

      const res = await fetchFn(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
        {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!res.ok) {
        return reply.code(502).send({
          error: { code: 'GMAIL_API_ERROR', message: 'Could not load Gmail message body.' },
        });
      }

      const m = (await res.json()) as {
        id?: string;
        threadId?: string;
        snippet?: string;
        payload?: GmailMimePart;
      };
      const header = (name: string) =>
        m.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';

      const extracted = extractGmailMimeParts(m.payload);
      let html = extracted.html;

      // Resolve small inline cid: images so embedded logos & screenshots render inside the sandboxed frame.
      if (html && extracted.inlineCids.length > 0) {
        await Promise.all(
          extracted.inlineCids.slice(0, 8).map(async (item) => {
            try {
              let b64 = item.data ? decodeBase64UrlToBase64(item.data) : '';
              if (!b64 && item.attachmentId) {
                const attRes = await fetchFn(
                  `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(item.attachmentId)}`,
                  {
                    headers: { Authorization: `Bearer ${tokens.accessToken}` },
                    signal: AbortSignal.timeout(8_000),
                  },
                );
                if (attRes.ok) {
                  const attData = (await attRes.json()) as { data?: string; size?: number };
                  if (attData.data && (attData.size ?? 0) <= 220_000) {
                    b64 = decodeBase64UrlToBase64(attData.data);
                  }
                }
              }
              if (b64 && b64.length <= 300_000) {
                const dataUri = `data:${item.mimeType};base64,${b64}`;
                const escapedCid = item.cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                html = html.replace(new RegExp(`cid:${escapedCid}`, 'gi'), dataUri);
              }
            } catch {
              // Skip unreadable inline attachment cleanly.
            }
          }),
        );
      }

      const contentType = html ? 'html' : 'text';
      const content = (html || extracted.text || m.snippet || '').slice(0, 260_000);
      return reply.code(200).send({
        id: m.id ?? messageId,
        threadId: m.threadId ?? messageId,
        subject: (header('Subject') || '(No subject)').slice(0, 200),
        date: header('Date').slice(0, 64),
        messageIdHeader: header('Message-ID').slice(0, 256),
        contentType,
        content,
        plainText: (extracted.text || m.snippet || '').slice(0, 80_000),
        snippet: (m.snippet ?? '').slice(0, 300),
        url: `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(m.threadId ?? messageId)}`,
        hasAttachments: extracted.attachments.length > 0,
        attachments: extracted.attachments.slice(0, 20),
      });
    },
  );

  // Sync Gmail message actions (mark read/unread, star/unstar, archive, trash).
  app.patch(
    '/v1/integrations/google/gmail/messages/:messageId',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const messageId = ((request.params ?? {}) as { messageId?: string }).messageId?.trim() ?? '';
      if (!messageId || messageId.length > 256) {
        return reply.code(400).send({
          error: { code: 'INVALID_MESSAGE_ID', message: 'Invalid Gmail message ID.' },
        });
      }

      const parsed = mailActionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_MAIL_ACTION', message: 'Unsupported Gmail action.' },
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
      if (!tokens || !hasGmailModifyScope(tokens.scopes)) {
        return reply.code(403).send({
          error: {
            code: 'GMAIL_MODIFY_SCOPE_REQUIRED',
            message: 'Reconnect Google Workspace to sync read, star, archive, and trash actions.',
          },
        });
      }

      const { action } = parsed.data;
      let res: Response;
      if (action === 'trash') {
        res = await fetchFn(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/trash`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${tokens.accessToken}` },
            signal: AbortSignal.timeout(12_000),
          },
        );
      } else {
        const addLabelIds: string[] = [];
        const removeLabelIds: string[] = [];
        if (action === 'markRead') removeLabelIds.push('UNREAD');
        if (action === 'markUnread') addLabelIds.push('UNREAD');
        if (action === 'star') addLabelIds.push('STARRED');
        if (action === 'unstar') removeLabelIds.push('STARRED');
        if (action === 'archive') removeLabelIds.push('INBOX');

        res = await fetchFn(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/modify`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${tokens.accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ addLabelIds, removeLabelIds }),
            signal: AbortSignal.timeout(12_000),
          },
        );
      }

      if (!res.ok) {
        return reply.code(502).send({
          error: { code: 'GMAIL_API_ERROR', message: 'Could not update Gmail message.' },
        });
      }
      return reply.code(200).send({ ok: true, id: messageId, action });
    },
  );

  // Stream a Gmail attachment directly to the browser (zero server-side file storage).
  app.get(
    '/v1/integrations/google/gmail/attachment',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const q = (request.query ?? {}) as Record<string, unknown>;
      const messageId = typeof q['messageId'] === 'string' ? q['messageId'].trim() : '';
      const attachmentId = typeof q['attachmentId'] === 'string' ? q['attachmentId'].trim() : '';
      const filename = sanitizeDownloadFilename(
        typeof q['filename'] === 'string' ? q['filename'] : 'attachment',
      );
      const mimeType =
        typeof q['mimeType'] === 'string' &&
        /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(q['mimeType'].trim())
          ? q['mimeType'].trim()
          : 'application/octet-stream';

      if (!messageId || !attachmentId || messageId.length > 256 || attachmentId.length > 1024) {
        return reply.code(400).send({
          error: { code: 'INVALID_ATTACHMENT', message: 'Invalid Gmail attachment parameters.' },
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
      if (!tokens || !hasGmailFullScope(tokens.scopes)) {
        return reply.code(403).send({
          error: {
            code: 'GMAIL_FULL_SCOPE_REQUIRED',
            message: 'Reconnect Google Workspace to download Gmail attachments.',
          },
        });
      }

      const res = await fetchFn(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
        {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(25_000),
        },
      );
      if (!res.ok) {
        return reply.code(502).send({
          error: {
            code: 'GMAIL_ATTACHMENT_ERROR',
            message: 'Could not download Gmail attachment.',
          },
        });
      }
      const data = (await res.json()) as { data?: string };
      if (!data.data) {
        return reply.code(404).send({
          error: { code: 'ATTACHMENT_EMPTY', message: 'Attachment data was empty.' },
        });
      }
      const buf = Buffer.from(decodeBase64UrlToBase64(data.data), 'base64');
      return reply
        .code(200)
        .header('Content-Type', mimeType)
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'no-store')
        .send(buf);
    },
  );

  // Send a rich HTML + plain-text email (with optional file attachments) directly via Gmail API.
  app.post(
    '/v1/integrations/google/gmail/send',
    { bodyLimit: 16 * 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = sendMailSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_EMAIL',
            message: parsed.error.issues[0]?.message ?? 'Enter a valid recipient and subject.',
          },
        });
      }

      const totalAttachmentB64 = (parsed.data.attachments ?? []).reduce(
        (sum, att) => sum + att.contentBase64.length,
        0,
      );
      if (totalAttachmentB64 > 14_500_000) {
        return reply.code(413).send({
          error: {
            code: 'ATTACHMENTS_TOO_LARGE',
            message: 'Total attachment size must stay under 10 MB.',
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
      if (!tokens || !hasGmailSendScope(tokens.scopes)) {
        return reply.code(403).send({
          error: {
            code: 'GMAIL_SEND_SCOPE_REQUIRED',
            message: 'Reconnect Google Workspace to send emails directly from DayFlow.',
          },
        });
      }

      const raw = buildMimeRawMessage(parsed.data);
      const res = await fetchFn('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          raw,
          ...(parsed.data.threadId ? { threadId: parsed.data.threadId } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        return reply.code(502).send({
          error: { code: 'GMAIL_SEND_ERROR', message: 'Could not send email through Gmail.' },
        });
      }
      const sent = (await res.json()) as { id?: string; threadId?: string };
      return reply.code(201).send({
        sent: true,
        id: sent.id ?? newUlid(),
        threadId: sent.threadId ?? parsed.data.threadId ?? '',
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
