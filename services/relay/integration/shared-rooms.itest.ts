import { describe, expect, it } from 'vitest';
import {
  allJobsOf,
  endWithoutJob,
  holdWrites,
  isWriteWaiting,
  jobsOf,
  type Member,
  MINORS_ON,
  memberContent,
  synapseLog,
  useRealRelay,
} from './real-relay.js';
import { eventually } from './relay-harness.js';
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
  roomPath,
  sendToDevice,
  sharedRoom,
  V3,
  write,
} from './rooms.js';
import {
  type Answer,
  createRoomBody,
  matrix,
  POLICY_SECRET,
  type Session,
  text,
} from './support.js';
import { freshSync, withoutIds } from './views.js';

/**
 * Whoever blocks someone leaves the groups they share, and the other person is told nothing (D-62).
 * The relay as shipped, with messaging for minors.
 */

const relay = useRealRelay(MINORS_ON);
const { api, connect, newMember } = relay;

const ADULT = { ageBand: '18+' } as const;
const OLDER = { ageBand: '16-17' } as const;
const YOUNGER = { ageBand: '13-15' } as const;
type Ages = typeof ADULT | typeof OLDER | typeof YOUNGER;

/** By code, which every pair of ages may use. */
const meet = (one: Member, other: Member): Promise<string> => connect(one, other, 'code');
const newGroup = async (by: Session, ...invitees: readonly Session[]): Promise<string> => {
  const names = invitees.map(({ userId }) => userId);
  const { status, json } = await patiently(() => createRoom(by, createRoomBody('group', names)));
  expect(status).toBe(200);
  const roomId = text(json['room_id']);
  for (const who of invitees) await letIn(who, roomId);
  return roomId;
};
const letIn = async (who: Session, roomId: string): Promise<void> => {
  expect((await patiently(() => join(who, roomId))).status).toBe(200);
};
const offer = async (by: Session, roomId: string, whom: Session): Promise<void> => {
  expect((await patiently(() => invite(by, roomId, whom))).status).toBe(200);
};
const end = async (by: Member, contactId: string, how: 'block' | 'removal'): Promise<void> => {
  const { status } =
    how === 'block'
      ? await api(by.person, 'POST', 'messenger/blocks', { contactId })
      : await api(by.person, 'DELETE', `messenger/contacts/${contactId}`);
  expect(status).toBe(200);
};
const settled = async (...people: readonly Member[]): Promise<void> => {
  for (const who of people) await eventually(async () => (await jobsOf(relay.live(), who)) === 0);
};
const membershipOf = async (seenBy: Session, roomId: string, whom: Session): Promise<unknown> =>
  (await memberContent(seenBy, roomId, whom))['membership'];
const expectLeft = async (seenBy: Session, roomId: string, whom: Session): Promise<void> => {
  const content = await memberContent(seenBy, roomId, whom);
  expect(content['membership']).toBe('leave');
  expect(content).not.toHaveProperty('reason');
};

