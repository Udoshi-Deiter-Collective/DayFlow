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
export const MS_MAIL_READWRITE_SCOPE = 'Mail.ReadWrite';
export const MS_MAIL_SEND_SCOPE = 'Mail.Send';
export const MS_CALENDAR_SCOPE = 'Calendars.ReadWrite';
export const MS_FILES_SCOPE = 'Files.Read';
export const MS_TEAMS_CHAT_SCOPE = 'Chat.Read';

const msMailAttachmentSchema = z.object({
  filename: z.string().trim().min(1).max(180),
  contentType: z.string().trim().min(1).max(120).default('application/octet-stream'),
  contentBase64: z.string().min(1).max(14_000_000),
});

const msMailActionSchema = z.object({
  action: z.enum(['markRead', 'markUnread', 'star', 'unstar', 'archive', 'trash']),
});

const msSendMailSchema = z.object({
  to: z.string().trim().min(3).max(400),
  cc: z.string().trim().max(400).optional(),
  subject: z.string().trim().min(1).max(240),
  text: z.string().max(40_000),
  html: z.string().max(120_000).optional(),
  attachments: z.array(msMailAttachmentSchema).max(8).optional(),
});

function sanitizeMsDownloadFilename(name: string): string {
  const cleaned = name
    .replace(/[\r\n"\\]/g, '_')
    .replace(/[^\x20-\x7E]/g, '_')
    .trim()
    .slice(0, 160);
  return cleaned || 'attachment';
}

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
  description: z.string().trim().max(2000).optional(),
  location: z.string().trim().max(200).optional(),
  allDay: z.boolean().optional(),
  attendees: z.array(z.string().trim().email()).max(20).optional(),
  isOnlineMeeting: z.boolean().optional(),
});

