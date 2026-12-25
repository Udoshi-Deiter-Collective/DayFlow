import { createPrivateKey } from 'node:crypto';
import { decodeJwt } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signAccessToken } from '../src/crypto/tokens.js';
import type { SessionBody } from '../src/messenger/test-harness.js';
import { codeFor } from './mail-sink.js';
import {
  bothEnded,
  createLiveRelay,
  eventually,
  type LiveRelay,
  newEmail,
  type Person,
  queuedRows,
  renew,
} from './relay-harness.js';
import {
  type Answer,
  compose,
  composeWith,
  createRoomBody,
  login,
  MATRIX_PROXY_URL,
  matrix,
  POLICY_SECRET,
  required,
  restartProxy,
  type Session,
  setPolicy,
  text,
} from './support.js';

/** The relay's own image, started by `index.ts` with Postgres, Redis and Synapse. */
const RELAY_URL = required('MESSENGER_IT_BUILT_RELAY_URL');
const RELAY_KEY = createPrivateKey(
  Buffer.from(required('DAYFLOW_JWT_PRIVATE_KEY'), 'base64').toString('utf8'),
);
const V3 = '/_matrix/client/v3';

const relayLog = () => compose('logs', '--no-color', '--no-log-prefix', 'relay');

// Its worker would take part in the other files' tests.
afterAll(() => compose('stop', 'relay'));

