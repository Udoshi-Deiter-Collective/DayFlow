import { randomBytes } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SafetyStore } from '../src/messenger/safety-store.js';
import {
  endWithoutJob,
  jobsOf,
  type Member,
  MINORS_ON,
  memberContent,
  useRealRelay,
} from './real-relay.js';
import { bothEnded, eventually, type Person, renew } from './relay-harness.js';
import {
  as,
  at,
  createRoom,
  deviceInbox,
  expectDelivered,
  expectNoEffect,
  expectRefused,
  invitationsOf,
  invite,
  join,
  joinedRooms,
  kick,
  leave,
  patiently,
  sendToDevice,
  sharedRoom,
  V3,
  write,
} from './rooms.js';
import {
  type Answer,
  createRoomBody,
  type Json,
  login,
  matrix,
  POLICY_SECRET,
  required,
  type Session,
  text,
} from './support.js';

/** Age bands and groups, with the relay as shipped and messaging for minors switched on. */

const relay = useRealRelay(MINORS_ON);
const { api, asAdmin, connect, newMember, redeem } = relay;

const ADULT = { ageBand: '18+' } as const;
const OLDER = { ageBand: '16-17' } as const;
const YOUNGER = { ageBand: '13-15' } as const;

const newGroup = async (by: Session, ...invitees: readonly Session[]): Promise<string> => {
  const body = createRoomBody(
    'group',
    invitees.map(({ userId }) => userId),
  );
  const { status, json } = await patiently(() => createRoom(by, body));
  expect(status).toBe(200);
  const roomId = text(json['room_id']);
  for (const who of invitees) expect((await patiently(() => join(who, roomId))).status).toBe(200);
  return roomId;
};
const removeContact = async (by: Member, contactId: string): Promise<void> => {
  const path = `messenger/contacts/${contactId}`;
  expect((await api(by.person, 'DELETE', path)).status).toBe(200);
};
const setBand = (who: Member, ageBand: string): Promise<Answer> =>
  api(who.person, 'PUT', 'messenger/profile', { ageBand, displayName: 'Someone' });
const setBandAsAdmin = async (who: Member, ageBand: string): Promise<void> => {
  const path = `messenger/accounts/${who.person.accountId}/age-band`;
  expect((await asAdmin('PUT', path, { ageBand })).status).toBe(200);
};
const sessionStatus = async ({ person }: Member): Promise<number> =>
  (await api(person, 'POST', 'messenger/session')).status;
/** Synapse would accept this one after the relay has ended the person's own sessions. */
const strayToken = async (who: Member): Promise<Member> => ({
  ...(await login(who.localpart)),
  person: who.person,
});
const pairOf = ({ token, refreshToken }: Session) => renew({ accessToken: token, refreshToken });

// Written out here and not taken from the relay's own table, so that a wrong table shows.
const PAIRS = [
  ['13-15', '13-15', 'link', true],
  ['13-15', '13-15', 'code', true],
  ['13-15', '16-17', 'link', true],
  ['13-15', '16-17', 'code', true],
  ['13-15', '18+', 'link', false],
  ['13-15', '18+', 'code', true],
  ['16-17', '16-17', 'link', true],
  ['16-17', '16-17', 'code', true],
  ['16-17', '18+', 'link', false],
  ['16-17', '18+', 'code', true],
  ['18+', '18+', 'link', true],
  ['18+', '18+', 'code', true],
] as const;

