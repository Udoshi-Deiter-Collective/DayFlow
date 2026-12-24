import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  as,
  at,
  contentsOf,
  createRoom,
  expectNoEffect,
  expectRefused,
  invite,
  join,
  joinedRooms,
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
  createRoomBody,
  encryptedEvent,
  type Json,
  object,
  type Session,
  setPolicy,
  text,
} from './support.js';

/**
 * What a member with a modified client can do to a room that exists. The policy service says yes to
 * everything, so each refusal comes from the module or from Synapse. HEY! stands for readable text. No random ID can hold its exclamation mark.
 */

beforeAll(() => setPolicy('allow'));

interface Cast {
  /** Made the room, so Matrix itself would let this person do almost anything in it. */
  readonly ann: Session;
  readonly ben: Session;
  /** Not in the room, unless the test invites them. */
  readonly cem: Session;
  readonly roomId: string;
}
async function group(kind: 'direct' | 'group' = 'group'): Promise<Cast> {
  const [ann, ben, cem] = await threePeople();
  return { ann, ben, cem, roomId: await sharedRoom(kind, ann, ben) };
}
const write = async (by: Session, roomId: string): Promise<string> => {
  const { status, json } = await send(by, roomId, 'm.room.encrypted', encryptedEvent());
  expect(status).toBe(200);
  return text(json['event_id']);
};
const memberContent = async (seenBy: Session, roomId: string, whom: Session): Promise<Json> => {
  const path = `${roomPath(roomId)}/state/m.room.member/${at(whom.userId)}`;
  return (await as(seenBy, 'GET', path)).json;
};

describe('a membership event', () => {
  const EXTRAS: readonly (readonly [string, Json])[] = [
    ['a displayname', { displayname: 'HEY!' }],
    ['an avatar_url', { avatar_url: 'mxc://localhost/HEY!' }],
    ['a custom key', { 'my.note': 'HEY!' }],
    ['a reason', { reason: 'HEY!' }],
  ];

  describe.each(EXTRAS)('with %s', (_name, extra) => {
    it('is refused as the own leave', async () => {
      const { ann, ben, roomId } = await group();
      const body = { membership: 'leave', ...extra };
      await expectNoEffect(ann, roomId, () => setMember(ben, roomId, ben, body));
      await expectNoEffect(ann, roomId, () => setMember(ann, roomId, ann, body));
    });

    it('is refused as a removal', async () => {
      const { ann, ben, roomId } = await group();
      const body = { membership: 'leave', ...extra };
      await expectNoEffect(ann, roomId, () => setMember(ann, roomId, ben, body));
    });

    it('is refused as an invitation', async () => {
      const { ann, cem, roomId } = await group();
      const body = { membership: 'invite', ...extra };
      await expectNoEffect(ann, roomId, () => setMember(ann, roomId, cem, body));
    });

    it('is refused as a join, through every path', async () => {
      const { ann, cem, roomId } = await group();
      expect((await invite(ann, roomId, cem)).status).toBe(200);
      const body = { membership: 'join', ...extra };
      await expectNoEffect(ann, roomId, () => setMember(cem, roomId, cem, body));
      for (const path of [`${V3}/join/${at(roomId)}`, `${roomPath(roomId)}/join`]) {
        // These may drop the text instead. Then the join is an ordinary one.
        const { status } = await as(cem, 'POST', path, extra);
        expect([200, 403]).toContain(status);
        expect(JSON.stringify(await contentsOf(ann, roomId))).not.toContain('HEY!');
      }
    });
  });

  it("is refused with another person's name", async () => {
    const { ann, ben, roomId } = await group();
    const body = { membership: 'leave', displayname: ann.localpart };
    await expectNoEffect(ann, roomId, () => setMember(ben, roomId, ben, body));
  });

  it('carries no reason through /leave, /kick and /invite, and works without', async () => {
    const { ann, ben, cem, roomId } = await group();
    const post = (by: Session, action: string, body: Json) =>
      as(by, 'POST', `${roomPath(roomId)}/${action}`, body);
    const about = { user_id: cem.userId };
    await expectNoEffect(ann, roomId, () => post(ben, 'leave', { reason: 'HEY!' }));
    await expectNoEffect(ann, roomId, () => post(ann, 'invite', { ...about, reason: 'HEY!' }));
    expect((await post(ann, 'invite', about)).status).toBe(200);
    expect((await join(cem, roomId)).status).toBe(200);
    await expectNoEffect(ann, roomId, () => post(ann, 'kick', { ...about, reason: 'HEY!' }));

    expect((await post(ann, 'kick', about)).status).toBe(200);
    expect((await post(ben, 'leave', {})).status).toBe(200);
    for (const who of [cem, ben]) {
      const content = await memberContent(ann, roomId, who);
      expect({ displayname: who.localpart, ...content }).toEqual({
        membership: 'leave',
        displayname: who.localpart,
      });
    }
  });
});

