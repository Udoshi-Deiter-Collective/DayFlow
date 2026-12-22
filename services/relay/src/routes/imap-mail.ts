import type { FastifyInstance } from 'fastify';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import { decryptSecret, encryptSecret, unwrapDek } from '../crypto/envelope.js';
import { newUlid } from '../crypto/ulid.js';
import {
  assertPublicMailHost,
  fetchImapFolderSummary,
  fetchImapFullMessage,
  type ImapActionKind,
  type ImapFolderKind,
  type ImapMessageSummary,
  type ImapServerConfig,
  type ParsedMimeMessage,
  performImapMessageAction,
  validateMailHostSyntax,
  verifyImapConnection,
} from '../mail/imap-client.js';

const IMAP_PROVIDER_KEY = 'custom_mail_accounts';
const TOKEN_PURPOSE = 'custom-mail-accounts-v1';
const MAX_ACCOUNTS_PER_USER = 6;

export interface StoredImapAccount {
  readonly id: string;
  readonly label: string;
  readonly preset: string;
  readonly email: string;
  readonly username: string;
  readonly password: string;
  readonly imapHost: string;
  readonly imapPort: number;
  readonly imapSecure: boolean;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly smtpSecure: boolean;
  readonly connectedAt: string;
}

export interface PublicImapAccount {
  readonly id: string;
  readonly label: string;
  readonly preset: string;
  readonly email: string;
  readonly imapHost: string;
  readonly imapPort: number;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly connectedAt: string;
}

export interface SmtpSendPayload {
  readonly from: string;
  readonly to: string;
  readonly cc?: string | undefined;
  readonly subject: string;
  readonly text: string;
  readonly html?: string | undefined;
  readonly inReplyTo?: string | undefined;
  readonly attachments?:
    | ReadonlyArray<{ filename: string; contentType: string; content: Buffer }>
    | undefined;
}

export interface ImapMailTransport {
  readonly verifyImap: (cfg: ImapServerConfig) => Promise<{ foldersCount: number }>;
  readonly verifySmtp: (cfg: {
    host: string;
    port: number;
    secure: boolean;
    username: string;
    password: string;
  }) => Promise<void>;
  readonly listFolder: (
    cfg: ImapServerConfig,
    folder: ImapFolderKind,
    max: number,
  ) => Promise<{
    unreadEstimate: number;
    messages: readonly ImapMessageSummary[];
    folderName: string;
  }>;
  readonly getFullMessage: (
    cfg: ImapServerConfig,
    uid: string,
    folder: string,
  ) => Promise<ParsedMimeMessage | null>;
  readonly performAction: (
    cfg: ImapServerConfig,
    uid: string,
    action: ImapActionKind,
    folder: string,
  ) => Promise<void>;
  readonly sendSmtp: (
    cfg: {
      host: string;
      port: number;
      secure: boolean;
      username: string;
      password: string;
    },
    mail: SmtpSendPayload,
  ) => Promise<{ messageId: string }>;
}

function createLiveImapTransport(): ImapMailTransport {
  return {
    verifyImap: verifyImapConnection,
    async verifySmtp(cfg) {
      const verified = await assertPublicMailHost(cfg.host, cfg.port, 'smtp');
      const transporter = nodemailer.createTransport({
        host: verified.address,
        port: verified.port,
        secure: cfg.secure,
        requireTLS: true,
        tls: { servername: verified.host, minVersion: 'TLSv1.2' },
        auth: { user: cfg.username, pass: cfg.password },
        connectionTimeout: 15_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      });
      try {
        await transporter.verify();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'SMTP verification failed';
        throw new Error(`SMTP login failed: ${msg.slice(0, 160)}`);
      } finally {
        transporter.close();
      }
    },
    listFolder: fetchImapFolderSummary,
    getFullMessage: fetchImapFullMessage,
    performAction: performImapMessageAction,
    async sendSmtp(cfg, mail) {
      const verified = await assertPublicMailHost(cfg.host, cfg.port, 'smtp');
      const transporter = nodemailer.createTransport({
        host: verified.address,
        port: verified.port,
        secure: cfg.secure,
        requireTLS: true,
        tls: { servername: verified.host, minVersion: 'TLSv1.2' },
        auth: { user: cfg.username, pass: cfg.password },
        connectionTimeout: 15_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
      });
      try {
        const info = await transporter.sendMail({
          from: mail.from,
          to: mail.to,
          ...(mail.cc?.trim() ? { cc: mail.cc.trim() } : {}),
          subject: mail.subject,
          text: mail.text,
          ...(mail.html?.trim() ? { html: mail.html } : {}),
          ...(mail.inReplyTo?.trim()
            ? { inReplyTo: mail.inReplyTo.trim(), references: mail.inReplyTo.trim() }
            : {}),
          ...(mail.attachments && mail.attachments.length > 0
            ? {
                attachments: mail.attachments.map((a) => ({
                  filename: a.filename,
                  contentType: a.contentType,
                  content: a.content,
                })),
              }
            : {}),
        });
        return { messageId: String(info.messageId ?? newUlid()) };
      } finally {
        transporter.close();
      }
    },
  };
}