describe('two people by age band', () => {
  it.each(PAIRS)('%s and %s by %s: %s', async (one, other, kind, isAllowed) => {
    // Both ways round: who invites must not matter.
    for (const [from, to] of [
      [one, other],
      [other, one],
    ] as const) {
      const [ann, ben] = [await newMember({ ageBand: from }), await newMember({ ageBand: to })];
      if (isAllowed) {
        await connect(ann, ben, kind);
        const roomId = await sharedRoom('direct', ann, ben);
        await expectDelivered(ann, ben, roomId);
        await expectDelivered(ben, ann, roomId);
      } else {
        expect((await redeem(ben.person, await relay.invite(ann.person, kind))).status).toBe(403);
        for (const [by, whom] of [
          [ann, ben],
          [ben, ann],
        ] as const) {
          for (const room of ['direct', 'group'] as const) {
            expectRefused(await createRoom(by, createRoomBody(room, [whom.userId])));
          }
          expect(await joinedRooms(by)).toEqual([]);
          expect(await invitationsOf(whom)).toEqual([]);
        }
      }
    }
  });
});

describe('someone without a band', () => {
  it('gets no session, and a Matrix token opens nothing', async () => {
    const live = relay.live();
    const person = await live.signIn(undefined, { ageBand: null });
    expect((await api(person, 'POST', 'messenger/session')).status).toBe(403);
    const session = await login();
    await live.owner.query(
      'INSERT INTO matrix_identities (account_id, localpart) VALUES ($1, $2)',
      [person.accountId, session.localpart],
    );
    expectRefused(await createRoom(session));
    expect(await joinedRooms(session)).toEqual([]);
  });

  it('who had one before cannot create, invite or send, but can leave', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    await connect(ann, ben);
    await connect(ann, cem);
    const roomId = await sharedRoom('direct', ann, ben);
    const group = await newGroup(ann, ben);
    await relay
      .live()
      .owner.query('DELETE FROM messaging_profiles WHERE account_id = $1', [ann.person.accountId]);

    expectRefused(await createRoom(ann));
    await expectNoEffect(ben, roomId, () => write(ann, roomId));
    await expectNoEffect(ben, roomId, () => write(ben, roomId));
    await expectNoEffect(ben, group, () => write(ann, group));
    await expectNoEffect(ben, group, () => invite(ann, group, cem));
    expect((await leave(ann, roomId)).status).toBe(200);
  });
});