describe('a redaction', () => {
  const redact = (by: Session, roomId: string, id: string, body: Json = {}): Promise<Answer> =>
    as(by, 'PUT', `${roomPath(roomId)}/redact/${at(id)}/${randomUUID()}`, body);
  const redactBySend = (by: Session, roomId: string, id: string, more: Json = {}) =>
    send(by, roomId, 'm.room.redaction', { redacts: id, ...more });

  it.each([
    ['a reason', { reason: 'HEY!' }],
    ['a custom key', { 'my.note': 'HEY!' }],
  ])('is refused with %s', async (_name, extra) => {
    const { ann, ben, roomId } = await group();
    const id = await write(ben, roomId);
    for (const attempt of [redact, redactBySend]) {
      await expectNoEffect(ann, roomId, () => attempt(ben, roomId, id, extra));
    }
  });

  it.each([
    ['/redact', redact],
    ['/send', redactBySend],
  ])("removes one's own message through %s", async (_name, attempt) => {
    const { ann, ben, roomId } = await group();
    const id = await write(ben, roomId);
    expect((await attempt(ben, roomId, id)).status).toBe(200);
    const { json } = await as(ann, 'GET', `${roomPath(roomId)}/event/${at(id)}`);
    expect(json['content']).toEqual({});
  });

  it.each(['direct', 'group'] as const)(
    "is refused for someone else's message in a %s room, also for its creator",
    async (kind) => {
      const { ann, ben, roomId } = await group(kind);
      for (const [by, author] of [
        [ann, ben],
        [ben, ann],
      ] as const) {
        const id = await write(author, roomId);
        await expectNoEffect(ann, roomId, () => redact(by, roomId, id));
        await expectNoEffect(ann, roomId, () => redactBySend(by, roomId, id));
      }
    },
  );

  it('is refused for something that is not a message of this room', async () => {
    const { ann, ben, roomId } = await group();
    const elsewhere = await write(ann, await sharedRoom('group', ann, ben));
    for (const id of ['HEY!, this is text', '$HEY!', elsewhere]) {
      await expectNoEffect(ann, roomId, () => redactBySend(ann, roomId, id));
    }
  });

  it('is refused for state, in force or replaced', async () => {
    const { ann, ben, cem, roomId } = await group();
    const { events } = await contentsOf(ann, roomId);
    const all = (events as readonly unknown[]).map(object);
    expect(all.map(({ type }) => type)).toContain('m.room.encryption');
    // Synapse limits how fast one person may try, so each tries a few.
    for (const [index, { id }] of all.entries()) {
      const { ann: by, roomId: room } = index < 6 ? { ann, roomId } : { ann: ben, roomId };
      await expectNoEffect(ann, room, () => redact(by, room, text(id)));
    }
    // An invitation that no longer counts.
    const invited = await invite(ann, roomId, cem);
    expect(invited.status).toBe(200);
    expect((await leave(cem, roomId)).status).toBe(200);
    const latest = object(((await contentsOf(ann, roomId))['events'] as unknown[])[1]);
    expect(object(latest['content'])['membership']).toBe('invite');
    await expectNoEffect(ann, roomId, () => redact(ann, roomId, text(latest['id'])));
  });
});

