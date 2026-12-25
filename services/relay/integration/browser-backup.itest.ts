import { describe, expect, it } from 'vitest';
import {
  addDevice,
  connectPeople,
  type Device,
  openMessenger,
  reads,
  say,
  startRoom,
  turnOn,
  useBrowsers,
} from './browser.js';
import { backedUp, isKeyUpload } from './browser-stores.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

const relay = useRealRelay();
const browsers = useBrowsers(relay);

interface Pair {
  readonly ann: Device;
  readonly ben: Device;
  readonly key: string;
  readonly roomId: string;
}
const startPair = async (): Promise<Pair> => {
  const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
  await connectPeople(relay, ann.person, ben.person);
  const key = await turnOn(ann);
  await turnOn(ben);
  return { ann, ben, key, roomId: await startRoom(ann, ben) };
};
const lastState = async ({ browser }: Device): Promise<string | undefined> =>
  (await browser.lab.backupStates()).at(-1);

describe('the state of the backup', () => {
  it('is complete only once a key that waited on the server is in the backup', async () => {
    const { ann, ben, key, roomId } = await startPair();
    const { userId } = await ann.browser.lab.ids();
    await ann.browser.page.goto('about:blank');
    const sent = await ben.browser.lab.send(roomId, 'while you were away');
    await eventually(async () =>
      (await ben.browser.lab.timeline(roomId)).some(
        (item) => item.key === sent && item.delivery === 'sent',
      ),
    );
    expect(await backedUp(userId)).toBe(0);

    await ann.browser.page.goBack();
    await openMessenger(ann);
    await eventually(async () => (await lastState(ann)) === 'complete', { timeoutMs: 60_000 });
    expect(await backedUp(userId)).toBe(1);
    const states = await ann.browser.lab.backupStates();
    expect(states[0]).toBe('unknown');
    // Never before: it is said once, at the end.
    expect(states.indexOf('complete')).toBe(states.length - 1);

    const third = await addDevice(browsers, ann);
    await openMessenger(third);
    expect(await third.browser.lab.restore(key)).toMatchObject({ kind: 'restored' });
    await reads(third.browser, roomId, 'while you were away');
  });

  it('pauses while the server takes no keys, and goes on by itself', async () => {
    const { ann, ben, roomId } = await startPair();
    const { page } = ann.browser;
    await page.route('**/room_keys/keys**', (route) =>
      isKeyUpload(route.request())
        ? route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, json: {} })
        : route.fallback(),
    );
    await say(ben, ann, roomId, 'hello');
    await eventually(async () => (await lastState(ann)) === 'paused', { timeoutMs: 60_000 });
    expect(await backedUp((await ann.browser.lab.ids()).userId)).toBe(0);
    await page.unroute('**/room_keys/keys**');
    await eventually(async () => (await lastState(ann)) === 'complete', { timeoutMs: 60_000 });
    expect(await backedUp((await ann.browser.lab.ids()).userId)).toBe(1);
  });
});