const connectImapSchema = z.object({
  label: z.string().trim().min(1).max(60),
  preset: z.string().trim().max(40).default('custom'),
  email: z.string().trim().email().max(180),
  username: z.string().trim().max(180).optional(),
  password: z.string().min(1).max(256),
  imapHost: z.string().trim().min(3).max(253),
  imapPort: z.coerce.number().int().default(993),
  imapSecure: z.boolean().optional(),
  smtpHost: z.string().trim().min(3).max(253),
  smtpPort: z.coerce.number().int().default(465),
  smtpSecure: z.boolean().optional(),
});

const imapActionSchema = z.object({
  accountId: z.string().trim().min(4).max(80),
  uid: z.string().trim().regex(/^\d+$/),
  folder: z.string().trim().max(120).optional(),
  action: z.enum(['markRead', 'markUnread', 'star', 'unstar', 'archive', 'trash']),
});

const imapAttachmentSchema = z.object({
  filename: z.string().trim().min(1).max(180),
  contentType: z.string().trim().min(1).max(120).default('application/octet-stream'),
  contentBase64: z.string().min(1).max(14_000_000),
});

const imapSendSchema = z.object({
  accountId: z.string().trim().min(4).max(80),
  to: z.string().trim().min(3).max(400),
  cc: z.string().trim().max(400).optional(),
  subject: z.string().trim().min(1).max(240),
  text: z.string().max(40_000),
  html: z.string().max(120_000).optional(),
  inReplyTo: z.string().trim().max(256).optional(),
  attachments: z.array(imapAttachmentSchema).max(8).optional(),
});

function toPublicAccount(a: StoredImapAccount): PublicImapAccount {
  return {
    id: a.id,
    label: a.label,
    preset: a.preset,
    email: a.email,
    imapHost: a.imapHost,
    imapPort: a.imapPort,
    smtpHost: a.smtpHost,
    smtpPort: a.smtpPort,
    connectedAt: a.connectedAt,
  };
}

function toImapConfig(a: StoredImapAccount): ImapServerConfig {
  return {
    host: a.imapHost,
    port: a.imapPort,
    secure: a.imapSecure,
    username: a.username,
    password: a.password,
  };
}

function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[\r\n"\\]/g, '_')
    .replace(/[^\x20-\x7E]/g, '_')
    .trim()
    .slice(0, 160);
  return cleaned || 'attachment';
}

async function loadAccounts(
  ctx: AuthContext,
  accountId: string,
): Promise<{ accounts: StoredImapAccount[]; dek: Buffer } | null> {
  const account = await ctx.repo.getAccount(accountId);
  if (!account) return null;
  const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, accountId);
  const record = await ctx.repo.getOAuthToken(accountId, IMAP_PROVIDER_KEY);
  if (!record) return { accounts: [], dek };
  try {
    const plain = decryptSecret(dek, record.ciphertext, accountId, TOKEN_PURPOSE);
    const parsed = JSON.parse(plain.toString('utf8')) as { accounts?: StoredImapAccount[] };
    return {
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      dek,
    };
  } catch {
    return { accounts: [], dek };
  }
}

