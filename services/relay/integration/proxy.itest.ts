import { request } from 'node:http';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  compose,
  createRoomBody,
  login,
  MATRIX_PROXY_URL,
  matrix,
  POLICY_SECRET,
  RELAY_PROXY_URL,
  REQUEST_TIMEOUT_MS,
  type Session,
  setPolicy,
  stubPaths,
  text,
} from './support.js';

const V3 = '/_matrix/client/v3';

interface RawAnswer {
  readonly status: number;
  /** Says who answered: Apache itself, Synapse, or the stub (Python). */
  readonly server: string;
  readonly body: string;
}

/** Sends the path exactly as written. `fetch` would clean up `..` before sending. */
function send(
  base: string,
  method: string,
  path: string,
  options: { readonly headers?: Record<string, string>; readonly body?: string | Buffer } = {},
): Promise<RawAnswer> {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname, port, method, path, headers: options.headers, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            server: String(res.headers['server'] ?? ''),
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error(`No answer: ${path}`)));
    req.end(options.body);
  });
}

function expectApacheRefusal({ status, server }: RawAnswer): void {
  expect([403, 404]).toContain(status);
  expect(server).toMatch(/^Apache/);
}

describe('matrix proxy', () => {
  let user: Session;
  beforeAll(async () => {
    await setPolicy('allow');
    user = await login();
  });

  const viaProxy = (method: string, path: string, body?: unknown): Promise<RawAnswer> =>
    send(MATRIX_PROXY_URL, method, path, {
      headers: { authorization: `Bearer ${user.token}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  describe('refuses', () => {
    const CLOSED = [
      'login',
      'register',
      'account/password',
      'publicRooms',
      'user_directory/search',
      'directory/room/x',
      'media/preview_url',
    ].flatMap((path) =>
      ['v1', 'v3', 'r0', 'unstable', 'api/v1'].map(
        (version) => `/_matrix/client/${version}/${path}`,
      ),
    );
    const OTHER = [
      // A push address makes Synapse report every message to a server of the client's choice.
      // `pushers/set` is let through: the policy module accepts our own gateway only.
      '/_matrix/client/v3/pushers',
      '/_matrix/media/v3/preview_url?url=http://example.org',
      '/_matrix/media/r0/preview_url',
      '/_matrix/media/v1/preview_url',
      '/_matrix/media/unstable/preview_url',
      '/_matrix/media/v3/download/a/b',
      '/_synapse/admin/v1/users',
      '/_synapse/client/x',
      '/_synapse/dayflow/shared_rooms',
      '/_matrix/federation/v1/version',
      '/_matrix/key/v2/server',
      '/',
    ];
    const DISGUISED = [
      '%6Cogin',
      '/login',
      './login',
      'sync/../login',
      'sync/%2e%2e/login',
      'sync/.%2E/login',
      'sync%2F..%2Flogin',
      'rooms/x/..%2f..%2flogin',
      'login/',
      'LOGIN',
      'login;x',
      'login?x=/v3/sync',
      'login%3Fx',
      'login/%2e%2e/sync',
      'login/../sync',
      'sync/..',
    ].map((path) => `${V3}/${path}`);

    it.each([
      ...CLOSED,
      ...OTHER,
      ...DISGUISED,
      '/_matrix/client/v3%2Flogin',
      '//_matrix/client/v3/login',
      '/_synapse/../_matrix/client/v3/login',
      'http://localhost/_matrix/client/v3/login',
      'http://localhost/_matrix/client/v3/login/../sync',
    ])('%s', async (path) => {
      expectApacheRefusal(await viaProxy('GET', path));
      expectApacheRefusal(await viaProxy('POST', path, {}));
    });
  });

  describe('reports to Synapse itself (D-34)', () => {
    /** What Synapse has stored of them. */
    const stored = async (): Promise<string> => {
      const sql = ['event_reports', 'room_reports', 'user_reports']
        .map((table) => `(SELECT count(*) FROM ${table})`)
        .join(' + ');
      const psql = ['psql', '-U', 'synapse', '-d', 'synapse', '-Atc', `SELECT ${sql}`];
      return (await compose('exec', '-T', 'synapse-postgres', ...psql)).trim();
    };

    it('are refused, while Synapse would take them', async () => {
      const room = await matrix('POST', `${V3}/createRoom`, {
        token: user.token,
        body: createRoomBody('group'),
      });
      const roomId = text(room.json['room_id']);
      const messages = `${V3}/rooms/${encodeURIComponent(roomId)}/messages?dir=b`;
      const { json } = await matrix('GET', messages, { token: user.token });
      const [event] = json['chunk'] as readonly { readonly event_id: string }[];
      const [id, eventId] = [roomId, event?.event_id ?? ''].map(encodeURIComponent);
      const reports = [
        `rooms/${id}/report`,
        `rooms/${id}/report/${eventId}`,
        `users/${encodeURIComponent(user.userId)}/report`,
      ];
      // Directly, to show that these paths exist and that a report would leave a trace.
      const before = Number(await stored());
      for (const path of reports) {
        const { status } = await matrix('POST', `${V3}/${path}`, {
          token: user.token,
          body: { reason: 'HEY', score: 0 },
        });
        expect(status, path).toBe(200);
      }
      const after = await stored();
      expect(Number(after)).toBe(before + reports.length);

      const disguised = [
        `rooms//report/${eventId}`,
        `rooms/${id}//report`,
        `rooms/${id}/report/`,
        `rooms/${id}/rep%6Frt`,
        `rooms/${id}/report?x=1`,
        `rooms/${id}/report%2F${eventId}`,
        'rooms/!a%2Fb:localhost/report',
        `rooms/!a%2Fb:localhost/report/${eventId}`,
        'rooms/!a%2fb%2Fc:localhost/report',
      ];
      for (const version of ['v3', 'r0', 'v1', 'unstable']) {
        for (const path of [...reports, ...disguised]) {
          const answer = await viaProxy('POST', `/_matrix/client/${version}/${path}`, {
            reason: 'HEY',
            score: 0,
          });
          expect([403, 404], `${version}/${path}`).toContain(answer.status);
          expect(answer.server, `${version}/${path}`).toMatch(/^Apache/);
        }
      }
      expect(await stored()).toBe(after);
      expect((await stubPaths()).filter((path) => path.includes('report'))).toEqual([]);
    });

    it('do not close rooms whose ID holds the word', async () => {
      const path = `${V3}/rooms/${encodeURIComponent('!report/report:localhost')}/state`;
      expect((await viaProxy('GET', path)).server).toMatch(/^Synapse/);
    });
  });

  describe('passes on', () => {
    it.each([
      ['GET', '/_matrix/client/versions', undefined],
      ['GET', '/_matrix/client/versions?x=/../y', undefined],
      ['GET', `${V3}/sync?timeout=0`, undefined],
      ['GET', `${V3}/account/whoami`, undefined],
      ['GET', '/_matrix/client/v1/media/config', undefined],
      ['POST', `${V3}/createRoom`, createRoomBody('group')],
      ['POST', `${V3}/keys/query`, { device_keys: {} }],
      ['POST', '/_matrix/media/v3/upload', { file: 'content' }],
    ])('%s %s', async (method, path, body) => {
      const { status, server } = await viaProxy(method, path, body);
      expect(status).toBe(200);
      expect(server).toMatch(/^Synapse/);
    });

    it('a room path with an encoded slash, unchanged', async () => {
      const room = await matrix('POST', `${V3}/createRoom`, {
        token: user.token,
        body: createRoomBody('group'),
      });
      const [userId, roomId] = [user.userId, text(room.json['room_id'])].map(encodeURIComponent);
      const data = `${V3}/user/${userId}/rooms/${roomId}/account_data/my.dayflow.test`;
      expect((await viaProxy('PUT', `${data}%2Fb`, { value: 'slash' })).status).toBe(200);
      const direct = await matrix('GET', `${data}%2Fb`, { token: user.token });
      expect(direct.json).toEqual({ value: 'slash' });
      // Under /rooms/ too. Synapse does not know the path with the slash decoded.
      const state = `${V3}/rooms/${roomId}/state/m.room.member/a`;
      const { status, body } = await viaProxy('GET', `${state}%2Fb`);
      expect([status, JSON.parse(body).errcode]).toEqual([404, 'M_NOT_FOUND']);
      const decoded = await matrix('GET', `${state}/b`, { token: user.token });
      expect(decoded.json['errcode']).toBe('M_UNRECOGNIZED');
    });

    it('an upload of 100 MB, but nothing larger', async () => {
      const upload = (bytes: number) =>
        send(MATRIX_PROXY_URL, 'POST', '/_matrix/media/v3/upload', {
          headers: { authorization: `Bearer ${user.token}` },
          body: Buffer.alloc(bytes),
        });
      expect((await upload(104_857_600)).status).toBe(200);
      // Synapse hangs up in the middle, so the client sees an error or a broken connection.
      const tooLarge = await upload(104_857_601).catch(() => null);
      expect(tooLarge?.status ?? 502).toBeGreaterThanOrEqual(400);
    });

    it('refresh and logout', async () => {
      const other = await login();
      const refresh = await viaProxy('POST', `${V3}/refresh`, {
        refresh_token: other.refreshToken,
      });
      expect(refresh.status).toBe(200);
      const { access_token: token } = JSON.parse(refresh.body) as { access_token: string };
      const logout = await send(MATRIX_PROXY_URL, 'POST', `${V3}/logout`, {
        headers: { authorization: `Bearer ${token}` },
        body: '{}',
      });
      expect(logout.status).toBe(200);
      expect((await matrix('GET', `${V3}/account/whoami`, { token })).status).toBe(401);
    });
  });
});

