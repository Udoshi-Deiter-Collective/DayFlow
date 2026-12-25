import { randomBytes } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionBody } from '../src/messenger/test-harness.js';
import { startPolicy, stopPolicy, useRealPolicy } from './real-policy.js';
import { createLiveRelay, eventually, type LiveRelay, type Person } from './relay-harness.js';
import {
  type Answer,
  compose,
  createRoomBody,
  encryptedEvent,
  type Json,
  login,
  matrix,
  object,
  synapseHealthy,
  text,
} from './support.js';

/**
 * What a block, a removal and an unblock do on the real Synapse. The people are real accounts of the
 * relay, and the relay's own policy decides what they may do (D-53).
 */

const V3 = '/_matrix/client/v3';
const STRANGER = '@u00000000000000000000000000000000:localhost';
const at = encodeURIComponent;

const open: LiveRelay[] = [];
let relay: LiveRelay;
const newRelay = async (): Promise<LiveRelay> => {
  const next = await createLiveRelay();
  open.push(next);
  return next;
};

useRealPolicy();
beforeAll(() => synapseHealthy());
beforeEach(async () => {
  relay = await newRelay();
});
// Also after a failure: the next test and the other files need both services.
afterEach(async () => {
  await Promise.allSettled(open.splice(0).map((r) => r.close()));
  await compose('start', 'synapse');
  await synapseHealthy();
  await startPolicy();
});

interface Member {
  readonly person: Person;
  readonly session: SessionBody;
}
const newMember = async (): Promise<Member> => {
  const person = await relay.signIn();
  return { person, session: await relay.openSession(person) };
};
const connect = async (from: Member, to: Member): Promise<string> => {
  const token = randomBytes(32).toString('hex');
  expect(await relay.safety.createInvite(from.person.accountId, 'link', token)).not.toBeNull();
  const id = await relay.safety.redeemInvite(to.person.accountId, token);
  if (id === null) throw new Error('no request');
  expect(await relay.safety.answerRequest(from.person.accountId, id, true)).toBe(true);
  return id;
};
const api = ({ person }: Member, method: 'GET' | 'POST' | 'DELETE', path: string, body?: object) =>
  relay.app.inject({
    method,
    url: `/v1/messenger/${path}`,
    remoteAddress: person.remoteAddress,
    headers: { authorization: `Bearer ${person.accessToken}` },
    ...(body ? { payload: body } : {}),
  });
/** Through the API, which must not wait for Synapse. */
const act = async (...request: Parameters<typeof api>): Promise<void> => {
  const start = performance.now();
  const res = await api(...request);
  expect(res.statusCode).toBe(200);
  expect(performance.now() - start).toBeLessThan(2_000);
};

const as = ({ session }: Member, method: string, path: string, body?: Json): Promise<Answer> =>
  matrix(method, `${V3}/${path}`, {
    token: session.accessToken,
    ...(body ? { body } : {}),
  });
const newRoom = async (by: Member, kind: 'direct' | 'group', whom: Member): Promise<string> => {
  const body = createRoomBody(kind, [whom.session.userId]);
  const { status, json } = await as(by, 'POST', 'createRoom', body);
  expect(status).toBe(200);
  return text(json['room_id']);
};
const sharedRoom = async (by: Member, kind: 'direct' | 'group', whom: Member): Promise<string> => {
  const roomId = await newRoom(by, kind, whom);
  expect((await as(whom, 'POST', `join/${at(roomId)}`, {})).status).toBe(200);
  return roomId;
};
const bringIn = async (by: Member, roomId: string, whom: Member): Promise<void> => {
  const body = { user_id: whom.session.userId };
  expect((await as(by, 'POST', `rooms/${at(roomId)}/invite`, body)).status).toBe(200);
  expect((await as(whom, 'POST', `join/${at(roomId)}`, {})).status).toBe(200);
};
const roomsOf = async (who: Member) => (await as(who, 'GET', 'joined_rooms')).json['joined_rooms'];
/** As seen by someone who is in the room. */
const memberEvent = async (seenBy: Member, roomId: string, whom: Member): Promise<Json> => {
  const path = `rooms/${at(roomId)}/state/m.room.member/${at(whom.session.userId)}`;
  const { status, json } = await as(seenBy, 'GET', path);
  expect(status).toBe(200);
  return json;
};
const ignorePath = ({ session }: Member) =>
  `user/${at(session.userId)}/account_data/m.ignored_user_list`;
