import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  as,
  at,
  contentsOf,
  invite,
  join,
  kick,
  leave,
  roomPath,
  send,
  setMember,
  setState,
  sharedRoom,
  threePeople,
  V3,
} from './rooms.js';
import {
  type Answer,
  encryptedEvent,
  type Json,
  login,
  newLocalpart,
  object,
  type Session,
  setPolicy,
  text,
} from './support.js';
import { withoutModule } from './without-module.js';

/**
 * What someone learns or reaches who shares no room with a person, but knows their Matrix ID, such
 * as a former contact. The policy service says yes to everything.
 */

beforeAll(() => setPolicy('allow'));

const CLIENT = '/_matrix/client';
const newKey = (): string => randomUUID().replaceAll('-', '').padEnd(43, 'A');

/** Gives the person the keys that a client publishes, and one for a single use. */
async function publishKeys(who: Session): Promise<void> {
  const { userId, deviceId } = who;
  const names = ['curve25519', 'ed25519'].map((name) => [`${name}:${deviceId}`, newKey()]);
  const body = {
    device_keys: {
      ...{ user_id: userId, device_id: deviceId, signatures: {} },
      algorithms: ['m.olm.v1.curve25519-aes-sha2', 'm.megolm.v1.aes-sha2'],
      keys: Object.fromEntries(names),
    },
    one_time_keys: { 'signed_curve25519:AAAA': { key: newKey(), signatures: {} } },
  };
  const { status } = await as(who, 'POST', `${V3}/keys/upload`, body);
  expect(status).toBe(200);
}
const query = (by: Session, userId: string, version = 'v3'): Promise<Answer> =>
  as(by, 'POST', `${CLIENT}/${version}/keys/query`, { device_keys: { [userId]: [] } });
const claim = (by: Session, whom: Session, version = 'v3'): Promise<Answer> =>
  as(by, 'POST', `${CLIENT}/${version}/keys/claim`, {
    one_time_keys: { [whom.userId]: { [whom.deviceId]: 'signed_curve25519' } },
  });
const devicesIn = ({ json }: Answer, { userId }: Session): readonly string[] =>
  Object.keys(object(object(json['device_keys'])[userId]));
/**
 * What the module says about someone whose keys are hidden, and about someone who does not exist. The
 * empty entry must be there, because without it a client asks again without end.
 */
const hiddenAnswer = (userId: string): Answer => ({
  status: 200,
  json: {
    device_keys: { [userId]: {} },
    ...{ master_keys: {}, self_signing_keys: {}, user_signing_keys: {}, failures: {} },
  },
});
const claimedIn = ({ json }: Answer, { userId }: Session): readonly string[] =>
  Object.keys(object(object(json['one_time_keys'])[userId]));

describe('the keys and devices of a person', () => {
  it.each(['v3', 'r0', 'unstable'])('are not given to a stranger under /%s/', async (version) => {
    const [ann, ben, stranger] = await threePeople();
    await sharedRoom('direct', ann, ben);
    await publishKeys(ann);
    const [asked, claimed] = [
      await query(stranger, ann.userId, version),
      await claim(stranger, ann, version),
    ];
    expect(JSON.stringify([asked.json, claimed.json])).not.toContain(ann.deviceId);
    // The same answer as for someone who does not exist.
    const nobody = `@${newLocalpart()}:localhost`;
    expect(asked).toEqual(hiddenAnswer(ann.userId));
    expect(await query(stranger, nobody, version)).toEqual(hiddenAnswer(nobody));
    // The key was not used up either.
    expect(claimedIn(await claim(ben, ann), ann)).toEqual([ann.deviceId]);
  });

  it('are given to the person and to those in a room with them, as long as that lasts', async () => {
    const [ann, ben, dan] = await threePeople();
    await publishKeys(ann);
    // In no room yet.
    expect(devicesIn(await query(ann, ann.userId), ann)).toEqual([ann.deviceId]);
    // Asked before they share a room, so that an answer which Synapse remembers would show.
    expect(await query(ben, ann.userId)).toEqual(hiddenAnswer(ann.userId));
    const roomId = await sharedRoom('group', ann, ben);
    expect((await invite(ann, roomId, dan)).status).toBe(200);
    for (const who of [ann, ben]) {
      expect(devicesIn(await query(who, ann.userId), ann)).toEqual([ann.deviceId]);
    }
    expect(await query(dan, ann.userId)).toEqual(hiddenAnswer(ann.userId));
    expect((await join(dan, roomId)).status).toBe(200);
    expect(devicesIn(await query(dan, ann.userId), ann)).toEqual([ann.deviceId]);

    expect((await leave(ben, roomId)).status).toBe(200);
    expect(await query(ben, ann.userId)).toEqual(hiddenAnswer(ann.userId));
    expect(claimedIn(await claim(ben, ann), ann)).toEqual([]);
    expect(claimedIn(await claim(dan, ann), ann)).toEqual([ann.deviceId]);
  });

  it('carry no device name to others, because a person can write anything there', async () => {
    const [ann, ben] = await threePeople();
    await sharedRoom('direct', ann, ben);
    await publishKeys(ann);
    const device = `${V3}/devices/${at(ann.deviceId)}`;
    expect((await as(ann, 'PUT', device, { display_name: 'HEY!' })).status).toBe(200);
    expect((await as(ann, 'GET', device)).json['display_name']).toBe('HEY!');
    const seen = await query(ben, ann.userId);
    expect(devicesIn(seen, ann)).toEqual([ann.deviceId]);
    expect(JSON.stringify(seen.json)).not.toContain('HEY!');
  });
});