async function saveAccounts(
  ctx: AuthContext,
  accountId: string,
  dek: Buffer,
  accounts: readonly StoredImapAccount[],
): Promise<void> {
  if (accounts.length === 0) {
    await ctx.repo.deleteOAuthToken(accountId, IMAP_PROVIDER_KEY);
    return;
  }
  const ciphertext = encryptSecret(
    dek,
    Buffer.from(JSON.stringify({ accounts }), 'utf8'),
    accountId,
    TOKEN_PURPOSE,
  );
  await ctx.repo.upsertOAuthToken(accountId, {
    provider: IMAP_PROVIDER_KEY,
    ciphertext,
    scopes: ['imap', 'smtp'],
  });
}

export function registerImapMailRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  transport: ImapMailTransport = createLiveImapTransport(),
): void {
  // Status: lists connected custom IMAP/SMTP accounts (zero secrets exposed).
  app.get(
    '/v1/integrations/imap/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const authHeader = request.headers.authorization;
      if (!authHeader?.startsWith('Bearer ')) {
        return reply.code(200).send({ configured: true, connected: false, accounts: [] });
      }
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const loaded = await loadAccounts(ctx, principal.accountId);
      const list = (loaded?.accounts ?? []).map(toPublicAccount);
      return reply.code(200).send({
        configured: true,
        connected: list.length > 0,
        accounts: list,
      });
    },
  );

  // Connect & verify an IMAP/SMTP account (Apple iCloud, Hostinger, Fastmail, Zoho, custom).
  app.post(
    '/v1/integrations/imap/accounts',
    { config: { rateLimit: { max: 15, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = connectImapSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_IMAP_CONFIG',
            message: parsed.error.issues[0]?.message ?? 'Enter valid IMAP and SMTP credentials.',
          },
        });
      }

      const d = parsed.data;
      const imapCheck = validateMailHostSyntax(d.imapHost, d.imapPort, 'imap');
      if (!imapCheck.ok) {
        return reply.code(400).send({
          error: { code: 'INVALID_IMAP_HOST', message: imapCheck.error },
        });
      }
      const smtpCheck = validateMailHostSyntax(d.smtpHost, d.smtpPort, 'smtp');
      if (!smtpCheck.ok) {
        return reply.code(400).send({
          error: { code: 'INVALID_SMTP_HOST', message: smtpCheck.error },
        });
      }

      const username = d.username?.trim() || d.email;
      const imapSecure = d.imapSecure ?? d.imapPort === 993;
      const smtpSecure = d.smtpSecure ?? d.smtpPort === 465;

      try {
        await transport.verifyImap({
          host: imapCheck.host,
          port: imapCheck.port,
          secure: imapSecure,
          username,
          password: d.password,
        });
      } catch (err) {
        return reply.code(400).send({
          error: {
            code: 'IMAP_VERIFY_FAILED',
            message: err instanceof Error ? err.message : 'Could not sign in to IMAP server.',
          },
        });
      }

      try {
        await transport.verifySmtp({
          host: smtpCheck.host,
          port: smtpCheck.port,
          secure: smtpSecure,
          username,
          password: d.password,
        });
      } catch (err) {
        return reply.code(400).send({
          error: {
            code: 'SMTP_VERIFY_FAILED',
            message: err instanceof Error ? err.message : 'Could not sign in to SMTP server.',
          },
        });
      }

      const loaded = await loadAccounts(ctx, principal.accountId);
      if (!loaded) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      const existingIdx = loaded.accounts.findIndex(
        (a) =>
          a.email.toLowerCase() === d.email.toLowerCase() &&
          a.imapHost.toLowerCase() === imapCheck.host.toLowerCase(),
      );
      if (existingIdx === -1 && loaded.accounts.length >= MAX_ACCOUNTS_PER_USER) {
        return reply.code(400).send({
          error: {
            code: 'IMAP_ACCOUNT_LIMIT',
            message: `You can connect up to ${MAX_ACCOUNTS_PER_USER} custom IMAP/SMTP accounts.`,
          },
        });
      }

      const stored: StoredImapAccount = {
        id: existingIdx >= 0 ? (loaded.accounts[existingIdx]?.id ?? newUlid()) : newUlid(),
        label: d.label,
        preset: d.preset,
        email: d.email,
        username,
        password: d.password,
        imapHost: imapCheck.host,
        imapPort: imapCheck.port,
        imapSecure,
        smtpHost: smtpCheck.host,
        smtpPort: smtpCheck.port,
        smtpSecure,
        connectedAt: new Date().toISOString(),
      };

      const nextList = [...loaded.accounts];
      if (existingIdx >= 0) {
        nextList[existingIdx] = stored;
      } else {
        nextList.push(stored);
      }

      await saveAccounts(ctx, principal.accountId, loaded.dek, nextList);
      await ctx.repo.appendAuditEvent(principal.accountId, {
        id: newUlid(),
        deviceId: null,
        eventType: 'integration.imap.connected',
        ipHash: null,
        metadata: { preset: stored.preset, imapHost: stored.imapHost },
      });

      return reply.code(201).send({
        account: toPublicAccount(stored),
        accounts: nextList.map(toPublicAccount),
      });
    },
  );

  // Disconnect one custom IMAP/SMTP account.
  app.delete(
    '/v1/integrations/imap/accounts/:accountKey',
    { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const key = ((request.params ?? {}) as { accountKey?: string }).accountKey?.trim() ?? '';
      const loaded = await loadAccounts(ctx, principal.accountId);
      if (!loaded) {
        return reply.code(200).send({ disconnected: true, accounts: [] });
      }
      const next = loaded.accounts.filter((a) => a.id !== key);
      await saveAccounts(ctx, principal.accountId, loaded.dek, next);
      return reply.code(200).send({
        disconnected: true,
        accounts: next.map(toPublicAccount),
      });
    },
  );

  // Unified summary across all connected IMAP/SMTP accounts (headers + preview, zero persistence).
  app.get(
    '/v1/integrations/imap/mail/summary',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const loaded = await loadAccounts(ctx, principal.accountId);
      const accounts = loaded?.accounts ?? [];
      if (accounts.length === 0) {
        return reply.code(200).send({ unreadEstimate: 0, unreadByAccount: {}, messages: [] });
      }

      const q = (request.query ?? {}) as Record<string, unknown>;
      const rawFolder = typeof q['folder'] === 'string' ? q['folder'].toLowerCase() : 'inbox';
      const folder: ImapFolderKind =
        rawFolder === 'unread' || rawFolder === 'starred' || rawFolder === 'sent'
          ? rawFolder
          : 'inbox';
      const maxPerAccount = Math.min(20, Math.max(4, Number(q['max'] ?? 16) || 16));

      const results = await Promise.all(
        accounts.map(async (acc) => {
          try {
            const res = await transport.listFolder(toImapConfig(acc), folder, maxPerAccount);
            return { acc, res, error: null as string | null };
          } catch (err) {
            request.log.warn(
              {
                accountId: acc.id,
                host: acc.imapHost,
                err: err instanceof Error ? err.message : '',
              },
              'IMAP summary fetch failed',
            );
            return {
              acc,
              res: {
                unreadEstimate: 0,
                messages: [] as readonly ImapMessageSummary[],
                folderName: 'INBOX',
              },
              error: err instanceof Error ? err.message : 'IMAP sync failed',
            };
          }
        }),
      );

      let totalUnread = 0;
      const unreadByAccount: Record<string, number> = {};
      const messages = results.flatMap(({ acc, res }) => {
        totalUnread += res.unreadEstimate;
        unreadByAccount[acc.id] = res.unreadEstimate;
        return res.messages.map((m) => ({
          id: m.uid,
          accountId: acc.id,
          accountLabel: acc.label,
          accountEmail: acc.email,
          folder: m.folder,
          from: m.from,
          to: m.to,
          cc: m.cc,
          subject: m.subject,
          date: m.date,
          snippet: m.snippet,
          unread: m.unread,
          starred: m.starred,
          hasUnsubscribe: m.hasUnsubscribe,
          messageIdHeader: m.messageIdHeader,
          source: 'imap' as const,
          url: '',
        }));
      });

      messages.sort((a, b) => {
        const ta = Date.parse(a.date);
        const tb = Date.parse(b.date);
        if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
        return b.date.localeCompare(a.date);
      });

      return reply.code(200).send({
        unreadEstimate: totalUnread,
        unreadByAccount,
        messages,
      });
    },
  );

  // On-demand full RFC 822 Rich HTML body reader for any connected IMAP account.
  app.get(
    '/v1/integrations/imap/mail/message',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const q = (request.query ?? {}) as Record<string, unknown>;
      const accountKey = typeof q['accountId'] === 'string' ? q['accountId'].trim() : '';
      const uid = typeof q['uid'] === 'string' ? q['uid'].trim() : '';
      const folder =
        typeof q['folder'] === 'string' && q['folder'].trim() ? q['folder'].trim() : 'INBOX';

      if (!accountKey || !/^\d+$/.test(uid)) {
        return reply.code(400).send({
          error: { code: 'INVALID_MESSAGE_PARAMS', message: 'Invalid IMAP message parameters.' },
        });
      }

      const loaded = await loadAccounts(ctx, principal.accountId);
      const target = loaded?.accounts.find((a) => a.id === accountKey);
      if (!target) {
        return reply.code(404).send({
          error: { code: 'IMAP_ACCOUNT_NOT_FOUND', message: 'Connected mail account not found.' },
        });
      }

      try {
        const parsed = await transport.getFullMessage(toImapConfig(target), uid, folder);
        if (!parsed) {
          return reply.code(404).send({
            error: { code: 'MESSAGE_NOT_FOUND', message: 'Message could not be found on server.' },
          });
        }
        const downloadable = parsed.attachments
          .filter((a) => !a.isInline)
          .map((a) => ({
            id: a.id,
            name: a.name,
            mimeType: a.mimeType,
            size: a.size,
          }));
        return reply.code(200).send({
          id: uid,
          subject: parsed.subject,
          date: parsed.date,
          messageIdHeader: parsed.messageIdHeader,
          contentType: parsed.html ? 'html' : 'text',
          content: parsed.html || parsed.text || parsed.snippet,
          plainText: parsed.text || parsed.snippet,
          snippet: parsed.snippet,
          url: '',
          hasAttachments: downloadable.length > 0,
          attachments: downloadable.slice(0, 20),
        });
      } catch (err) {
        return reply.code(502).send({
          error: {
            code: 'IMAP_READ_ERROR',
            message: err instanceof Error ? err.message : 'Could not load IMAP message body.',
          },
        });
      }
    },
  );

  // Stream a binary attachment from an IMAP message directly to the browser.
  app.get(
    '/v1/integrations/imap/mail/attachment',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const q = (request.query ?? {}) as Record<string, unknown>;
      const accountKey = typeof q['accountId'] === 'string' ? q['accountId'].trim() : '';
      const uid = typeof q['uid'] === 'string' ? q['uid'].trim() : '';
      const attachmentId = typeof q['attachmentId'] === 'string' ? q['attachmentId'].trim() : '';
      const folder =
        typeof q['folder'] === 'string' && q['folder'].trim() ? q['folder'].trim() : 'INBOX';

      if (!accountKey || !/^\d+$/.test(uid) || !attachmentId) {
        return reply.code(400).send({
          error: { code: 'INVALID_ATTACHMENT', message: 'Invalid IMAP attachment parameters.' },
        });
      }

      const loaded = await loadAccounts(ctx, principal.accountId);
      const target = loaded?.accounts.find((a) => a.id === accountKey);
      if (!target) {
        return reply.code(404).send({
          error: { code: 'IMAP_ACCOUNT_NOT_FOUND', message: 'Connected mail account not found.' },
        });
      }

      try {
        const parsed = await transport.getFullMessage(toImapConfig(target), uid, folder);
        const att = parsed?.attachments.find((a) => a.id === attachmentId);
        if (!att) {
          return reply.code(404).send({
            error: { code: 'ATTACHMENT_NOT_FOUND', message: 'Attachment not found in message.' },
          });
        }
        const safeName = sanitizeFilename(att.name);
        return reply
          .code(200)
          .header('Content-Type', att.mimeType || 'application/octet-stream')
          .header('Content-Disposition', `attachment; filename="${safeName}"`)
          .header('X-Content-Type-Options', 'nosniff')
          .header('Cache-Control', 'no-store')
          .send(att.content);
      } catch (err) {
        return reply.code(502).send({
          error: {
            code: 'IMAP_ATTACHMENT_ERROR',
            message: err instanceof Error ? err.message : 'Could not download IMAP attachment.',
          },
        });
      }
    },
  );

  // Sync IMAP actions (markRead, markUnread, star, unstar, archive, trash).
  app.patch(
    '/v1/integrations/imap/mail/message',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = imapActionSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: { code: 'INVALID_MAIL_ACTION', message: 'Invalid IMAP mail action payload.' },
        });
      }

      const loaded = await loadAccounts(ctx, principal.accountId);
      const target = loaded?.accounts.find((a) => a.id === parsed.data.accountId);
      if (!target) {
        return reply.code(404).send({
          error: { code: 'IMAP_ACCOUNT_NOT_FOUND', message: 'Connected mail account not found.' },
        });
      }

      try {
        await transport.performAction(
          toImapConfig(target),
          parsed.data.uid,
          parsed.data.action,
          parsed.data.folder || 'INBOX',
        );
        return reply.code(200).send({
          ok: true,
          id: parsed.data.uid,
          action: parsed.data.action,
        });
      } catch (err) {
        return reply.code(502).send({
          error: {
            code: 'IMAP_ACTION_ERROR',
            message: err instanceof Error ? err.message : 'Could not update IMAP message.',
          },
        });
      }
    },
  );

  // Send rich HTML + plain-text email (with attachments up to 10 MB) directly via SMTP.
  app.post(
    '/v1/integrations/imap/mail/send',
    { bodyLimit: 16 * 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = imapSendSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_EMAIL',
            message: parsed.error.issues[0]?.message ?? 'Enter a valid recipient and subject.',
          },
        });
      }

      const loaded = await loadAccounts(ctx, principal.accountId);
      const target = loaded?.accounts.find((a) => a.id === parsed.data.accountId);
      if (!target) {
        return reply.code(404).send({
          error: { code: 'IMAP_ACCOUNT_NOT_FOUND', message: 'Connected mail account not found.' },
        });
      }

      const decodedAttachments = (parsed.data.attachments ?? []).map((att) => ({
        filename: sanitizeFilename(att.filename),
        contentType: att.contentType || 'application/octet-stream',
        content: Buffer.from(att.contentBase64.replace(/\s+/g, ''), 'base64'),
      }));
      const totalBytes = decodedAttachments.reduce((sum, a) => sum + a.content.byteLength, 0);
      if (totalBytes > 10 * 1024 * 1024) {
        return reply.code(413).send({
          error: {
            code: 'ATTACHMENTS_TOO_LARGE',
            message: 'Total attachment size must stay under 10 MB.',
          },
        });
      }

      try {
        const result = await transport.sendSmtp(
          {
            host: target.smtpHost,
            port: target.smtpPort,
            secure: target.smtpSecure,
            username: target.username,
            password: target.password,
          },
          {
            from: target.email,
            to: parsed.data.to,
            cc: parsed.data.cc,
            subject: parsed.data.subject,
            text: parsed.data.text,
            html: parsed.data.html,
            inReplyTo: parsed.data.inReplyTo,
            attachments: decodedAttachments,
          },
        );
        return reply.code(201).send({ sent: true, id: result.messageId });
      } catch (err) {
        return reply.code(502).send({
          error: {
            code: 'SMTP_SEND_ERROR',
            message: err instanceof Error ? err.message : 'Could not send email via SMTP.',
          },
        });
      }
    },
  );
}
