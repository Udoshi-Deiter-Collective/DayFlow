import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type Answer,
  compose,
  createRoomBody,
  encryptedEvent,
  type Json,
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

const V3 = '/_matrix/client/v3';

// Everyone and every room in this file, to look for in Synapse's log at the end.
const people: string[] = [];
const rooms: string[] = [];

/** New people for each case: Synapse limits invitations per person. */
async function twoPeople(): Promise<readonly [Session, Session]> {
  const pair = [await login(), await login()] as const;
  people.push(...pair.map(({ localpart }) => localpart));
  return pair;
}

const createRoom = (by: Session, body: Json = createRoomBody('group')): Promise<Answer> =>
  matrix('POST', `${V3}/createRoom`, { token: by.token, body });

async function newRoom(by: Session): Promise<string> {
  const { status, json } = await createRoom(by);
  expect(status).toBe(200);
  const roomId = text(json['room_id']);
  rooms.push(roomId);
  return roomId;
}

const invite = (by: Session, roomId: string, whom: Session): Promise<Answer> =>
  matrix('POST', `${V3}/rooms/${encodeURIComponent(roomId)}/invite`, {
    token: by.token,
    body: { user_id: whom.userId },
  });
const inviteByState = (by: Session, roomId: string, whom: Session): Promise<Answer> =>
  matrix(
    'PUT',
    `${V3}/rooms/${encodeURIComponent(roomId)}/state/m.room.member/${encodeURIComponent(whom.userId)}`,
    { token: by.token, body: { membership: 'invite' } },
  );
const join = (who: Session, roomId: string): Promise<Answer> =>
  matrix('POST', `${V3}/join/${encodeURIComponent(roomId)}`, { token: who.token, body: {} });

const send = (by: Session, roomId: string, type: string, body: Json): Promise<Answer> =>
  matrix('PUT', `${V3}/rooms/${encodeURIComponent(roomId)}/send/${type}/${randomUUID()}`, {
    token: by.token,
    body,
  });
/** As a client sends a room key. */
const sendToDevice = (by: Session, ...to: readonly Session[]): Promise<Answer> =>
  matrix('PUT', `${V3}/sendToDevice/m.room.encrypted/${randomUUID()}`, {
    token: by.token,
    body: {
      messages: Object.fromEntries(
        to.map(({ userId, deviceId }) => [userId, { [deviceId]: { from: by.userId } }]),
      ),
    },
  });
/** Reads what arrives at this device, each message once: the senders since the last call. */
function deviceInbox(who: Session): () => Promise<readonly unknown[]> {
  // Without `since`, Synapse would answer the same request from its cache.
  let since = '';
  return async () => {
    const { json } = await matrix('GET', `${V3}/sync?timeout=0${since}`, { token: who.token });
    since = `&since=${encodeURIComponent(text(json['next_batch']))}`;
    const events = object(json['to_device'])['events'] ?? [];
    return (events as readonly unknown[]).map((event) => object(event)['sender']);
  };
}

async function invitations(who: Session): Promise<readonly string[]> {
  const { status, json } = await matrix('GET', `${V3}/sync?timeout=0`, { token: who.token });
  expect(status).toBe(200);
  return Object.keys(object(object(json['rooms'])['invite']));
}

/** A 500 also refuses, but means that the policy module let an exception out. */
function expectRefused({ status, json }: Answer): void {
  expect(status).toBe(403);
  expect(json['errcode']).toBe('M_FORBIDDEN');
}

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

    await compose('stop', 'policy-stub');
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
    await setPolicy('allow'); // only what follows is on record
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
    expect(contract).toHaveLength(8);
    expect(shapes(requests)).toEqual(shapes(contract));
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