describe('the profile and presence of a person', () => {
  it('are not shown to a stranger', async () => {
    const [ann, ben, stranger] = await threePeople();
    await sharedRoom('direct', ann, ben);
    const nobody = `@${newLocalpart()}:localhost`;
    for (const path of ['v3', 'r0', 'api/v1', 'unstable'].flatMap((version) => [
      `${CLIENT}/${version}/profile/USER`,
      `${CLIENT}/${version}/profile/USER/displayname`,
      `${CLIENT}/${version}/profile/USER/avatar_url`,
    ])) {
      const ask = (userId: string) => as(stranger, 'GET', path.replace('USER', at(userId)));
      const answer = await ask(ann.userId);
      expect(answer.status, path).toBe(403);
      expect(answer).toEqual(await ask(nobody));
    }
    // Someone in a room with her sees no more than the random name.
    const seen = await as(ben, 'GET', `${V3}/profile/${at(ann.userId)}`);
    expect(seen.json).toEqual({ displayname: ann.localpart });
  });

  it('cannot be changed by someone else', async () => {
    const [ann, ben] = await threePeople();
    await sharedRoom('direct', ann, ben);
    for (const field of ['displayname', 'avatar_url', 'my.note']) {
      const path = `${V3}/profile/${at(ann.userId)}/${field}`;
      const { status } = await as(ben, 'PUT', path, { [field]: 'HEY!' });
      expect(status, field).toBeGreaterThanOrEqual(400);
    }
    const seen = await as(ben, 'GET', `${V3}/profile/${at(ann.userId)}`);
    expect(seen.json).toEqual({ displayname: ann.localpart });
  });

  it('presence carries no text and says nothing, even to a room partner', async () => {
    const [ann, ben, stranger] = await threePeople();
    await sharedRoom('direct', ann, ben);
    const path = `${V3}/presence/${at(ann.userId)}/status`;
    await as(ann, 'PUT', path, { presence: 'online', status_msg: 'HEY!' });
    for (const who of [ben, stranger]) {
      const { json } = await as(who, 'GET', path);
      expect(JSON.stringify(json)).not.toMatch(/HEY!|online|last_active/);
      const synced = await as(who, 'GET', `${V3}/sync?timeout=0`);
      expect(object(synced.json['presence'])['events'] ?? []).toEqual([]);
    }
  });

  it('account data and shared rooms stay private', async () => {
    const [ann, ben, stranger] = await threePeople();
    const roomId = await sharedRoom('direct', ann, ben);
    const user = `${V3}/user/${at(ann.userId)}`;
    for (const path of [
      `${user}/account_data/m.ignored_user_list`,
      `${user}/rooms/${at(roomId)}/account_data/m.fully_read`,
      `${user}/rooms/${at(roomId)}/tags`,
      `${CLIENT}/v1/mutual_rooms?user_id=${at(ann.userId)}`,
    ]) {
      const { json } = await as(stranger, 'GET', path);
      expect(JSON.stringify(json), path).not.toContain(roomId);
    }
    const mine = `${user}/account_data/m.ignored_user_list`;
    const body = { ignored_users: { [ben.userId]: {} } };
    expect((await as(stranger, 'PUT', mine, body)).status).toBe(403);
  });
});