describe('a band that changes while people are in a room', () => {
  it('from 18+ to 16-17 stops everything until an admin has looked', async () => {
    const [ann, ben, kim] = [await newMember(), await newMember(), await newMember(OLDER)];
    await connect(ann, ben);
    const roomId = await sharedRoom('direct', ann, ben);
    const group = await newGroup(ann, ben);
    const own = await newGroup(ben);
    const [pair, stray] = [await pairOf(ben), await strayToken(ben)];
    const inbox = deviceInbox(ann);
    await inbox();

    const since = performance.now();
    expect((await setBand(ben, '16-17')).json).toMatchObject({ isReviewPending: true });
    // At once, also with a token that nobody has ended.
    await expectNoEffect(ann, roomId, () => write(stray, roomId));
    await expectNoEffect(ann, roomId, () => write(ann, roomId));
    await expectNoEffect(ann, group, () => write(stray, group));
    await expectNoEffect(ann, group, () => write(ann, group));
    await expectNoEffect(stray, own, () => invite(stray, own, ann));
    expectRefused(await createRoom(stray));
    expect((await sendToDevice(stray, ann)).status).toBe(200);
    expect(await inbox()).toEqual([]);
    await eventually(bothEnded(pair), { since });
    expect(await sessionStatus(ben)).toBe(403);

    await setBandAsAdmin(ben, '16-17');
    const minor = await relay.openSession(ben.person);
    // By the rules of 16-17 the link of these two no longer counts.
    await expectNoEffect(ann, roomId, () => write(minor, roomId));
    await expectNoEffect(ann, roomId, () => write(ann, roomId));
    expect((await redeem(ann.person, await relay.invite(minor.person, 'link'))).status).toBe(403);
    await connect(ann, minor, 'code');
    await expectDelivered(ann, minor, roomId);
    await expectDelivered(minor, ann, roomId);
    await connect(kim, minor, 'link');
    await expectDelivered(kim, minor, await sharedRoom('direct', kim, minor));
  });

  it('that an admin has corrected stays, and the child cannot reach an adult as 18+', async () => {
    const [ann, ben, mia] = [await newMember(), await newMember(), await newMember()];
    await connect(ann, mia);
    const roomId = await sharedRoom('direct', ann, mia);
    await expectDelivered(mia, ann, roomId);
    await setBandAsAdmin(mia, '13-15');

    const refused = await setBand(mia, '18+');
    expect(refused.status).toBe(403);
    expect((await setBand(mia, '16-17')).json).toEqual(refused.json);
    expect((await api(mia.person, 'GET', 'messenger/profile')).json).toMatchObject({
      ageBand: '13-15',
      isAvailable: true,
    });
    await expectNoEffect(ann, roomId, () => write(mia, roomId));
    await expectNoEffect(ann, roomId, () => write(ann, roomId));
    expectRefused(await createRoom(mia, createRoomBody('direct', [ann.userId])));
    expect((await redeem(mia.person, await relay.invite(ben.person, 'link'))).status).toBe(403);
    expect((await redeem(ben.person, await relay.invite(mia.person, 'link'))).status).toBe(403);
    expect((await api(ben.person, 'GET', 'messenger/contacts')).json).toEqual({ contacts: [] });
  });

  it('from 16-17 to 18+ waits for an admin, and parts the person from minors known by link', async () => {
    const [kim, mia, leo] = [
      await newMember(YOUNGER),
      await newMember(OLDER),
      await newMember(YOUNGER),
    ];
    await connect(kim, mia);
    await connect(kim, leo);
    const roomId = await sharedRoom('direct', kim, mia);
    const group = await newGroup(kim, mia, leo);
    for (const who of [kim, mia, leo]) expect((await write(who, group)).status).toBe(200);

    const [pair, stray] = [await pairOf(mia), await strayToken(mia)];
    const asked = await setBand(mia, '18+');
    expect(asked.json).toMatchObject({ ageBand: '18+', isReviewPending: true });
    for (const room of [roomId, group]) await expectNoEffect(kim, room, () => write(stray, room));
    expectRefused(await createRoom(stray));
    await eventually(bothEnded(pair));
    expect(await sessionStatus(mia)).toBe(403);

    await setBandAsAdmin(mia, '18+');
    const adult = await relay.openSession(mia.person);
    await expectNoEffect(kim, roomId, () => write(adult, roomId));
    await expectNoEffect(kim, roomId, () => write(kim, roomId));
    // Nobody in the group writes while an adult whom they may not meet reads along.
    for (const who of [adult, kim, leo]) await expectNoEffect(kim, group, () => write(who, group));
    expectRefused(await createRoom(adult, createRoomBody('direct', [kim.userId])));
    // The minor who made the group can end that.
    expect((await kick(kim, group, adult)).status).toBe(200);
    await expectDelivered(kim, leo, group);
    await expectDelivered(leo, kim, group);
    await expectNoEffect(kim, group, () => invite(kim, group, adult));
    const ann = await newMember();
    await connect(ann, adult);
    await expectDelivered(adult, ann, await sharedRoom('direct', ann, adult));
  });

  it('after an answer under 13 everything stops at once', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    await connect(ann, ben);
    const roomId = await sharedRoom('direct', ann, ben);
    const [pair, stray] = [await pairOf(ben), await strayToken(ben)];
    const answer = await api(ben.person, 'PUT', 'messenger/profile', { ageBand: 'under-13' });
    expect(answer.status).toBe(403);
    await expectNoEffect(ann, roomId, () => write(stray, roomId));
    await expectNoEffect(ann, roomId, () => write(ann, roomId));
    await eventually(bothEnded(pair));
  });
});