describe('a room that exists', () => {
  const STATE: readonly (readonly [string, Json, number?])[] = [
    ['m.room.join_rules', { join_rule: 'public' }],
    ['m.room.join_rules', { join_rule: 'knock' }],
    ['m.room.guest_access', { guest_access: 'can_join' }],
    ['m.room.history_visibility', { history_visibility: 'world_readable' }],
    ['m.room.encryption', { algorithm: 'm.none' }],
    ['m.room.name', { name: 'HEY!' }],
    ['m.room.topic', { topic: 'HEY!' }],
    ['m.room.avatar', { url: 'mxc://localhost/HEY!' }],
    ['m.room.power_levels', { users: {}, users_default: 100 }],
    ['m.room.tombstone', { body: 'HEY!', replacement_room: '!x' }],
    ['m.room.create', { 'my.dayflow.room_kind': 'direct', room_version: '12' }, 400],
    ['m.room.canonical_alias', { alias: '#x:localhost' }],
    ['m.room.pinned_events', { pinned: ['HEY!'] }],
    ['m.room.third_party_invite', { display_name: 'HEY!' }],
    ['m.room.encrypted', encryptedEvent()],
    ['my.note', { text: 'HEY!' }],
  ];
  const cases = STATE.map(([type, content, status]) => ({ type, content, status }));
  it.each(cases)('cannot be given the state $type $content', async (attack) => {
    const { type, content, status } = attack;
    const { ann, ben, roomId } = await group();
    await expectNoEffect(ann, roomId, () => setState(ann, roomId, type, '', content), status);
    await expectNoEffect(ann, roomId, () => setState(ann, roomId, type, 'HEY!', content), status);
    await expectNoEffect(ann, roomId, () => setState(ben, roomId, type, '', content), status);
  });

  it('cannot be upgraded', async () => {
    const { ann, roomId } = await group();
    for (const version of ['v3', 'r0', 'unstable']) {
      const path = `${roomPath(roomId).replace('v3', version)}/upgrade`;
      await expectNoEffect(ann, roomId, () => as(ann, 'POST', path, { new_version: '11' }));
    }
    expect(await joinedRooms(ann)).toEqual([roomId]);
  });

  it('cannot ban, unban or let someone knock', async () => {
    const { ann, ben, cem, roomId } = await group();
    for (const by of [ann, ben]) {
      const other = by === ann ? ben : ann;
      const body = { user_id: other.userId };
      await expectNoEffect(ann, roomId, () => as(by, 'POST', `${roomPath(roomId)}/ban`, body));
      const unban = () => as(by, 'POST', `${roomPath(roomId)}/unban`, body);
      await expectNoEffect(ann, roomId, unban, 403);
      const ban = { membership: 'ban' };
      await expectNoEffect(ann, roomId, () => setMember(by, roomId, other, ban));
    }
    await expectNoEffect(ann, roomId, () => as(cem, 'POST', `${V3}/knock/${at(roomId)}`, {}));
    const knock = { membership: 'knock' };
    await expectNoEffect(ann, roomId, () => setMember(cem, roomId, cem, knock));
  });

  it.each(['direct', 'group'] as const)(
    'lets a member of a %s room remove nobody',
    async (kind) => {
      const { ann, ben, roomId } = await group(kind);
      const kick = (by: Session, whom: Session) =>
        as(by, 'POST', `${roomPath(roomId)}/kick`, { user_id: whom.userId });
      await expectNoEffect(ann, roomId, () => kick(ben, ann));
      if (kind === 'direct') await expectNoEffect(ann, roomId, () => kick(ann, ben));
    },
  );
});