describe('the person who was blocked, while the job has yet to run', () => {
  /** Every answer that Ben gets in a group of three with Ann, whose job is held back. */
  const answersOf = async (how: 'nothing' | 'block' | 'removal', anns: Ages, bens: Ages) => {
    const [ann, ben, cem, dan] = [
      await newMember({ ...anns, name: 'Ann' }),
      await newMember({ ...bens, name: 'Ben' }),
      await newMember({ ...anns, name: 'Cem' }),
      await newMember({ ...anns, name: 'Dan' }),
    ];
    const contactId = await meet(ann, ben);
    for (const [one, other] of [
      [ann, cem],
      [ben, cem],
      [ben, dan],
      [cem, dan],
      [ann, dan],
    ] as const) {
      await meet(one, other);
    }
    const group = await newGroup(ann, ben, cem);
    await expectDelivered(ben, ann, group);
    const first = await as(ben, 'GET', `${V3}/${freshSync('')}`);
    expect(first.status).toBe(200);

    const release =
      how === 'nothing' ? null : await endWithoutJob(relay.live(), ann, contactId, how);
    const sent = await patiently(() => write(ben, group));
    const eventId = text(sent.json['event_id']);
    const answers: Answer[] = [
      sent,
      await patiently(() =>
        as(ben, 'PUT', `${roomPath(group)}/redact/${at(eventId)}/${ben.localpart}`, {}),
      ),
      await as(ben, 'PUT', `${roomPath(group)}/typing/${at(ben.userId)}`, {
        typing: true,
        timeout: 1_000,
      }),
      await as(ben, 'POST', `${roomPath(group)}/receipt/m.read/${at(eventId)}`, {}),
      await sendToDevice(ben, ann, cem),
      await as(ben, 'POST', `${V3}/keys/query`, { device_keys: { [ann.userId]: [] } }),
      await as(ben, 'POST', `${V3}/keys/claim`, {
        one_time_keys: { [ann.userId]: { [ann.deviceId]: 'signed_curve25519' } },
      }),
      await as(ben, 'GET', `${V3}/profile/${at(ann.userId)}`),
      await patiently(() => invite(ben, group, dan)),
      await patiently(() => join(dan, group)),
      await patiently(() => write(dan, group)),
      await as(ben, 'GET', `${roomPath(group)}/joined_members`),
      await as(ben, 'GET', `${roomPath(group)}/members`),
      await as(ben, 'GET', `${V3}/${freshSync(`&since=${at(text(first.json['next_batch']))}`)}`),
      await as(ben, 'GET', `${V3}/${freshSync('&full_state=true')}`),
    ];
    expect(await membershipOf(ben, group, ann)).toBe('join');
    const names = new Map([
      [ann.localpart, 'ann'],
      [ben.localpart, 'ben'],
      [cem.localpart, 'cem'],
      [dan.localpart, 'dan'],
      [ann.deviceId, 'device of ann'],
      [ben.deviceId, 'device of ben'],
      [group, '!group'],
    ]);
    return { ann, ben, cem, group, release, answers: withoutIds(answers, names), raw: answers };
  };

  it.each([
    ['two adults', ADULT, ADULT],
    ['two minors', YOUNGER, OLDER],
    ['an adult whom a minor blocks', YOUNGER, ADULT],
    ['a minor whom an adult blocks', ADULT, OLDER],
  ] as const)('gets the answers of any other day: %s', async (_name, anns, bens) => {
    const [before, block, removal] = await Promise.all([
      answersOf('nothing', anns, bens),
      answersOf('block', anns, bens),
      answersOf('removal', anns, bens),
    ]);
    expect(before.raw.map(({ status }) => status)).toEqual(Array(15).fill(200));
    expect(block.answers).toEqual(before.answers);
    expect(removal.answers).toEqual(before.answers);
    // The one who blocked is refused, and Ben cannot see that.
    await expectNoEffect(block.ben, block.group, () =>
      patiently(() => write(block.ann, block.group)),
    );

    await block.release?.();
    await settled(block.ann);
    await expectLeft(block.ben, block.group, block.ann);
    expect((await patiently(() => write(block.ben, block.group))).status).toBe(200);
    expect(await synapseLog()).not.toContain('Policy check failed');
  });

  it('and room keys go neither way, without a word', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const contactId = await meet(ann, ben);
    await meet(ann, cem);
    await newGroup(ann, ben, cem);
    const [atAnn, atBen, atCem] = [deviceInbox(ann), deviceInbox(ben), deviceInbox(cem)];
    for (const inbox of [atAnn, atBen, atCem]) await inbox();
    await endWithoutJob(relay.live(), ann, contactId);
    expect((await sendToDevice(ben, ann, cem)).status).toBe(200);
    expect((await sendToDevice(ann, ben, cem)).status).toBe(200);
    expect([await atAnn(), await atBen()]).toEqual([[], []]);
    expect(await atCem()).toEqual([ben.userId, ann.userId]);
  });
});