describe('a group', () => {
  it('of adults works also between members who are not contacts', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    await connect(ann, ben);
    await connect(ann, cem);
    const group = await newGroup(ann, ben, cem);
    await expectDelivered(ann, ben, group);
    await expectDelivered(ben, cem, group);
    await expectDelivered(cem, ben, group);
  });

  it('never holds an adult and a minor who are not contacts', async () => {
    const [ann, ben, mia] = [await newMember(), await newMember(), await newMember(YOUNGER)];
    await connect(ann, ben);
    await connect(ann, mia, 'code');
    expectRefused(await createRoom(ann, createRoomBody('group', [ben.userId, mia.userId])));
    expect(await invitationsOf(mia)).toEqual([]);
    for (const [first, second] of [
      [ben, mia],
      [mia, ben],
    ] as const) {
      const group = await newGroup(ann, first);
      await expectNoEffect(ann, group, () => invite(ann, group, second));
    }
  });

  it('lets nobody join whose contact ended after the invitation', async () => {
    const [ann, ben, mia] = [await newMember(), await newMember(), await newMember(OLDER)];
    await connect(ann, ben);
    await connect(ann, mia, 'code');
    const contactId = await connect(ben, mia, 'code');
    const rooms = [await newGroup(ann, ben), await newGroup(ann, ben)] as const;
    for (const roomId of rooms) expect((await invite(ann, roomId, mia)).status).toBe(200);
    expect((await join(mia, rooms[0])).status).toBe(200);

    await removeContact(ben, contactId);
    await expectNoEffect(ann, rooms[1], () => join(mia, rooms[1]));
    // Where both are already, neither writes to the other.
    await expectNoEffect(ann, rooms[0], () => write(ben, rooms[0]));
    await expectNoEffect(ann, rooms[0], () => write(mia, rooms[0]));
    await expectDelivered(ann, ben, rooms[0]);
  });

  it('goes on for a minor who blocks an adult, and not for the adult', async () => {
    const [ann, ben, mia] = [await newMember(), await newMember(), await newMember(YOUNGER)];
    await connect(ann, ben);
    await connect(ann, mia, 'code');
    const contactId = await connect(ben, mia, 'code');
    const group = await newGroup(ann, ben, mia);
    await expectDelivered(ben, mia, group);

    expect((await api(mia.person, 'POST', 'messenger/blocks', { contactId })).status).toBe(200);
    await expectNoEffect(ann, group, () => write(ben, group));
    expect((await write(mia, group)).status).toBe(200);
    await expectDelivered(ann, mia, group);
    await expectDelivered(mia, ann, group);
  });

  // Their contact is not needed to share a group, so here only the block itself can refuse.
  it('goes on for a minor who blocks another minor, and not for the other', async () => {
    const [kim, mia, leo] = [
      await newMember(YOUNGER),
      await newMember(OLDER),
      await newMember(YOUNGER),
    ];
    const contactId = await connect(kim, mia);
    await connect(kim, leo);
    const group = await newGroup(kim, mia, leo);
    await expectDelivered(mia, leo, group); // not contacts of each other
    expect((await api(kim.person, 'POST', 'messenger/blocks', { contactId })).status).toBe(200);
    await expectNoEffect(kim, group, () => write(mia, group));
    expect((await write(kim, group)).status).toBe(200);
    await expectDelivered(leo, kim, group);
    const [atKim, atMia] = [deviceInbox(kim), deviceInbox(mia)];
    await atKim();
    await atMia();
    for (const [from, to] of [
      [kim, mia],
      [mia, kim],
    ] as const) {
      expect((await sendToDevice(from, to)).status).toBe(200);
    }
    expect([await atKim(), await atMia()]).toEqual([[], []]);
  });

  const expectToGrow = async (by: Member, group: string): Promise<void> => {
    const dan = await newMember();
    await connect(by, dan);
    expect((await patiently(() => invite(by, group, dan))).status).toBe(200);
    expect((await patiently(() => join(dan, group))).status).toBe(200);
    await expectDelivered(dan, by, group);
  };

  it('of three adults goes on after a removal between two of them', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    await connect(ann, cem);
    const group = await newGroup(ann, ben, cem);
    await removeContact(ann, contactId);
    await eventually(async () => (await jobsOf(relay.live(), ann)) === 0);
    await expectDelivered(ann, ben, group);
    await expectDelivered(ben, ann, group);
    await expectDelivered(cem, ann, group);
    await expectToGrow(ben, group);
  });

  it('of three adults goes on after a block, and hides the blocked one', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    await connect(ann, cem);
    const group = await newGroup(ann, ben, cem);
    expect((await api(ann.person, 'POST', 'messenger/blocks', { contactId })).status).toBe(200);
    const list = `${V3}/user/${at(ann.userId)}/account_data/m.ignored_user_list`;
    await eventually(async () => (await as(ann, 'GET', list)).status === 200);
    expect((await as(ann, 'GET', list)).json).toEqual({ ignored_users: { [ben.userId]: {} } });
    expect((await write(ben, group)).status).toBe(200);
    await expectDelivered(ann, ben, group);
    await expectDelivered(ben, cem, group);
    expect((await memberContent(ann, group, ben))['membership']).toBe('join');
    await expectToGrow(ben, group);
  });

  it('of two people takes in nobody once their contact has ended, before the job runs (D-60)', async () => {
    const answersAfter = async (end: 'removal' | 'block') => {
      // Ben Two stands for a second account of Ben's.
      const [ann, ben, benTwo, dan] = [
        await newMember(),
        await newMember(),
        await newMember(),
        await newMember(),
      ];
      const contactId = await connect(ann, ben);
      await connect(ben, benTwo);
      await connect(ann, dan);
      const later = await newGroup(ann, ben);
      const earlier = await newGroup(ben, ann);
      expect((await patiently(() => invite(ben, earlier, benTwo))).status).toBe(200);

      const release = await endWithoutJob(relay.live(), ann, contactId, end);
      const attempts = [
        [later, () => invite(ben, later, benTwo)],
        [later, () => invite(ann, later, dan)],
        [earlier, () => join(benTwo, earlier)],
        [later, () => write(ben, later)],
        [earlier, () => write(ben, earlier)],
      ] as const;
      const answers: Answer[] = [];
      for (const [roomId, attempt] of attempts) {
        await expectNoEffect(ann, roomId, async () => {
          const answer = await patiently(attempt);
          answers.push(answer);
          return answer;
        });
      }
      expect((await memberContent(ben, later, ann))['membership']).toBe('join');

      await release();
      await eventually(async () => (await jobsOf(relay.live(), ann)) === 0);
      expect(await joinedRooms(ann)).toEqual([]);
      // Ben is alone there now, and may go on without her.
      expect((await patiently(() => join(benTwo, earlier))).status).toBe(200);
      expect((await patiently(() => invite(ben, later, benTwo))).status).toBe(200);
      return answers;
    };
    const removal = await answersAfter('removal');
    expect(await answersAfter('block')).toEqual(removal);
    // Ben learns no more from it than from his own refused message.
    const [invited, , , written] = removal;
    expect(invited).toEqual(written);
  });

  // Without the job, because the decision may not depend on it. Then with it.
  it.each(['removal', 'block'] as const)(
    'that holds only two people ends like a direct room after a %s (D-56)',
    async (end) => {
      const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
      const contactId = await connect(ann, ben);
      await connect(ann, cem);
      const rooms = {
        two: await newGroup(ann, ben),
        madeByTheOther: await newGroup(ben, ann),
        thirdHasLeft: await newGroup(ann, ben, cem),
        thirdIsInvited: await newGroup(ann, ben),
        thirdIsDeleted: await newGroup(ann, ben, cem),
      };
      expect((await leave(cem, rooms.thirdHasLeft)).status).toBe(200);
      expect((await patiently(() => invite(ann, rooms.thirdIsInvited, cem))).status).toBe(200);
      await relay.live().owner.query('DELETE FROM accounts WHERE id = $1', [cem.person.accountId]);
      const all = Object.values(rooms);
      await expectDelivered(ann, ben, rooms.two);
      await expectDelivered(ben, ann, rooms.two);

      const release = await endWithoutJob(relay.live(), ann, contactId, end);
      for (const roomId of all) {
        for (const who of [ann, ben]) {
          await expectNoEffect(ben, roomId, () => patiently(() => write(who, roomId)));
        }
      }
      await release();
      await eventually(async () => (await jobsOf(relay.live(), ann)) === 0);
      expect(await joinedRooms(ann)).toEqual([]);
      for (const roomId of all) {
        const content = await memberContent(ben, roomId, ann);
        expect(content['membership']).toBe('leave');
        expect(content).not.toHaveProperty('reason');
      }
      await expectNoEffect(ben, rooms.two, () => patiently(() => invite(ben, rooms.two, ann)));
      if (end === 'block') return;
      await connect(ben, ann);
      await expectDelivered(ann, ben, await newGroup(ann, ben));
    },
  );
});