const ignoreList = async (who: Member): Promise<Json> =>
  (await as(who, 'GET', ignorePath(who))).json;
const ignoredBy = async (who: Member) => object((await ignoreList(who))['ignored_users']);
const devicesOf = async (who: Member): Promise<readonly unknown[]> => {
  const { status, json } = await as(who, 'GET', 'devices');
  expect(status).toBe(200);
  return (json['devices'] as readonly unknown[]).map((device) => object(device)['device_id']);
};

interface Job {
  readonly deviceId: string;
  readonly attempts: number;
  /** It succeeded, and runs once more. */
  readonly isDoneOnce: boolean;
}
const jobsOf = async (who: Member): Promise<readonly Job[]> => {
  const { rows } = await relay.owner.query<Job>(
    `SELECT matrix_device_id AS "deviceId", attempts, done_once AS "isDoneOnce"
     FROM messenger_room_jobs WHERE actor_localpart = $1`,
    [who.session.userId.slice(1).split(':')[0]],
  );
  return rows;
};
const settled = (who: Member, since?: number): Promise<number> =>
  eventually(
    async () => (await jobsOf(who)).every(({ isDoneOnce }) => isDoneOnce),
    since === undefined ? {} : { since },
  );
/** The person still has the session of their own client, and no other. */
const expectNothingLeftBehind = async (...members: readonly Member[]): Promise<void> => {
  for (const who of members) {
    await eventually(async () => (await jobsOf(who)).length === 0);
    expect(await devicesOf(who)).toEqual([who.session.deviceId]);
  }
  const log = relay.logText();
  expect([...relay.exchanged].filter((value) => log.includes(value))).toHaveLength(0);
};