describe('the person who ends a contact', () => {
  it.each([
    ['a block between adults', 'block', ADULT, ADULT, true],
    ['a block between minors', 'block', OLDER, YOUNGER, true],
    ['a removal between adults', 'removal', ADULT, ADULT, false],
    ['a removal between minors', 'removal', OLDER, YOUNGER, false],
    ['a removal by the minor', 'removal', YOUNGER, ADULT, true],
    ['a removal by the adult', 'removal', ADULT, OLDER, true],
  ] as const)(
    '%s: leaves every group they share, or none',
    async (_name, how, anns, bens, isLeft) => {
      const [ann, ben, cem] = [await newMember(anns), await newMember(bens), await newMember(anns)];
      const contactId = await meet(ann, ben);
      await meet(ann, cem);
      await meet(ben, cem);
      const groups = [
        await newGroup(ann, ben, cem),
        await newGroup(ben, ann, cem),
        await newGroup(cem, ann, ben),
      ];
      const apart = await newGroup(ann, cem);
      const offered = await newGroup(cem, ben);
      await offer(cem, offered, ann);

      await end(ann, contactId, how);
      await settled(ann);
      for (const roomId of groups) {
        if (isLeft) await expectLeft(cem, roomId, ann);
        else expect(await membershipOf(cem, roomId, ann)).toBe('join');
        await expectDelivered(ben, cem, roomId);
        await expectDelivered(cem, ben, roomId);
      }
      expect(await membershipOf(ann, apart, ann)).toBe('join');
      // The invitation to a group with Ben is gone too, or stays as it was.
      expect(await invitationsOf(ann)).toEqual(isLeft ? [] : [offered]);
      if (!isLeft) await expectDelivered(ann, ben, groups[0] ?? '');
    },
  );

  it('is brought together with the other by nobody', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const contactId = await meet(ann, ben);
    await meet(ann, cem);
    await meet(ben, cem);
    const [withAnn, withBen, waiting] = [
      await newGroup(cem, ann),
      await newGroup(cem, ben),
      await newGroup(cem, ann),
    ];
    await offer(cem, waiting, ben);
    await end(ann, contactId, 'block');
    await settled(ann);

    const both = createRoomBody('group', [ann.userId, ben.userId]);
    expectRefused(await patiently(() => createRoom(cem, both)));
    await expectNoEffect(cem, withAnn, () => patiently(() => invite(cem, withAnn, ben)));
    await expectNoEffect(cem, withBen, () => patiently(() => invite(cem, withBen, ann)));
    await expectNoEffect(cem, waiting, () => patiently(() => join(ben, waiting)));
    // Where both are only invited, the second to accept is refused.
    const empty = await newGroup(cem);
    await offer(cem, empty, ben);
    await expectNoEffect(cem, empty, () => patiently(() => invite(cem, empty, ann)));
    expect(await joinedRooms(ann)).toEqual(expect.arrayContaining([withAnn, waiting]));
    await expectDelivered(ann, cem, waiting);
  });

  it('is not brought back by an unblock, and may then be invited again', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const contactId = await meet(ann, ben);
    await meet(ann, cem);
    await meet(ben, cem);
    const group = await newGroup(cem, ann, ben);
    await end(ann, contactId, 'block');
    await settled(ann);
    const { json } = await api(ann.person, 'GET', 'messenger/blocks');
    const [found] = json['blocks'] as readonly { readonly id: string }[];
    expect((await api(ann.person, 'DELETE', `messenger/blocks/${found?.id}`)).status).toBe(200);
    await eventually(async () => (await allJobsOf(relay.live(), ann)) === 0);
    expect(await joinedRooms(ann)).toEqual([]);
    expect(await invitationsOf(ann)).toEqual([]);
    // Two adults who are not contacts may share a group, as anybody else.
    await offer(cem, group, ann);
    await letIn(ann, group);
    await expectDelivered(ben, ann, group);
  });

  it('and the other, who does the same, are in no room together', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const contactId = await meet(ann, ben);
    await meet(ann, cem);
    const group = await newGroup(ann, ben, cem);
    const room = await sharedRoom('direct', ann, ben);
    const releases = [await endWithoutJob(relay.live(), ann, contactId)];
    const block = await api(ben.person, 'POST', 'messenger/blocks', { userId: ann.userId });
    expect(block.status).toBe(200);
    await Promise.all(releases.map((release) => release()));
    await settled(ann, ben);
    // Whoever is second may find that the other has left already, and stay with Cem.
    const [anns, bens] = [await joinedRooms(ann), await joinedRooms(ben)] as string[][];
    for (const roomId of [group, room]) {
      expect([anns, bens].filter((rooms) => rooms?.includes(roomId)).length).toBeLessThan(2);
    }
    for (const [by, whom] of [
      [ann, ben],
      [ben, ann],
    ] as const) {
      expectRefused(await createRoom(by, createRoomBody('group', [whom.userId])));
    }
  });

  // Synapse asks the policy, and stores the join later. The first run of the job finds nobody there.
  it('leaves also when the other was just joining', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const contactId = await meet(ann, ben);
    await meet(ann, cem);
    const group = await newGroup(ann, cem);
    await offer(ann, group, ben);
    const release = await holdWrites('events');
    let joining: Promise<Answer>;
    try {
      joining = join(ben, group);
      await eventually(() => isWriteWaiting('events'), { everyMs: 50 });
      await end(ann, contactId, 'block');
      await eventually(async () => (await jobsOf(relay.live(), ann)) === 0, { everyMs: 50 });
      expect(await allJobsOf(relay.live(), ann)).toBe(1);
    } finally {
      await release();
    }
    expect((await joining).status).toBe(200);
    expect(await membershipOf(cem, group, ann)).toBe('join');
    await eventually(async () => (await allJobsOf(relay.live(), ann)) === 0);
    await expectLeft(cem, group, ann);
    expect(await membershipOf(cem, group, ben)).toBe('join');
  });

  it('is still done with it when the other has deleted the account', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const contactId = await meet(ann, ben);
    await meet(ann, cem);
    const room = await sharedRoom('direct', ann, ben);
    const group = await newGroup(ann, ben, cem);
    const release = await endWithoutJob(relay.live(), ann, contactId);
    await relay.live().owner.query('DELETE FROM accounts WHERE id = $1', [ben.person.accountId]);
    await release();
    await settled(ann);
    // Nobody can act for the deleted account, so there is nothing to keep apart in the group.
    expect((await write(ben, group)).status).toBe(401);
    expect(await joinedRooms(ann)).toEqual([group]);
    expect(room).not.toBe(group);
    await expectDelivered(ann, cem, group);
  });
});