describe('a group of 50', () => {
  const RELAY_URL = required('MESSENGER_IT_BUILT_RELAY_URL');
  /** One person and 50 contacts of theirs. All adults. */
  let host: Person;
  let guests: readonly Person[];
  let names: readonly string[];

  beforeAll(async () => {
    const { live, newPerson } = relay;
    host = await newPerson(ADULT);
    guests = await Promise.all(Array.from({ length: 50 }, () => newPerson(ADULT)));
    // Straight to the store: the limits of the routes are not what this is about.
    const { safety }: { safety: SafetyStore } = live();
    for (const guest of guests) {
      const token = randomBytes(32).toString('hex');
      expect(await safety.createInvite(guest.accountId, 'link', token)).not.toBeNull();
      const id = await safety.redeemInvite(host.accountId, token);
      expect(id !== null && (await safety.answerRequest(guest.accountId, id, true))).toBe(true);
    }
    const { rows } = await live().owner.query<{ id: string; localpart: string }>(
      'SELECT account_id AS id, localpart FROM matrix_identities WHERE account_id = ANY($1)',
      [[host, ...guests].map(({ accountId }) => accountId)],
    );
    names = [host, ...guests].map(({ accountId }) => {
      const found = rows.find(({ id }) => id === accountId);
      return `@${found?.localpart}:localhost`;
    });
    expect(new Set(names).size).toBe(51);
  }, 240_000);

  const ask = async (question: Json): Promise<unknown> => {
    const { status, json } = await matrix('POST', '/v1/internal/messenger/policy', {
      base: RELAY_URL,
      token: POLICY_SECRET,
      body: question,
    });
    expect(status).toBe(200);
    return json['allow'];
  };

  it('is the largest that the relay allows', async () => {
    const [first = '', ...others] = names;
    const last = names[50] ?? '';
    const create = (count: number) =>
      ask({
        action: 'create_room',
        userId: first,
        roomKind: 'group',
        invitees: others.slice(0, count - 1),
      });
    expect([await create(50), await create(51)]).toEqual([true, false]);

    const inRoom = (count: number) =>
      names.slice(0, count).map((userId) => ({ userId, membership: 'join' }));
    const event = { action: 'send_event', userId: first, roomId: '!r', roomKind: 'group' };
    const send = (count: number) =>
      ask({ ...event, eventType: 'm.room.encrypted', members: inRoom(count) });
    expect([await send(50), await send(51)]).toEqual([true, false]);

    const inviteTo = (count: number) =>
      ask({
        ...event,
        eventType: 'm.room.member',
        membership: 'invite',
        targetUserId: last,
        members: inRoom(count),
      });
    expect([await inviteTo(49), await inviteTo(50)]).toEqual([true, false]);
    const joinTo = (count: number) =>
      ask({
        ...event,
        userId: last,
        eventType: 'm.room.member',
        membership: 'join',
        inviterUserId: first,
        members: [...inRoom(count), { userId: last, membership: 'invite' }],
      });
    expect([await joinTo(49), await joinTo(50)]).toEqual([true, false]);
  });

  it('works on Synapse, and nobody can be the 51st', async () => {
    const members: Member[] = [];
    for (const person of [host, ...guests]) members.push(await relay.openSession(person));
    const [ann, ...others] = members as [Member, ...Member[]];
    const last = others.pop() as Member;
    const waiting = others.at(-1) as Member;
    const group = await newGroup(ann);
    for (const who of others) {
      expect((await patiently(() => invite(ann, group, who))).status).toBe(200);
      if (who !== waiting) expect((await patiently(() => join(who, group))).status).toBe(200);
    }
    // 49 are in the room and one is invited. An open invitation takes a place.
    expectRefused(await patiently(() => invite(ann, group, last)));
    expect((await patiently(() => join(waiting, group))).status).toBe(200);
    expectRefused(await patiently(() => invite(ann, group, last)));
    expectRefused(await patiently(() => join(last, group)));

    for (const who of [ann, ...others]) expect((await write(who, group)).status).toBe(200);
    await expectDelivered(waiting, ann, group);
    expect((await leave(waiting, group)).status).toBe(200);
    expect((await patiently(() => invite(ann, group, last))).status).toBe(200);
    expect((await patiently(() => join(last, group))).status).toBe(200);
    await expectDelivered(last, ann, group);
  }, 600_000);
});

