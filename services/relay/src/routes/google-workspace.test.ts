import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';
import {
  GOOGLE_CALENDAR_SCOPE,
  GOOGLE_CLASSROOM_COURSES_SCOPE,
  GOOGLE_CLASSROOM_COURSEWORK_SCOPE,
  GOOGLE_DRIVE_METADATA_SCOPE,
  GOOGLE_GMAIL_MODIFY_SCOPE,
  GOOGLE_GMAIL_SEND_SCOPE,
} from './google-workspace.js';

async function authenticateTestAccount(
  app: Awaited<ReturnType<typeof buildServer>>,
  mailer: ReturnType<typeof createMemoryMailer>,
) {
  const start = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/start',
    payload: { email: 'calendar@example.com', deviceLabel: 'Desktop Chrome' },
  });
  const code = mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code ?? '';
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/verify',
    payload: { challengeId: start.json().challengeId, code, deviceLabel: 'Desktop Chrome' },
  });
  return verify.json() as { accessToken: string; account: { id: string } };
}

describe('Google Workspace OAuth & Calendar/Gmail routes', () => {
  it('reports unconfigured when Google OAuth env vars are absent', async () => {
    const app = await buildServer({
      config: loadConfig(makeValidTestEnv()),
      checkDb: async () => true,
      checkRedis: async () => true,
    });
    const status = await app.inject({ method: 'GET', url: '/v1/integrations/google/status' });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toEqual({
      configured: false,
      connected: false,
      email: null,
      calendar: false,
      gmail: false,
      gmailFull: false,
      gmailSend: false,
      drive: false,
      classroom: false,
    });
    await app.close();
  });

  it('connects Google Workspace via PKCE, stores encrypted tokens, reads & creates calendar events, reads Gmail metadata, and disconnects', async () => {
    const repo = createMemoryRepository();
    const mailer = createMemoryMailer();
    const config = loadConfig(
      makeValidTestEnv({
        GOOGLE_CLIENT_ID: 'google-client-id-123',
        GOOGLE_CLIENT_SECRET: 'google-client-secret-456',
      }),
    );

    let createdEventBody: Record<string, unknown> | null = null;
    let sentRawMime = '';
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges: createMemoryChallengeStore(),
      mailer,
      googleWorkspaceFetch: async (url, init) => {
        const u = String(url);
        if (u.includes('oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'ya29.test-access-token',
              refresh_token: '1//test-refresh-token',
              expires_in: 3600,
              scope: `openid email ${GOOGLE_CALENDAR_SCOPE} ${GOOGLE_GMAIL_MODIFY_SCOPE} ${GOOGLE_GMAIL_SEND_SCOPE} ${GOOGLE_DRIVE_METADATA_SCOPE} ${GOOGLE_CLASSROOM_COURSES_SCOPE} ${GOOGLE_CLASSROOM_COURSEWORK_SCOPE}`,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('googleapis.com/oauth2/v3/userinfo')) {
          return new Response(JSON.stringify({ email: 'alex@gmail.com' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (
          u.includes('/calendar/v3/calendars/primary/events/ev-new-1') &&
          init?.method === 'PATCH'
        ) {
          return new Response(
            JSON.stringify({
              id: 'ev-new-1',
              summary: 'Design review (moved)',
              htmlLink: 'https://calendar.google.com/event?eid=ev-new-1',
              start: { dateTime: '2026-12-21T16:00:00Z' },
              end: { dateTime: '2026-12-21T17:00:00Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (
          u.includes('/calendar/v3/calendars/primary/events/ev-new-1') &&
          init?.method === 'DELETE'
        ) {
          return new Response(null, { status: 204 });
        }
        if (
          u.includes('/calendar/v3/calendars/primary/events/ev-new-1') &&
          init?.method === 'PATCH'
        ) {
          return new Response(
            JSON.stringify({
              id: 'ev-new-1',
              summary: 'Design review (moved)',
              htmlLink: 'https://calendar.google.com/event?eid=ev-new-1',
              start: { dateTime: '2026-12-21T16:00:00Z' },
              end: { dateTime: '2026-12-21T17:00:00Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (
          u.includes('/calendar/v3/calendars/primary/events/ev-new-1') &&
          init?.method === 'DELETE'
        ) {
          return new Response(null, { status: 204 });
        }
        if (u.includes('/calendar/v3/calendars/primary/events') && init?.method === 'POST') {
          createdEventBody = JSON.parse(String(init.body));
          return new Response(
            JSON.stringify({
              id: 'ev-new-1',
              summary: 'Design review',
              htmlLink: 'https://calendar.google.com/event?eid=ev-new-1',
              start: { dateTime: '2026-12-21T15:00:00Z' },
              end: { dateTime: '2026-12-21T16:00:00Z' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/calendar/v3/calendars/primary/events')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'ev-1',
                  summary: 'Morning standup',
                  location: 'Meet',
                  start: { dateTime: '2026-12-21T09:00:00Z' },
                  end: { dateTime: '2026-12-21T09:30:00Z' },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/gmail/v1/users/me/messages?')) {
          return new Response(
            JSON.stringify({ messages: [{ id: 'msg-1' }], resultSizeEstimate: 3 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/gmail/v1/users/me/messages/msg-1/attachments/att-1')) {
          return new Response(
            JSON.stringify({ data: Buffer.from('PDF-BYTES', 'utf8').toString('base64url') }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/gmail/v1/users/me/messages/send') && init?.method === 'POST') {
          const parsedSend = JSON.parse(String(init.body)) as { raw?: string };
          if (parsedSend.raw) {
            sentRawMime = Buffer.from(
              parsedSend.raw.replace(/-/g, '+').replace(/_/g, '/'),
              'base64',
            ).toString('utf8');
          }
          return new Response(JSON.stringify({ id: 'sent-1', threadId: 'thr-1' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.includes('/gmail/v1/users/me/messages/msg-1/modify') && init?.method === 'POST') {
          return new Response(JSON.stringify({ id: 'msg-1', labelIds: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.includes('/gmail/v1/users/me/messages/msg-1?format=full')) {
          const htmlB64 = Buffer.from(
            '<style>.cta{color:navy}</style><div class="cta"><h1>Tokyo Boarding Pass</h1><img src="cid:logo1" /></div>',
            'utf8',
          ).toString('base64url');
          const textB64 = Buffer.from('Tokyo Boarding Pass', 'utf8').toString('base64url');
          const imgB64 = Buffer.from('PNGDATA', 'utf8').toString('base64url');
          return new Response(
            JSON.stringify({
              id: 'msg-1',
              threadId: 'thr-1',
              snippet: 'Flight confirmation attached',
              payload: {
                headers: [
                  { name: 'Subject', value: 'Your flight to Tokyo' },
                  { name: 'Date', value: 'Sun, 20 Dec 2026 08:00:00 +0000' },
                  { name: 'Message-ID', value: '<m1@airline.example>' },
                ],
                parts: [
                  { mimeType: 'text/plain', body: { data: textB64 } },
                  { mimeType: 'text/html', body: { data: htmlB64 } },
                  {
                    mimeType: 'image/png',
                    headers: [{ name: 'Content-ID', value: '<logo1>' }],
                    body: { data: imgB64 },
                  },
                  {
                    mimeType: 'application/pdf',
                    filename: 'boarding-pass.pdf',
                    body: { attachmentId: 'att-1', size: 42_000 },
                  },
                ],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/gmail/v1/users/me/messages/msg-1')) {
          return new Response(
            JSON.stringify({
              id: 'msg-1',
              snippet: 'Flight confirmation attached',
              payload: {
                headers: [
                  { name: 'From', value: 'Airline <alerts@airline.example>' },
                  { name: 'Subject', value: 'Your flight to Tokyo' },
                  { name: 'Date', value: 'Sun, 20 Dec 2026 08:00:00 +0000' },
                ],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('/drive/v3/files')) {
          return new Response(
            JSON.stringify({
              files: [
                {
                  id: 'drv-1',
                  name: 'Q1 Roadmap.gdoc',
                  mimeType: 'application/vnd.google-apps.document',
                  modifiedTime: '2026-12-20T14:00:00Z',
                  webViewLink: 'https://docs.google.com/document/d/drv-1',
                  owners: [{ displayName: 'Alex' }],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('classroom.googleapis.com/v1/courses?')) {
          return new Response(
            JSON.stringify({
              courses: [
                {
                  id: 'c1',
                  name: 'CS 201 Algorithms',
                  alternateLink: 'https://classroom.google.com/c/c1',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('classroom.googleapis.com/v1/courses/c1/courseWork')) {
          return new Response(
            JSON.stringify({
              courseWork: [
                {
                  id: 'cw1',
                  title: 'Graph Traversal Lab',
                  alternateLink: 'https://classroom.google.com/c/c1/a/cw1',
                  dueDate: { year: 2026, month: 12, day: 23 },
                  dueTime: { hours: 23, minutes: 59 },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (u.includes('oauth2.googleapis.com/revoke')) {
          return new Response('', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    });

    const { accessToken, account } = await authenticateTestAccount(app, mailer);
    const auth = { authorization: `Bearer ${accessToken}` };

    // 1. Start OAuth flow
    const startRes = await app.inject({
      method: 'POST',
      url: '/v1/integrations/google/start',
      headers: auth,
      payload: { calendar: true, gmail: true, drive: true, classroom: true },
    });
    expect(startRes.statusCode).toBe(200);
    const { authUrl } = startRes.json() as { authUrl: string };
    const parsedAuth = new URL(authUrl);
    const state = parsedAuth.searchParams.get('state') ?? '';
    expect(parsedAuth.searchParams.get('scope')).toContain(GOOGLE_CALENDAR_SCOPE);
    expect(parsedAuth.searchParams.get('scope')).toContain(GOOGLE_GMAIL_MODIFY_SCOPE);
    expect(parsedAuth.searchParams.get('scope')).toContain(GOOGLE_GMAIL_SEND_SCOPE);

    const setCookie = startRes.headers['set-cookie'];
    const cookieHeader = Array.isArray(setCookie)
      ? setCookie.map((c) => c.split(';')[0]).join('; ')
      : String(setCookie ?? '').split(';')[0];

    // 2. Callback exchanges code & stores encrypted tokens
    const cbRes = await app.inject({
      method: 'GET',
      url: `/v1/integrations/google/callback?state=${encodeURIComponent(state)}&code=test-auth-code`,
      headers: { cookie: cookieHeader },
    });
    expect(cbRes.statusCode).toBe(302);
    expect(cbRes.headers.location).toContain('#glance?google=ok');

    // Verify ciphertext at rest never leaks plaintext access/refresh tokens
    const stored = await repo.getOAuthToken(account.id, 'google_workspace');
    expect(stored).not.toBeNull();
    expect(stored?.ciphertext.toString('utf8')).not.toContain('ya29.test-access-token');
    expect(stored?.ciphertext.toString('utf8')).not.toContain('1//test-refresh-token');

    // 3. Status reports connected with calendar + gmail
    const status = await app.inject({
      method: 'GET',
      url: '/v1/integrations/google/status',
      headers: auth,
    });
    expect(status.json()).toEqual({
      configured: true,
      connected: true,
      email: 'alex@gmail.com',
      calendar: true,
      gmail: true,
      gmailFull: true,
      gmailSend: true,
      drive: true,
      classroom: true,
    });

    // 4. List & create Calendar events
    const listEv = await app.inject({
      method: 'GET',
      url: '/v1/integrations/google/calendar/events',
      headers: auth,
    });
    expect(listEv.statusCode).toBe(200);
    expect(listEv.json().events).toHaveLength(1);
    expect(listEv.json().events[0].title).toBe('Morning standup');

    const createEv = await app.inject({
      method: 'POST',
      url: '/v1/integrations/google/calendar/events',
      headers: auth,
      payload: {
        summary: 'Design review',
        start: '2026-12-21T15:00:00Z',
        end: '2026-12-21T16:00:00Z',
        location: 'Room 4',
      },
    });
    expect(createEv.statusCode).toBe(201);
    expect(createdEventBody).toMatchObject({ summary: 'Design review', location: 'Room 4' });

    const patchEv = await app.inject({
      method: 'PATCH',
      url: '/v1/integrations/google/calendar/events/ev-new-1',
      headers: auth,
      payload: {
        summary: 'Design review (moved)',
        start: '2026-12-21T16:00:00Z',
        end: '2026-12-21T17:00:00Z',
      },
    });
    expect(patchEv.statusCode).toBe(200);
    expect(patchEv.json().event.title).toBe('Design review (moved)');

    const delEv = await app.inject({
      method: 'DELETE',
      url: '/v1/integrations/google/calendar/events/ev-new-1',
      headers: auth,
    });
    expect(delEv.statusCode).toBe(200);
    expect(delEv.json()).toEqual({ deleted: true, id: 'ev-new-1' });

    // 5. Gmail unread metadata summary
    const gmail = await app.inject({
      method: 'GET',
      url: '/v1/integrations/google/gmail/summary',
      headers: auth,
    });
    expect(gmail.statusCode).toBe(200);
    expect(gmail.json().unreadEstimate).toBe(3);
    expect(gmail.json().messages[0]).toMatchObject({
      subject: 'Your flight to Tokyo',
      from: 'Airline <alerts@airline.example>',
    });

    // 5a. Full Gmail HTML body decoding, cid inline image resolution, actions & send
    const gmailBody = await app.inject({
      method: 'GET',
      url: '/v1/integrations/google/gmail/messages/msg-1',
      headers: auth,
    });
    expect(gmailBody.statusCode).toBe(200);
    expect(gmailBody.json()).toMatchObject({
      id: 'msg-1',
      contentType: 'html',
      hasAttachments: true,
    });
    expect(gmailBody.json().content).toContain('<h1>Tokyo Boarding Pass</h1>');
    expect(gmailBody.json().content).toContain('data:image/png;base64,');
    expect(gmailBody.json().attachments[0]).toMatchObject({ name: 'boarding-pass.pdf' });

    const gmailAction = await app.inject({
      method: 'PATCH',
      url: '/v1/integrations/google/gmail/messages/msg-1',
      headers: auth,
      payload: { action: 'archive' },
    });
    expect(gmailAction.statusCode).toBe(200);
    expect(gmailAction.json()).toEqual({ ok: true, id: 'msg-1', action: 'archive' });

    const gmailSent = await app.inject({
      method: 'POST',
      url: '/v1/integrations/google/gmail/send',
      headers: auth,
      payload: {
        to: 'team@dayflow.app',
        subject: 'Hello',
        text: 'Plain body',
        html: '<p>Rich HTML body</p>',
        attachments: [
          {
            filename: 'notes.pdf',
            contentType: 'application/pdf',
            contentBase64: Buffer.from('PDF-HELLO', 'utf8').toString('base64'),
          },
        ],
      },
    });
    expect(gmailSent.statusCode).toBe(201);
    expect(gmailSent.json()).toMatchObject({ sent: true, id: 'sent-1' });
    expect(sentRawMime).toContain('multipart/mixed');
    expect(sentRawMime).toContain('Content-Disposition: attachment; filename="notes.pdf"');

    const gmailAtt = await app.inject({
      method: 'GET',
      url: '/v1/integrations/google/gmail/attachment?messageId=msg-1&attachmentId=att-1&filename=boarding-pass.pdf&mimeType=application/pdf',
      headers: auth,
    });
    expect(gmailAtt.statusCode).toBe(200);
    expect(gmailAtt.headers['content-disposition']).toContain('boarding-pass.pdf');
    expect(gmailAtt.body).toBe('PDF-BYTES');

    // 5b. Google Drive recent files & Classroom upcoming assignments
    const drive = await app.inject({
      method: 'GET',
      url: '/v1/integrations/google/drive/recent',
      headers: auth,
    });
    expect(drive.statusCode).toBe(200);
    expect(drive.json().files[0]).toMatchObject({ name: 'Q1 Roadmap.gdoc' });

    const classroom = await app.inject({
      method: 'GET',
      url: '/v1/integrations/google/classroom/upcoming',
      headers: auth,
    });
    expect(classroom.statusCode).toBe(200);
    expect(classroom.json().assignments[0]).toMatchObject({
      courseName: 'CS 201 Algorithms',
      title: 'Graph Traversal Lab',
    });

    // 6. Disconnect removes encrypted token
    const disc = await app.inject({
      method: 'DELETE',
      url: '/v1/integrations/google/disconnect',
      headers: auth,
    });
    expect(disc.statusCode).toBe(200);
    expect(await repo.getOAuthToken(account.id, 'google_workspace')).toBeNull();
    await app.close();
  });

  it('redirects Google OAuth back to #hub when started with returnTo: hub', async () => {
    const repo = createMemoryRepository();
    const mailer = createMemoryMailer();
    const config = loadConfig(
      makeValidTestEnv({
        GOOGLE_CLIENT_ID: 'google-client-id-123',
        GOOGLE_CLIENT_SECRET: 'google-client-secret-456',
      }),
    );

    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges: createMemoryChallengeStore(),
      mailer,
      googleWorkspaceFetch: async (url) => {
        const u = String(url);
        if (u.includes('oauth2.googleapis.com/token')) {
          return new Response(
            JSON.stringify({
              access_token: 'ya29.hub-token',
              refresh_token: '1//hub-refresh',
              expires_in: 3600,
              scope: `openid email ${GOOGLE_CALENDAR_SCOPE} ${GOOGLE_GMAIL_MODIFY_SCOPE}`,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ email: 'hub@example.com' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const { accessToken } = await authenticateTestAccount(app, mailer);
    const start = await app.inject({
      method: 'POST',
      url: '/v1/integrations/google/start',
      headers: { Authorization: `Bearer ${accessToken}` },
      payload: { calendar: true, gmail: true, returnTo: 'hub' },
    });
    expect(start.statusCode).toBe(200);
    const state = new URL(start.json().authUrl).searchParams.get('state') ?? '';
    const cookie = start.cookies.find((c) => c.name === 'df_gws_state');
    const cb = await app.inject({
      method: 'GET',
      url: `/v1/integrations/google/callback?code=hub-code&state=${encodeURIComponent(state)}`,
      cookies: { df_gws_state: cookie?.value ?? '' },
    });
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toContain('#hub?google=ok');
    await app.close();
  });
});