describe('a group whose creator has left by a block', () => {
  it('goes on: the others write, invite, join and leave, and nobody can remove another', async () => {
    const [ann, ben, cem, dan] = [
      await newMember(),
      await newMember(),
      await newMember(),
      await newMember(),
    ];
    const contactId = await meet(ann, ben);
    await meet(ann, cem);
    await meet(ben, cem);
    await meet(cem, dan);
    const group = await newGroup(ann, ben, cem);
    await end(ann, contactId, 'block');
    await settled(ann);
    await expectLeft(cem, group, ann);

    await expectDelivered(ben, cem, group);
    await offer(cem, group, dan);
    await letIn(dan, group);
    await expectDelivered(dan, ben, group);
    for (const [by, whom] of [
      [cem, ben],
      [ben, dan],
    ] as const) {
      await expectNoEffect(cem, group, () => patiently(() => kick(by, group, whom)));
    }
    expect((await leave(ben, group)).status).toBe(200);
    await expectDelivered(cem, dan, group);
  });
});

describe('the list of shared rooms', () => {
  const PATH = '/_synapse/dayflow/shared_rooms';
  it('is for the relay only', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    await meet(ann, ben);
    const roomId = await sharedRoom('direct', ann, ben);
    const body = { userId: ann.userId, otherUserId: ben.userId };
    for (const token of [undefined, ann.token, `${POLICY_SECRET}x`]) {
      const { status, json } = await matrix('POST', PATH, { ...(token ? { token } : {}), body });
      expect([status, json['rooms']]).toEqual([401, undefined]);
    }
    const { status, json } = await matrix('POST', PATH, { token: POLICY_SECRET, body });
    expect(status).toBe(200);
    expect(json['rooms']).toMatchObject([{ roomId, kind: 'direct', membership: 'join' }]);
    expect((await matrix('GET', PATH, { token: POLICY_SECRET })).status).toBe(405);
  });
});
