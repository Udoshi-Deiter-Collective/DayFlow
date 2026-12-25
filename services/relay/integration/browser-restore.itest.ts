import { describe, expect, it } from 'vitest';
import {
  addDevice,
  blockOf,
  connectPeople,
  interruptAt,
  openMessenger,
  pathOf,
  reads,
  say,
  startRoom,
  textsIn,
  turnOn,
  useBrowsers,
} from './browser.js';
import { backedUp } from './browser-stores.js';
import { synapseSql, useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/** The recovery key in real browsers: turning messages on, and reading them on another device. */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

const CHANGES = /\/(device_signing\/upload|signatures\/upload|account_data\/|room_keys\/)/;
const masterKey = (userId: string): Promise<string> =>
  synapseSql(
    `SELECT keydata FROM e2e_cross_signing_keys
     WHERE user_id = '${userId}' AND keytype = 'master' ORDER BY stream_id DESC LIMIT 1`,
  );

describe('the recovery key', () => {
  it('changes nothing on the server before it is confirmed, and then only once', async () => {
    const ann = await browsers.newDevice();
    await openMessenger(ann);
    const { lab } = ann.browser;
    expect(await lab.inspect()).toEqual({ kind: 'no_keys' });

    const key = await lab.prepare();
    expect(key.split(' ').map((group) => group.length)).toEqual(Array(12).fill(4));
    expect(await lab.confirm(key.slice(0, 9))).toBe(false);
    expect(await lab.run('setup')).toEqual({ kind: 'refused' });
    const changes = ann.browser
      .requests()
      .filter((r) => r.method() !== 'GET' && CHANGES.test(pathOf(r)));
    expect(changes).toEqual([]);

    expect(await lab.confirm(key.slice(-9))).toBe(true);
    expect(await lab.run('setup')).toMatchObject({ kind: 'done', variant: 'setup' });
    expect(await lab.inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
    const { userId } = await lab.ids();
    const before = await masterKey(userId);
    expect(before).not.toBe('');

    await lab.confirm((await lab.prepare()).slice(-9));
    expect(await lab.run('setup')).toEqual({ kind: 'refused' });
    // A key works already, and it is not this new one.
    expect(await lab.run('finish')).toEqual({ kind: 'refused' });
    expect(await masterKey(userId)).toBe(before);
  });

  it('opens earlier messages on another device, and leaves no trace', async () => {
    const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
    await connectPeople(relay, ann.person, ben.person);
    const key = await turnOn(ann);
    await turnOn(ben);
    const roomId = await startRoom(ann, ben);
    const messages = ['one', 'two', 'three'];
    for (const message of messages) await say(ben, ann, roomId, message);
    const { userId } = await ann.browser.lab.ids();
    await eventually(async () => (await backedUp(userId)) > 0, { timeoutMs: 60_000 });

    const second = await addDevice(browsers, ann);
    await openMessenger(second);
    const { lab } = second.browser;
    expect(await lab.inspect()).toMatchObject({ kind: 'complete', thisDevice: 'lacks_keys' });
    await eventually(async () => (await blockOf(second.browser, roomId)) === 'unconfirmed_device');
    expect(await lab.send(roomId, 'too early')).toBe('sending_blocked');

    const problem = (kind: string) => ({ kind: 'problem', problem: { kind } });
    expect(await lab.restore(await lab.prepare())).toEqual(problem('wrong_key'));
    expect(await lab.restore(key.slice(0, -1))).toMatchObject(problem('length'));

    const cut = await interruptAt(
      second.browser.page,
      (r) => pathOf(r).includes('/room_keys/keys'),
      'before',
    );
    const spaced = `  ${key.replace(/ /g, '').replace(/(.{7})/g, '$1\n ')} `;
    expect(await lab.restore(spaced)).toEqual({ kind: 'paused' });
    expect(await textsIn(second.browser, roomId)).toEqual([]);
    await cut.restore();
    expect(await lab.continueRestore()).toBe('restored');
    expect(await lab.inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
    for (const message of messages) await reads(second.browser, roomId, message);

    // Ben's browser gives keys only to devices that their owner confirmed.
    await say(ben, second, roomId, 'four');
    await eventually(async () => (await blockOf(second.browser, roomId)) === null);
    await say(second, ben, roomId, 'five');

    const pairs = key.split(' ').flatMap((group, i, all) => {
      const next = all[i + 1];
      return next === undefined ? [] : [`${group}${next}`, `${group} ${next}`];
    });
    for (const { browser } of [ann, second]) {
      const stored = await browser.lab.storedText();
      expect(stored).toContain('matrix-sdk-crypto');
      const urls = browser.requests().map((r) => decodeURIComponent(r.url()));
      const everything = [stored, browser.consoleText(), ...urls].join('\n');
      expect(pairs.filter((pair) => everything.includes(pair))).toEqual([]);
    }
  });
});
