import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';
import {
  MS_CALENDAR_SCOPE,
  MS_FILES_SCOPE,
  MS_MAIL_READWRITE_SCOPE,
  MS_MAIL_SEND_SCOPE,
  MS_TEAMS_CHAT_SCOPE,
} from './microsoft-workspace.js';

async function authenticateTestAccount(
  app: Awaited<ReturnType<typeof buildServer>>,
  mailer: ReturnType<typeof createMemoryMailer>,
) {
  const start = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/start',
    payload: { email: 'm365@example.com', deviceLabel: 'Desktop Chrome' },
  });
  const code = mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code ?? '';
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/verify',
    payload: { challengeId: start.json().challengeId, code, deviceLabel: 'Desktop Chrome' },
  });
  return verify.json() as { accessToken: string; account: { id: string } };
}

describe('Microsoft 365 Graph Suite routes (Phase 5.2 Wave S2)', () => {
  it('reports unconfigured when Microsoft OAuth credentials are absent', async () => {
    const app = await buildServer({
      config: loadConfig(makeValidTestEnv()),
      checkDb: async () => true,
      checkRedis: async () => true,
    });
    const status = await app.inject({ method: 'GET', url: '/v1/integrations/microsoft/status' });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toEqual({
      configured: false,
      connected: false,
      email: null,
      mail: false,
      mailWrite: false,
      mailSend: false,
      calendar: false,
      drive: false,
      teams: false,
    });
    await app.close();
  });

  it('connects Microsoft 365 via PKCE, encrypts tokens at rest, reads Outlook Mail/Calendar/OneDrive/Teams, creates events, and disconnects', async () => {
    const repo = createMemoryRepository();
    const mailer = createMemoryMailer();
    const config = loadConfig(
      makeValidTestEnv({
        MICROSOFT_CLIENT_ID: 'ms-client-id-123',
        MICROSOFT_CLIENT_SECRET: 'ms-client-secret-456',
      }),
    );

    let lastMsSendBody: { message?: { attachments?: Array<{ name?: string }> } } | null = null;
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges: createMemoryChallengeStore(),
      mailer,
      microsoftWorkspaceFetch: async (url, init) => {
        const u = String(url);
        if (u.includes('/oauth2/v2.0/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'ms.test.access.token',
              refresh_token: 'ms.test.refresh.token',
              expires_in: 3600,
              scope: `openid email User.Read ${MS_MAIL_READWRITE_SCOPE} ${MS_MAIL_SEND_SCOPE} ${MS_CALENDAR_SCOPE} ${MS_FILES_SCOPE} ${MS_TEAMS_CHAT_SCOPE}`,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/v1.0/me?$select=mail')) {
          return new Response(JSON.stringify({ mail: 'taylor@contoso.edu' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.includes('/v1.0/me/messages/ms-msg-1/attachments/ms-att-1')) {
          return new Response(
            JSON.stringify({
              id: 'ms-att-1',
              name: 'budget.xlsx',
              contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              contentBytes: Buffer.from('XLSX-DATA', 'utf8').toString('base64'),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/v1.0/me/sendMail') && init?.method === 'POST') {
          lastMsSendBody = JSON.parse(String(init.body)) as {
            message?: { attachments?: Array<{ name?: string }> };
          };
          return new Response(null, { status: 202 });
        }
        if (u.includes('/v1.0/me/messages/ms-msg-1/move') && init?.method === 'POST') {
          return new Response(JSON.stringify({ id: 'ms-msg-1' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.includes('/v1.0/me/messages/ms-msg-1') && init?.method === 'PATCH') {
          return new Response(JSON.stringify({ id: 'ms-msg-1', isRead: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.includes('/v1.0/me/messages/ms-msg-1')) {
          return new Response(
            JSON.stringify({
              id: 'ms-msg-1',
              subject: 'Q1 Budget Review',
              receivedDateTime: '2026-12-20T10:00:00Z',
              bodyPreview: 'Please review the attached spreadsheet.',
              body: { contentType: 'html', content: '<p>Please review the Q1 budget deck.</p>' },
              webLink: 'https://outlook.office.com/mail/id/ms-msg-1',
              hasAttachments: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/v1.0/me/events/ms-ev-new') && init?.method === 'PATCH') {
          return new Response(
            JSON.stringify({
              id: 'ms-ev-new',
              subject: 'Office Hours (extended)',
              start: { dateTime: '2026-12-22T15:00:00Z' },
              end: { dateTime: '2026-12-22T16:30:00Z' },
              webLink: 'https://outlook.office.com/calendar/item/ms-ev-new',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/v1.0/me/events/ms-ev-new') && init?.method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        if (u.includes('/mailFolders/inbox/messages')) {
          return new Response(
            JSON.stringify({
              value: [
                {
                  id: 'outlook-1',
                  subject: 'Q1 Budget Review',
                  receivedDateTime: '2026-12-20T16:00:00Z',
                  bodyPreview: 'Deck attached for tomorrow.',
                  webLink: 'https://outlook.office.com/mail/id/outlook-1',
                  from: { emailAddress: { name: 'Dana', address: 'dana@contoso.edu' } },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/v1.0/me/calendarView')) {
          return new Response(
            JSON.stringify({
              value: [
                {
                  id: 'mcal-1',
                  subject: 'Faculty Sync',
                  start: { dateTime: '2026-12-21T14:00:00' },
                  end: { dateTime: '2026-12-21T14:45:00' },
                  location: { displayName: 'Microsoft Teams' },
                  onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/abc123' },
                  webLink: 'https://outlook.office.com/calendar/item/mcal-1',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/v1.0/me/events') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 'mcal-new',
              subject: 'Office Hours',
              webLink: 'https://outlook.office.com/calendar/item/mcal-new',
              onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/new999' },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/v1.0/me/drive/recent')) {
          return new Response(
            JSON.stringify({
              value: [
                {
                  id: 'od-1',
                  name: 'Syllabus-2027.docx',
                  lastModifiedDateTime: '2026-12-20T12:00:00Z',
                  webUrl: 'https://onedrive.live.com/edit/od-1',
                  lastModifiedBy: { user: { displayName: 'Taylor' } },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/v1.0/me/chats')) {
          return new Response(
            JSON.stringify({
              value: [
                {
                  id: 'chat-1',
                  topic: 'Sprint War Room',
                  webUrl: 'https://teams.microsoft.com/l/chat/chat-1',
                  lastMessagePreview: {
                    createdDateTime: '2026-12-20T17:15:00Z',
                    body: { content: '<p>Ready for deploy?</p>' },
                    from: { user: { displayName: 'Sam' } },
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('not found', { status: 404 });
      },
    });

    const { accessToken, account } = await authenticateTestAccount(app, mailer);
    const auth = { authorization: `Bearer ${accessToken}` };

    const start = await app.inject({
      method: 'POST',
      url: '/v1/integrations/microsoft/start',
      headers: auth,
      payload: { mail: true, calendar: true, drive: true, teams: true },
    });
    expect(start.statusCode).toBe(200);
    const authUrl = new URL(start.json().authUrl as string);
    const state = authUrl.searchParams.get('state') ?? '';
    const cookieHeader = String(start.headers['set-cookie'] ?? '').split(';')[0];

    const cb = await app.inject({
      method: 'GET',
      url: `/v1/integrations/microsoft/callback?state=${encodeURIComponent(state)}&code=ms-code`,
      headers: { cookie: cookieHeader },
    });
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toContain('#hub?microsoft=ok');

    // Verify tokens are envelope-encrypted at rest
    const stored = await repo.getOAuthToken(account.id, 'microsoft_365');
    expect(stored).not.toBeNull();
    expect(stored?.ciphertext.toString('utf8')).not.toContain('ms.test.access.token');

    const status = await app.inject({
      method: 'GET',
      url: '/v1/integrations/microsoft/status',
      headers: auth,
    });
    expect(status.json()).toEqual({
      configured: true,
      connected: true,
      email: 'taylor@contoso.edu',
      mail: true,
      mailWrite: true,
      mailSend: true,
      calendar: true,
      drive: true,
      teams: true,
    });

    const mail = await app.inject({
      method: 'GET',
      url: '/v1/integrations/microsoft/mail/summary',
      headers: auth,
    });
    expect(mail.statusCode).toBe(200);
    expect(mail.json().messages[0]).toMatchObject({ subject: 'Q1 Budget Review' });

    const mailBody = await app.inject({
      method: 'GET',
      url: '/v1/integrations/microsoft/mail/messages/ms-msg-1',
      headers: auth,
    });
    expect(mailBody.statusCode).toBe(200);
    expect(mailBody.json()).toMatchObject({
      id: 'ms-msg-1',
      contentType: 'html',
      content: '<p>Please review the Q1 budget deck.</p>',
    });

    const mailBodyQuery = await app.inject({
      method: 'GET',
      url: `/v1/integrations/microsoft/mail/message?id=${encodeURIComponent('ms-msg-1')}`,
      headers: auth,
    });
    expect(mailBodyQuery.statusCode).toBe(200);
    expect(mailBodyQuery.json()).toMatchObject({
      id: 'ms-msg-1',
      contentType: 'html',
      content: '<p>Please review the Q1 budget deck.</p>',
    });

    const markRead = await app.inject({
      method: 'PATCH',
      url: '/v1/integrations/microsoft/mail/message',
      headers: auth,
      payload: { id: 'ms-msg-1', action: 'markRead' },
    });
    expect(markRead.statusCode).toBe(200);

    const archiveMs = await app.inject({
      method: 'PATCH',
      url: '/v1/integrations/microsoft/mail/messages/ms-msg-1',
      headers: auth,
      payload: { action: 'archive' },
    });
    expect(archiveMs.statusCode).toBe(200);

    const sentMs = await app.inject({
      method: 'POST',
      url: '/v1/integrations/microsoft/mail/send',
      headers: auth,
      payload: {
        to: 'dean@contoso.edu',
        subject: 'Budget Approved',
        text: 'Looks good.',
        html: '<p><strong>Looks good.</strong></p>',
        attachments: [
          {
            filename: 'signed.pdf',
            contentType: 'application/pdf',
            contentBase64: Buffer.from('SIGNED-PDF', 'utf8').toString('base64'),
          },
        ],
      },
    });
    expect(sentMs.statusCode).toBe(201);
    expect(sentMs.json()).toMatchObject({ sent: true });
    const sentMsg = lastMsSendBody as {
      message?: { attachments?: Array<{ name?: string }> };
    } | null;
    expect(sentMsg?.message?.attachments?.[0]?.name).toBe('signed.pdf');

    const msAtt = await app.inject({
      method: 'GET',
      url: '/v1/integrations/microsoft/mail/attachment?messageId=ms-msg-1&attachmentId=ms-att-1',
      headers: auth,
    });
    expect(msAtt.statusCode).toBe(200);
    expect(msAtt.headers['content-disposition']).toContain('budget.xlsx');
    expect(msAtt.body).toBe('XLSX-DATA');

    const cal = await app.inject({
      method: 'GET',
      url: '/v1/integrations/microsoft/calendar/events',
      headers: auth,
    });
    expect(cal.statusCode).toBe(200);
    expect(cal.json().events[0]).toMatchObject({
      title: 'Faculty Sync',
      meetingUrl: 'https://teams.microsoft.com/l/meetup-join/abc123',
    });

    const created = await app.inject({
      method: 'POST',
      url: '/v1/integrations/microsoft/calendar/events',
      headers: auth,
      payload: {
        summary: 'Office Hours',
        start: '2026-12-22T15:00:00Z',
        end: '2026-12-22T16:00:00Z',
        isOnlineMeeting: true,
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().event.meetingUrl).toContain('teams.microsoft.com');

    const patched = await app.inject({
      method: 'PATCH',
      url: '/v1/integrations/microsoft/calendar/events/ms-ev-new',
      headers: auth,
      payload: {
        summary: 'Office Hours (extended)',
        end: '2026-12-22T16:30:00Z',
      },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().event.title).toBe('Office Hours (extended)');

    const removed = await app.inject({
      method: 'DELETE',
      url: '/v1/integrations/microsoft/calendar/events/ms-ev-new',
      headers: auth,
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual({ deleted: true, id: 'ms-ev-new' });

    const drive = await app.inject({
      method: 'GET',
      url: '/v1/integrations/microsoft/drive/recent',
      headers: auth,
    });
    expect(drive.statusCode).toBe(200);
    expect(drive.json().files[0]).toMatchObject({ name: 'Syllabus-2027.docx', source: 'onedrive' });

    const teams = await app.inject({
      method: 'GET',
      url: '/v1/integrations/microsoft/teams/summary',
      headers: auth,
    });
    expect(teams.statusCode).toBe(200);
    expect(teams.json().available).toBe(true);
    expect(teams.json().chats[0]).toMatchObject({
      title: 'Sprint War Room',
      preview: 'Ready for deploy?',
    });

    const disc = await app.inject({
      method: 'DELETE',
      url: '/v1/integrations/microsoft/disconnect',
      headers: auth,
    });
    expect(disc.statusCode).toBe(200);
    expect(await repo.getOAuthToken(account.id, 'microsoft_365')).toBeNull();
    await app.close();
  });
});
