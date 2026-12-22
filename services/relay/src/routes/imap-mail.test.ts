import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryRepository } from '../db/repository.js';
import {
  extractCleanPreviewSnippet,
  parseRawMimeMessage,
  validateMailHostSyntax,
} from '../mail/imap-client.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';
import type { ImapMailTransport, SmtpSendPayload } from './imap-mail.js';

async function authenticateTestAccount(
  app: Awaited<ReturnType<typeof buildServer>>,
  mailer: ReturnType<typeof createMemoryMailer>,
) {
  const start = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/start',
    payload: { email: 'imap-user@example.com', deviceLabel: 'Desktop Chrome' },
  });
  const code = mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code ?? '';
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/verify',
    payload: { challengeId: start.json().challengeId, code, deviceLabel: 'Desktop Chrome' },
  });
  return verify.json() as { accessToken: string; account: { id: string } };
}

describe('IMAP/SMTP host validation & MIME parser', () => {
  it('validates allowed public mail hosts and blocks SSRF/private hosts and disallowed ports', () => {
    expect(validateMailHostSyntax('imap.mail.me.com', 993, 'imap')).toEqual({
      ok: true,
      host: 'imap.mail.me.com',
      port: 993,
    });
    expect(validateMailHostSyntax('imap.hostinger.com', 993, 'imap')).toEqual({
      ok: true,
      host: 'imap.hostinger.com',
      port: 993,
    });
    expect(validateMailHostSyntax('smtp.mail.me.com', 587, 'smtp')).toEqual({
      ok: true,
      host: 'smtp.mail.me.com',
      port: 587,
    });
    expect(validateMailHostSyntax('smtp.hostinger.com', 465, 'smtp')).toEqual({
      ok: true,
      host: 'smtp.hostinger.com',
      port: 465,
    });

    // Blocked private / loopback / metadata hosts
    expect(validateMailHostSyntax('localhost', 993, 'imap').ok).toBe(false);
    expect(validateMailHostSyntax('127.0.0.1', 993, 'imap').ok).toBe(false);
    expect(validateMailHostSyntax('192.168.1.10', 993, 'imap').ok).toBe(false);
    expect(validateMailHostSyntax('10.0.0.5', 465, 'smtp').ok).toBe(false);
    expect(validateMailHostSyntax('172.16.0.1', 587, 'smtp').ok).toBe(false);
    expect(validateMailHostSyntax('169.254.169.254', 993, 'imap').ok).toBe(false);
    expect(validateMailHostSyntax('::1', 993, 'imap').ok).toBe(false);
    expect(validateMailHostSyntax('mail.internal', 993, 'imap').ok).toBe(false);
    expect(validateMailHostSyntax('printer.local', 993, 'imap').ok).toBe(false);

    // Blocked non-mail ports
    expect(validateMailHostSyntax('imap.hostinger.com', 22, 'imap').ok).toBe(false);
    expect(validateMailHostSyntax('imap.hostinger.com', 80, 'imap').ok).toBe(false);
    expect(validateMailHostSyntax('smtp.hostinger.com', 25, 'smtp').ok).toBe(false);
  });

  it('parses multipart RFC 2045 MIME messages with RFC 2047 headers, cid images, and attachments', () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const pdfBytes = Buffer.from('%PDF-1.4\nDayFlow Invoice\n%%EOF', 'utf8');
    const rawMime = [
      'From: =?UTF-8?Q?Ren=C3=A9_Hostinger?= <billing@hostinger.com>',
      'To: founder@dayflow.my',
      'Subject: =?UTF-8?B?UmVjZWlwdCDigJQgQXBwbGUgJiBIb3N0aW5nZXI=?=',
      'Date: Mon, 21 Dec 2026 15:30:00 +0000',
      'Message-ID: <msg-42@hostinger.com>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="mix-bound"',
      '',
      '--mix-bound',
      'Content-Type: multipart/related; boundary="rel-bound"',
      '',
      '--rel-bound',
      'Content-Type: multipart/alternative; boundary="alt-bound"',
      '',
      '--alt-bound',
      'Content-Type: text/plain; charset="utf-8"',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Hello=20founder,=0D=0AYour=20hosting=20receipt=20is=20attached.',
      '--alt-bound',
      'Content-Type: text/html; charset="utf-8"',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      '<html><body><img src=3D"cid:logo-1@hostinger.com" /><h1>Receipt=20Ready</h1></body></html>',
      '--alt-bound--',
      '--rel-bound',
      'Content-Type: image/png; name="logo.png"',
      'Content-Transfer-Encoding: base64',
      'Content-ID: <logo-1@hostinger.com>',
      'Content-Disposition: inline; filename="logo.png"',
      '',
      pngBytes.toString('base64'),
      '--rel-bound--',
      '--mix-bound',
      'Content-Type: application/pdf; name="invoice.pdf"',
      'Content-Transfer-Encoding: base64',
      'Content-Disposition: attachment; filename="invoice.pdf"',
      '',
      pdfBytes.toString('base64'),
      '--mix-bound--',
    ].join('\r\n');

    const parsed = parseRawMimeMessage(rawMime);
    expect(parsed.from).toBe('René Hostinger <billing@hostinger.com>');
    expect(parsed.subject).toBe('Receipt — Apple & Hostinger');
    expect(parsed.messageIdHeader).toBe('<msg-42@hostinger.com>');
    expect(parsed.text).toContain('Hello founder,');
    expect(parsed.html).toContain('<h1>Receipt Ready</h1>');
    // Inline cid: image should be converted directly to a data URI
    expect(parsed.html).toContain(`data:image/png;base64,${pngBytes.toString('base64')}`);

    const inlineAtt = parsed.attachments.find((a) => a.isInline);
    const pdfAtt = parsed.attachments.find((a) => !a.isInline);
    expect(inlineAtt?.name).toBe('logo.png');
    expect(pdfAtt?.name).toBe('invoice.pdf');
    expect(pdfAtt?.mimeType).toBe('application/pdf');
    expect(pdfAtt?.content.toString('utf8')).toContain('DayFlow Invoice');
  });

  it('extracts clean inbox preview snippets from multipart quoted-printable chunks', () => {
    const rawChunk = [
      '--Apple-Mail=_ABC123',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Hey=20there,=0D=0ACan=20we=20review=20the=20Q1=20roadmap=20at=203pm?',
      '--Apple-Mail=_ABC123',
      'Content-Type: text/html; charset=utf-8',
    ].join('\r\n');

    const snippet = extractCleanPreviewSnippet(rawChunk);
    expect(snippet).toBe('Hey there, Can we review the Q1 roadmap at 3pm?');
  });
});