describe('the log of the matrix proxy', () => {
  const readLog = (name: string): Promise<string> =>
    compose('exec', '-T', 'matrix-proxy', 'cat', `/usr/local/apache2/logs/${name}`);

  it('holds no path, query, referrer, address, token or Matrix ID', async () => {
    await setPolicy('allow');
    const user = await login();
    const headers = {
      authorization: `Bearer ${user.token}`,
      referer: `https://referrer.example.test/#/room/${user.deviceId}`,
      'user-agent': 'agent-canary',
    };
    const get = (path: string) => send(MATRIX_PROXY_URL, 'GET', path, { headers });
    const linesBefore = (await readLog('dayflow-matrix-access.log')).split('\n').length;

    const room = await matrix('POST', `${V3}/createRoom`, {
      token: user.token,
      body: createRoomBody('group'),
    });
    const roomId = text(room.json['room_id']);
    const answers = [
      await get(`${V3}/profile/${encodeURIComponent(user.userId)}`),
      await get(`${V3}/devices/${user.deviceId}`),
      await get(`${V3}/rooms/${encodeURIComponent(roomId)}/state`),
      await get(`${V3}/account/whoami?access_token=${user.token}`),
      // Refused by a rule, and by the path check.
      await get(`${V3}/directory/room/${encodeURIComponent(roomId)}?x=${user.token}`),
      await get(`${V3}/devices/../${user.deviceId}`),
    ];
    // Synapse refuses a token sent twice, which is fine: the request reached it.
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, expect.any(Number), 403, 403]);

    const access = await readLog('dayflow-matrix-access.log');
    const lines = access.trimEnd().split('\n');
    expect(lines.length).toBeGreaterThanOrEqual(linesBefore - 1 + answers.length);
    expect(lines.filter((line) => !/^\[[^\]]+\] [A-Z]+ \d{3} \d+ \d+$/.test(line))).toEqual([]);

    const all = [
      access,
      await readLog('dayflow-matrix-error.log'),
      await compose('logs', '--no-color', '--no-log-prefix', 'matrix-proxy'),
    ].join('\n');
    const secrets = [
      ...[user.token, user.localpart, user.deviceId, roomId.slice(1).split(':')[0] ?? ''],
      ...['/_matrix/', 'referrer.example.test', 'agent-canary'],
    ];
    // Counted, so that a failure does not print what it found.
    expect(secrets.filter((value) => value === '' || all.includes(value))).toHaveLength(0);
  });
});

