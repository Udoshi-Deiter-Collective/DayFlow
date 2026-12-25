import type { Request } from '@playwright/test';
import { expect, it } from 'vitest';
import {
  connectPeople,
  interruptAt,
  isMatrix,
  openMessenger,
  pathOf,
  say,
  startRoom,
  turnOn,
  useBrowsers,
} from './browser.js';
import {
  backToTestPage,
  confirmKey,
  dialogOf,
  introduce,
  openApp,
  openDialog,
  pressIn,
  readKey,
  seesHeading,
} from './browser-app.js';
import { useRealRelay } from './real-relay.js';
import { newEmail } from './relay-harness.js';

/** Messages are turned on in the app itself, by a person who has never used them. */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay);

const isIdentityUpload = (r: Request): boolean => pathOf(r).endsWith('/device_signing/upload');
const isPackage = (r: Request): boolean =>
  /chunk-client-[\w-]+\.js$|rust-crypto|matrix_sdk_crypto/.test(pathOf(r));

it('leads from the button to messages that a contact can read', async () => {
  const ann = await newDevice(newEmail());
  const { browser } = ann;
  await browser.page.close();
  const page = await openApp(ann);
  await openDialog(page);
  await seesHeading(page, 'Turn on messages');
  expect(browser.requests().filter(isPackage)).toEqual([]);
  await introduce(page, 'Ann');

  await seesHeading(page, 'Save your recovery key');
  expect(browser.requests().some(isPackage)).toBe(true);
  const key = await readKey(page);
  await pressIn(page, 'I’ve saved the key');
  await page.keyboard.press('Tab');
  await page.keyboard.type(key.slice(0, 9));
  await page.keyboard.press('Enter');
  await dialogOf(page).getByRole('alert').waitFor();
  expect(browser.requests().filter(isIdentityUpload)).toEqual([]);

  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(key.slice(-9));
  await page.keyboard.press('Enter');
  await seesHeading(page, 'Messages are on');
  expect(browser.requests().filter(isIdentityUpload)).toHaveLength(1);
  await pressIn(page, 'Done');
  await page.close();

  const annsLab = await backToTestPage(ann);
  await openMessenger(annsLab);
  const ben = await newDevice();
  await connectPeople(relay, ann.person, ben.person);
  await turnOn(ben);
  const roomId = await startRoom(annsLab, ben);
  await say(annsLab, ben, roomId, 'Hello Ben');
  await say(ben, annsLab, roomId, 'Hello Ann');

  // Neither the key nor two of its groups in a row, written with or without the space.
  const places = {
    storage: await annsLab.browser.lab.storedText(),
    console: browser.consoleText(),
    requests: browser
      .requests()
      .map((r) => `${r.url()} ${r.postData() ?? ''}`)
      .join('\n'),
  };
  const groups = key.split(' ');
  for (const [place, text] of Object.entries(places)) {
    const found = groups.slice(1).some((group, i) => {
      const pair = [groups[i], group];
      return text.includes(pair.join(' ')) || text.includes(pair.join(''));
    });
    // Not the text itself, which would put the key into the log.
    expect(found, `part of the key in: ${place}`).toBe(false);
  }
});

it('K4 leads on to the devices, where this one is confirmed by the setup itself', async () => {
  const ann = await newDevice(newEmail());
  await ann.browser.page.close();
  const page = await openApp(ann);
  await openDialog(page);
  await seesHeading(page, 'Turn on messages');
  await introduce(page, 'Ann');
  await seesHeading(page, 'Save your recovery key');
  await confirmKey(page);
  await seesHeading(page, 'Messages are on');
  await pressIn(page, 'Devices and recovery key');
  await seesHeading(page, 'Devices and recovery key');
  const rows = dialogOf(page).locator('.df-msg-device');
  await rows
    .filter({ hasText: 'This device' })
    .getByText('Confirmed', { exact: true })
    .waitFor({ timeout: 60_000 });
  expect(await rows.count()).toBe(1);
  await page.close();
});

it('can be finished after the page was closed in the middle', async () => {
  const ann = await newDevice(newEmail());
  await ann.browser.page.close();
  const first = await openApp(ann);
  await openDialog(first);
  await introduce(first, 'Ann');
  const cut = await interruptAt(
    first,
    (r) => isMatrix(r) && r.method() === 'POST' && pathOf(r).endsWith('/room_keys/version'),
    'close',
  );
  const lostKey = await confirmKey(first);
  await cut.happened;

  const page = await openApp(ann);
  await openDialog(page);
  await seesHeading(page, 'Save your recovery key');
  const notice = 'Your last setup didn’t finish. The key you saved then doesn’t work.';
  await dialogOf(page).getByText(notice).waitFor();
  const isSameKey = (await confirmKey(page)) === lostKey;
  expect(isSameKey).toBe(false);
  await seesHeading(page, 'Messages are on');
});

/** Last, because it starts the relay with other settings. */
it('says that messages are not there yet while they are off', async () => {
  const ann = await newDevice(newEmail());
  await ann.browser.page.close();
  await relay.start({ DAYFLOW_MESSENGER_ENABLED: '0' });
  const page = await openApp(ann);
  const dialog = await openDialog(page);
  await dialog.getByText('Messenger isn’t available yet').waitFor();
  expect(ann.browser.requests().filter(isPackage)).toEqual([]);
});
