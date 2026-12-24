import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type Answer,
  compose,
  createRoomBody,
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
    const shape = (body: Json): string =>
      Object.entries(body)
        .map(([key, value]) => `${key}:${key === 'action' ? String(value) : typeof value}`)
        .sort()
        .join(' ');

    const [anna, ben] = await twoPeople();
    const roomId = await newRoom(anna);
    await invite(anna, roomId, ben);
    await join(ben, roomId);
    const alias = encodeURIComponent('#shape:localhost');
    await matrix('PUT', `${V3}/directory/room/${alias}`, {
      token: anna.token,
      body: { room_id: roomId },
    });
    await matrix('PUT', `${V3}/directory/list/room/${encodeURIComponent(roomId)}`, {
      token: anna.token,
      body: { visibility: 'public' },
    });

    const requests = await policyRequests();
    expect(requests).toContainEqual({
      action: 'invite',
      userId: anna.userId,
      targetUserId: ben.userId,
      roomId,
    });
    // Invitations by email or phone are switched off, so Synapse never asks about them.
    const expected = contract
      .map(object)
      .filter(({ action }) => action !== 'send_3pid_invite')
      .map(shape);
    expect([...new Set(requests.map(shape))].sort()).toEqual(expected.sort());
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