describe('Custom IMAP/SMTP Mail routes', () => {
  it('verifies, encrypts, lists, reads HTML/attachments, performs actions, sends via SMTP, and disconnects', async () => {
    const repo = createMemoryRepository();
    const mailer = createMemoryMailer();
    const config = loadConfig(makeValidTestEnv());

    let verifyImapCalls = 0;
    let verifySmtpCalls = 0;
    const performedActions: Array<{ host: string; uid: string; action: string; folder: string }> =
      [];
    const sentMails: Array<{ host: string; mail: SmtpSendPayload }> = [];
    const pdfBuffer = Buffer.from('%PDF-1.4\nHostinger Statement\n%%EOF', 'utf8');

    const mockTransport: ImapMailTransport = {
      async verifyImap() {
        verifyImapCalls += 1;
        return { foldersCount: 6 };
      },
      async verifySmtp() {
        verifySmtpCalls += 1;
      },
      async listFolder(cfg) {
        if (cfg.host === 'imap.mail.me.com') {
          return {
            unreadEstimate: 2,
            folderName: 'INBOX',
            messages: [
              {
                uid: '101',
                folder: 'INBOX',
                from: 'Tim <tim@apple.com>',
                to: 'me@icloud.com',
                cc: '',
                subject: 'iCloud Design Review',
                date: 'Mon, 21 Dec 2026 16:00:00 +0000',
                messageIdHeader: '<icloud-101@me.com>',
                snippet: 'Looking forward to the walkthrough.',
                unread: true,
                starred: false,
                hasUnsubscribe: false,
              },
            ],
          };
        }
        return {
          unreadEstimate: 1,
          folderName: 'INBOX',
          messages: [
            {
              uid: '205',
              folder: 'INBOX',
              from: 'Hostinger Billing <billing@hostinger.com>',
              to: 'founder@mydomain.com',
              cc: '',
              subject: 'Domain Renewal Ready',
              date: 'Mon, 21 Dec 2026 17:15:00 +0000',
              messageIdHeader: '<hostinger-205@hostinger.com>',
              snippet: 'Your domain renewal invoice is attached.',
              unread: true,
              starred: true,
              hasUnsubscribe: true,
            },
          ],
        };
      },
      async getFullMessage(_cfg, uid) {
        if (uid !== '205') return null;
        return {
          subject: 'Domain Renewal Ready',
          from: 'Hostinger Billing <billing@hostinger.com>',
          to: 'founder@mydomain.com',
          cc: '',
          date: 'Mon, 21 Dec 2026 17:15:00 +0000',
          messageIdHeader: '<hostinger-205@hostinger.com>',
          html: '<html><body><h2>Renewal Invoice</h2><p>Paid in full.</p></body></html>',
          text: 'Renewal Invoice\nPaid in full.',
          snippet: 'Renewal Invoice Paid in full.',
          attachments: [
            {
              id: 'part-1',
              name: 'logo.png',
              mimeType: 'image/png',
              size: 12,
              content: Buffer.from('fakepngbytes'),
              contentId: 'logo@hostinger',
              isInline: true,
            },
            {
              id: 'part-2',
              name: 'invoice.pdf',
              mimeType: 'application/pdf',
              size: pdfBuffer.byteLength,
              content: pdfBuffer,
              isInline: false,
            },
          ],
        };
      },
      async performAction(cfg, uid, action, folder) {
        performedActions.push({ host: cfg.host, uid, action, folder });
      },
      async sendSmtp(cfg, mail) {
        sentMails.push({ host: cfg.host, mail });
        return { messageId: '<sent-999@mydomain.com>' };
      },
    };

    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges: createMemoryChallengeStore(),
      mailer,
      imapMailTransport: mockTransport,
    });

    // 1. Anonymous status returns ready + empty accounts
    const anonStatus = await app.inject({ method: 'GET', url: '/v1/integrations/imap/status' });
    expect(anonStatus.statusCode).toBe(200);
    expect(anonStatus.json()).toEqual({ configured: true, connected: false, accounts: [] });

    const { accessToken, account } = await authenticateTestAccount(app, mailer);
    const authHeaders = { authorization: `Bearer ${accessToken}` };

    // 2. Rejects SSRF private host before calling transport
    const ssrfAttempt = await app.inject({
      method: 'POST',
      url: '/v1/integrations/imap/accounts',
      headers: authHeaders,
      payload: {
        label: 'Bad Local',
        preset: 'custom',
        email: 'a@example.com',
        password: 'secret-password-123',
        imapHost: '127.0.0.1',
        imapPort: 993,
        smtpHost: 'smtp.hostinger.com',
        smtpPort: 465,
      },
    });
    expect(ssrfAttempt.statusCode).toBe(400);
    expect(ssrfAttempt.json().error.code).toBe('INVALID_IMAP_HOST');
    expect(verifyImapCalls).toBe(0);

    // 3. Connect Apple iCloud Mail & Hostinger Mail
    const icloudSecret = 'app-spec-xxxx-yyyy-zzzz';
    const connectIcloud = await app.inject({
      method: 'POST',
      url: '/v1/integrations/imap/accounts',
      headers: authHeaders,
      payload: {
        label: 'Apple Mail',
        preset: 'icloud',
        email: 'me@icloud.com',
        password: icloudSecret,
        imapHost: 'imap.mail.me.com',
        imapPort: 993,
        smtpHost: 'smtp.mail.me.com',
        smtpPort: 587,
      },
    });
    expect(connectIcloud.statusCode).toBe(201);
    const icloudAcc = connectIcloud.json().account;
    expect(icloudAcc.email).toBe('me@icloud.com');
    expect(icloudAcc.password).toBeUndefined();

    const connectHostinger = await app.inject({
      method: 'POST',
      url: '/v1/integrations/imap/accounts',
      headers: authHeaders,
      payload: {
        label: 'Hostinger Work',
        preset: 'hostinger',
        email: 'founder@mydomain.com',
        password: 'hostinger-super-secret',
        imapHost: 'imap.hostinger.com',
        imapPort: 993,
        smtpHost: 'smtp.hostinger.com',
        smtpPort: 465,
      },
    });
    expect(connectHostinger.statusCode).toBe(201);
    const hostingerAcc = connectHostinger.json().account;
    expect(verifyImapCalls).toBe(2);
    expect(verifySmtpCalls).toBe(2);

    // Confirm passwords are envelope-encrypted at rest (never stored in plaintext)
    const rawTokenRow = await repo.getOAuthToken(account.id, 'custom_mail_accounts');
    expect(rawTokenRow).toBeTruthy();
    const rawCipherText = rawTokenRow?.ciphertext.toString('utf8') ?? '';
    expect(rawCipherText).not.toContain(icloudSecret);
    expect(rawCipherText).not.toContain('hostinger-super-secret');

    // 4. Status exposes both connected accounts with zero secrets
    const authedStatus = await app.inject({
      method: 'GET',
      url: '/v1/integrations/imap/status',
      headers: authHeaders,
    });
    expect(authedStatus.statusCode).toBe(200);
    expect(authedStatus.json().connected).toBe(true);
    expect(authedStatus.json().accounts).toHaveLength(2);
    expect(JSON.stringify(authedStatus.json())).not.toContain(icloudSecret);

    // 5. Summary aggregates & sorts chronologically across both accounts
    const summary = await app.inject({
      method: 'GET',
      url: '/v1/integrations/imap/mail/summary?folder=inbox&max=10',
      headers: authHeaders,
    });
    expect(summary.statusCode).toBe(200);
    const summaryJson = summary.json();
    expect(summaryJson.unreadEstimate).toBe(3);
    expect(summaryJson.unreadByAccount[icloudAcc.id]).toBe(2);
    expect(summaryJson.unreadByAccount[hostingerAcc.id]).toBe(1);
    expect(summaryJson.messages).toHaveLength(2);
    // Newer Hostinger message (17:15) should appear before older iCloud message (16:00)
    expect(summaryJson.messages[0].subject).toBe('Domain Renewal Ready');
    expect(summaryJson.messages[0].source).toBe('imap');
    expect(summaryJson.messages[0].accountLabel).toBe('Hostinger Work');

    // 6. Full Rich HTML body & downloadable attachments list (excludes inline cid)
    const bodyRes = await app.inject({
      method: 'GET',
      url: `/v1/integrations/imap/mail/message?accountId=${encodeURIComponent(hostingerAcc.id)}&uid=205&folder=INBOX`,
      headers: authHeaders,
    });
    expect(bodyRes.statusCode).toBe(200);
    const bodyJson = bodyRes.json();
    expect(bodyJson.contentType).toBe('html');
    expect(bodyJson.content).toContain('<h2>Renewal Invoice</h2>');
    expect(bodyJson.hasAttachments).toBe(true);
    expect(bodyJson.attachments).toEqual([
      {
        id: 'part-2',
        name: 'invoice.pdf',
        mimeType: 'application/pdf',
        size: pdfBuffer.byteLength,
      },
    ]);

    // 7. Binary attachment download
    const attRes = await app.inject({
      method: 'GET',
      url: `/v1/integrations/imap/mail/attachment?accountId=${encodeURIComponent(hostingerAcc.id)}&uid=205&folder=INBOX&attachmentId=part-2`,
      headers: authHeaders,
    });
    expect(attRes.statusCode).toBe(200);
    expect(attRes.headers['content-type']).toContain('application/pdf');
    expect(attRes.headers['content-disposition']).toBe('attachment; filename="invoice.pdf"');
    expect(attRes.headers['x-content-type-options']).toBe('nosniff');
    expect(attRes.rawPayload.toString('utf8')).toContain('Hostinger Statement');

    // 8. Synced IMAP actions (markRead, star, archive)
    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/v1/integrations/imap/mail/message',
      headers: authHeaders,
      payload: {
        accountId: hostingerAcc.id,
        uid: '205',
        folder: 'INBOX',
        action: 'archive',
      },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(performedActions).toEqual([
      { host: 'imap.hostinger.com', uid: '205', action: 'archive', folder: 'INBOX' },
    ]);

    // 9. Send rich HTML + attachment via SMTP
    const sendRes = await app.inject({
      method: 'POST',
      url: '/v1/integrations/imap/mail/send',
      headers: authHeaders,
      payload: {
        accountId: hostingerAcc.id,
        to: 'client@example.com',
        subject: 'Re: Domain Renewal Ready',
        text: 'Attached is our signed PO.',
        html: '<p>Attached is our <strong>signed PO</strong>.</p>',
        inReplyTo: '<hostinger-205@hostinger.com>',
        attachments: [
          {
            filename: 'signed-po.txt',
            contentType: 'text/plain',
            contentBase64: Buffer.from('PO-2026-88', 'utf8').toString('base64'),
          },
        ],
      },
    });
    expect(sendRes.statusCode).toBe(201);
    expect(sendRes.json()).toEqual({ sent: true, id: '<sent-999@mydomain.com>' });
    const lastSentMail = sentMails.at(-1);
    expect(lastSentMail?.host).toBe('smtp.hostinger.com');
    expect(lastSentMail?.mail.from).toBe('founder@mydomain.com');
    expect(lastSentMail?.mail.inReplyTo).toBe('<hostinger-205@hostinger.com>');
    expect(lastSentMail?.mail.attachments?.[0]?.filename).toBe('signed-po.txt');
    expect(lastSentMail?.mail.attachments?.[0]?.content.toString('utf8')).toBe('PO-2026-88');

    // 10. Disconnect accounts cleanly
    const delOne = await app.inject({
      method: 'DELETE',
      url: `/v1/integrations/imap/accounts/${encodeURIComponent(icloudAcc.id)}`,
      headers: authHeaders,
    });
    expect(delOne.statusCode).toBe(200);
    expect(delOne.json().accounts).toHaveLength(1);

    const delTwo = await app.inject({
      method: 'DELETE',
      url: `/v1/integrations/imap/accounts/${encodeURIComponent(hostingerAcc.id)}`,
      headers: authHeaders,
    });
    expect(delTwo.statusCode).toBe(200);
    expect(delTwo.json().accounts).toHaveLength(0);
    expect(await repo.getOAuthToken(account.id, 'custom_mail_accounts')).toBeNull();

    await app.close();
  });
});
