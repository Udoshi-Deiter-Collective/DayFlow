import { describe, expect, it } from 'vitest';
import { addDevice, interruptAt, openMessenger, reads, say, useBrowsers } from './browser.js';
import {
  isKeyUpload,
  PRECIOUS,
  type Precious,
  replaceMapping,
  rescuesPrecious,
  withPrecious,
} from './browser-stores.js';
import { MINORS_ON, useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/** A browser that gets a new Matrix device keeps the messages of the old one (D-06). */

const relay = useRealRelay(MINORS_ON);
const browsers = useBrowsers(relay);

const setBand = async ({ ann }: Precious, ageBand: string, status = 200): Promise<void> => {
  const profile = { ageBand, displayName: 'Someone' };
  expect((await relay.api(ann.person, 'PUT', 'messenger/profile', profile)).status).toBe(status);
};
const allow = async ({ ann }: Precious, ageBand: string): Promise<void> => {
  const path = `messenger/accounts/${ann.person.accountId}/age-band`;
  expect((await relay.asAdmin('PUT', path, { ageBand })).status).toBe(200);
};

const CAUSES: readonly (readonly [string, (precious: Precious) => Promise<void>])[] = [
  ['the mapping was replaced', ({ ann }) => replaceMapping(relay, ann)],
  [
    'a deletion was scheduled and cancelled',
    async ({ ann }) => {
      expect((await relay.api(ann.person, 'DELETE', 'account')).status).toBe(200);
      expect((await relay.api(ann.person, 'POST', 'account/delete/cancel')).status).toBe(200);
    },
  ],
  [
    'an administrator ended an age review',
    async (precious) => {
      await setBand(precious, '16-17');
      await allow(precious, '18+');
    },
  ],
];
const outcomes: unknown[] = [];

describe('after a mismatch', () => {
  it.each(CAUSES)('because %s, the message is there again', async (_name, bringAbout) => {
    const precious = await withPrecious(relay, browsers);
    const { ann, key, roomId, deviceId } = precious;
    await bringAbout(precious);
    await ann.browser.reload();
    await precious.allowBackup();
    outcomes.push(await rescuesPrecious(precious));
    // Nobody can tell from this browser why it got a new device.
    expect(outcomes.at(-1)).toEqual({
      states: [{ kind: 'complete', thisDevice: 'lacks_keys', marks: null }, true],
      result: { kind: 'restored', rescue: 'saved' },
    });

    const { lab } = ann.browser;
    const isOld = (name: string): boolean => name.includes(deviceId);
    expect((await lab.storedNames()).filter(isOld)).toHaveLength(2);
    await lab.settleKeptStores();
    expect((await lab.storedNames()).filter(isOld)).toEqual([]);
    expect(await lab.hasKeptStore()).toBe(false);
    expect(ann.browser.consoleText()).toBe('');

    const next = await addDevice(browsers, ann);
    await openMessenger(next);
    expect(await next.browser.lab.restore(key)).toMatchObject({ kind: 'restored' });
    await reads(next.browser, roomId, PRECIOUS);
  });

  it('because of the person’s own change of the age group, it is the same', async () => {
    const minor = await browsers.newDevice(undefined, '16-17');
    // Contacts between an adult and a minor are not allowed, so both are of the same age.
    const precious = await withPrecious(relay, browsers, minor, '16-17');
    await setBand(precious, '18+');
    await allow(precious, '18+');
    await minor.browser.reload();
    await precious.allowBackup();
    expect(await rescuesPrecious(precious)).toMatchObject({
      result: { kind: 'restored', rescue: 'saved' },
    });
  });

  it('a rescue that was cut off is completed at the next opening', async () => {
    const precious = await withPrecious(relay, browsers);
    const { ann, key, roomId, deviceId } = precious;
    await replaceMapping(relay, ann);
    await ann.browser.reload();
    await precious.allowBackup();
    await openMessenger(ann);
    const cut = await interruptAt(ann.browser.page, isKeyUpload, 'before');
    const running = ann.browser.lab.restore(key).catch(() => null);
    await cut.happened;
    await ann.browser.page.close();
    await running;

    const { lab } = await ann.browser.newTab();
    expect(await lab.open(ann.person.accountId)).toBe('open');
    await eventually(async () => lab.hasKeptStore());
    await lab.settleKeptStores();
    expect(await lab.hasKeptStore()).toBe(true);
    expect(await lab.rescue()).toBe('saved');
    await reads({ lab }, roomId, PRECIOUS);
    await lab.settleKeptStores();
    expect((await lab.storedNames()).some((name) => name.includes(deviceId))).toBe(false);
  });

  it('a damaged store is reported as lost, and stays until that was told', async () => {
    const precious = await withPrecious(relay, browsers);
    const { ann, key, deviceId } = precious;
    await replaceMapping(relay, ann);
    await ann.browser.reload();
    await precious.allowBackup();
    await openMessenger(ann);
    const { lab } = ann.browser;
    const old = (await lab.storedNames()).filter((name) => name.includes(deviceId));
    await lab.deleteDatabase(old[0] ?? '');
    expect(await lab.restore(key)).toEqual({ kind: 'restored', rescue: 'some_lost' });
    expect(await lab.hasKeptStore()).toBe(true);
    await lab.settleKeptStores();
    expect(await lab.hasKeptStore()).toBe(false);
  });

  it('twice in a row, both stores are rescued', async () => {
    const precious = await withPrecious(relay, browsers);
    const { ann, ben, key, roomId } = precious;
    const { lab } = ann.browser;
    await replaceMapping(relay, ann);
    await ann.browser.reload();
    await openMessenger(ann);
    // The backup still takes no keys, so this rescue cannot be shown to be complete.
    expect(await lab.restore(key)).toEqual({ kind: 'paused' });
    await say(ben, ann, roomId, 'only in the second store');
    const second = (await lab.ids()).deviceId;

    await replaceMapping(relay, ann);
    await ann.browser.reload();
    await precious.allowBackup();
    expect(await rescuesPrecious({ ...precious, deviceId: second })).toMatchObject({
      result: { kind: 'restored', rescue: 'saved' },
    });
    await reads(ann.browser, roomId, 'only in the second store');
    const devices = async (): Promise<number> =>
      (await lab.storedNames()).filter((name) => name.endsWith('::matrix-sdk-crypto')).length;
    expect(await devices()).toBe(3);
    await lab.settleKeptStores();
    expect(await devices()).toBe(1);
  });
});