// Last: from here on, the relay runs without messaging for minors.
describe('messaging for minors switched off', () => {
  it('ends their sessions within 60 seconds, and adults go on', async () => {
    const [ann, ben, mia, leo] = [
      await newMember(),
      await newMember(),
      await newMember(OLDER),
      await newMember(YOUNGER),
    ];
    await connect(ann, ben);
    await connect(ann, mia, 'code');
    await connect(mia, leo);
    const adults = await sharedRoom('direct', ann, ben);
    const mixed = await sharedRoom('direct', ann, mia);
    const minors = await sharedRoom('direct', mia, leo);
    await expectDelivered(ann, mia, mixed);
    const pairs = [await pairOf(mia), await pairOf(leo)];
    const strays = [await strayToken(mia), await strayToken(leo)] as const;

    await relay.stop();
    const since = performance.now();
    await relay.start({});
    await expectNoEffect(ann, mixed, () => write(ann, mixed));
    await expectNoEffect(ann, mixed, () => write(strays[0], mixed));
    await expectNoEffect(strays[0], minors, () => write(strays[0], minors));
    await expectNoEffect(strays[0], minors, () => write(strays[1], minors));
    for (const pair of pairs) await eventually(bothEnded(pair), { since });
    for (const minor of [mia, leo]) expect(await sessionStatus(minor)).toBe(403);
    await expectDelivered(ann, ben, adults);
    await expectDelivered(ben, ann, adults);
  });

  it('gives no session to a minor who then answers 18+, nor to one whom an admin corrected', async () => {
    const [ann, corrected] = [await newMember(), await newMember()];
    await setBandAsAdmin(corrected, '13-15');
    expect((await setBand(corrected, '18+')).status).toBe(403);
    const honest = await relay.newPerson(OLDER);
    const answer = await api(honest, 'PUT', 'messenger/profile', {
      ageBand: '18+',
      displayName: 'Someone',
    });
    expect(answer.json).toMatchObject({ isReviewPending: true, isAvailable: false });
    for (const person of [corrected.person, honest]) {
      expect((await api(person, 'POST', 'messenger/session')).status).toBe(403);
      expect((await redeem(person, await relay.invite(ann.person, 'link'))).status).toBe(403);
    }
    expect((await api(ann.person, 'GET', 'messenger/contacts')).json).toEqual({ contacts: [] });
  });
});