describe('a block', () => {
  it('ends every shared room, rejects invitations and hides the person (D-62)', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    const direct = await sharedRoom(ann, 'direct', ben);
    const cem = await newMember();
    await connect(ann, cem);
    await connect(ben, cem);
    const pair = await sharedRoom(ann, 'group', ben);
    const group = await sharedRoom(ann, 'group', ben);
    await bringIn(ann, group, cem);
    const openDirect = await newRoom(ben, 'direct', ann);
    const openGroup = await newRoom(ben, 'group', ann);
    const apart = await sharedRoom(ann, 'group', cem);
    const message = async (n: number) => {
      const send = `rooms/${at(group)}/send/m.room.encrypted/${n}`;
      const sent = await as(ben, 'PUT', send, encryptedEvent());
      expect(sent.status).toBe(200);
      return `rooms/${at(group)}/event/${at(text(sent.json['event_id']))}`;
    };
    const earlier = await message(1);
    const before = { ignored_users: { [STRANGER]: { note: 1 } }, 'x.note': 'kept' };
    expect((await as(ann, 'PUT', ignorePath(ann), before)).status).toBe(200);

    await act(ann, 'POST', 'blocks', { contactId });
    await settled(ann);

    expect(await roomsOf(ann)).toEqual([apart]);
    expect(await roomsOf(ben)).toEqual(expect.arrayContaining([direct, group, pair]));
    const members = await as(ben, 'GET', `rooms/${at(direct)}/joined_members`);
    expect(Object.keys(object(members.json['joined']))).toEqual([ben.session.userId]);
    for (const roomId of [direct, pair, group, openDirect, openGroup]) {
      const event = await memberEvent(ben, roomId, ann);
      expect(event['membership']).toBe('leave');
      expect(event).not.toHaveProperty('reason');
    }
    expect(await ignoreList(ann)).toEqual({
      ...before,
      ignored_users: { [STRANGER]: { note: 1 }, [ben.session.userId]: {} },
    });

    // Ben is alone in the direct room, and nobody can be reached through it any more.
    const alone = await as(
      ben,
      'PUT',
      `rooms/${at(direct)}/send/m.room.encrypted/one`,
      encryptedEvent(),
    );
    expect([alone.status, alone.json['errcode']]).toEqual([403, 'M_FORBIDDEN']);

    // The group goes on without Ann, and she can read nothing new in it.
    const later = await message(2);
    expect((await as(cem, 'GET', later)).status).toBe(200);
    expect((await as(ann, 'GET', later)).status).toBeOneOf([403, 404]);
    expect((await as(ann, 'GET', earlier)).status).toBe(404); // from someone on the list

    const [found] = (await api(ann, 'GET', 'blocks')).json().blocks;
    await act(ann, 'DELETE', `blocks/${found.id}`);
    await settled(ann);
    expect(await ignoreList(ann)).toEqual(before);
    expect((await as(ann, 'GET', earlier)).status).toBe(200); // she was there
    expect((await api(ann, 'GET', 'contacts')).json().contacts).toMatchObject([
      { userId: cem.session.userId },
    ]);
    // An unblock brings nobody back.
    await expectNothingLeftBehind(ann, ben);
    expect(await roomsOf(ann)).toEqual([apart]);
  });

  // The create event is then far behind what a sync reads. Missing it would leave the room unnoticed.
  it('ends a direct room with a long history', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    // Synapse would allow only a few messages in a row. Before the first, which fixes the limit.
    const sql = `INSERT INTO ratelimit_override VALUES ('${ann.session.userId}', 0, 0)`;
    const psql = ['psql', '-U', 'synapse', '-d', 'synapse', '-c', sql];
    await compose('exec', '-T', 'synapse-postgres', ...psql);
    const direct = await sharedRoom(ann, 'direct', ben);
    for (let i = 0; i < 120; i += 1) {
      const path = `rooms/${at(direct)}/send/m.room.encrypted/${i}`;
      expect((await as(ann, 'PUT', path, encryptedEvent())).status).toBe(200);
    }
    await act(ann, 'POST', 'blocks', { contactId });
    await settled(ann);
    expect(await roomsOf(ann)).toEqual([]);
    expect(await roomsOf(ben)).toEqual([direct]);
  });

  it('of several people at once keeps every one of them on the list', async () => {
    const ann = await newMember();
    const others = [await newMember(), await newMember(), await newMember()];
    for (const { session } of others) await act(ann, 'POST', 'blocks', { userId: session.userId });
    await settled(ann);
    expect(Object.keys(await ignoredBy(ann)).sort()).toEqual(
      others.map(({ session }) => session.userId).sort(),
    );
    await expectNothingLeftBehind(ann);
  });
});

describe('a removal', () => {
  it('ends the direct room like a block, and leaves the ignore list alone', async () => {
    const [ann, cem] = [await newMember(), await newMember()];
    const contactId = await connect(ann, cem);
    const direct = await sharedRoom(cem, 'direct', ann);
    const before = { ignored_users: { [STRANGER]: {} } };
    expect((await as(ann, 'PUT', ignorePath(ann), before)).status).toBe(200);

    await act(ann, 'DELETE', `contacts/${contactId}`);
    await settled(ann);
    expect(await roomsOf(ann)).toEqual([]);
    expect(await roomsOf(cem)).toEqual([direct]);
    const event = await memberEvent(cem, direct, ann);
    expect(event['membership']).toBe('leave');
    expect(event).not.toHaveProperty('reason');
    expect(await ignoreList(ann)).toEqual(before);
    await expectNothingLeftBehind(ann, cem);
  });
});