const updateEventSchema = z.object({
  summary: z.string().trim().min(1).max(200).optional(),
  start: z.string().trim().min(10).max(40).optional(),
  end: z.string().trim().min(10).max(40).optional(),
  description: z.string().trim().max(2000).optional(),
  location: z.string().trim().max(200).optional(),
  allDay: z.boolean().optional(),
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

function hasMsMailRead(scopes: readonly string[]): boolean {
  return hasScope(scopes, MS_MAIL_READWRITE_SCOPE) || hasScope(scopes, MS_MAIL_SCOPE);
}

function hasMsMailWrite(scopes: readonly string[]): boolean {
  return hasScope(scopes, MS_MAIL_READWRITE_SCOPE);
}

function hasMsMailSend(scopes: readonly string[]): boolean {
  return hasScope(scopes, MS_MAIL_SEND_SCOPE);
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
          mailWrite: false,
          mailSend: false,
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
          mailWrite: false,
          mailSend: false,
          calendar: false,
          drive: false,
          teams: false,
        });
      }
      return reply.code(200).send({
        configured,
        connected: true,
        email: loaded.tokens.email,
        mail: hasMsMailRead(loaded.tokens.scopes),
        mailWrite: hasMsMailWrite(loaded.tokens.scopes),
        mailSend: hasMsMailSend(loaded.tokens.scopes),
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
      if (body.mail !== false) scopes.push(MS_MAIL_READWRITE_SCOPE, MS_MAIL_SEND_SCOPE);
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

  // Outlook Mail summary (headers + bodyPreview only — never persisted).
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
      if (!tokens || !hasMsMailRead(tokens.scopes)) {
        return reply.code(404).send({
          error: { code: 'OUTLOOK_MAIL_NOT_CONNECTED', message: 'Outlook Mail is not connected.' },
        });
      }

      const q = (request.query ?? {}) as Record<string, unknown>;
      const rawFolder = typeof q['folder'] === 'string' ? q['folder'].toLowerCase() : 'unread';
      const folder =
        rawFolder === 'inbox' ||
        rawFolder === 'flagged' ||
        rawFolder === 'starred' ||
        rawFolder === 'sent'
          ? rawFolder
          : 'unread';
      const maxCount = Math.min(
        25,
        Math.max(1, Number(q['max'] ?? (folder === 'unread' ? 8 : 20)) || 20),
      );

      const params: Record<string, string> = {
        $top: String(maxCount),
        $orderby: 'receivedDateTime desc',
        $select:
          'id,conversationId,subject,from,toRecipients,ccRecipients,receivedDateTime,bodyPreview,webLink,isRead,importance,hasAttachments,flag,categories',
      };
      if (folder === 'unread') {
        params['$filter'] = 'isRead eq false';
      } else if (folder === 'flagged' || folder === 'starred') {
        params['$filter'] = "flag/flagStatus eq 'flagged'";
      }
      const folderPath = folder === 'sent' ? 'sentitems' : 'inbox';
      const qs = new URLSearchParams(params);
      const res = await fetchFn(
        `https://graph.microsoft.com/v1.0/me/mailFolders/${folderPath}/messages?${qs.toString()}`,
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
      type Recipient = { emailAddress?: { name?: string; address?: string } };
      const formatRecipients = (list?: Recipient[]): string =>
        (list ?? [])
          .slice(0, 8)
          .map((r) => {
            const addr = r.emailAddress;
            if (!addr) return '';
            return addr.name && addr.address
              ? `${addr.name} <${addr.address}>`
              : (addr.address ?? addr.name ?? '');
          })
          .filter(Boolean)
          .join(', ')
          .slice(0, 220);

      const data = (await res.json()) as {
        value?: Array<{
          id?: string;
          conversationId?: string;
          subject?: string;
          receivedDateTime?: string;
          bodyPreview?: string;
          webLink?: string;
          isRead?: boolean;
          importance?: string;
          hasAttachments?: boolean;
          flag?: { flagStatus?: string };
          categories?: string[];
          from?: Recipient;
          toRecipients?: Recipient[];
          ccRecipients?: Recipient[];
        }>;
      };
      const messages = (data.value ?? []).map((m) => {
        const sender = m.from?.emailAddress;
        const fromLabel = sender?.name
          ? `${sender.name}${sender.address ? ` <${sender.address}>` : ''}`
          : (sender?.address ?? 'Unknown sender');
        return {
          id: m.id ?? newUlid(),
          threadId: m.conversationId ?? m.id ?? newUlid(),
          from: fromLabel.slice(0, 140),
          to: formatRecipients(m.toRecipients),
          cc: formatRecipients(m.ccRecipients),
          subject: (m.subject ?? '(No subject)').slice(0, 200),
          date: (m.receivedDateTime ?? '').slice(0, 64),
          snippet: (m.bodyPreview ?? '').slice(0, 300),
          unread: m.isRead === undefined ? folder === 'unread' : !m.isRead,
          starred: m.flag?.flagStatus === 'flagged',
          importance: (m.importance ?? 'normal').toLowerCase(),
          hasAttachments: Boolean(m.hasAttachments),
          labels: Array.isArray(m.categories) ? m.categories.slice(0, 10) : [],
          url: m.webLink ?? 'https://outlook.office.com/mail/',
        };
      });
      const unreadEstimate =
        folder === 'unread' ? messages.length : messages.filter((m) => m.unread).length;
      return reply.code(200).send({
        unreadEstimate,
        messages,
      });
    },
  );

  // On-demand single Outlook message body fetch (never persisted; read-through proxy).
  // Accepts `?id=<graphMessageId>` (safe for 152+ char Base64 Graph IDs containing `/` and `=`)
  // as well as the legacy `/:messageId` path parameter.
  const handleGetMicrosoftMailBody = async (
    request: import('fastify').FastifyRequest,
    reply: import('fastify').FastifyReply,
  ) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return;

    const paramId = ((request.params ?? {}) as { messageId?: string }).messageId?.trim() ?? '';
    const queryId = ((request.query ?? {}) as { id?: string }).id?.trim() ?? '';
    const messageId = queryId || paramId;
    if (!messageId || messageId.length > 512) {
      return reply.code(400).send({
        error: { code: 'INVALID_MESSAGE_ID', message: 'Invalid Outlook message ID.' },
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
    if (!tokens || !hasMsMailRead(tokens.scopes)) {
      return reply.code(404).send({
        error: { code: 'OUTLOOK_MAIL_NOT_CONNECTED', message: 'Outlook Mail is not connected.' },
      });
    }

    const qs = new URLSearchParams({
      $select:
        'id,subject,from,toRecipients,ccRecipients,receivedDateTime,body,bodyPreview,webLink,isRead,importance,hasAttachments',
    });
    const res = await fetchFn(
      `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}?${qs.toString()}`,
      {
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) {
      return reply.code(502).send({
        error: { code: 'MICROSOFT_MAIL_ERROR', message: 'Could not load Outlook message body.' },
      });
    }
    const m = (await res.json()) as {
      id?: string;
      subject?: string;
      receivedDateTime?: string;
      bodyPreview?: string;
      webLink?: string;
      isRead?: boolean;
      importance?: string;
      hasAttachments?: boolean;
      body?: { contentType?: string; content?: string };
    };
    let content = (m.body?.content ?? m.bodyPreview ?? '').slice(0, 260_000);
    const attachments: Array<{ id: string; name: string; mimeType: string; size: number }> = [];

    // Fetch attachment metadata & resolve inline cid: images so embedded media renders cleanly.
    if (m.hasAttachments || /cid:/i.test(content)) {
      try {
        const attRes = await fetchFn(
          `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}/attachments?$top=15`,
          {
            headers: { Authorization: `Bearer ${tokens.accessToken}` },
            signal: AbortSignal.timeout(8_000),
          },
        );
        if (attRes.ok) {
          const attData = (await attRes.json()) as {
            value?: Array<{
              id?: string;
              name?: string;
              contentType?: string;
              size?: number;
              isInline?: boolean;
              contentId?: string;
              contentBytes?: string;
            }>;
          };
          for (const att of attData.value ?? []) {
            const mime = (att.contentType ?? 'application/octet-stream').toLowerCase();
            if (att.isInline && att.contentId && att.contentBytes && mime.startsWith('image/')) {
              if (att.contentBytes.length <= 300_000) {
                const cid = att.contentId.replace(/^<|>$/g, '').trim();
                const escapedCid = cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                content = content.replace(
                  new RegExp(`cid:${escapedCid}`, 'gi'),
                  `data:${mime};base64,${att.contentBytes}`,
                );
              }
            } else if (att.name) {
              attachments.push({
                id: att.id ?? att.name,
                name: att.name.slice(0, 160),
                mimeType: mime,
                size: Number(att.size ?? 0),
              });
            }
          }
        }
      } catch {
        // Non-fatal: still render message body even if inline attachments fail.
      }
    }

    return reply.code(200).send({
      id: m.id ?? messageId,
      subject: (m.subject ?? '(No subject)').slice(0, 200),
      date: (m.receivedDateTime ?? '').slice(0, 64),
      contentType: m.body?.contentType?.toLowerCase() === 'html' ? 'html' : 'text',
      content,
      snippet: (m.bodyPreview ?? '').slice(0, 300),
      url: m.webLink ?? 'https://outlook.office.com/mail/',
      hasAttachments: Boolean(m.hasAttachments) || attachments.length > 0,
      attachments: attachments.slice(0, 20),
    });
  };

  app.get(
    '/v1/integrations/microsoft/mail/message',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    handleGetMicrosoftMailBody,
  );
  app.get(
    '/v1/integrations/microsoft/mail/messages/:messageId',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    handleGetMicrosoftMailBody,
  );

  // Sync Outlook message actions (mark read/unread, flag/unflag, archive, trash).
  const handlePatchMicrosoftMail = async (
    request: import('fastify').FastifyRequest,
    reply: import('fastify').FastifyReply,
  ) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return;

    const bodyObj = (request.body ?? {}) as { id?: unknown };
    const paramId = ((request.params ?? {}) as { messageId?: string }).messageId?.trim() ?? '';
    const bodyId = typeof bodyObj.id === 'string' ? bodyObj.id.trim() : '';
    const messageId = bodyId || paramId;
    if (!messageId || messageId.length > 512) {
      return reply.code(400).send({
        error: { code: 'INVALID_MESSAGE_ID', message: 'Invalid Outlook message ID.' },
      });
    }

    const parsed = msMailActionSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: { code: 'INVALID_MAIL_ACTION', message: 'Unsupported Outlook mail action.' },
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
    if (!tokens || !hasMsMailWrite(tokens.scopes)) {
      return reply.code(403).send({
        error: {
          code: 'OUTLOOK_MAIL_WRITE_REQUIRED',
          message: 'Reconnect Microsoft 365 to sync read, flag, archive, and delete actions.',
        },
      });
    }

    const { action } = parsed.data;
    let res: Response;
    if (action === 'archive' || action === 'trash') {
      res = await fetchFn(
        `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}/move`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            destinationId: action === 'archive' ? 'archive' : 'deleteditems',
          }),
          signal: AbortSignal.timeout(12_000),
        },
      );
    } else {
      const body =
        action === 'markRead'
          ? { isRead: true }
          : action === 'markUnread'
            ? { isRead: false }
            : action === 'star'
              ? { flag: { flagStatus: 'flagged' } }
              : { flag: { flagStatus: 'notFlagged' } };
      res = await fetchFn(
        `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(12_000),
        },
      );
    }

    if (!res.ok) {
      return reply.code(502).send({
        error: { code: 'MICROSOFT_MAIL_ERROR', message: 'Could not update Outlook message.' },
      });
    }
    return reply.code(200).send({ ok: true, id: messageId, action });
  };

  app.patch(
    '/v1/integrations/microsoft/mail/message',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    handlePatchMicrosoftMail,
  );
  app.patch(
    '/v1/integrations/microsoft/mail/messages/:messageId',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    handlePatchMicrosoftMail,
  );

  // Stream an Outlook attachment directly to the browser (query params safe for long Graph IDs).
  app.get(
    '/v1/integrations/microsoft/mail/attachment',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const q = (request.query ?? {}) as Record<string, unknown>;
      const messageId = typeof q['messageId'] === 'string' ? q['messageId'].trim() : '';
      const attachmentId = typeof q['attachmentId'] === 'string' ? q['attachmentId'].trim() : '';
      if (!messageId || !attachmentId || messageId.length > 512 || attachmentId.length > 1024) {
        return reply.code(400).send({
          error: { code: 'INVALID_ATTACHMENT', message: 'Invalid Outlook attachment parameters.' },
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
      if (!tokens || !hasMsMailRead(tokens.scopes)) {
        return reply.code(404).send({
          error: { code: 'OUTLOOK_MAIL_NOT_CONNECTED', message: 'Outlook Mail is not connected.' },
        });
      }

      const res = await fetchFn(
        `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
        {
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(25_000),
        },
      );
      if (!res.ok) {
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_ATTACHMENT_ERROR',
            message: 'Could not download Outlook attachment.',
          },
        });
      }
      const att = (await res.json()) as {
        name?: string;
        contentType?: string;
        contentBytes?: string;
      };
      if (!att.contentBytes) {
        return reply.code(404).send({
          error: { code: 'ATTACHMENT_EMPTY', message: 'Attachment content is unavailable.' },
        });
      }
      const filename = sanitizeMsDownloadFilename(att.name ?? 'attachment');
      const mimeType =
        att.contentType && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(att.contentType.trim())
          ? att.contentType.trim()
          : 'application/octet-stream';
      const buf = Buffer.from(att.contentBytes, 'base64');
      return reply
        .code(200)
        .header('Content-Type', mimeType)
        .header('Content-Disposition', `attachment; filename="${filename}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'no-store')
        .send(buf);
    },
  );

  // Send a rich HTML email (with optional file attachments up to 10 MB) via Microsoft Graph.
  app.post(
    '/v1/integrations/microsoft/mail/send',
    { bodyLimit: 16 * 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = msSendMailSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_EMAIL',
            message: parsed.error.issues[0]?.message ?? 'Enter a valid recipient and subject.',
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
      if (!tokens || !hasMsMailSend(tokens.scopes)) {
        return reply.code(403).send({
          error: {
            code: 'OUTLOOK_MAIL_SEND_REQUIRED',
            message: 'Reconnect Microsoft 365 to send emails directly from DayFlow.',
          },
        });
      }

      const parseAddrs = (raw?: string) =>
        (raw ?? '')
          .split(/[,;]+/)
          .map((s) => s.trim())
          .filter((s) => s.includes('@'))
          .slice(0, 20)
          .map((address) => ({ emailAddress: { address } }));

      const toRecipients = parseAddrs(parsed.data.to);
      if (toRecipients.length === 0) {
        return reply.code(400).send({
          error: { code: 'INVALID_RECIPIENT', message: 'Enter at least one valid email address.' },
        });
      }
      const ccRecipients = parseAddrs(parsed.data.cc);

      const attachments = parsed.data.attachments ?? [];
      const decodedAttachments = attachments.map((att) => ({
        filename: sanitizeMsDownloadFilename(att.filename),
        contentType: att.contentType || 'application/octet-stream',
        contentBase64: att.contentBase64.replace(/\s+/g, ''),
        bytes: Buffer.from(att.contentBase64.replace(/\s+/g, ''), 'base64'),
      }));
      const totalRawBytes = decodedAttachments.reduce((sum, a) => sum + a.bytes.byteLength, 0);
      if (totalRawBytes > 10 * 1024 * 1024) {
        return reply.code(413).send({
          error: {
            code: 'ATTACHMENTS_TOO_LARGE',
            message: 'Total attachment size must stay under 10 MB.',
          },
        });
      }

      const baseMessage: Record<string, unknown> = {
        subject: parsed.data.subject,
        body: parsed.data.html?.trim()
          ? { contentType: 'HTML', content: parsed.data.html }
          : { contentType: 'Text', content: parsed.data.text },
        toRecipients,
        ...(ccRecipients.length > 0 ? { ccRecipients } : {}),
      };

      // Fast path: <= 3 MB total fits directly inside Graph sendMail inline attachments.
      if (totalRawBytes <= 3 * 1024 * 1024) {
        if (decodedAttachments.length > 0) {
          baseMessage['attachments'] = decodedAttachments.map((a) => ({
            '@odata.type': '#microsoft.graph.fileAttachment',
            name: a.filename,
            contentType: a.contentType,
            contentBytes: a.contentBase64,
          }));
        }
        const res = await fetchFn('https://graph.microsoft.com/v1.0/me/sendMail', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: baseMessage,
            saveToSentItems: true,
          }),
          signal: AbortSignal.timeout(25_000),
        });
        if (!res.ok && res.status !== 202) {
          return reply.code(502).send({
            error: {
              code: 'MICROSOFT_MAIL_SEND_ERROR',
              message: 'Could not send email via Outlook.',
            },
          });
        }
        return reply.code(201).send({ sent: true, id: newUlid() });
      }

      // Large attachments (> 3 MB up to 10 MB): create draft, upload via Graph upload sessions, then send.
      if (!hasMsMailWrite(tokens.scopes)) {
        return reply.code(413).send({
          error: {
            code: 'OUTLOOK_LARGE_ATTACHMENT_SCOPE',
            message:
              'Attachments over 3 MB require Outlook Mail.ReadWrite permission. Reconnect Microsoft 365 or keep files under 3 MB.',
          },
        });
      }

      const draftRes = await fetchFn('https://graph.microsoft.com/v1.0/me/messages', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${tokens.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(baseMessage),
        signal: AbortSignal.timeout(15_000),
      });
      if (!draftRes.ok) {
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_MAIL_SEND_ERROR',
            message: 'Could not prepare Outlook draft for large attachments.',
          },
        });
      }
      const draftData = (await draftRes.json()) as { id?: string };
      const draftId = draftData.id;
      if (!draftId) {
        return reply.code(502).send({
          error: { code: 'MICROSOFT_MAIL_SEND_ERROR', message: 'Outlook draft missing ID.' },
        });
      }

      for (const att of decodedAttachments) {
        if (att.bytes.byteLength <= 3 * 1024 * 1024) {
          const attRes = await fetchFn(
            `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(draftId)}/attachments`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${tokens.accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                '@odata.type': '#microsoft.graph.fileAttachment',
                name: att.filename,
                contentType: att.contentType,
                contentBytes: att.contentBase64,
              }),
              signal: AbortSignal.timeout(20_000),
            },
          );
          if (!attRes.ok) {
            return reply.code(502).send({
              error: {
                code: 'MICROSOFT_ATTACHMENT_UPLOAD_ERROR',
                message: `Could not attach "${att.filename}" to Outlook draft.`,
              },
            });
          }
        } else {
          const sessionRes = await fetchFn(
            `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(draftId)}/attachments/createUploadSession`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${tokens.accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                AttachmentItem: {
                  attachmentType: 'file',
                  name: att.filename,
                  size: att.bytes.byteLength,
                  contentType: att.contentType,
                },
              }),
              signal: AbortSignal.timeout(15_000),
            },
          );
          if (!sessionRes.ok) {
            return reply.code(502).send({
              error: {
                code: 'MICROSOFT_ATTACHMENT_UPLOAD_ERROR',
                message: `Could not open Outlook upload session for "${att.filename}".`,
              },
            });
          }
          const session = (await sessionRes.json()) as { uploadUrl?: string };
          if (!session.uploadUrl) {
            return reply.code(502).send({
              error: {
                code: 'MICROSOFT_ATTACHMENT_UPLOAD_ERROR',
                message: 'Outlook upload session missing uploadUrl.',
              },
            });
          }
          const CHUNK = 3 * 1024 * 1024;
          for (let offset = 0; offset < att.bytes.byteLength; offset += CHUNK) {
            const end = Math.min(offset + CHUNK, att.bytes.byteLength);
            const slice = att.bytes.subarray(offset, end);
            const putRes = await fetchFn(session.uploadUrl, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/octet-stream',
                'Content-Length': String(slice.byteLength),
                'Content-Range': `bytes ${offset}-${end - 1}/${att.bytes.byteLength}`,
              },
              body: new Uint8Array(slice),
              signal: AbortSignal.timeout(25_000),
            });
            if (!putRes.ok) {
              return reply.code(502).send({
                error: {
                  code: 'MICROSOFT_ATTACHMENT_UPLOAD_ERROR',
                  message: `Could not upload "${att.filename}" to Outlook.`,
                },
              });
            }
          }
        }
      }

      const sendDraftRes = await fetchFn(
        `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(draftId)}/send`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!sendDraftRes.ok && sendDraftRes.status !== 202) {
        return reply.code(502).send({
          error: {
            code: 'MICROSOFT_MAIL_SEND_ERROR',
            message: 'Could not send Outlook draft with attachments.',
          },
        });
      }
      return reply.code(201).send({ sent: true, id: draftId });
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
      const days = Math.min(90, Math.max(1, Number(q['days'] ?? 30) || 30));
      const now = new Date();
      const startDateTime = typeof q['timeMin'] === 'string' ? q['timeMin'] : now.toISOString();
      const endDateTime =
        typeof q['timeMax'] === 'string'
          ? q['timeMax']
          : new Date(now.getTime() + days * 86_400_000).toISOString();

      const qs = new URLSearchParams({
        startDateTime,
        endDateTime,
        $orderby: 'start/dateTime',
        $top: '100',
        $select:
          'id,subject,start,end,isAllDay,location,webLink,onlineMeeting,isOnlineMeeting,bodyPreview,attendees,organizer,showAs,categories',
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
          showAs?: string;
          categories?: string[];
          location?: { displayName?: string };
          onlineMeeting?: { joinUrl?: string };
          organizer?: { emailAddress?: { name?: string; address?: string } };
          attendees?: Array<{
            emailAddress?: { name?: string; address?: string };
            status?: { response?: string };
          }>;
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
        const org = ev.organizer?.emailAddress;
        return {
          id: ev.id ?? newUlid(),
          title: (ev.subject ?? 'Untitled event').slice(0, 180),
          start: startIso,
          end: endIso,
          allDay: Boolean(ev.isAllDay),
          location: loc.slice(0, 160),
          description: (ev.bodyPreview ?? '').slice(0, 1200),
          url: ev.webLink ?? 'https://outlook.office.com/calendar/',
          meetingUrl,
          organizer: org?.name || org?.address || '',
          attendees: (ev.attendees ?? []).slice(0, 20).map((a) => ({
            name: (a.emailAddress?.name ?? '').slice(0, 80),
            email: (a.emailAddress?.address ?? '').slice(0, 120),
            status: a.status?.response ?? 'none',
            self: false,
          })),
          showAs: ev.showAs ?? 'busy',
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
      const body: Record<string, unknown> = {
        subject: ev.summary,
        start: { dateTime: ev.start, timeZone: 'UTC' },
        end: { dateTime: ev.end, timeZone: 'UTC' },
        ...(ev.allDay ? { isAllDay: true } : {}),
        ...(ev.location ? { location: { displayName: ev.location } } : {}),
        ...(ev.description ? { body: { contentType: 'Text', content: ev.description } } : {}),
        ...(ev.attendees && ev.attendees.length > 0
          ? {
              attendees: ev.attendees.map((address) => ({
                emailAddress: { address },
                type: 'required',
              })),
            }
          : {}),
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
          allDay: Boolean(ev.allDay),
          location: ev.location ?? '',
          description: ev.description ?? '',
          url: created.webLink ?? 'https://outlook.office.com/calendar/',
          meetingUrl: created.onlineMeeting?.joinUrl ?? '',
          source: 'microsoft',
        },
      });
    },
  );

  // Update / reschedule / resize an Outlook Calendar event.
  // Accepts `id` in JSON body (safe for 152+ char Base64 Graph IDs) or `:eventId` path param.
  const handlePatchMicrosoftEvent = async (
    request: import('fastify').FastifyRequest,
    reply: import('fastify').FastifyReply,
  ) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return;

    const bodyObj = (request.body ?? {}) as { id?: unknown };
    const paramId = ((request.params ?? {}) as { eventId?: string }).eventId?.trim() ?? '';
    const bodyId = typeof bodyObj.id === 'string' ? bodyObj.id.trim() : '';
    const eventId = bodyId || paramId;
    if (!eventId || eventId.length > 512) {
      return reply.code(400).send({
        error: { code: 'INVALID_EVENT_ID', message: 'Invalid Outlook event ID.' },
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
    const body: Record<string, unknown> = {};
    if (ev.summary !== undefined) body['subject'] = ev.summary;
    if (ev.start !== undefined) body['start'] = { dateTime: ev.start, timeZone: 'UTC' };
    if (ev.end !== undefined) body['end'] = { dateTime: ev.end, timeZone: 'UTC' };
    if (ev.allDay !== undefined) body['isAllDay'] = ev.allDay;
    if (ev.location !== undefined) body['location'] = { displayName: ev.location };
    if (ev.description !== undefined) {
      body['body'] = { contentType: 'Text', content: ev.description };
    }

    const res = await fetchFn(
      `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(eventId)}`,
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
          code: 'MICROSOFT_CALENDAR_ERROR',
          message: 'Could not update Outlook Calendar event.',
        },
      });
    }
    const updated = (await res.json()) as {
      id?: string;
      subject?: string;
      isAllDay?: boolean;
      webLink?: string;
      bodyPreview?: string;
      location?: { displayName?: string };
      onlineMeeting?: { joinUrl?: string };
      start?: { dateTime?: string };
      end?: { dateTime?: string };
    };
    const startRaw = updated.start?.dateTime ?? ev.start ?? '';
    const endRaw = updated.end?.dateTime ?? ev.end ?? '';
    const startIso = startRaw && !startRaw.endsWith('Z') ? `${startRaw}Z` : startRaw;
    const endIso = endRaw && !endRaw.endsWith('Z') ? `${endRaw}Z` : endRaw;
    return reply.code(200).send({
      event: {
        id: updated.id ?? eventId,
        title: updated.subject ?? ev.summary ?? 'Untitled event',
        start: startIso,
        end: endIso,
        allDay: Boolean(updated.isAllDay),
        location: updated.location?.displayName ?? ev.location ?? '',
        description: (updated.bodyPreview ?? ev.description ?? '').slice(0, 1200),
        url: updated.webLink ?? 'https://outlook.office.com/calendar/',
        meetingUrl:
          updated.onlineMeeting?.joinUrl ??
          extractMeetingUrl(updated.location?.displayName, updated.bodyPreview),
        source: 'microsoft',
      },
    });
  };

  app.patch(
    '/v1/integrations/microsoft/calendar/event',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    handlePatchMicrosoftEvent,
  );
  app.patch(
    '/v1/integrations/microsoft/calendar/events/:eventId',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    handlePatchMicrosoftEvent,
  );

  // Delete an Outlook Calendar event (supports `?id=` query param or `:eventId` path param).
  const handleDeleteMicrosoftEvent = async (
    request: import('fastify').FastifyRequest,
    reply: import('fastify').FastifyReply,
  ) => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return;

    const paramId = ((request.params ?? {}) as { eventId?: string }).eventId?.trim() ?? '';
    const queryId = ((request.query ?? {}) as { id?: string }).id?.trim() ?? '';
    const eventId = queryId || paramId;
    if (!eventId || eventId.length > 512) {
      return reply.code(400).send({
        error: { code: 'INVALID_EVENT_ID', message: 'Invalid Outlook event ID.' },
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

    const res = await fetchFn(
      `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(eventId)}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokens.accessToken}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok && res.status !== 204 && res.status !== 404) {
      return reply.code(502).send({
        error: {
          code: 'MICROSOFT_CALENDAR_ERROR',
          message: 'Could not delete Outlook Calendar event.',
        },
      });
    }
    return reply.code(200).send({ deleted: true, id: eventId });
  };

  app.delete(
    '/v1/integrations/microsoft/calendar/event',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    handleDeleteMicrosoftEvent,
  );
  app.delete(
    '/v1/integrations/microsoft/calendar/events/:eventId',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    handleDeleteMicrosoftEvent,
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
