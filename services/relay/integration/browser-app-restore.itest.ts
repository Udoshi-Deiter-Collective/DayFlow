import type { Page } from '@playwright/test';
import { expect, it } from 'vitest';
import {
  addDevice,
  connectPeople,
  type Device,
  interruptAt,
  openMessenger,
  pathOf,
  reads,
  say,
  startRoom,
  turnOn,
  useBrowsers,
} from './browser.js';
import {
  backToTestPage,
  dialogOf,
  openApp,
  openDialog,
  pressIn,
  seesChats,
  seesHeading,
} from './browser-app.js';
import { backedUp, loseRefresh, PRECIOUS, withPrecious } from './browser-stores.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/** Earlier messages come back in the app itself, with the recovery key. */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

const isKeyDownload = (path: string): boolean => path.includes('/room_keys/keys');

/** With the keyboard only. */
async function enterKey(page: Page, key: string): Promise<void> {
  await dialogOf(page).getByLabel('Recovery key').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(key);
  await pressIn(page, 'Open my messages');
}
const openToR1 = async (device: Device): Promise<Page> => {
  const page = await openApp(device);
  await openDialog(page);
  await seesHeading(page, 'Enter your recovery key');
  return page;
};
/** Ann's first device, a message to her, and her second device, where she has only signed in. */
async function withSecondDevice() {
  const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
  await connectPeople(relay, ann.person, ben.person);
  const key = await turnOn(ann);
  await turnOn(ben);
  const roomId = await startRoom(ann, ben);
  await say(ben, ann, roomId, 'from before');
  const { userId } = await ann.browser.lab.ids();
  await eventually(async () => (await backedUp(userId)) > 0, { timeoutMs: 60_000 });
  const second = await addDevice(browsers, ann);
  await second.browser.page.close();
  return { key, roomId, second };
}
const readsAfterwards = async (device: Device, roomId: string, message: string): Promise<void> => {
  const lab = await backToTestPage(device);
  await openMessenger(lab);
  await reads(lab.browser, roomId, message);
};
const names = async (device: Device): Promise<readonly string[]> =>
  (await backToTestPage(device)).browser.lab.storedNames();

it('brings earlier messages to a new device, and leaves no trace of the key', async () => {
  const { key, roomId, second } = await withSecondDevice();
  const page = await openToR1(second);
  await dialogOf(page).getByText('This device doesn’t have your messages yet.').waitFor();
  const wrong = [...key.split(' ').slice(1), key.slice(0, 4)].join(' ');
  await enterKey(page, wrong);
  await dialogOf(page).getByRole('alert').waitFor();
  await enterKey(page, key);
  await seesHeading(page, 'Your messages are back');
  await pressIn(page, 'Done');
  await seesChats(page);
  await page.close();
  await readsAfterwards(second, roomId, 'from before');

  const { lab } = (await backToTestPage(second)).browser;
  const everything = [
    await lab.storedText(),
    second.browser.consoleText(),
    ...second.browser.requests().map((r) => `${r.url()} ${r.postData() ?? ''}`),
  ].join('\n');
  const groups = key.split(' ');
  const isThere = groups.some(
    (group, i) =>
      i > 0 && [' ', ''].some((space) => everything.includes(`${groups[i - 1]}${space}${group}`)),
  );
  // Not the text itself, which would put the key into the log.
  expect(isThere).toBe(false);
});

it('R3 leads on to the devices: both are listed, and the restored one is confirmed', async () => {
  const { key, second } = await withSecondDevice();
  const page = await openToR1(second);
  await enterKey(page, key);
  await seesHeading(page, 'Your messages are back');
  await pressIn(page, 'Devices and recovery key');
  await seesHeading(page, 'Devices and recovery key');
  const rows = dialogOf(page).locator('.df-msg-device');
  await rows
    .filter({ hasText: 'This device' })
    .getByText('Confirmed', { exact: true })
    .waitFor({ timeout: 60_000 });
  await expect.poll(() => rows.count(), { timeout: 60_000 }).toBe(2);
  // The key made this browser one of hers: nothing here is left to confirm.
  await expect
    .poll(() => rows.filter({ hasText: 'Not confirmed' }).count(), { timeout: 60_000 })
    .toBe(0);
  await page.close();
});

it('goes on with a restore after the page was closed in the middle', async () => {
  const { key, roomId, second } = await withSecondDevice();
  const first = await openToR1(second);
  await interruptAt(first, (r) => isKeyDownload(pathOf(r)), 'before');
  await enterKey(first, key);
  await seesHeading(first, 'Getting your messages back');
  await dialogOf(first).getByRole('button', { name: 'Try again' }).waitFor({ timeout: 60_000 });
  await first.close();

  // This device is confirmed by now, but it must not look finished.
  const page = await openApp(second);
  await openDialog(page);
  await seesHeading(page, 'Your messages are back');
  await pressIn(page, 'Done');
  await page.close();
  await readsAfterwards(second, roomId, 'from before');
});

it('saves a message that was never backed up, after a lost answer to the sign-in', async () => {
  const precious = await withPrecious(relay, browsers);
  const { ann, key, roomId } = precious;
  await loseRefresh(precious);
  const before = await openApp(ann);
  await openDialog(before);
  await seesHeading(before, 'Sign in to use messages');
  await dialogOf(before).getByText('Messages stored here are still encrypted.').waitFor();
  await before.close();

  const person = await browsers.signIn(ann.browser, ann.person.email);
  const again = { ...ann, person };
  const page = await openToR1(again);
  await dialogOf(page).getByText('DayFlow had to connect this device').waitFor();
  await enterKey(page, key);
  await seesHeading(page, 'Your messages are back');
  await pressIn(page, 'Done');
  // The app deletes the old store behind the screen, which takes a while on a busy disk.
  const count = `indexedDB.databases().then((all) =>
    all.filter(({ name }) => name.endsWith('::matrix-sdk-crypto')).length)`;
  await eventually(async () => (await page.evaluate(count)) === 1, { timeoutMs: 60_000 });
  await page.close();
  await readsAfterwards(again, roomId, PRECIOUS);
  const stores = (await names(again)).filter((name) => name.endsWith('::matrix-sdk-crypto'));
  expect(stores).toHaveLength(1);
});

it('shows nothing of one person to the next one', async () => {
  const precious = await withPrecious(relay, browsers);
  const { ann, deviceId } = precious;
  await loseRefresh(precious);
  await (await openApp(ann)).waitForLoadState('networkidle');
  const ben = { ...ann, person: await browsers.signIn(ann.browser) };
  const page = await openApp(ben);
  await openDialog(page);
  await seesHeading(page, 'Turn on messages');
  await page.close();
  const tab = await backToTestPage(ben);
  expect(await tab.browser.lab.storedText()).not.toContain(deviceId);
});

it('brings messages back after a deletion that was cancelled', async () => {
  const precious = await withPrecious(relay, browsers);
  const { ann, key, roomId } = precious;
  await ann.browser.page.close();
  expect((await relay.api(ann.person, 'DELETE', 'account')).status).toBeLessThan(300);
  const before = await openApp(ann);
  await openDialog(before);
  await seesHeading(before, 'Your account is set to be deleted');
  await before.close();
  expect((await relay.api(ann.person, 'POST', 'account/delete/cancel')).status).toBeLessThan(300);

  const page = await openToR1(ann);
  await dialogOf(page).getByText('DayFlow had to connect this device').waitFor();
  await enterKey(page, key);
  await seesHeading(page, 'Your messages are back');
  await pressIn(page, 'Done');
  await page.close();
  await readsAfterwards(ann, roomId, PRECIOUS);
});
