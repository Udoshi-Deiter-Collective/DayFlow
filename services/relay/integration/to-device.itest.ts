import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  endWithoutJob,
  jobsOf,
  type Member,
  MINORS_ON,
  questionsIn,
  useRealRelay,
} from './real-relay.js';
import { eventually } from './relay-harness.js';
import {
  as,
  deviceInbox,
  invite,
  join,
  sendToDevice,
  sharedRoom,
  toDeviceBody,
  V3,
} from './rooms.js';
import { login, type Session } from './support.js';

/**
 * Who gets room keys, with the relay as shipped. That Synapse's guard works at all, and what it does
 * with odd answers, is in to-device-guard.itest.ts.
 */

const relay = useRealRelay(MINORS_ON);
const { api, connect, newMember } = relay;

/**
 * One reader for each device, for the whole test. A second one would begin with a sync that Synapse
 * answers from its cache, and see old messages again.
 */
const readers = new Map<string, () => Promise<readonly unknown[]>>();
async function newTo(who: Session): Promise<readonly unknown[]> {
  const known = readers.get(who.token);
  const reader = known ?? deviceInbox(who);
  readers.set(who.token, reader);
  return reader();
}

/** Sends one message each way. The sender is always told the same. */
async function exchange(one: Session, other: Session) {
  // Whatever came before does not count.
  await newTo(one);
  await newTo(other);
  for (const [from, to] of [
    [one, other],
    [other, one],
  ] as const) {
    const { status, json } = await sendToDevice(from, to);
    expect([status, json]).toEqual([200, {}]);
  }
  const [atOne, atOther] = [await newTo(one), await newTo(other)];
  expect(new Set(atOne).size + new Set(atOther).size).toBe(atOne.length + atOther.length);
  expect([...atOne, ...atOther].every((id) => id === one.userId || id === other.userId)).toBe(true);
  return { toOne: atOne.length, toOther: atOther.length };
}
const BOTH = { toOne: 1, toOther: 1 };
const NEITHER = { toOne: 0, toOther: 0 };

/** A group of the first person, who is a contact of all the others. */
async function groupOf(ann: Member, ...others: readonly Member[]): Promise<string> {
  const [first, ...rest] = others;
  if (!first) throw new Error('nobody to invite');
  const roomId = await sharedRoom('group', ann, first);
  for (const who of rest) {
    expect((await invite(ann, roomId, who)).status).toBe(200);
    expect((await join(who, roomId)).status).toBe(200);
  }
  return roomId;
}

afterEach(() => relay.start());

describe('room keys', () => {
  it('do not pass between contacts without a shared room, nor to strangers', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    await connect(ann, ben);
    expect(await exchange(ann, ben)).toEqual(NEITHER);
    expect(await exchange(ann, cem)).toEqual(NEITHER);
    await sharedRoom('direct', ann, ben);
    expect(await exchange(ann, ben)).toEqual(BOTH);
    expect(await exchange(ann, cem)).toEqual(NEITHER);
  });

  it('pass in a group, also between adults who are not contacts, and to the own devices', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    await connect(ann, ben);
    await connect(ann, cem);
    await groupOf(ann, ben, cem);
    const asked = questionsIn(await relay.log());
    expect(await exchange(ben, cem)).toEqual(BOTH);
    expect(await exchange(ann, ben)).toEqual(BOTH);
    expect(questionsIn(await relay.log())).toBe(asked + 4);
    expect(await exchange(ann, await login(ann.localpart))).toEqual(BOTH);
  });

  it('do not pass between a minor and the adult whom the minor blocked', async () => {
    const [ann, ben, mia] = [
      await newMember(),
      await newMember(),
      await newMember({ ageBand: '13-15' }),
    ];
    await connect(ann, ben);
    await connect(ann, mia, 'code');
    const contactId = await connect(ben, mia, 'code');
    await groupOf(ann, ben, mia);
    expect(await exchange(ben, mia)).toEqual(BOTH);
    expect((await api(mia.person, 'POST', 'messenger/blocks', { contactId })).status).toBe(200);
    expect(await exchange(ben, mia)).toEqual(NEITHER);
    expect(await exchange(ann, mia)).toEqual(BOTH);
  });

  it('do not pass between an adult and a minor whose contact ended', async () => {
    const [ann, ben, mia] = [
      await newMember(),
      await newMember(),
      await newMember({ ageBand: '16-17' }),
    ];
    await connect(ann, ben);
    await connect(ann, mia, 'code');
    const contactId = await connect(ben, mia, 'code');
    await groupOf(ann, ben, mia);
    expect(await exchange(ben, mia)).toEqual(BOTH);
    const path = `messenger/contacts/${contactId}`;
    expect((await api(ben.person, 'DELETE', path)).status).toBe(200);
    expect(await exchange(ben, mia)).toEqual(NEITHER);
  });

  it('from a blocked person do not arrive, even before the room is left', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    await sharedRoom('direct', ann, ben);
    expect(await exchange(ann, ben)).toEqual(BOTH);
    const release = await endWithoutJob(relay.live(), ann, contactId);
    const { toOne } = await exchange(ann, ben);
    expect(toOne).toBe(0);
    await release();
  });

  it('in a group of adults stop only on the way to the person who blocked', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    await connect(ann, cem);
    await groupOf(ann, ben, cem);
    expect((await api(ann.person, 'POST', 'messenger/blocks', { contactId })).status).toBe(200);
    expect(await exchange(ann, ben)).toEqual({ toOne: 0, toOther: 1 });
  });

  it.each(['removal', 'block'] as const)(
    'stop both ways once a group of only two people is left after a %s',
    async (end) => {
      const [ann, ben] = [await newMember(), await newMember()];
      const contactId = await connect(ann, ben);
      await groupOf(ann, ben);
      expect(await exchange(ann, ben)).toEqual(BOTH);
      const release = await endWithoutJob(relay.live(), ann, contactId, end);
      // Until then, the question about a key does not say which room it is for (known limit).
      if (end === 'block') expect((await exchange(ann, ben)).toOne).toBe(0);
      await release();
      await eventually(async () => (await jobsOf(relay.live(), ann)) === 0);
      expect(await exchange(ann, ben)).toEqual(NEITHER);
    },
  );

  it('wait while the relay is stopped, and arrive once when sent again', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    await connect(ann, ben);
    await sharedRoom('direct', ann, ben);
    const inbox = () => newTo(ben);
    await inbox();
    const path = `${V3}/sendToDevice/m.room.encrypted/${randomUUID()}`;
    const again = () => as(ann, 'PUT', path, toDeviceBody(ann, [ben]));

    await relay.stop();
    expect((await again()).status).toBe(503);
    expect(await inbox()).toEqual([]);
    await relay.start();
    expect((await again()).status).toBe(200);
    expect(await inbox()).toEqual([ann.userId]);
    expect((await again()).status).toBe(200);
    expect(await inbox()).toEqual([]);
  });
});