// Synapse leaves invitations from ignored people out of a sync. The policy module names them (D-62).
describe('an invitation from someone who was already ignored', () => {
  it.each(['block', 'removal'] as const)('is rejected after a %s', async (end) => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    await connect(ann, cem);
    const invitations = [await newRoom(ben, 'direct', ann), await newRoom(ben, 'group', ann)];
    const list = { ignored_users: { [ben.session.userId]: {} } };
    expect((await as(ann, 'PUT', ignorePath(ann), list)).status).toBe(200);
    const sync = object((await as(ann, 'GET', 'sync?timeout=0')).json['rooms']);
    expect(Object.keys(object(sync['invite']))).toEqual([]);
    // Ben is only invited to these. Ann stays where somebody else is, and he is not let in.
    const larger = await newRoom(ann, 'group', ben);
    await bringIn(ann, larger, cem);
    const forTwo = await newRoom(ann, 'group', ben);

    if (end === 'block') await act(ann, 'POST', 'blocks', { contactId });
    else await act(ann, 'DELETE', `contacts/${contactId}`);
    await settled(ann);

    for (const roomId of invitations) {
      expect(await memberEvent(ben, roomId, ann)).toMatchObject({ membership: 'leave' });
      expect((await as(ann, 'POST', `join/${at(roomId)}`, {})).status).toBe(403);
    }
    expect(await roomsOf(ann)).toEqual([larger]);
    for (const roomId of [larger, forTwo]) {
      // Nobody is left in the second one, so Synapse may not know it any more (D-56).
      const { status } = await as(ben, 'POST', `join/${at(roomId)}`, {});
      expect(status).toBeOneOf(roomId === larger ? [403] : [403, 404]);
    }
    expect((await memberEvent(ann, larger, ben))['membership']).toBe('invite');
    expect(await ignoreList(ann)).toEqual(list);
  });
});

describe('without the other services', () => {
  it('waits while Synapse is down, and is done within 60 seconds of its return', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    const direct = await sharedRoom(ann, 'direct', ben);

    await compose('stop', 'synapse');
    await act(ann, 'POST', 'blocks', { contactId });
    await eventually(async () => (await jobsOf(ann)).some(({ attempts }) => attempts >= 3));
    expect(relay.logText()).toContain('Rooms could not be left yet');

    const [, healthyAt] = await Promise.all([
      compose('start', 'synapse'),
      synapseHealthy().then(() => performance.now()),
    ]);
    const ms = await settled(ann, healthyAt);
    console.log(`Milliseconds from Synapse's first healthy answer: ${ms}`);
    expect(await roomsOf(ann)).toEqual([]);
    expect(await roomsOf(ben)).toEqual([direct]);
    expect(await ignoredBy(ann)).toEqual({ [ben.session.userId]: {} });
    await expectNothingLeftBehind(ann, ben);
  }, 240_000);

  it('needs no answer from the policy', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    await sharedRoom(ann, 'direct', ben);
    const invitation = await newRoom(ben, 'direct', ann);

    await stopPolicy();
    await act(ann, 'POST', 'blocks', { contactId });
    await settled(ann);
    expect(await roomsOf(ann)).toEqual([]);
    expect((await memberEvent(ben, invitation, ann))['membership']).toBe('leave');
    expect(await ignoredBy(ann)).toEqual({ [ben.session.userId]: {} });
    await expectNothingLeftBehind(ann, ben);
  });

  it('finishes what a relay left when it crashed, and removes its Matrix device', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    await sharedRoom(ann, 'direct', ben);

    // The relay stops between login and logout, with the job claimed.
    await relay.app.close();
    await relay.safety.block(ann.person.accountId, { contactId });
    const claimed = await relay.safety.claimRoomJobs(100, 5_000);
    const [job] = await jobsOf(ann);
    if (!job) throw new Error('no job');
    expect(claimed.map(({ matrixDeviceId }) => matrixDeviceId)).toContain(job.deviceId);
    await login(ann.session.userId.slice(1).split(':')[0], job.deviceId);
    expect(await devicesOf(ann)).toHaveLength(2);

    relay = await newRelay();
    await settled(ann);
    expect(await roomsOf(ann)).toEqual([]);
    await expectNothingLeftBehind(ann, ben);
  });
});
