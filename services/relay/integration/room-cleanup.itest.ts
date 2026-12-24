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
}
const jobsOf = async (who: Member): Promise<readonly Job[]> => {
  const { rows } = await relay.owner.query<Job>(
    `SELECT matrix_device_id AS "deviceId", attempts
     FROM messenger_room_jobs WHERE actor_localpart = $1`,
    [who.session.userId.slice(1).split(':')[0]],
  );
  return rows;
};
const settled = (who: Member, since?: number): Promise<number> =>
  eventually(async () => (await jobsOf(who)).length === 0, since === undefined ? {} : { since });
/** The person still has the session of their own client, and no other. */
const expectNothingLeftBehind = async (...members: readonly Member[]): Promise<void> => {
  for (const who of members) expect(await devicesOf(who)).toEqual([who.session.deviceId]);
  const log = relay.logText();
  expect([...relay.exchanged].filter((value) => log.includes(value))).toHaveLength(0);
};

describe('a block', () => {
  it('ends the rooms of two, rejects invitations and hides the person in a larger group', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    const direct = await sharedRoom(ann, 'direct', ben);
    const cem = await newMember();
    await connect(ann, cem);
    const pair = await sharedRoom(ann, 'group', ben);
    const group = await sharedRoom(ann, 'group', ben);
    await bringIn(ann, group, cem);
    const openDirect = await newRoom(ben, 'direct', ann);
    const openGroup = await newRoom(ben, 'group', ann);
    const before = { ignored_users: { [STRANGER]: { note: 1 } }, 'x.note': 'kept' };
    expect((await as(ann, 'PUT', ignorePath(ann), before)).status).toBe(200);

    await act(ann, 'POST', 'blocks', { contactId });
    await settled(ann);

    expect(await roomsOf(ann)).toEqual([group]);
    expect(await roomsOf(ben)).toEqual(expect.arrayContaining([direct, group, pair]));
    const members = await as(ben, 'GET', `rooms/${at(direct)}/joined_members`);
    expect(Object.keys(object(members.json['joined']))).toEqual([ben.session.userId]);
    for (const roomId of [direct, pair, openDirect, openGroup]) {
      const event = await memberEvent(ben, roomId, ann);
      expect(event['membership']).toBe('leave');
      expect(event).not.toHaveProperty('reason');
    }
    expect((await memberEvent(ann, group, ben))['membership']).toBe('join');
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

    // What the list is for: Ann does not get what Ben writes in the group.
    const send = `rooms/${at(group)}/send/m.room.encrypted/one`;
    const sent = await as(ben, 'PUT', send, encryptedEvent());
    expect(sent.status).toBe(200);
    const message = `rooms/${at(group)}/event/${at(text(sent.json['event_id']))}`;
    expect((await as(ben, 'GET', message)).status).toBe(200);
    expect((await as(ann, 'GET', message)).status).toBe(404);

    const [found] = (await api(ann, 'GET', 'blocks')).json().blocks;
    await act(ann, 'DELETE', `blocks/${found.id}`);
    await settled(ann);
    expect(await ignoreList(ann)).toEqual(before);
    expect((await as(ann, 'GET', message)).status).toBe(200);
    expect((await api(ann, 'GET', 'contacts')).json().contacts).toMatchObject([
      { userId: cem.session.userId },
    ]);
    expect(await roomsOf(ann)).toEqual([group]);
    await expectNothingLeftBehind(ann, ben);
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

// Synapse leaves invitations from ignored people out of a sync, so the job cannot reject them (D-53).
describe('an invitation from someone who was already ignored', () => {
  /** Ben has invited Ann to two rooms, and Ann has put him on her list with her own client. */
  const invitedAndIgnoring = async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    const invitations = [await newRoom(ben, 'direct', ann), await newRoom(ben, 'group', ann)];
    const list = { ignored_users: { [ben.session.userId]: {} } };
    expect((await as(ann, 'PUT', ignorePath(ann), list)).status).toBe(200);
    const sync = object((await as(ann, 'GET', 'sync?timeout=0')).json['rooms']);
    expect(Object.keys(object(sync['invite']))).toEqual([]);
    return { ann, ben, contactId, invitations };
  };
  const failures = async (): Promise<number> =>
    (await compose('logs', '--no-color', '--no-log-prefix', 'synapse')).split('Policy check failed')
      .length;
  /** By both paths that lead into a room. */
  const joins = async (who: Member, roomId: string): Promise<readonly Answer[]> => [
    await as(who, 'POST', `join/${at(roomId)}`, {}),
    await as(who, 'PUT', `rooms/${at(roomId)}/state/m.room.member/${at(who.session.userId)}`, {
      membership: 'join',
    }),
  ];
  const expectNoWayIn = async (who: Member, host: Member, roomId: string): Promise<void> => {
    for (const { status, json } of await joins(who, roomId)) {
      expect([status, json['errcode']]).toEqual([403, 'M_FORBIDDEN']);
    }
    expect((await memberEvent(host, roomId, who))['membership']).toBe('invite');
    expect(await roomsOf(who)).not.toContain(roomId);
  };

  it.each(['block', 'removal'] as const)('cannot be accepted after a %s', async (end) => {
    const { ann, ben, contactId, invitations } = await invitedAndIgnoring();
    const cem = await newMember();
    await connect(ann, cem);
    const fromAnn = await newRoom(ann, 'group', ben);
    await bringIn(ann, fromAnn, cem);
    const forTwo = await newRoom(ann, 'group', ben);
    const before = await failures();

    if (end === 'block') await act(ann, 'POST', 'blocks', { contactId });
    else await act(ann, 'DELETE', `contacts/${contactId}`);
    await settled(ann);

    // The invitations are still open, so only the policy stands in the way.
    for (const roomId of invitations) await expectNoWayIn(ann, ben, roomId);
    // Nor can Ben accept what Ann had offered.
    await expectNoWayIn(ben, ann, fromAnn);
    // What was offered to him alone is gone: Ann has left, and nobody is in there (D-56).
    expect(await roomsOf(ann)).toEqual([fromAnn]);
    for (const { status } of await joins(ben, forTwo)) expect(status).toBeOneOf([403, 404]);
    expect(await roomsOf(ben)).not.toContain(forTwo);
    if (end === 'block') {
      const [found] = (await api(ann, 'GET', 'blocks')).json().blocks;
      await act(ann, 'DELETE', `blocks/${found.id}`);
      await settled(ann);
      for (const roomId of invitations) await expectNoWayIn(ann, ben, roomId);
    }
    // The relay said no each time. It was not silent.
    expect(await failures()).toBe(before);
  });

  it('can be accepted while the two are still contacts', async () => {
    const { ann, invitations } = await invitedAndIgnoring();
    for (const roomId of invitations) {
      expect((await as(ann, 'POST', `join/${at(roomId)}`, {})).status).toBe(200);
    }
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