/** Every way to read about a room. */
const reads = (roomId: string, eventId: string): readonly string[] => {
  const [room, event] = [at(roomId), at(eventId)];
  return [
    ...['state', 'state/m.room.create/', 'members', 'joined_members', 'messages?dir=b'],
    ...[`event/${event}`, `context/${event}`, 'initialSync', 'aliases'],
  ]
    .map((path) => `v3/rooms/${room}/${path}`)
    .concat(
      ['threads', 'hierarchy', 'timestamp_to_event?ts=0&dir=f', `relations/${event}`].map(
        (path) => `v1/rooms/${room}/${path}`,
      ),
      `v1/room_summary/${room}`,
      `unstable/im.nheko.summary/rooms/${room}/summary`,
    );
};

describe('someone who has not joined a room', () => {
  it.each(['a stranger', 'an invited person', 'someone who was removed'])(
    '%s can write nothing into it',
    async (role) => {
      const [ann, ben, cem] = await threePeople();
      const roomId = await sharedRoom('group', ann, ben);
      if (role !== 'a stranger') expect((await invite(ann, roomId, cem)).status).toBe(200);
      if (role === 'someone who was removed') {
        expect((await join(cem, roomId)).status).toBe(200);
        expect((await kick(ann, roomId, cem)).status).toBe(200);
      }
      const sent = await send(ann, roomId, 'm.room.encrypted', encryptedEvent());
      const eventId = text(sent.json['event_id']);
      const before = await contentsOf(ann, roomId);
      const room = roomPath(roomId);
      const since = text((await as(ben, 'GET', `${V3}/sync?timeout=0`)).json['next_batch']);
      const read = { 'm.read': eventId, 'm.fully_read': eventId };
      const typing = { typing: true, timeout: 30_000 };
      const attempts = [
        () => send(cem, roomId, 'm.room.encrypted', encryptedEvent()),
        () => setState(cem, roomId, 'm.room.name', '', { name: 'HEY!' }),
        () => setMember(cem, roomId, ben, { membership: 'leave' }),
        () => as(cem, 'PUT', `${room}/redact/${at(eventId)}/${randomUUID()}`, {}),
        () => as(cem, 'POST', `${room}/receipt/m.read/${at(eventId)}`, {}),
        () => as(cem, 'POST', `${room}/read_markers`, read),
        () => as(cem, 'PUT', `${room}/typing/${at(cem.userId)}`, typing),
        () => as(cem, 'PUT', `${room}/typing/${at(ann.userId)}`, typing),
      ];
      const statuses: number[] = [];
      for (const attempt of attempts) statuses.push((await attempt()).status);
      expect(await contentsOf(ann, roomId)).toEqual(before);
      const { json } = await as(ben, 'GET', `${V3}/sync?timeout=0&since=${at(since)}`);
      expect(JSON.stringify(json)).not.toContain(cem.userId);
      expect(statuses.filter((status) => status < 400 || status >= 500)).toEqual([]);
    },
  );

  it('a stranger learns nothing about it', async () => {
    const [ann, ben, cem] = await threePeople();
    const roomId = await sharedRoom('group', ann, ben);
    const sent = await send(ann, roomId, 'm.room.encrypted', encryptedEvent());
    for (const path of reads(roomId, text(sent.json['event_id']))) {
      const { status, json } = await as(cem, 'GET', `${CLIENT}/${path}`);
      expect([403, 404], path).toContain(status);
      const said = JSON.stringify(json);
      expect(said.includes(ann.localpart) || said.includes(ben.localpart), path).toBe(false);
    }
    const { json } = await as(cem, 'GET', `${V3}/sync?timeout=0`);
    expect(JSON.stringify(json)).not.toContain(roomId);
    // The newer sync lets a client name the rooms it wants.
    const wanted = { required_state: [['*', '*']], timeline_limit: 10 };
    const sliding = `${CLIENT}/unstable/org.matrix.simplified_msc3575/sync?timeout=0`;
    const ask = (who: Session) =>
      as(who, 'POST', sliding, { room_subscriptions: { [roomId]: wanted } });
    expect(JSON.stringify((await ask(ben)).json)).toContain(ann.localpart);
    expect(JSON.stringify((await ask(cem)).json)).not.toContain(ann.localpart);
  });
});

