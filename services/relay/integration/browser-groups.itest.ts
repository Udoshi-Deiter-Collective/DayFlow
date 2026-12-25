import { describe, expect, it } from 'vitest';
import {
  blockOf,
  connectPeople,
  type Device,
  openMessenger,
  reads,
  turnOn,
  useBrowsers,
} from './browser.js';
import { synapseSql, useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/** Three people in a group. Ann knows Ben and Cem, who do not know each other. */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay);
const NAME = 'Hiking canary';

const chatOf = async ({ browser }: Device, roomId: string) =>
  (await browser.lab.conversations()).find((c) => c.roomId === roomId);
const idOf = async ({ browser }: Device): Promise<string> => (await browser.lab.ids()).userId;
const joins = async (who: Device, roomId: string): Promise<void> => {
  await eventually(async () => (await chatOf(who, roomId))?.isInvitation === true);
  await who.browser.lab.join(roomId);
  await eventually(async () => (await blockOf(who.browser, roomId)) === null);
};
const people = async (): Promise<readonly [Device, Device, Device]> => {
  const all = [await newDevice(), await newDevice(), await newDevice()] as const;
  for (const device of all) await turnOn(device);
  await connectPeople(relay, all[0].person, all[1].person);
  await connectPeople(relay, all[0].person, all[2].person);
  return all;
};

describe('a group of three', () => {
  it('has a name that only its people learn, and goes on without the one who made it', async () => {
    const [ann, ben, cem] = await people();
    const [annId, benId, cemId] = [await idOf(ann), await idOf(ben), await idOf(cem)];
    const roomId = await ann.browser.lab.createGroup(NAME, [benId, cemId]);
    await joins(ben, roomId);
    await eventually(async () => (await chatOf(ben, roomId))?.name === NAME);

    // Cem joins while the one who invited him is away.
    await ann.browser.lab.close();
    await joins(cem, roomId);
    expect((await chatOf(cem, roomId))?.name).toBeNull();
    await ann.browser.reload();
    await openMessenger(ann);
    await eventually(async () => (await chatOf(cem, roomId))?.name === NAME, { timeoutMs: 60_000 });
    const everybody = Object.fromEntries([annId, benId, cemId].map((id) => [id, 'Someone']));
    for (const who of [ann, ben, cem]) {
      await eventually(async () => Object.keys(await who.browser.lab.names()).length === 3);
      expect(await who.browser.lab.names()).toEqual(everybody);
    }

    await ben.browser.lab.send(roomId, 'who brings water?');
    await reads(cem.browser, roomId, 'who brings water?');
    const target = (await cem.browser.lab.timeline(roomId)).find((i) => i.body.kind === 'text');
    expect((await chatOf(cem, roomId))?.isWaitingForMe).toBe(false);
    await cem.browser.lab.sendContent(roomId, {
      ...{ kind: 'text', text: 'me', replyTo: target?.eventId ?? '' },
    });
    await reads(ann.browser, roomId, 'me');
    await eventually(async () => (await chatOf(ben, roomId))?.isWaitingForMe === true);
    expect((await chatOf(ann, roomId))?.isWaitingForMe).toBe(false);
    await ben.browser.lab.nothingToAnswer(roomId);
    await eventually(async () => (await chatOf(ben, roomId))?.isWaitingForMe === false);

    // The last two of a group must be contacts (D-56).
    await connectPeople(relay, ben.person, cem.person);
    await ann.browser.lab.leave(roomId);
    expect(await chatOf(ann, roomId)).toBeUndefined();
    await eventually(async () => (await chatOf(ben, roomId))?.joinedIds.length === 2);
    await ben.browser.lab.send(roomId, 'still here');
    await reads(cem.browser, roomId, 'still here');
    expect(await ben.browser.lab.removeFromGroup(roomId, cemId)).toBe('not_possible');
    expect(await ben.browser.lab.kickAnyway(roomId, cemId)).toBe(403);

    const stored = await synapseSql(
      `SELECT json FROM event_json WHERE room_id = '${roomId}'
       UNION ALL SELECT content FROM room_account_data WHERE room_id = '${roomId}'`,
    );
    expect(stored).toContain(benId); // the search does find what is there
    for (const word of ['Hiking', 'canary', 'water']) expect(stored).not.toContain(word);
  });

  it('loses somebody only through the one who made it', async () => {
    const [ann, ben, cem] = await people();
    const cemId = await idOf(cem);
    const roomId = await ann.browser.lab.createGroup(NAME, [await idOf(ben), cemId]);
    await joins(ben, roomId);
    await joins(cem, roomId);
    expect(await ben.browser.lab.kickAnyway(roomId, cemId)).toBe(403);
    expect(await ann.browser.lab.removeFromGroup(roomId, cemId)).toBe('done');
    await eventually(async () => (await chatOf(cem, roomId)) === undefined);
    await eventually(async () => (await chatOf(ben, roomId))?.joinedIds.length === 2);
    const kinds = (await ben.browser.lab.timeline(roomId)).map((i) => i.body);
    expect(kinds).toContainEqual({ kind: 'left', userId: cemId });
  });
});
