import { describe, expect, it } from 'vitest';
import { endWithoutJob, jobsOf, type Member, memberContent, useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { createRoom, invite, join, patiently, sharedRoom, write } from './rooms.js';
import { createRoomBody, text } from './support.js';

/** The names that people in a group get of each other (D-02), from the relay and Synapse as shipped. */

const relay = useRealRelay();
const { api, connect, newMember } = relay;

/** Status and body as text, so that two answers can be compared whole. */
const namesFor = async (who: Member, roomId: string): Promise<readonly [number, string]> => {
  const { status, json } = await api(who.person, 'POST', 'messenger/names', { roomId });
  return [status, JSON.stringify(json)];
};
const listOf = (...people: readonly (readonly [Member, string])[]): string =>
  JSON.stringify({
    people: people
      .map(([{ userId }, displayName]) => ({ userId, displayName }))
      .sort((a, b) => (a.userId < b.userId ? -1 : 1)),
  });

/** Ann knows Ben and Cem, who do not know each other. All three have joined. */
async function groupOfThree() {
  const [ann, ben, cem] = [
    await newMember({ name: 'Ann' }),
    await newMember({ name: 'Ben' }),
    await newMember({ name: 'Cem' }),
  ];
  const contactId = await connect(ann, ben);
  await connect(ann, cem);
  const made = await patiently(() =>
    createRoom(ann, createRoomBody('group', [ben.userId, cem.userId])),
  );
  expect(made.status).toBe(200);
  const group = text(made.json['room_id']);
  for (const who of [ben, cem]) {
    expect((await patiently(() => join(who, group))).status).toBe(200);
  }
  return { ann, ben, cem, contactId, group };
}

describe('names in a group', () => {
  it('reach everyone who has joined, also about people they do not know', async () => {
    const { ann, ben, cem, group } = await groupOfThree();
    const all = listOf([ann, 'Ann'], [ben, 'Ben'], [cem, 'Cem']);
    for (const who of [ann, ben, cem]) expect(await namesFor(who, group)).toEqual([200, all]);
  });

  it('are refused alike to the invited, to outsiders and in a direct chat', async () => {
    const { ann, ben, cem, group } = await groupOfThree();
    const [dora, outsider] = [await newMember({ name: 'Dora' }), await newMember()];
    await connect(ann, dora);
    expect((await patiently(() => invite(ann, group, dora))).status).toBe(200);
    const direct = await sharedRoom('direct', ann, ben);

    const invited = await namesFor(dora, group);
    expect(invited[0]).toBe(404);
    expect(await namesFor(outsider, group)).toEqual(invited);
    expect(await namesFor(ann, direct)).toEqual(invited);
    expect(await namesFor(ann, '!nowhere:localhost')).toEqual(invited);
    // The others do not see Dora's name before she has joined.
    expect(await namesFor(cem, group)).toEqual([
      200,
      listOf([ann, 'Ann'], [ben, 'Ben'], [cem, 'Cem']),
    ]);
  });

  it('do not show a block, and then only that someone has left', async () => {
    const { ann, ben, cem, contactId, group } = await groupOfThree();
    const before = [await namesFor(ben, group), await namesFor(cem, group)];
    expect(before[0]).toEqual([200, listOf([ann, 'Ann'], [ben, 'Ben'], [cem, 'Cem'])]);
    const release = await endWithoutJob(relay.live(), ann, contactId);
    expect([await namesFor(ben, group), await namesFor(cem, group)]).toEqual(before);

    await release();
    await eventually(async () => (await jobsOf(relay.live(), ann)) === 0);
    expect((await memberContent(cem, group, ann))['membership']).toBe('leave');
    const left = [200, listOf([ben, 'Ben'], [cem, 'Cem'])];
    expect([await namesFor(ben, group), await namesFor(cem, group)]).toEqual([left, left]);
    expect((await namesFor(ann, group))[0]).toBe(404);
  });
});

it('30 messages in a row are accepted', async () => {
  const { cem, group } = await groupOfThree();
  // Joining counts as one, and is forgotten after a second.
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  const statuses: number[] = [];
  for (let i = 0; i < 30; i += 1) statuses.push((await write(cem, group)).status);
  expect(statuses).toEqual(Array(30).fill(200));
});