describe('receipts and typing in a room', () => {
  it('carry no text and speak for nobody else', async () => {
    const [ann, ben] = await threePeople();
    const roomId = await sharedRoom('direct', ann, ben);
    const since = text((await as(ben, 'GET', `${V3}/sync?timeout=0`)).json['next_batch']);
    const room = roomPath(roomId);
    const { events } = await contentsOf(ann, roomId);
    const eventId = text(object((events as readonly unknown[])[0])['id']);
    const receipt = `${room}/receipt/m.read/${at(eventId)}`;
    for (const [method, path, body] of [
      ['POST', `${room}/receipt/m.read/${at('$HEY!')}`, {}],
      ['POST', `${room}/receipt/HEY!/${at(eventId)}`, {}],
      ['POST', receipt, { thread_id: 'HEY!' }],
      ['POST', receipt, { text: 'HEY!' }],
      ['POST', `${room}/read_markers`, { 'm.read': '$HEY!' }],
      ['POST', `${room}/read_markers`, { 'm.read': { text: 'HEY!' } }],
      ['POST', `${room}/read_markers`, { 'HEY!': 'HEY!' }],
      ['PUT', `${room}/typing/${at(ann.userId)}`, { typing: true, text: 'HEY!' }],
      ['PUT', `${room}/typing/${at(ben.userId)}`, { typing: true }],
    ] as const) {
      await as(ann, method, path, body);
    }
    const { json } = await as(ben, 'GET', `${V3}/sync?timeout=0&since=${at(since)}`);
    const said = object(object(object(json['rooms'])['join'])[roomId])['ephemeral'];
    // The allowed ones arrived, so the others could have.
    expect(JSON.stringify(said)).toContain(ann.userId);
    expect(JSON.stringify(json)).not.toContain('HEY!');
    expect(JSON.stringify(said)).not.toContain(ben.userId);
  });
});

describe('a room without a kind', () => {
  it('allows its members nothing but leaving', async () => {
    const [ann, ben, cem] = await threePeople();
    // Our rules let nobody make such a room, so Synapse runs without them for a moment.
    const roomId = await withoutModule(async () => {
      const body: Json = { preset: 'private_chat', invite: [ben.userId] };
      const { json } = await as(ann, 'POST', `${V3}/createRoom`, body);
      const id = text(json['room_id']);
      expect((await join(ben, id)).status).toBe(200);
      const hello = { msgtype: 'm.text', body: 'HEY!' };
      expect((await send(ben, id, 'm.room.message', hello)).status).toBe(200);
      return id;
    });
    const before = await contentsOf(ann, roomId);
    const own = object((before['events'] as readonly unknown[])[0]);
    expect(object(own['content'])['body']).toBe('HEY!');
    const redaction = { redacts: own['id'] };
    for (const attempt of [
      () => send(ben, roomId, 'm.room.encrypted', encryptedEvent()),
      () => send(ben, roomId, 'm.room.redaction', redaction),
      () => invite(ann, roomId, cem),
      () => kick(ann, roomId, ben),
      () => setState(ann, roomId, 'm.room.topic', '', { topic: 'HEY!' }),
    ]) {
      expect((await attempt()).status).toBe(403);
    }
    expect(await contentsOf(ann, roomId)).toEqual(before);
    expect((await leave(ben, roomId)).status).toBe(200);
    expect((await leave(ann, roomId)).status).toBe(200);
  });
});

it('the search for people and rooms finds nobody', async () => {
  const [ann, ben, stranger] = await threePeople();
  await sharedRoom('direct', ann, ben);
  const found = await as(stranger, 'POST', `${V3}/user_directory/search`, {
    search_term: ann.localpart,
  });
  expect(found.json['results'] ?? []).toEqual([]);
  const again = await login();
  const searched = await as(again, 'POST', `${V3}/search`, {
    search_categories: { room_events: { search_term: ann.localpart } },
  });
  expect(JSON.stringify(searched.json['search_categories'] ?? {})).not.toContain(ann.userId);
});
