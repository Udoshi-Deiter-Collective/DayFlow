import type { Request } from '@playwright/test';
import { describe, expect, it } from 'vitest';
import {
  addDevice,
  connectPeople,
  type Device,
  interruptAt,
  openMessenger,
  pathOf,
  say,
  startRoom,
  turnOn,
  useBrowsers,
} from './browser.js';
import { useRealRelay } from './real-relay.js';
import { masterKey } from './start-again.js';
import { lab, newKey, type Passkey, type Way, ways } from './ways.js';

/**
 * A first setup that was interrupted, with the package in real browsers and the relay as it is
 * shipped (D-46): an honest new person goes on the same day, by the strongest factor that is there,
 * and a browser that only claims an interruption gains nothing.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);
const { state, waitOf, announcements, addPasskey, lostPasskey, permitted, begun, startsAgain } =
  ways(relay);

const isIdentityUpload = (request: Request): boolean =>
  pathOf(request).endsWith('/keys/device_signing/upload');

/** The same browser, opened again after its page was closed. */
async function opensAgain(device: Device): Promise<Device> {
  const tab = await device.browser.newTab();
  const again = { person: device.person, browser: { ...device.browser, ...tab } };
  await openMessenger(again);
  return again;
}

/** Runs it, lets the identity upload arrive, and closes the page before the answer. */
async function cutOff(device: Device, run: () => Promise<unknown>): Promise<Device> {
  const cut = await interruptAt(device.browser.page, isIdentityUpload, 'close');
  const running = run().catch(() => null);
  await cut.happened;
  await running;
  const again = await opensAgain(device);
  // The server has an identity whose private keys are nowhere.
  expect(await lab(again).resume()).toMatchObject({ kind: 'needs_reset' });
  return again;
}

/** A new person whose very first setup stopped right after the identity reached the server. */
async function interrupted(factors: (ann: Device) => Promise<void> = async () => {}) {
  const ann = await browsers.newDevice();
  await factors(ann);
  await openMessenger(ann);
  await newKey(ann);
  const again = await cutOff(ann, () => lab(ann).run('setup'));
  const { userId } = await lab(again).ids();
  return { again, userId, before: await masterKey(userId) };
}

/** No wait began, and no email announced one. */
async function hadNoWait(device: Device): Promise<void> {
  expect(await waitOf(device.person)).toBeNull();
  expect(await announcements(device.person)).toEqual([]);
  expect((await state(device.person))['firstSetupRefused']).toBe(false);
}

describe('a first setup that was interrupted', () => {
  it('goes on the same day with a code by email, and the next message arrives', async () => {
    const { again, userId, before } = await interrupted();
    expect(before).not.toBe('');
    const way: Way = { way: 'first_setup', lost: [] };
    const key = await startsAgain(again, await permitted(again.person, way));
    expect(await masterKey(userId)).not.toBe(before);
    await hadNoWait(again);

    const ben = await browsers.newDevice();
    await connectPeople(relay, again.person, ben.person);
    await turnOn(ben);
    const roomId = await startRoom(again, ben);
    await say(again, ben, roomId, 'my first message');
    await say(ben, again, roomId, 'and an answer');
    const other = await addDevice(browsers, again);
    await openMessenger(other);
    expect(await lab(other).restore(key)).toMatchObject({ kind: 'restored' });
  });

  it('goes on with the passkey that was added a minute ago, and not by email', async () => {
    let passkey = null as Passkey | null;
    const { again, userId, before } = await interrupted(async (ann) => {
      passkey = await addPasskey(ann.person);
    });
    if (passkey === null) throw new Error('No passkey');
    const way: Way = { way: 'first_setup', lost: [] };
    await startsAgain(again, await permitted(again.person, way, passkey));
    expect(await masterKey(userId)).not.toBe(before);
    await hadNoWait(again);
  });

  it('goes on by email when the passkey is reported lost, without a wait', async () => {
    const { again, userId, before } = await interrupted(({ person }) => lostPasskey(person));
    const way: Way = { way: 'first_setup', lost: ['passkey'] };
    await startsAgain(again, await permitted(again.person, way));
    expect(await masterKey(userId)).not.toBe(before);
    await hadNoWait(again);
  });

  it('is interrupted a second time right after the new upload: the third try works the same way', async () => {
    const { again, userId, before } = await interrupted();
    const way: Way = { way: 'first_setup', lost: [] };
    const permissionId = await permitted(again.person, way);
    await newKey(again);
    const third = await cutOff(again, () => lab(again).run('start_again', permissionId));
    const second = await masterKey(userId);
    expect(second).not.toBe(before);

    await startsAgain(third, await permitted(third.person, way));
    expect(await masterKey(userId)).not.toBe(second);
    await hadNoWait(third);
  });
});

describe('a browser that only claims an interrupted first setup', () => {
  /** The claim as a changed browser would send it: the relay cannot know better, Synapse can. */
  async function claims(device: Device, passkey?: Passkey): Promise<void> {
    const { userId } = await lab(device).ids();
    const before = await masterKey(userId);
    const way: Way = { way: 'first_setup', lost: [] };
    const permissionId = await permitted(device.person, way, passkey);
    await newKey(device);
    expect(await lab(device).run('start_again', permissionId)).toEqual({ kind: 'refused' });
    // The old key is still the one in Matrix, and this device still works with it.
    expect(await masterKey(userId)).toBe(before);
    expect(await lab(device).inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
    expect((await state(device.person))['firstSetupRefused']).toBe(true);
  }

  it('with a full setup and a new passkey: refused, and the passkey has to settle first', async () => {
    const ann = await browsers.newDevice();
    await turnOn(ann);
    await claims(ann, await addPasskey(ann.person));
    expect((await state(ann.person))['choice']).toMatchObject({ kind: 'settling' });
    expect(await waitOf(ann.person)).toBeNull();
  });

  it('with a full setup and only an email address: refused, and the way with a wait is open', async () => {
    const ann = await browsers.newDevice();
    await turnOn(ann);
    await claims(ann);
    expect((await state(ann.person))['choice']).toMatchObject({ kind: 'after_wait' });
    expect(await begun(ann.person, [])).toMatchObject({ state: 'waiting', method: 'email' });
    expect((await state(ann.person))['firstSetupRefused']).toBe(false);
  });
});
