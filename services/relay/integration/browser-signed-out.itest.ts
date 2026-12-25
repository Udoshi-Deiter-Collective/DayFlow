import { describe, expect, it } from 'vitest';
import {
  addDevice,
  type Device,
  interruptAt,
  openMessenger,
  pathOf,
  turnOn,
  useBrowsers,
} from './browser.js';
import { type Precious, replaceMapping, rescuesPrecious, withPrecious } from './browser-stores.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/** What is left in a browser after its sign-in has ended (D-16, D-33). */

const relay = useRealRelay();
const browsers = useBrowsers(relay);
const NOTE = 'dayflow-messenger-note';
const DAY_MS = 24 * 60 * 60 * 1000;

const names = ({ browser }: Device): Promise<readonly string[]> => browser.lab.storedNames();
const revoke = async (by: Device, { person }: Device): Promise<void> => {
  expect((await relay.api(by.person, 'DELETE', `devices/${person.deviceId}`)).status).toBe(200);
};
/** The store in use and an older one. */
const withTwoStores = async (): Promise<Device> => {
  const ann = await browsers.newDevice();
  await turnOn(ann);
  await replaceMapping(relay, ann);
  await ann.browser.reload();
  await openMessenger(ann);
  expect(await names(ann)).toHaveLength(7);
  return ann;
};
/** The relay renews the sign-in, but the browser never learns the new token. */
const loseRefresh = async ({ ann }: Precious): Promise<void> => {
  const { page, lab } = ann.browser;
  await ann.browser.reload();
  const isRefresh = (path: string): boolean => path === '/v1/auth/refresh';
  const cut = await interruptAt(page, (r) => isRefresh(pathOf(r)), 'lost');
  expect(await lab.open(ann.person.accountId)).toBe('unreachable');
  await cut.restore();
  expect(await lab.open(ann.person.accountId)).toBe('signed out: SESSION_REUSE_DETECTED');
};

describe('a device that was revoked', () => {
  it('loses everything at once while the messenger is open', async () => {
    const ann = await withTwoStores();
    const other = await addDevice(browsers, ann);
    await revoke(other, ann);
    expect(await ann.browser.lab.closed()).toBe('ended');
    expect(await names(ann)).toEqual([NOTE]);
  });

  it('loses everything at the next start', async () => {
    const ann = await withTwoStores();
    const other = await addDevice(browsers, ann);
    await ann.browser.reload();
    await revoke(other, ann);
    expect(await names(ann)).toHaveLength(7);
    expect(await ann.browser.lab.open(ann.person.accountId)).toBe('signed out: DEVICE_REVOKED');
    expect(await names(ann)).toEqual([NOTE]);
  });
});

describe('an end that may only be a lost answer', () => {
  it('keeps the store, and the same person gets every message back', async () => {
    const precious = await withPrecious(relay, browsers);
    const { ann } = precious;
    const before = await names(ann);
    await loseRefresh(precious);
    expect(await names(ann)).toEqual(before);

    await precious.allowBackup();
    const person = await browsers.signIn(ann.browser, ann.person.email);
    expect(person.accountId).toBe(ann.person.accountId);
    expect(await rescuesPrecious({ ...precious, ann: { ...ann, person } })).toMatchObject({
      result: { kind: 'restored', rescue: 'saved' },
    });
  });

  it.each([
    ['approved', false],
    ['waiting for approval', true],
  ])('leaves nothing for somebody else, whose device is %s', async (_name, isPending) => {
    const precious = await withPrecious(relay, browsers);
    const { ann, deviceId } = precious;
    const mallory = await browsers.newDevice();
    await loseRefresh(precious);
    const other = await browsers.signIn(ann.browser, isPending ? mallory.person.email : undefined);
    expect(await ann.browser.lab.open(other.accountId)).toBe('unavailable');
    expect(await names(ann)).toEqual([]);
    expect(await ann.browser.lab.storedText()).not.toContain(deviceId);
  });

  it('keeps the store for less than 7 days if nobody signs in', async () => {
    const precious = await withPrecious(relay, browsers);
    const { ann } = precious;
    const before = await names(ann);
    await loseRefresh(precious);
    await ann.browser.lab.moveClock(6 * DAY_MS);
    await ann.browser.lab.open(ann.person.accountId);
    expect(await names(ann)).toEqual(before);
    await ann.browser.lab.moveClock(DAY_MS);
    await ann.browser.lab.open(ann.person.accountId);
    expect(await names(ann)).toEqual([NOTE]);
  });
});

describe('the answers of the relay', () => {
  it('delete something only for DEVICE_REVOKED', async () => {
    const ann = await withTwoStores();
    const { page, lab } = ann.browser;
    const stores = async (): Promise<readonly string[]> =>
      (await names(ann)).filter((name) => name !== NOTE);
    const before = await stores();
    const openWith = async (status: number, code: string): Promise<string> => {
      await ann.browser.reload();
      await page.route('**/v1/messenger/session', (route) =>
        route.fulfill({ status, json: { error: { code, message: code } } }),
      );
      const result = await lab.open(ann.person.accountId);
      await page.unroute('**/v1/messenger/session');
      return result;
    };
    for (const [status, code, result] of [
      [503, 'MESSENGER_UNAVAILABLE', 'unavailable'],
      [401, 'INVALID_TOKEN', 'unavailable'],
      [401, 'UNAUTHORIZED', 'unavailable'],
      [401, 'MESSENGER_SESSION_ENDED', 'signed_out'],
      [401, 'SESSION_REUSE_DETECTED', 'signed_out'],
      [401, 'SESSION_EXPIRED', 'signed_out'],
      [401, 'INVALID_REFRESH_TOKEN', 'signed_out'],
      [401, 'MISSING_REFRESH_TOKEN', 'signed_out'],
    ] as const) {
      expect(await openWith(status, code), code).toBe(result);
      expect(await stores(), code).toEqual(before);
    }
    await ann.browser.reload();
    await openMessenger(ann);
    await eventually(async () => (await lab.inspect()).kind === 'complete');
    expect(await openWith(401, 'DEVICE_REVOKED')).toBe('ended');
    expect(await names(ann)).toEqual([NOTE]);
  });
});