describe('relay proxy', () => {
  beforeEach(() => setPolicy('allow'));

  const options = {
    headers: { authorization: `Bearer ${POLICY_SECRET}`, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'create_room', userId: '@a:localhost' }),
  };

  it.each([
    '/v1/internal/messenger/policy',
    '/v1/internal',
    '/v1/internal/',
    '/v1//internal/x',
    '//v1/internal/x',
    '/v1/%69nternal/x',
    '/v1/health/../internal/x',
    '/v1/health/%2e%2e/internal/x',
    '/v1/health/..%2finternal/x',
    '/v1/internal%2Fmessenger/policy',
    '/v1/./internal/messenger/policy',
    'http://localhost/v1/internal/messenger/policy',
  ])('refuses %s, even with the right secret', async (path) => {
    expectApacheRefusal(await send(RELAY_PROXY_URL, 'POST', path, options));
    expect(await stubPaths()).toEqual([]);
  });

  it('passes on other paths under /v1/', async () => {
    const { server } = await send(RELAY_PROXY_URL, 'POST', '/v1/internals', options);
    expect(server).toMatch(/Python/);
    await send(RELAY_PROXY_URL, 'GET', '/v1/health');
    expect(await stubPaths()).toEqual(['/v1/internals', '/v1/health']);
  });
});