describe('an event sent to a room', () => {
  const EVENTS: readonly (readonly [string, Json, number?])[] = [
    ['m.room.message', { msgtype: 'm.text', body: 'HEY!' }],
    ['m.reaction', { 'm.relates_to': { rel_type: 'm.annotation', event_id: '$x', key: 'HEY!' } }],
    ['my.note', { text: 'HEY!' }],
    ['m.room.encrypted', { ...encryptedEvent(), body: 'HEY!' }],
    ['m.room.encrypted', { ...encryptedEvent(), algorithm: 'HEY!' }],
    ['m.room.name', { name: 'HEY!' }, 400],
    ['m.room.join_rules', { join_rule: 'public' }],
    // Synapse itself fails on this one, before it asks the module.
    ['m.room.member', { membership: 'leave' }, 500],
    ['m.room.encryption', { algorithm: 'm.none' }],
  ];
  const cases = EVENTS.map(([type, content, status]) => ({ type, content, status }));
  it.each(cases)('is refused as $type $content', async ({ type, content, status }) => {
    const { ann, ben, roomId } = await group();
    for (const by of [ann, ben]) {
      await expectNoEffect(ann, roomId, () => send(by, roomId, type, content), status);
    }
  });

  it('does not become state through a state_key of the client', async () => {
    const { ann, roomId } = await group();
    const base = `${roomPath(roomId)}/send`;
    const rule = { join_rule: 'public' };
    for (const [path, body] of [
      [`${base}/m.room.join_rules/${randomUUID()}`, { ...rule, state_key: '' }],
      [`${base}/m.room.join_rules/${randomUUID()}?state_key=`, rule],
      [`${base}/m.room.encrypted/${randomUUID()}`, { ...encryptedEvent(), state_key: '' }],
    ] as const) {
      await expectNoEffect(ann, roomId, () => as(ann, 'PUT', path, body));
    }
    // In the query it means nothing, and the event is an ordinary message.
    const path = `${base}/m.room.encrypted/${randomUUID()}?state_key=HEY!`;
    const { state } = await contentsOf(ann, roomId);
    expect((await as(ann, 'PUT', path, encryptedEvent())).status).toBe(200);
    expect((await contentsOf(ann, roomId))['state']).toEqual(state);
  });

  it.each(['api/v1', 'r0', 'unstable'])('is checked under /%s/ too', async (version) => {
    const { ann, roomId } = await group();
    const base = roomPath(roomId).replace('client/v3', `client/${version}`);
    const body = { msgtype: 'm.text', body: 'HEY!' };
    const message = `${base}/send/m.room.message`;
    await expectNoEffect(ann, roomId, () => as(ann, 'PUT', `${message}/${randomUUID()}`, body));
    await expectNoEffect(ann, roomId, () => as(ann, 'POST', message, body));
    const name = `${base}/state/m.room.name`;
    await expectNoEffect(ann, roomId, () => as(ann, 'PUT', name, { name: 'HEY!' }));
  });

  it('cannot be delayed or scheduled', async () => {
    const { ann, ben, roomId } = await group();
    const unstable = '/_matrix/client/unstable/org.matrix.msc4140';
    const delay = 'org.matrix.msc4140.delay=1';
    // Encrypted, so that only the delay can be the reason for a refusal.
    const body = encryptedEvent();
    const message = `${roomPath(roomId)}/send/m.room.encrypted/${randomUUID()}?${delay}`;
    const name = `${roomPath(roomId)}/state/m.room.name/?${delay}`;
    const scheduled = `${unstable}/rooms/${at(roomId)}/delayed_event/m.room.encrypted/${randomUUID()}`;
    await expectNoEffect(ann, roomId, () => as(ann, 'PUT', message, body));
    await expectNoEffect(ann, roomId, () => as(ann, 'PUT', name, { name: 'HEY!' }));
    await expectNoEffect(ann, roomId, () => as(ben, 'PUT', scheduled, { delay: 1, content: body }));
    const { json } = await as(ann, 'GET', `${unstable}/delayed_events`);
    expect(json['delayed_events'] ?? []).toEqual([]);
  });

  it('is not made by other unstable or old paths', async () => {
    const { ann, ben, roomId } = await group();
    const before = await contentsOf(ann, roomId);
    const body = { events: [], state_events_at_start: [], content: { text: 'HEY!' }, text: 'HEY!' };
    const room = at(roomId);
    for (const [method, path] of [
      ['POST', `unstable/org.matrix.msc2716/rooms/${room}/batch_send?prev_event_id=$x`],
      ['PUT', `unstable/io.element.msc4306/rooms/${room}/thread/$x/subscription`],
      ['PUT', `unstable/org.matrix.msc3391/user/${at(ann.userId)}/rooms/${room}/account_data/x`],
      ['PUT', `v1/rooms/${room}/send/m.room.message/${randomUUID()}`],
      ['POST', `v3/rooms/${room}/send/m.room.message`],
      ['POST', `v3/rooms/${room}/state/m.room.name`],
    ] as const) {
      const { status } = await as(ann, method, `/_matrix/client/${path}`, body);
      expect(status, path).toBeGreaterThanOrEqual(400);
      expect(status, path).toBeLessThan(500);
    }
    expect(await contentsOf(ben, roomId)).toEqual(before);
  });
});

describe('joining', () => {
  it('is refused without an invitation, by ID and by alias', async () => {
    const { ann, cem, roomId } = await group();
    for (const [method, path] of [
      ['POST', `${V3}/join/${at(roomId)}`],
      ['PUT', `${V3}/join/${at(roomId)}/${randomUUID()}`],
      ['POST', `${roomPath(roomId)}/join`],
    ] as const) {
      await expectNoEffect(ann, roomId, () => as(cem, method, path, {}));
    }
    const body = { membership: 'join' };
    await expectNoEffect(ann, roomId, () => setMember(cem, roomId, cem, body));

    // No alias can exist, here or on a server outside.
    for (const alias of ['#room:localhost', '#room:matrix.example.test']) {
      for (const action of ['join', 'knock']) {
        const path = `${V3}/${action}/${at(alias)}?via=matrix.example.test`;
        const { status } = await as(cem, 'POST', path, {});
        expect(status).toBeGreaterThanOrEqual(400);
      }
    }
    expect(await joinedRooms(cem)).toEqual([]);
  });

  it('is refused after a removal, also for the person who made the room', async () => {
    const { ann, ben, roomId } = await group();
    expect((await kick(ann, roomId, ben)).status).toBe(200);
    expectRefused(await join(ben, roomId));
    const other = await createRoom(ann, createRoomBody('group', [ben.userId]));
    const second = text(other.json['room_id']);
    expect((await join(ben, second)).status).toBe(200);
    expect((await leave(ann, second)).status).toBe(200);
    expectRefused(await join(ann, second));
    expect(await joinedRooms(ann)).toEqual([roomId]);
  });
});
