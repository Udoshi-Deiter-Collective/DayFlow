import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';

async function authenticateTestAccount(
  app: Awaited<ReturnType<typeof buildServer>>,
  mailer: ReturnType<typeof createMemoryMailer>,
  email: string,
) {
  const start = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/start',
    payload: { email, deviceLabel: 'Desktop Chrome' },
  });
  const code = mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code ?? '';
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/verify',
    payload: { challengeId: start.json().challengeId, code, deviceLabel: 'Desktop Chrome' },
  });
  return verify.json() as { accessToken: string; account: { id: string } };
}

describe('Phase 5.2 Wave S3 Suite Connectors (Canvas LMS, Slack, GitHub)', () => {
  it('blocks private/SSRF Canvas hosts, connects with encrypted token, reads upcoming assignments, and disconnects', async () => {
    const repo = createMemoryRepository();
    const mailer = createMemoryMailer();
    const app = await buildServer({
      config: loadConfig(makeValidTestEnv()),
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges: createMemoryChallengeStore(),
      mailer,
      canvasFetch: async (url) => {
        const u = String(url);
        if (u.endsWith('/api/v1/users/self')) {
          return new Response(JSON.stringify({ name: 'Ada Lovelace', short_name: 'Ada' }), {
            status: 200,
          });
        }
        if (u.includes('/api/v1/courses')) {
          return new Response(
            JSON.stringify([{ id: 42, course_code: 'CS 301', name: 'Systems' }]),
            {
              status: 200,
            },
          );
        }
        if (u.includes('/api/v1/users/self/todo')) {
          return new Response(
            JSON.stringify([
              {
                course_id: 42,
                assignment: {
                  id: 1001,
                  name: 'Lab 4: Virtual Memory',
                  due_at: '2026-12-22T23:59:00Z',
                  html_url: 'https://canvas.university.edu/courses/42/assignments/1001',
                },
              },
            ]),
            { status: 200 },
          );
        }
        if (u.includes('/api/v1/users/self/upcoming_events')) {
          return new Response(
            JSON.stringify([
              {
                id: 'ev-9',
                title: 'Final Exam Review',
                context_name: 'MATH 210',
                start_at: '2026-12-21T16:00:00Z',
                html_url: 'https://canvas.university.edu/calendar',
              },
            ]),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      },
    });

    const { accessToken, account } = await authenticateTestAccount(app, mailer, 'canvas@edu.org');
    const auth = { authorization: `Bearer ${accessToken}` };

    // SSRF guard rejects loopback / private IP
    const blocked = await app.inject({
      method: 'POST',
      url: '/v1/integrations/canvas/connect',
      headers: auth,
      payload: { domain: 'http://127.0.0.1:8080', accessToken: 'canvas-secret-token-12345' },
    });
    expect(blocked.statusCode).toBe(400);

    // Connect valid institution domain
    const conn = await app.inject({
      method: 'POST',
      url: '/v1/integrations/canvas/connect',
      headers: auth,
      payload: { domain: 'canvas.university.edu', accessToken: 'canvas-secret-token-12345' },
    });
    expect(conn.statusCode).toBe(200);
    expect(conn.json()).toEqual({
      connected: true,
      domain: 'canvas.university.edu',
      userName: 'Ada',
    });

    // Verify token is envelope-encrypted at rest
    const stored = await repo.getOAuthToken(account.id, 'canvas_lms');
    expect(stored).not.toBeNull();
    expect(stored?.ciphertext.toString('utf8')).not.toContain('canvas-secret-token-12345');

    // Upcoming assignments sorted chronologically
    const upcoming = await app.inject({
      method: 'GET',
      url: '/v1/integrations/canvas/upcoming',
      headers: auth,
    });
    expect(upcoming.statusCode).toBe(200);
    const body = upcoming.json();
    expect(body.coursesCount).toBe(1);
    expect(body.assignments).toHaveLength(2);
    expect(body.assignments[0].title).toBe('Final Exam Review');
    expect(body.assignments[1].courseName).toBe('CS 301');
    expect(body.assignments[1].title).toBe('Lab 4: Virtual Memory');

    // Disconnect
    const disc = await app.inject({
      method: 'DELETE',
      url: '/v1/integrations/canvas/disconnect',
      headers: auth,
    });
    expect(disc.statusCode).toBe(200);
    expect(await repo.getOAuthToken(account.id, 'canvas_lms')).toBeNull();
    await app.close();
  });

  it('connects Slack via OAuth v2, encrypts token, returns mentions triage, and disconnects', async () => {
    const repo = createMemoryRepository();
    const mailer = createMemoryMailer();
    const app = await buildServer({
      config: loadConfig(
        makeValidTestEnv({
          SLACK_CLIENT_ID: 'slack-client-123',
          SLACK_CLIENT_SECRET: 'slack-secret-456',
        }),
      ),
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges: createMemoryChallengeStore(),
      mailer,
      slackFetch: async (url) => {
        const u = String(url);
        if (u.includes('oauth.v2.access')) {
          return new Response(
            JSON.stringify({
              ok: true,
              team: { id: 'T123', name: 'Acme Corp' },
              authed_user: {
                id: 'U999',
                access_token: 'xoxp-secret-slack-token',
                scope: 'channels:read,search:read',
              },
            }),
            { status: 200 },
          );
        }
        if (u.includes('search.messages')) {
          return new Response(
            JSON.stringify({
              ok: true,
              messages: {
                matches: [
                  {
                    iid: 'msg-1',
                    ts: '1766260800.000100',
                    username: 'alex',
                    text: 'Can you review the Q4 launch checklist?',
                    permalink: 'https://acme.slack.com/archives/C1/p1766260800',
                    channel: { id: 'C1', name: 'launch' },
                  },
                ],
              },
            }),
            { status: 200 },
          );
        }
        if (u.includes('auth.revoke')) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    });

    const { accessToken, account } = await authenticateTestAccount(app, mailer, 'slack@work.org');
    const auth = { authorization: `Bearer ${accessToken}` };

    const start = await app.inject({
      method: 'POST',
      url: '/v1/integrations/slack/start',
      headers: auth,
    });
    expect(start.statusCode).toBe(200);
    const authUrl = new URL(start.json().authUrl as string);
    const state = authUrl.searchParams.get('state') ?? '';
    const stateCookie = start.cookies.find((c) => c.name === 'df_slack_state');

    const cb = await app.inject({
      method: 'GET',
      url: `/v1/integrations/slack/callback?code=slk-code&state=${encodeURIComponent(state)}`,
      cookies: stateCookie ? { df_slack_state: stateCookie.value } : {},
    });
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toContain('#hub?slack=ok');

    const stored = await repo.getOAuthToken(account.id, 'slack');
    expect(stored?.ciphertext.toString('utf8')).not.toContain('xoxp-secret-slack-token');

    const summary = await app.inject({
      method: 'GET',
      url: '/v1/integrations/slack/summary',
      headers: auth,
    });
    expect(summary.statusCode).toBe(200);
    expect(summary.json().teamName).toBe('Acme Corp');
    expect(summary.json().mentions[0]).toMatchObject({
      channel: '#launch',
      sender: 'alex',
      source: 'slack',
    });

    const disc = await app.inject({
      method: 'DELETE',
      url: '/v1/integrations/slack/disconnect',
      headers: auth,
    });
    expect(disc.statusCode).toBe(200);
    expect(await repo.getOAuthToken(account.id, 'slack')).toBeNull();
    await app.close();
  });

  it('connects GitHub Workspace via OAuth, encrypts token, returns PR reviews & notifications, and disconnects', async () => {
    const repo = createMemoryRepository();
    const mailer = createMemoryMailer();
    const app = await buildServer({
      config: loadConfig(
        makeValidTestEnv({
          GITHUB_CLIENT_ID: 'gh-client-123',
          GITHUB_CLIENT_SECRET: 'gh-secret-456',
        }),
      ),
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges: createMemoryChallengeStore(),
      mailer,
      githubWorkspaceFetch: async (url) => {
        const u = String(url);
        if (u.includes('/login/oauth/access_token')) {
          return new Response(
            JSON.stringify({
              access_token: 'gho_secret_workspace_token',
              scope: 'read:user,notifications',
            }),
            { status: 200 },
          );
        }
        if (u === 'https://api.github.com/user') {
          return new Response(JSON.stringify({ login: 'octodev' }), { status: 200 });
        }
        if (u.includes('review-requested')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 77,
                  number: 412,
                  title: 'Add Microsoft Graph calendar sync',
                  html_url: 'https://github.com/acme/dayflow/pull/412',
                  repository_url: 'https://api.github.com/repos/acme/dayflow',
                  updated_at: '2026-12-20T18:00:00Z',
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (u.includes('assignee')) {
          return new Response(JSON.stringify({ items: [] }), { status: 200 });
        }
        if (u.includes('/notifications')) {
          return new Response(
            JSON.stringify([
              {
                id: 'n-1',
                updated_at: '2026-12-20T17:30:00Z',
                repository: { full_name: 'acme/infra', html_url: 'https://github.com/acme/infra' },
                subject: {
                  title: 'Release v2.4 deployment check',
                  url: 'https://api.github.com/repos/acme/infra/pulls/88',
                },
              },
            ]),
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      },
    });

    const { accessToken, account } = await authenticateTestAccount(app, mailer, 'dev@work.org');
    const auth = { authorization: `Bearer ${accessToken}` };

    const start = await app.inject({
      method: 'POST',
      url: '/v1/integrations/github/start',
      headers: auth,
      payload: { includePrivateRepos: false },
    });
    expect(start.statusCode).toBe(200);
    const authUrl = new URL(start.json().authUrl as string);
    const state = authUrl.searchParams.get('state') ?? '';
    const stateCookie = start.cookies.find((c) => c.name === 'df_gh_ws_state');

    const cb = await app.inject({
      method: 'GET',
      url: `/v1/integrations/github/callback?code=gh-code&state=${encodeURIComponent(state)}`,
      cookies: stateCookie ? { df_gh_ws_state: stateCookie.value } : {},
    });
    expect(cb.statusCode).toBe(302);
    expect(cb.headers.location).toContain('#hub?github=ok');

    const stored = await repo.getOAuthToken(account.id, 'github_workspace');
    expect(stored?.ciphertext.toString('utf8')).not.toContain('gho_secret_workspace_token');

    const activity = await app.inject({
      method: 'GET',
      url: '/v1/integrations/github/activity',
      headers: auth,
    });
    expect(activity.statusCode).toBe(200);
    expect(activity.json().login).toBe('octodev');
    expect(activity.json().items).toHaveLength(2);
    expect(activity.json().items[0]).toMatchObject({
      kind: 'review',
      repo: 'acme/dayflow',
      number: 412,
    });
    expect(activity.json().items[1]).toMatchObject({
      kind: 'notification',
      repo: 'acme/infra',
      url: 'https://github.com/acme/infra/pull/88',
    });

    const disc = await app.inject({
      method: 'DELETE',
      url: '/v1/integrations/github/disconnect',
      headers: auth,
    });
    expect(disc.statusCode).toBe(200);
    expect(await repo.getOAuthToken(account.id, 'github_workspace')).toBeNull();
    await app.close();
  });
});