describe('the built relay', () => {
  let live: LiveRelay;
  let person: Person;
  let waiting: { readonly session: SessionBody; readonly check: () => Promise<boolean> };

  beforeAll(async () => {
    // Creates the tables and two accounts, and leaves one revocation with no relay running.
    live = await createLiveRelay();
    person = await live.signIn();
    const purged = await live.signIn();
    const session = await live.openSession(purged);
    waiting = { session, check: bothEnded(await renew(session)) };
    await live.app.close();
    await live.adminRepo.manageAccountDeletion(purged.accountId, 'purge');
    expect(await queuedRows(live.owner, [session.deviceId])).toHaveLength(1);
    await compose('up', '-d', '--wait', '--no-build', 'relay');
  });
  afterAll(() => live.close());

  it('starts with the messenger on, and ends a session it finds waiting', async () => {
    const health = await fetch(`${RELAY_URL}/v1/health`);
    expect(health.status).toBe(200);
    expect(await relayLog()).toContain('DayFlow relay listening');
    await eventually(waiting.check);
    const ids = [waiting.session.deviceId];
    await eventually(async () => (await queuedRows(live.owner, ids)).length === 0);
  });

  it('signs someone in with the code from a mail', async () => {
    const email = newEmail();
    const auth = `${RELAY_URL}/v1/auth/email`;
    const post = async (step: string, body: object): Promise<Record<string, unknown>> => {
      const res = await fetch(`${auth}/${step}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.ok).toBe(true);
      return (await res.json()) as Record<string, unknown>;
    };
    const { challengeId } = await post('start', { email });
    const code = await codeFor(email, new Set());
    expect(await post('verify', { challengeId, code })).toMatchObject({
      account: { email },
      deviceStatus: 'approved',
    });
  });

  it('opens a session, and ends it when the device is revoked', async () => {
    // Signed with the relay's key, because this person signed in through the other relay.
    const { token } = await signAccessToken(RELAY_KEY, {
      accountId: person.accountId,
      deviceId: person.deviceId,
      familyId: text(decodeJwt(person.accessToken)['fid']),
      approvalStatus: 'approved',
    });
    const asPerson = (method: string, path: string): Promise<Answer> =>
      matrix(method, path, { base: RELAY_URL, token });
    expect((await asPerson('GET', '/v1/messenger/status')).json).toEqual({ available: true });

    const { status, json } = await asPerson('POST', '/v1/messenger/session');
    expect(status).toBe(200);
    expect(json['homeserverUrl']).toBe(MATRIX_PROXY_URL);
    const pair = await renew({
      accessToken: text(json['accessToken']),
      refreshToken: text(json['refreshToken']),
    });
    expect((await asPerson('DELETE', `/v1/devices/${person.deviceId}`)).status).toBe(200);
    await eventually(bothEnded(pair));

    const log = await relayLog();
    const secrets = [
      ...[token, pair.accessToken, pair.refreshToken, POLICY_SECRET],
      ...[text(json['accessToken']), text(json['refreshToken']), text(json['deviceId'])],
      ...[text(json['userId']).slice(1).split(':')[0] ?? '', waiting.session.deviceId],
    ];
    expect(secrets.filter((value) => value === '' || log.includes(value))).toHaveLength(0);
  });

  // Synapse handles input from everybody's Matrix client, so it must not reach DayFlow's data.
  it('shares no network with Synapse that leads to its Postgres or Redis', async () => {
    const connects = async (from: 'synapse' | 'relay', host: string, port: number) => {
      const command =
        from === 'synapse'
          ? ['python', '-c', `import socket; socket.create_connection(("${host}", ${port}), 5)`]
          : [
              'node',
              '-e',
              `require('net').connect(${port}, '${host}').on('connect', () => process.exit(0)).on('error', () => process.exit(1))`,
            ];
      return compose('exec', '-T', from, ...command).then(
        () => true,
        () => false,
      );
    };
    // By address too, because a name that does not resolve is no barrier.
    const addressOf = async (service: string): Promise<string> =>
      (await compose('exec', '-T', service, 'hostname', '-i')).trim().split(/\s+/)[0] ?? '';
    const [postgres, redis] = [await addressOf('postgres'), await addressOf('redis')];
    expect([postgres, redis]).toEqual([
      expect.stringMatching(/^\d+\./),
      expect.stringMatching(/^\d+\./),
    ]);

    expect(await connects('synapse', 'relay', 8787)).toBe(true);
    expect(await connects('synapse', 'synapse-postgres', 5432)).toBe(true);
    expect(await connects('relay', 'synapse', 8008)).toBe(true);
    expect(await connects('relay', 'postgres', 5432)).toBe(true);
    expect(await connects('relay', 'redis', 6379)).toBe(true);
    for (const [host, port] of [
      ['postgres', 5432],
      ['redis', 6379],
      [postgres, 5432],
      [redis, 6379],
    ] as const) {
      expect(await connects('synapse', host, port), `${host}:${port}`).toBe(false);
    }
    expect(await connects('relay', 'synapse-postgres', 5432)).toBe(true);
  });

  describe('asked by the policy module', () => {
    let anna: Session;
    let ben: Session;
    let joinable: string;
    let roomId: string;

    const newRoom = () =>
      matrix('POST', `${V3}/createRoom`, {
        token: anna.token,
        body: createRoomBody('group'),
      });
    const invite = (room: string) =>
      matrix('POST', `${V3}/rooms/${encodeURIComponent(room)}/invite`, {
        token: anna.token,
        body: { user_id: ben.userId },
      });

    // The rooms must exist before the relay, which refuses everything, takes over from the stub.
    beforeAll(async () => {
      await setPolicy('allow');
      [anna, ben] = [await login(), await login()];
      joinable = text((await newRoom()).json['room_id']);
      roomId = text((await newRoom()).json['room_id']);
      expect((await invite(joinable)).status).toBe(200);
      await composeWith(
        { SYNAPSE_POLICY_URL: 'http://relay:8787/v1/internal/messenger/policy' },
        ...['up', '-d', '--no-deps', '--wait', 'synapse'],
      );
    });
    afterAll(async () => {
      await compose('up', '-d', '--no-deps', '--wait', 'synapse');
      await restartProxy();
    });

    it('refuses invitations, new rooms and joining', async () => {
      const attempts = [
        await invite(roomId),
        await newRoom(),
        await matrix('POST', `${V3}/join/${encodeURIComponent(joinable)}`, {
          token: ben.token,
          body: {},
        }),
      ];
      // The module refuses these by itself, so the relay hears nothing of them.
      const local = [
        await matrix('POST', `${V3}/createRoom`, { token: anna.token, body: {} }),
        await matrix('PUT', `${V3}/rooms/${encodeURIComponent(roomId)}/state/m.room.name`, {
          token: anna.token,
          body: { name: 'HEY' },
        }),
      ];
      for (const { status, json } of [...attempts, ...local]) {
        expect(status).toBe(403);
        expect(json['errcode']).toBe('M_FORBIDDEN');
      }

      // The refusals are the relay's own answers, and not the module's when it gets none.
      const synapseLog = await compose('logs', '--no-color', '--no-log-prefix', 'synapse');
      expect(synapseLog).not.toContain('Policy check failed');
      const lines = (await relayLog()).split('\n').filter((line) => line.startsWith('{'));
      const entries = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
      const asked = entries.filter(
        ({ req }) => (req as { url?: string } | undefined)?.url === '/v1/internal/messenger/policy',
      );
      // One question for each attempt. The first no ends it, so the question about the room event,
      // which would come second, is never asked.
      expect(asked).toHaveLength(3);
      const answers = asked.map(
        ({ reqId }) =>
          entries.find((entry) => entry['reqId'] === reqId && 'res' in entry)?.['res'] ?? null,
      );
      expect(answers).toEqual([{ statusCode: 200 }, { statusCode: 200 }, { statusCode: 200 }]);
    });

    it('still refuses when the relay itself is stopped', async () => {
      await compose('stop', 'relay');
      try {
        const { status, json } = await invite(roomId);
        expect(status).toBe(403);
        expect(json['errcode']).toBe('M_FORBIDDEN');
        const log = await compose('logs', '--no-color', '--no-log-prefix', 'synapse');
        expect(log).toContain('Policy check failed, denied: action=invite');
        // Nobody is held in a room, or in an invitation, because the relay is down.
        const leave = `${V3}/rooms/${encodeURIComponent(joinable)}/leave`;
        for (const { token } of [ben, anna]) {
          expect((await matrix('POST', leave, { token, body: {} })).status).toBe(200);
        }
      } finally {
        await compose('up', '-d', '--wait', '--no-build', 'relay');
      }
    });
  });

  // Last: it stops the relay.
  it('shuts down cleanly on SIGTERM', async () => {
    await compose('stop', 'relay');
    const state: unknown = JSON.parse(await compose('ps', '-a', '--format', 'json', 'relay'));
    // Docker kills a relay that hangs, and the exit code is then 137.
    expect(state).toMatchObject({ State: 'exited', ExitCode: 0 });
    const log = await relayLog();
    expect(log).toContain('Shutting down DayFlow relay');
    // `level` 50 is an error.
    expect(log).not.toMatch(/"level":[56]0/);
  });
});
