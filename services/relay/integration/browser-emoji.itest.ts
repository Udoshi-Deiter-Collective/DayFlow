import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import type { ActiveComparison } from '../../../packages/messenger/src/contract.js';
import {
  addDevice,
  blockOf,
  connectPeople,
  type Device,
  isMatrix,
  openMessenger,
  pathOf,
  reads,
  say,
  startRoom,
  turnOn,
  useBrowsers,
} from './browser.js';
import { backedUp } from './browser-stores.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/** Seven emoji in real browsers: with a device of one's own, and with a contact (E1 to E5). */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

const lab = ({ browser }: Device) => browser.lab;
const until = (device: Device, kind: ActiveComparison['kind']) =>
  eventually(async () => (await lab(device).comparison())?.kind === kind, { timeoutMs: 60_000 });
const namesOf = async (device: Device): Promise<readonly string[]> => {
  const shown = await lab(device).comparison();
  return shown?.kind === 'compare' ? shown.emoji.map(({ name }) => name) : [];
};

/** From the request to the seven emoji on both screens. */
async function toEmoji(from: Device, to: Device, start: () => Promise<string>): Promise<void> {
  expect(await start()).toMatch(/^\d+$/);
  await until(to, 'incoming');
  expect(await lab(to).answerComparison('accept')).toBe('done');
  await until(from, 'compare');
  await until(to, 'compare');
  const names = await namesOf(from);
  expect(names).toHaveLength(7);
  expect(await namesOf(to)).toEqual(names);
}

async function annAndBen() {
  const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
  await connectPeople(relay, ann.person, ben.person);
  const key = await turnOn(ann);
  await turnOn(ben);
  const roomId = await startRoom(ann, ben);
  const [annId, benId] = [(await lab(ann).ids()).userId, (await lab(ben).ids()).userId];
  return { ann, ben, key, roomId, annId, benId };
}
const comparePeople = ({ ann, ben, benId }: Awaited<ReturnType<typeof annAndBen>>) =>
  toEmoji(ann, ben, () => lab(ann).compareWithPerson(benId));

describe('a comparison with a device of my own', () => {
  it('confirms the new device, which then reads earlier messages without the recovery key', async () => {
    const { ann, ben, roomId } = await annAndBen();
    await say(ben, ann, roomId, 'before the second device');
    const { userId } = await lab(ann).ids();
    await eventually(async () => (await backedUp(userId)) > 0, { timeoutMs: 60_000 });
    const second = await addDevice(browsers, ann);
    await openMessenger(second);
    expect(await lab(second).inspect()).toMatchObject({ thisDevice: 'lacks_keys' });
    const first = (await lab(ann).ids()).deviceId;
    const added = (await lab(second).ids()).deviceId;
    // The new device cannot know yet that the identity is Ann's: it may offer the comparison, and
    // calls nothing confirmed. The first one sees a device that nobody signed.
    expect(await lab(second).ownDevices()).toEqual([
      { matrixDeviceId: added, isThisDevice: true, confirmed: false, signed: false },
      { matrixDeviceId: first, isThisDevice: false, confirmed: false, signed: true },
    ]);
    expect(await lab(ann).ownDevices()).toEqual([
      { matrixDeviceId: first, isThisDevice: true, confirmed: true, signed: true },
      { matrixDeviceId: added, isThisDevice: false, confirmed: false, signed: false },
    ]);

    await toEmoji(second, ann, () => lab(second).compareWithDevice(first));
    expect(await lab(second).comparison()).toMatchObject({ withDeviceId: first });
    expect(await lab(second).answerComparison('same')).toBe('done');
    // One side alone confirms nothing.
    await sleep(2_000);
    expect((await lab(second).comparison())?.kind).toBe('compare');
    expect(await lab(second).inspect()).toMatchObject({ thisDevice: 'lacks_keys' });
    expect(await lab(ann).answerComparison('same')).toBe('done');
    await until(ann, 'confirmed');
    await until(second, 'confirmed');
    for (const device of [ann, second]) {
      const listed = await lab(device).ownDevices();
      expect(listed?.map(({ confirmed, signed }) => confirmed && signed)).toEqual([true, true]);
    }

    await eventually(
      async () => {
        const state = await lab(second).inspect();
        return state.kind === 'complete' && state.thisDevice === 'ready';
      },
      { timeoutMs: 10_000 },
    );
    await eventually(async () => (await blockOf(second.browser, roomId)) === null);
    // The key of the backup came with the keys of the identity: no recovery key is asked for.
    await eventually(async () => (await lab(second).continueRestore()) === 'restored', {
      timeoutMs: 20_000,
    });
    await reads(second.browser, roomId, 'before the second device');
    await say(second, ben, roomId, 'from the second device');

    // The emoji are for the screen alone.
    for (const { browser } of [ann, second]) {
      expect(browser.consoleText()).not.toMatch(/emoji|sas/i);
    }
  });
});

