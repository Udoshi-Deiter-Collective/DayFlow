import { describe, expect, it } from 'vitest';
import { RelayApiError } from '../../api/relayClient';
import { authorizedFetch, createSessions, type MatrixSession, type SessionDeps } from './session';

const session = (n: number, deviceId = 'dev1'): MatrixSession => ({
  homeserverUrl: 'https://hs',
  userId: '@a:x',
  deviceId,
  accessToken: `access${n}`,
  refreshToken: `refresh${n}`,
});

function setup() {
  const data = new Map<string, string>();
  const world = { valid: new Set<string>(), refreshable: new Set<string>(), ended: false };
  const started: (string | null)[] = [];
  let n = 0;
  const deps: SessionDeps = {
    storage: {
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => void data.set(k, v),
      removeItem: (k) => void data.delete(k),
    },
    locked: (_name, work) => work(),
    start: async (resume) => {
      if (resume && world.ended) throw new RelayApiError(409, 'MESSENGER_DEVICE_MISMATCH', 'ended');
      started.push(resume);
      const next = session(++n, resume ?? `dev${n}`);
      world.valid.add(next.accessToken);
      return next;
    },
    fetch: (async (url: string, init?: RequestInit) => {
      if (url.endsWith('/whoami')) {
        const token = new Headers(init?.headers).get('authorization')?.slice(7) ?? '';
        return new Response('{}', { status: world.valid.has(token) ? 200 : 401 });
      }
      const { refresh_token } = JSON.parse(String(init?.body));
      if (!world.refreshable.has(refresh_token)) return new Response('{}', { status: 401 });
      world.valid.add('refreshed');
      return Response.json({ access_token: 'refreshed', refresh_token: 'refresh-new' });
    }) as typeof fetch,
  };
  return { world, started, data, open: () => createSessions('acc', deps) };
}

describe('the shared Matrix session', () => {
  it('signs in once, and a second tab uses the same session', async () => {
    const { open, started } = setup();
    const first = await open().open();
    expect(await open().open()).toEqual(first);
    expect(started).toEqual([null]);
  });

  it('refreshes an expired token, and only one tab does it', async () => {
    const { open, world, started } = setup();
    const tab = open();
    const first = await tab.open();
    world.refreshable.add(first.refreshToken);
    const next = await tab.renew(first.refreshToken);
    expect(next.accessToken).toBe('refreshed');
    world.refreshable.clear();
    expect(await open().renew(first.refreshToken)).toEqual(next);
    expect(started).toEqual([null]);
  });

  it('keeps its device when both tokens are too old', async () => {
    const { open, world, started } = setup();
    const first = await open().open();
    world.valid.clear();
    expect((await open().open()).deviceId).toBe(first.deviceId);
    expect(started).toEqual([null, first.deviceId]);
  });

  it('takes a new device when the old one has ended', async () => {
    const { open, world, started } = setup();
    await open().open();
    world.valid.clear();
    world.ended = true;
    await open().open();
    expect(started).toEqual([null, null]);
  });

  it('forgets a session that cannot be renewed', async () => {
    const { open, data } = setup();
    const first = await open().open();
    await expect(open().renew(first.refreshToken)).rejects.toThrow();
    expect(data.size).toBe(0);
  });
});

describe('authorizedFetch', () => {
  const answering = (valid: string) => {
    const seen: (string | null)[] = [];
    const send = (async (_url: string, init?: RequestInit) => {
      const token = new Headers(init?.headers).get('authorization');
      seen.push(token);
      return new Response('{}', { status: token === `Bearer ${valid}` ? 200 : 401 });
    }) as typeof fetch;
    return { seen, send };
  };

  it('renews once for requests that are refused together, and sends them again', async () => {
    let renewals = 0;
    const sessions = {
      renew: async () => {
        renewals += 1;
        return session(2);
      },
      open: async () => session(3),
    };
    const { seen, send } = answering('access2');
    const fetching = authorizedFetch(sessions, session(1), send);
    const both = await Promise.all([fetching('https://hs/a'), fetching('https://hs/b')]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect(renewals).toBe(1);
    expect((await fetching('https://hs/c')).status).toBe(200);
    expect(seen).toHaveLength(5);
  });

  it('starts a new session when the old one cannot be renewed', async () => {
    const sessions = {
      renew: async () => {
        throw new Error('ended');
      },
      open: async () => session(3),
    };
    const { send } = answering('access3');
    const fetching = authorizedFetch(sessions, session(1), send);
    expect((await fetching('https://hs/a')).status).toBe(200);
  });
});
