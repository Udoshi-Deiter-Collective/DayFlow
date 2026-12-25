import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  deleteBackup,
  deleteRecoverySetup,
  newBackup,
  newIdentity,
  recoverySetup,
  SECRETS,
  setupRows,
  storeData,
  storedMasterKey,
  upload,
} from './identity.js';
import { eventually } from './relay-harness.js';
import {
  createRoom,
  deviceInbox,
  expectRefused,
  invite,
  join,
  leave,
  send,
  sendToDevice,
  setMember,
  V3,
} from './rooms.js';
import {
  type Answer,
  compose,
  createRoomBody,
  encryptedEvent,
  login,
  matrix,
  object,
  POLICY_SECRET,
  type PolicyMode,
  policyRequests,
  type Session,
  setPolicy,
  text,
} from './support.js';

// Everyone and every room in this file, to look for in Synapse's log at the end.
const people: string[] = [];
const rooms: string[] = [];

/** New people for each case: Synapse limits invitations per person. */
/** Runs SQL in Synapse's own database. */
const synapseSql = (sql: string): Promise<string> =>
  compose(
    ...['exec', '-T', 'synapse-postgres'],
    ...['psql', '-U', 'synapse', '-d', 'synapse', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', sql],
  );

async function twoPeople(): Promise<readonly [Session, Session]> {
  const pair = [await login(), await login()] as const;
  people.push(...pair.map(({ localpart }) => localpart));
  return pair;
}

async function newRoom(by: Session): Promise<string> {
  const { status, json } = await createRoom(by);
  expect(status).toBe(200);
  const roomId = text(json['room_id']);
  rooms.push(roomId);
  return roomId;
}

async function invitations(who: Session): Promise<readonly string[]> {
  const { status, json } = await matrix('GET', `${V3}/sync?timeout=0`, { token: who.token });
  expect(status).toBe(200);
  return Object.keys(object(object(json['rooms'])['invite']));
}

const inviteByState = (by: Session, roomId: string, whom: Session): Promise<Answer> =>
  setMember(by, roomId, whom, { membership: 'invite' });

async function timed<T>(work: Promise<T>): Promise<{ readonly value: T; readonly ms: number }> {
  const start = performance.now();
  const value = await work;
  return { value, ms: performance.now() - start };
}

beforeEach(() => setPolicy('allow'));
afterEach(() => setPolicy('allow'));

describe('with a policy service that says yes', () => {
  it('lets one person create a room, invite another, and be joined', async () => {
    const [anna, ben] = await twoPeople();
    const roomId = await newRoom(anna);
    expect((await invite(anna, roomId, ben)).status).toBe(200);
    expect(await invitations(ben)).toEqual([roomId]);
    expect((await join(ben, roomId)).status).toBe(200);
  });

  it('lets a person be invited through room state', async () => {
    const [anna, ben] = await twoPeople();
    const roomId = await newRoom(anna);
    expect((await inviteByState(anna, roomId, ben)).status).toBe(200);
    expect(await invitations(ben)).toEqual([roomId]);
  });
});

describe('two people in a room', () => {
  it.each(['direct', 'group'] as const)('write to each other in a %s room', async (kind) => {
    const [anna, ben] = await twoPeople();
    const { status, json } = await createRoom(anna, createRoomBody(kind, [ben.userId]));
    expect(status).toBe(200);
    const roomId = text(json['room_id']);
    rooms.push(roomId);
    const inboxes = new Map([anna, ben].map((who) => [who, deviceInbox(who)]));
    const arrivedAt = (who: Session) => inboxes.get(who)?.();
    // Room keys reach only people who have joined.
    expect((await sendToDevice(anna, ben)).status).toBe(200);
    expect(await arrivedAt(ben)).toEqual([]);
    expect((await join(ben, roomId)).status).toBe(200);

    for (const [from, to] of [
      [anna, ben],
      [ben, anna],
    ] as const) {
      expect((await sendToDevice(from, to)).status).toBe(200);
      expect(await arrivedAt(to)).toEqual([from.userId]);
      const content = encryptedEvent();
      const sent = await send(from, roomId, 'm.room.encrypted', content);
      expect(sent.status).toBe(200);
      const event = encodeURIComponent(text(sent.json['event_id']));
      const path = `${V3}/rooms/${encodeURIComponent(roomId)}/event/${event}`;
      expect((await matrix('GET', path, { token: to.token })).json['content']).toEqual(content);
    }
    expectRefused(await send(anna, roomId, 'm.room.message', { msgtype: 'm.text', body: 'HEY' }));
  });
});

describe('without a clear yes', () => {
  const FAILURES: readonly (readonly [PolicyMode, string])[] = [
    ['deny', 'says no'],
    ['deny_invite', 'says no to invitations only'],
    ['slow', 'answers yes after 5 seconds'],
    ['error', 'answers yes with status 500'],
    ['malformed', 'answers with something other than JSON'],
    ['truthy', 'answers with the text "true"'],
  ];

  it.each(FAILURES)('refuses invitations in mode %s: the service %s', async (mode) => {
    const [anna, ben] = await twoPeople();
    const roomId = await newRoom(anna);
    await setPolicy(mode);

    for (const attempt of [invite, inviteByState]) {
      const { value, ms } = await timed(attempt(anna, roomId, ben));
      expectRefused(value);
      if (mode === 'slow') {
        expect(ms).toBeGreaterThanOrEqual(1_900); // the limit is 2 seconds
        expect(ms).toBeLessThan(4_000);
      }
    }
    // Both refusals came from the policy, not from another rule.
    expect((await policyRequests()).map(({ action }) => action)).toEqual(['invite', 'invite']);
    expect(await invitations(ben)).toEqual([]);
  });

  it.each(['deny', 'slow', 'error'] as const)('refuses a new room in mode %s', async (mode) => {
    const [anna] = await twoPeople();
    await setPolicy(mode);
    expectRefused(await createRoom(anna));
  });

  it('refuses to let an invited person join in mode deny_join', async () => {
    const [anna, ben] = await twoPeople();
    const roomId = await newRoom(anna);
    expect((await invite(anna, roomId, ben)).status).toBe(200);
    await setPolicy('deny_join');
    expectRefused(await join(ben, roomId));
    await setPolicy('allow');
    expect((await join(ben, roomId)).status).toBe(200);
  });

  it('refuses an invitation that is part of a new room', async () => {
    const [anna, ben] = await twoPeople();
    await setPolicy('deny_invite');
    expectRefused(await createRoom(anna, createRoomBody('group', [ben.userId])));
    expect(await invitations(ben)).toEqual([]);
  });

  // `deny` as well: it shows that nothing here was allowed by a rule of its own.
  it.each(['deny', 'slow', 'error', 'malformed', 'truthy'] as const)(
    'refuses everything but leaving in mode %s',
    async (mode) => {
      const [anna, ben, cem, dan] = [...(await twoPeople()), ...(await twoPeople())] as const;
      const roomId = await newRoom(anna);
      for (const guest of [ben, cem]) expect((await invite(anna, roomId, guest)).status).toBe(200);
      expect((await join(ben, roomId)).status).toBe(200);
      await setPolicy(mode);
      expectRefused(await send(ben, roomId, 'm.room.encrypted', encryptedEvent()));
      expectRefused(await inviteByState(anna, roomId, dan));
      expectRefused(await join(cem, roomId));
      expectRefused(await createRoom(anna));
      expect((await leave(cem, roomId)).status).toBe(200);
      expect((await leave(ben, roomId)).status).toBe(200);
    },
  );

  it('lets nothing be sent in mode deny_send, though the second checks say yes', async () => {
    const [anna, ben] = await twoPeople();
    const roomId = await newRoom(anna);
    expect((await invite(anna, roomId, ben)).status).toBe(200);
    await setPolicy('deny_send');
    expectRefused(await send(anna, roomId, 'm.room.encrypted', encryptedEvent()));
    expectRefused(await join(ben, roomId));
    const [other] = await twoPeople();
    expectRefused(await invite(anna, roomId, other));
    // Those checks were asked and allowed it; the refusal is the one about the event.
    const asked = (await policyRequests()).map(({ action, membership }) => membership ?? action);
    expect(asked).toEqual(['send_event', 'join_room', 'join', 'invite', 'invite']);
  });
});

describe('with the policy service stopped', () => {
  // Also after a failure, and before the outer hook, which needs the service.
  afterEach(async () => {
    await compose('start', 'policy-stub');
  });

  it('refuses invitations, new rooms and joining, and recovers by itself', async () => {
    const [anna, ben] = await twoPeople();
    const joinable = await newRoom(anna);
    const roomId = await newRoom(anna);
    expect((await invite(anna, joinable, ben)).status).toBe(200);
    const [cem] = await twoPeople();
    expect((await invite(anna, joinable, cem)).status).toBe(200);
    expect((await join(cem, joinable)).status).toBe(200);

    await compose('stop', 'policy-stub');
    expectRefused(await send(cem, joinable, 'm.room.encrypted', encryptedEvent()));
    expect((await leave(cem, joinable)).status).toBe(200);
    expectRefused(await invite(anna, roomId, ben));
    expectRefused(await inviteByState(anna, roomId, ben));
    expectRefused(await createRoom(anna));
    expectRefused(await join(ben, joinable));
    expect(await invitations(ben)).toEqual([joinable]);

    await compose('start', 'policy-stub');
    await setPolicy('allow');
    expect((await invite(anna, roomId, ben)).status).toBe(200);
    expect((await join(ben, joinable)).status).toBe(200);
  });
});

describe('what leaves Synapse', () => {
  it('asks in the shapes agreed with the relay', async () => {
    const contract: unknown = JSON.parse(
      readFileSync(
        new URL('../../../deploy/synapse/contract/policy-requests.json', import.meta.url),
        'utf8',
      ),
    );
    if (!Array.isArray(contract)) throw new Error('The contract is not a list');
    /** What this test makes Synapse ask. No action of the contract may go unproven. */
    const triggered = [
      ...['create_room', 'invite', 'join_room', 'send_event', 'send_to_device'],
      ...['replace_identity', 'identity_outcome'],
    ];
    const actionOf = (body: unknown): string => text(object(body)['action']);
    const compared = contract.filter((body) => triggered.includes(actionOf(body)));
    expect(contract.filter((body) => !triggered.includes(actionOf(body)))).toEqual([]);
    const typeOf = (value: unknown): unknown => {
      if (Array.isArray(value)) return [typeOf(value[0])];
      if (typeof value !== 'object' || value === null) return typeof value;
      const entries = Object.entries(value).map(([key, inner]) => [key, typeOf(inner)]);
      return Object.fromEntries(entries.sort());
    };
    /** The types, and the values that tell one kind of request from another. */
    const shape = (body: unknown): unknown => {
      const { action, eventType, membership } = object(body);
      return [action, eventType, membership, typeOf(body)];
    };
    const shapes = (bodies: readonly unknown[]) =>
      [...new Set(bodies.map((body) => JSON.stringify(shape(body))))].sort();

    const [anna, ben] = await twoPeople();
    const roomId = await newRoom(anna);
    const [first, second] = [newIdentity(anna.userId), newIdentity(anna.userId)];
    expect((await upload(anna, first.body)).status).toBe(200);
    await setPolicy('allow_reset'); // only what follows is on record
    expect((await upload(anna, second.body)).status).toBe(200);
    expect(await storedMasterKey(anna)).toBe(second.masterKey);
    const created = await createRoom(anna, createRoomBody('direct', [ben.userId]));
    rooms.push(text(created.json['room_id']));
    expect((await invite(anna, roomId, ben)).status).toBe(200);
    expect((await join(ben, roomId)).status).toBe(200);
    const sent = await send(ben, roomId, 'm.room.encrypted', encryptedEvent());
    const redacts = text(sent.json['event_id']);
    expect((await send(ben, roomId, 'm.room.redaction', { redacts })).status).toBe(200);
    expect((await sendToDevice(anna, ben)).status).toBe(200);

    const requests = await policyRequests();
    expect(requests).toContainEqual({
      action: 'invite',
      userId: anna.userId,
      targetUserId: ben.userId,
      roomId,
    });
    expect(requests).toContainEqual({
      action: 'create_room',
      userId: anna.userId,
      roomKind: 'direct',
      invitees: [ben.userId],
    });
    expect(requests).toContainEqual({
      action: 'replace_identity',
      userId: anna.userId,
      masterKey: second.masterKey,
      // Read from Synapse's own tables: nothing of a recovery setup was ever stored.
      recoverySetup: 'never',
    });
    expect(compared).toHaveLength(10);
    // The report of the outcome leaves Synapse after the answer to the upload.
    await eventually(async () =>
      (await policyRequests()).some((b) => b['action'] === 'identity_outcome'),
    );
    expect(shapes(await policyRequests())).toEqual(shapes(compared));
  });

  it('tells the relay what its own records know of a recovery setup, also after it was deleted', async () => {
    /** What the module sent with the question about this new identity. */
    const saidFor = async (who: Session): Promise<unknown> => {
      const next = newIdentity(who.userId);
      expect((await upload(who, next.body)).status).toBe(200);
      const asked = (await policyRequests()).find((body) => body['masterKey'] === next.masterKey);
      return asked?.['recoverySetup'];
    };
    const person = async (): Promise<Session> => {
      const [who] = await twoPeople();
      expect((await upload(who, newIdentity(who.userId).body)).status).toBe(200);
      return who;
    };
    await setPolicy('allow_reset');

    // Identity keys and nothing after them, and data that is no part of a setup.
    const plain = await person();
    expect((await storeData(plain, 'my.dayflow.test', { a: 1 })).status).toBe(200);
    expect(await saidFor(plain)).toBe('never');
    expect(await setupRows(synapseSql, plain)).toEqual({
      data: '0 rows, 0 emptied',
      backups: '0 rows, 0 marked deleted',
    });

    // One of the four secrets alone, also emptied again.
    for (const secret of SECRETS) {
      const who = await person();
      expect((await storeData(who, secret, { encrypted: {} })).status).toBe(200);
      expect([secret, await saidFor(who)]).toEqual([secret, 'exists']);
      expect((await storeData(who, secret, {})).status).toBe(200);
      expect([secret, await saidFor(who)]).toEqual([secret, 'exists']);
    }

    // A key backup without a key in it, also deleted again.
    const backedUp = await person();
    const version = await newBackup(backedUp);
    expect(await saidFor(backedUp)).toBe('exists');
    expect((await deleteBackup(backedUp, version)).status).toBe(200);
    expect(await saidFor(backedUp)).toBe('exists');
    expect(await setupRows(synapseSql, backedUp)).toEqual({
      data: '0 rows, 0 emptied',
      backups: '1 rows, 1 marked deleted',
    });

    // A complete setup, deleted with a plain Matrix token: every row is still there.
    const complete = await person();
    const setup = await recoverySetup(complete);
    expect(await setupRows(synapseSql, complete)).toEqual({
      data: '6 rows, 0 emptied',
      backups: '1 rows, 0 marked deleted',
    });
    await deleteRecoverySetup(complete, setup.version);
    expect(await setupRows(synapseSql, complete)).toEqual({
      data: '6 rows, 6 emptied',
      backups: '1 rows, 1 marked deleted',
    });
    expect(await saidFor(complete)).toBe('exists');
  });

  it('lets no mode of the stub but one replace an identity, and no answer but a clear yes', async () => {
    const [anna] = await twoPeople();
    const first = newIdentity(anna.userId);
    expect((await upload(anna, first.body)).status).toBe(200);
    for (const mode of ['allow', 'deny', 'error', 'malformed', 'truthy', 'slow'] as const) {
      await setPolicy(mode);
      const answer = await upload(anna, newIdentity(anna.userId).body);
      expect([mode, answer.status, answer.json['errcode']]).toEqual([mode, 403, 'M_FORBIDDEN']);
      expect(await storedMasterKey(anna)).toBe(first.masterKey);
    }
    // The module repeats its reports until one is recorded. Let them end here, not in a later test.
    await setPolicy('allow');
    const reported = async () =>
      (await policyRequests()).filter((body) => body['action'] === 'identity_outcome').length;
    await eventually(async () => (await reported()) >= 4, { timeoutMs: 90_000 });
  });

  it('is nothing about aliases, publishing or invitations by email, which are refused', async () => {
    const [anna] = await twoPeople();
    const roomId = await newRoom(anna);
    await setPolicy('allow');
    const as = { token: anna.token };
    const alias = encodeURIComponent('#shape:localhost');
    expectRefused(
      await matrix('PUT', `${V3}/directory/room/${alias}`, { ...as, body: { room_id: roomId } }),
    );
    const listed = `${V3}/directory/list/room/${encodeURIComponent(roomId)}`;
    expectRefused(await matrix('PUT', listed, { ...as, body: { visibility: 'public' } }));
    const byEmail = await matrix('POST', `${V3}/rooms/${encodeURIComponent(roomId)}/invite`, {
      ...as,
      body: {
        ...{ id_server: 'id.example.test', id_access_token: 'x' },
        ...{ medium: 'email', address: 'canary@example.test' },
      },
    });
    expect(byEmail.status).toBe(403);
    expect(await policyRequests()).toEqual([]);
  });

  it('logs refusals, but no person, room or secret', async () => {
    const log = await compose('logs', '--no-color', '--no-log-prefix', 'synapse');
    expect(log).toContain('Policy check failed, denied: action=invite');
    // Counted, so that a failure does not print what it found.
    const found = (values: readonly string[]) => values.filter((value) => log.includes(value));
    expect(people.length).toBeGreaterThan(0);
    expect(rooms.length).toBeGreaterThan(0);
    expect(found(people).length, 'people in the log').toBe(0);
    expect(found(rooms).length, 'rooms in the log').toBe(0);
    expect(found([POLICY_SECRET]).length, 'secret in the log').toBe(0);
  });
});