describe('a comparison with a contact', () => {
  it('confirms each to the other, also after a reload', async () => {
    const both = await annAndBen();
    const { ann, ben, annId, benId } = both;
    await comparePeople(both);
    expect(await lab(ben).comparison()).toMatchObject({ withUserId: annId, withDeviceId: null });
    await lab(ann).answerComparison('same');
    await sleep(2_000);
    expect((await lab(ann).person(benId)).confirmed).toBe(false);
    await lab(ben).answerComparison('same');
    await until(ann, 'confirmed');
    await until(ben, 'confirmed');
    await eventually(async () => (await lab(ann).person(benId)).confirmed);
    await eventually(async () => (await lab(ben).person(annId)).confirmed);

    expect(await lab(ann).answerComparison('stop')).toBe('done');
    expect(await lab(ann).comparison()).toBeNull();
    for (const device of [ann, ben]) {
      await device.browser.reload();
      await openMessenger(device);
    }
    await eventually(async () => (await lab(ann).person(benId)).confirmed);
    await eventually(async () => (await lab(ben).person(annId)).confirmed);
  });

  it('"different" on one side is different on both, and nobody is confirmed', async () => {
    const both = await annAndBen();
    const { ann, ben, annId, benId } = both;
    await comparePeople(both);
    await lab(ann).answerComparison('same');
    expect(await lab(ben).answerComparison('different')).toBe('done');
    await until(ben, 'different');
    await until(ann, 'different');
    await sleep(3_000);
    expect((await lab(ann).person(benId)).confirmed).toBe(false);
    expect((await lab(ben).person(annId)).confirmed).toBe(false);
  });

  it.each(['the one who asked', 'the one who was asked'] as const)(
    'stopped by %s: ended on both sides, nothing confirmed, and a new one can start',
    async (who) => {
      const both = await annAndBen();
      const { ann, ben, annId, benId } = both;
      await comparePeople(both);
      const [stops, other] = who === 'the one who asked' ? [ann, ben] : [ben, ann];
      await lab(other).answerComparison('same');
      await lab(stops).answerComparison('stop');
      await until(stops, 'ended');
      await until(other, 'ended');
      expect((await lab(ann).person(benId)).confirmed).toBe(false);
      expect((await lab(ben).person(annId)).confirmed).toBe(false);

      await comparePeople(both);
    },
  );

  it('closed on one side: nothing is confirmed, and the other side can end it', async () => {
    const both = await annAndBen();
    const { ann, ben, benId } = both;
    await comparePeople(both);
    await lab(ann).answerComparison('same');
    await ben.browser.close();
    await sleep(3_000);
    expect((await lab(ann).comparison())?.kind).toBe('compare');
    expect((await lab(ann).person(benId)).confirmed).toBe(false);
    await lab(ann).answerComparison('stop');
    await until(ann, 'ended');
  });

  it('both ask at the same moment: never a confirmation without both agreeing', async () => {
    const { ann, ben, annId, benId } = await annAndBen();
    await Promise.all([lab(ann).compareWithPerson(benId), lab(ben).compareWithPerson(annId)]);
    await eventually(
      async () => {
        const kinds = await Promise.all(
          [ann, ben].map(async (d) => (await lab(d).comparison())?.kind),
        );
        return kinds.every((kind) => kind === 'ended');
      },
      { timeoutMs: 60_000 },
    );
    expect((await lab(ann).person(benId)).confirmed).toBe(false);
    expect((await lab(ben).person(annId)).confirmed).toBe(false);
  });
});

describe('who may compare', () => {
  it('nobody without a shared chat, and the request tells nothing', async () => {
    const { ann, benId } = await annAndBen();
    const eve = await browsers.newDevice();
    await turnOn(eve);
    const eveId = (await lab(eve).ids()).userId;

    const count = ann.browser.requests().length;
    expect(await lab(ann).compareWithPerson(eveId)).toBe('not_possible');
    expect(await lab(eve).compareWithPerson(benId)).toBe('not_possible');
    await sleep(2_000);
    const left = ann.browser.requests().slice(count).filter(isMatrix).map(pathOf);
    expect(left.filter((path) => path.includes('/sendToDevice/'))).toEqual([]);
    expect(await lab(ann).comparison()).toBeNull();
    expect(await lab(eve).comparison()).toBeNull();
  });
});
