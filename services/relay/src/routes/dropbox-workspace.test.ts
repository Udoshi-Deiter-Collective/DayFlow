import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';
import { createDropboxRecentReader, dropboxFileUrl } from './dropbox-recent.js';

type Entry = Record<string, string>;
const file = (path: string, day: number): Entry => ({
  '.tag': 'file',
  id: `id:${path}`,
  name: path.slice(path.lastIndexOf('/') + 1),
  path_lower: path.toLowerCase(),
  path_display: path,
  server_modified: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`,
});
const gone = (path: string): Entry => ({ '.tag': 'deleted', path_lower: path.toLowerCase() });
const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

/** Answers each listing call with the next page, and records what was asked. */
function pages(...list: Array<{ entries: Entry[]; more?: boolean } | number>) {
  const asked: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    asked.push({ url: String(url), body: JSON.parse(String(init?.body)) });
    const page = list[asked.length - 1];
    if (page === undefined) throw new Error('unexpected request');
    if (typeof page === 'number') return json({}, page);
    return json({
      entries: page.entries,
      cursor: `c${asked.length}`,
      has_more: page.more ?? false,
    });
  }) as typeof fetch;
  return { asked, fetchFn };
}

describe('Dropbox recent files', () => {
  it('reads every page, newest first, and skips folders', async () => {
    const { asked, fetchFn } = pages(
      { entries: [file('/old.txt', 1), { '.tag': 'folder', path_lower: '/work' }], more: true },
      { entries: [file('/Work/new.pdf', 9)] },
    );
    const result = await createDropboxRecentReader(fetchFn).read('a', 't');
    expect(result.complete).toBe(true);
    expect(result.files.map((f) => f.name)).toEqual(['new.pdf', 'old.txt']);
    expect(asked[0]?.body).toMatchObject({ path: '', recursive: true });
    expect(asked[1]).toMatchObject({ body: { cursor: 'c1' } });
  });

  it('asks only for changes the second time, and removes deleted folders', async () => {
    const { asked, fetchFn } = pages(
      { entries: [file('/Work/a.txt', 1), file('/Workshop.txt', 2), file('/b.txt', 3)] },
      { entries: [gone('/Work'), file('/b.txt', 8)] },
    );
    const reader = createDropboxRecentReader(fetchFn);
    await reader.read('a', 't');
    const again = await reader.read('a', 't');
    expect(asked[1]?.body).toEqual({ cursor: 'c1' });
    expect(again.files.map((f) => f.name)).toEqual(['b.txt', 'Workshop.txt']);
    expect(again.files[0]?.modifiedTime).toContain('2026-12-08');
  });

  it('stops when time is up and carries on from there', async () => {
    let clock = 0;
    const source = pages({ entries: [file('/a', 1)], more: true }, { entries: [file('/b', 2)] });
    const slow = ((...args: Parameters<typeof fetch>) => {
      clock += 7_000;
      return source.fetchFn(...args);
    }) as typeof fetch;
    const reader = createDropboxRecentReader(slow, () => clock);
    expect((await reader.read('a', 't')).complete).toBe(false);
    const second = await reader.read('a', 't');
    expect(second.complete).toBe(true);
    expect(second.files.map((f) => f.name)).toEqual(['b', 'a']);
  });

  it('starts again when Dropbox has dropped the saved position', async () => {
    const { asked, fetchFn } = pages({ entries: [file('/a', 1)] }, 409, {
      entries: [file('/c', 3)],
    });
    const reader = createDropboxRecentReader(fetchFn);
    await reader.read('a', 't');
    expect((await reader.read('a', 't')).files.map((f) => f.name)).toEqual(['c']);
    expect(asked[2]?.body).toMatchObject({ recursive: true });
  });

  it('shares one scan between callers, and forgets it when told to midway', async () => {
    const { asked, fetchFn } = pages({ entries: [file('/a', 1)] }, { entries: [file('/b', 2)] });
    const reader = createDropboxRecentReader(fetchFn);
    const first = reader.read('a', 't');
    expect(reader.read('a', 't')).toBe(first);
    reader.forget('a');
    await first;
    await reader.read('a', 't');
    expect(asked).toHaveLength(2);
    expect(asked[1]?.body).toMatchObject({ recursive: true });
  });

  it('clears the names it holds after a while, even if nobody comes back', async () => {
    vi.useFakeTimers();
    try {
      const { asked, fetchFn } = pages({ entries: [file('/a', 1)] }, { entries: [] });
      const reader = createDropboxRecentReader(fetchFn);
      await reader.read('a', 't');
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(vi.getTimerCount()).toBe(0); // The timer stops only once nothing is held.
      await reader.read('a', 't');
      expect(asked[1]?.body).toMatchObject({ recursive: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('builds a link that survives awkward names', () => {
    expect(dropboxFileUrl('/My Work/Q&A #1?.pdf')).toBe(
      'https://www.dropbox.com/home/My%20Work?preview=Q%26A%20%231%3F.pdf',
    );
    expect(dropboxFileUrl('/top.txt')).toBe('https://www.dropbox.com/home?preview=top.txt');
  });
});

async function setup(respond: (url: string, body: string) => Response | null, configured = true) {
  const repo = createMemoryRepository();
  const mailer = createMemoryMailer();
  const calls: Array<{ url: string; body: string; auth: string }> = [];
  const app = await buildServer({
    config: loadConfig(
      makeValidTestEnv(
        configured
          ? { DROPBOX_CLIENT_ID: 'dbx-key', DROPBOX_CLIENT_SECRET: 'dbx-secret-value' }
          : {},
      ),
    ),
    checkDb: async () => true,
    checkRedis: async () => true,
    repo,
    challenges: createMemoryChallengeStore(),
    mailer,
    dropboxFetch: (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const body = String(init?.body ?? '');
      calls.push({ url, body, auth: new Headers(init?.headers).get('authorization') ?? '' });
      const custom = respond(url, body);
      if (custom) return custom;
      if (url.endsWith('/oauth2/token')) {
        return json({
          access_token: 'access-1',
          refresh_token: 'refresh-1',
          expires_in: 14_400,
          scope: 'account_info.read files.metadata.read',
        });
      }
      if (url.endsWith('/get_current_account')) return json({ email: 'box@example.com' });
      if (url.endsWith('/list_folder')) {
        return json({ entries: [file('/Docs/Plan.docx', 5)], cursor: 'c', has_more: false });
      }
      return json({});
    }) as typeof fetch,
  });
  const start = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/start',
    payload: { email: 'dbx@example.com', deviceLabel: 'Chrome' },
  });
  const code = mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code ?? '';
  const session = (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/email/verify',
      payload: { challengeId: start.json().challengeId, code, deviceLabel: 'Chrome' },
    })
  ).json() as { accessToken: string; account: { id: string } };
  const headers = { authorization: `Bearer ${session.accessToken}` };
  const call = (method: 'GET' | 'POST' | 'DELETE', path: string) =>
    app.inject({ method, url: `/v1/integrations/dropbox/${path}`, headers });
  const connect = async (): Promise<string> => {
    const begun = await call('POST', 'start');
    const state = new URL(begun.json().authUrl).searchParams.get('state') ?? '';
    const back = await app.inject({
      method: 'GET',
      url: `/v1/integrations/dropbox/callback?code=abc&state=${state}`,
      cookies: { df_dbx_state: begun.cookies.find((c) => c.name === 'df_dbx_state')?.value ?? '' },
    });
    return String(back.headers.location);
  };
  return { app, repo, calls, call, connect, accountId: session.account.id };
}

describe('Dropbox connection', () => {
  it('says so when no app key is set', async () => {
    const { app, call } = await setup(() => null, false);
    expect((await call('GET', 'status')).json()).toEqual({
      configured: false,
      connected: false,
      email: null,
    });
    expect((await call('POST', 'start')).statusCode).toBe(503);
    await app.close();
  });

  it('connects with read-only scopes, stores the sign-in encrypted, lists and disconnects', async () => {
    const { app, repo, calls, call, connect, accountId } = await setup(() => null);
    const url = new URL((await call('POST', 'start')).json().authUrl);
    expect(url.origin + url.pathname).toBe('https://www.dropbox.com/oauth2/authorize');
    expect(url.searchParams.get('scope')).toBe('account_info.read files.metadata.read');
    expect(url.searchParams.get('token_access_type')).toBe('offline');

    expect(await connect()).toContain('#hub?dropbox=ok');
    const stored = await repo.getOAuthToken(accountId, 'dropbox');
    expect(stored?.ciphertext.toString('utf8')).not.toContain('refresh-1');
    expect((await call('GET', 'status')).json()).toMatchObject({
      connected: true,
      email: 'box@example.com',
    });
    expect((await call('GET', 'recent')).json()).toMatchObject({
      complete: true,
      files: [
        {
          name: 'Plan.docx',
          source: 'dropbox',
          url: 'https://www.dropbox.com/home/Docs?preview=Plan.docx',
        },
      ],
    });

    expect((await call('DELETE', 'disconnect')).statusCode).toBe(200);
    expect(calls.at(-1)).toMatchObject({
      url: 'https://api.dropboxapi.com/2/auth/token/revoke',
      auth: 'Bearer access-1',
    });
    expect(await repo.getOAuthToken(accountId, 'dropbox')).toBeNull();
    expect((await call('GET', 'recent')).statusCode).toBe(404);
    await app.close();
  });

  it('renews an expired sign-in, and asks to reconnect once access is withdrawn', async () => {
    let withdrawn = false;
    const { app, calls, call, connect } = await setup((url, body) => {
      if (!url.endsWith('/oauth2/token')) return null;
      if (body.includes('refresh_token')) {
        return withdrawn ? json({}, 400) : json({ access_token: 'access-2', expires_in: 1 });
      }
      return json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 1 });
    });
    await connect();
    expect((await call('GET', 'recent')).statusCode).toBe(200);
    expect(calls.at(-1)?.auth).toBe('Bearer access-2');
    withdrawn = true;
    const refused = await call('GET', 'recent');
    expect(refused.statusCode).toBe(502);
    expect(refused.json().error.code).toBe('DROPBOX_AUTH_EXPIRED');
    await app.close();
  });

  it('refuses a callback from another browser and saves nothing', async () => {
    const { app, repo, call, accountId } = await setup(() => null);
    const state = new URL((await call('POST', 'start')).json().authUrl).searchParams.get('state');
    for (const cookies of [{}, { df_dbx_state: 'someone-else' }]) {
      const back = await app.inject({
        method: 'GET',
        url: `/v1/integrations/dropbox/callback?code=abc&state=${state}`,
        cookies,
      });
      expect(back.headers.location).toContain('dropbox=cancelled');
    }
    expect(await repo.getOAuthToken(accountId, 'dropbox')).toBeNull();
    await app.close();
  });
});
