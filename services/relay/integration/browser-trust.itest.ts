import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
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
  textsIn,
  turnOn,
  useBrowsers,
} from './browser.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { DAY_MS } from './wait-steps.js';
import { ways } from './ways.js';

/** Keys go only to devices that their owner confirmed, and nobody is replaced unnoticed (D-12, D-20). */

const relay = useRealRelay();
const browsers = useBrowsers(relay);
const { begun, later, permitted, startsAgain } = ways(relay);
const HOUR_MS = 60 * 60 * 1000;

async function annAndBen() {
  const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
  await connectPeople(relay, ann.person, ben.person);
  const key = await turnOn(ann);
  await turnOn(ben);
  const roomId = await startRoom(ann, ben);
  const { userId: annId } = await ann.browser.lab.ids();
  return { ann, ben, key, roomId, annId };
}
/**
 * Starting again as it is: the wait of a day, which the test database moves, then a new identity
 * with the relay's permission. Without it Synapse refuses every other identity.
 */
async function replaceIdentity(device: Device): Promise<void> {
  const wait = await begun(device.person, []);
  await later(device.person, DAY_MS + HOUR_MS);
  const permissionId = await permitted(device.person, { way: 'after_wait', waitId: wait['id'] });
  await startsAgain(device, permissionId);
}

describe('devices', () => {
  it('an unconfirmed device is visible to the other person', async () => {
    const { ann, ben, key, roomId, annId } = await annAndBen();
    const benLab = ben.browser.lab;
    const isFlagged = async () => (await benLab.person(annId)).hasUnconfirmedDevice;
    expect(await isFlagged()).toBe(false);
    const second = await addDevice(browsers, ann);
    await openMessenger(second);
    await eventually(isFlagged);

    await say(ben, ann, roomId, 'only for confirmed ones');
    const itemsOfSecond = () => second.browser.lab.timeline(roomId);
    await eventually(async () => (await itemsOfSecond()).length > 0);
    await sleep(3_000);
    expect(await textsIn(second.browser, roomId)).toEqual([]);

    // What it sends is not shown as readable either. Only a modified client sends at all.
    await second.browser.lab.trustEveryDevice();
    await second.browser.lab.sendAnything(roomId, { msgtype: 'm.text', body: 'canary' });
    await eventually(async () => (await benLab.timeline(roomId)).length === 2);
    await sleep(2_000);
    expect(await textsIn(ben.browser, roomId)).toEqual(['only for confirmed ones']);

    // The counter-test: only the mode keeps the keys away.
    await benLab.trustEveryDevice();
    await benLab.send(roomId, 'for every device');
    await reads(second.browser, roomId, 'for every device');
    await ben.browser.reload();
    await openMessenger(ben);

    expect(await second.browser.lab.restore(key)).toMatchObject({ kind: 'restored' });
    await eventually(async () => !(await isFlagged()));
    await say(ben, second, roomId, 'after the key');
  });
});

describe('an identity that changed', () => {
  it('is only shown if it was never compared', async () => {
    const { ann, ben, roomId, annId } = await annAndBen();
    await say(ben, ann, roomId, 'before');
    expect(await ben.browser.lab.person(annId)).toMatchObject({
      changedAt: null,
      confirmed: false,
    });
    await replaceIdentity(ann);
    await eventually(async () => (await ben.browser.lab.person(annId)).changedAt !== null);
    expect(await blockOf(ben.browser, roomId)).toBeNull();
    await ben.browser.lab.send(roomId, 'after');
    await eventually(async () => (await ben.browser.lab.timeline(roomId))[1]?.delivery === 'sent');
  });

  it('stops everything if it was compared, until the person decides', async () => {
    const { ann, ben, roomId, annId } = await annAndBen();
    const benLab = ben.browser.lab;
    await benLab.confirmPerson(annId);
    await eventually(async () => (await benLab.person(annId)).confirmed);
    await say(ben, ann, roomId, 'before');

    await replaceIdentity(ann);
    await eventually(async () => (await blockOf(ben.browser, roomId)) === 'check_contact');
    expect(await benLab.person(annId)).toMatchObject({
      ...{ confirmed: false, changedAfterConfirmed: true },
    });
    const count = ben.browser.requests().length;
    expect(await benLab.send(roomId, 'stopped')).toBe('sending_blocked');
    await sleep(3_000);
    const left = ben.browser.requests().slice(count).filter(isMatrix).map(pathOf);
    expect(left.filter((path) => /\/(send|sendToDevice)\//.test(path))).toEqual([]);
    // Also after a reload.
    await ben.browser.reload();
    await openMessenger(ben);
    await eventually(async () => (await blockOf(ben.browser, roomId)) === 'check_contact');

    await benLab.sendWithoutChecking(annId);
    await eventually(async () => (await blockOf(ben.browser, roomId)) === null);
    expect(await benLab.person(annId)).toMatchObject({
      ...{ confirmed: false, changedAfterConfirmed: false },
    });
    await benLab.send(roomId, 'after all');
    await eventually(async () => (await benLab.timeline(roomId)).at(-1)?.delivery === 'sent');
  });
});
