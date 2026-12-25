import type { Page } from '@playwright/test';
import { expect, it } from 'vitest';
import {
  addDevice,
  connectPeople,
  type Device,
  openMessenger,
  say,
  startRoom,
  textsIn,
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
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { masterKey } from './start-again.js';

/**
 * "Use another device" in the app itself, on a browser that has no key (L1, E1 to E4, D-11). Such
 * a browser can confirm nothing by itself: it is offered the devices that Ann's identity signed,
 * and the emoji decide. The first browser answers from the test page.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

const lab = ({ browser }: Device) => browser.lab;
const heading = (page: Page, name: RegExp): Promise<void> =>
  dialogOf(page).getByRole('heading', { name, level: 3 }).waitFor({ timeout: 60_000 });

it('a new browser without the key compares emoji with the first one, and gets the earlier messages', async () => {
  const [first, ben] = [await browsers.newDevice(), await browsers.newDevice()];
  await connectPeople(relay, first.person, ben.person);
  await turnOn(first);
  await turnOn(ben);
  const roomId = await startRoom(first, ben);
  await say(ben, first, roomId, 'before the new browser');
  const { userId } = await lab(first).ids();
  const identity = await masterKey(userId);
  const second = await addDevice(browsers, first);
  await second.browser.page.close();

  const page = await openApp(second);
  await openDialog(page);
  await seesHeading(page, 'Enter your recovery key');
  await pressIn(page, 'I don’t have my key');
  await seesHeading(page, 'Look for your key first');
  // The first browser is named, although this one holds no key that could confirm it.
  await pressIn(page, 'Use this device');
  await heading(page, /^Compare emoji with /);
  await pressIn(page, 'Start comparing');

  await eventually(async () => (await lab(first).comparison())?.kind === 'incoming', {
    timeoutMs: 60_000,
  });
  expect(await lab(first).answerComparison('accept')).toBe('done');
  await seesHeading(page, 'Do both screens show the same?');
  await eventually(async () => (await lab(first).comparison())?.kind === 'compare', {
    timeoutMs: 60_000,
  });
  const there = await lab(first).comparison();
  const names = there?.kind === 'compare' ? there.emoji.map((emoji) => emoji.name) : [];
  expect(names).toHaveLength(7);
  const shown = await dialogOf(page).getByRole('listitem').allInnerTexts();
  expect(shown).toHaveLength(7);
  for (const [at, emojiName] of names.entries()) expect(shown[at]).toContain(emojiName);

  await pressIn(page, 'They are the same');
  expect(await lab(first).answerComparison('same')).toBe('done');
  await heading(page, / is confirmed$/);
  await pressIn(page, 'Done');

  // Nothing was started again: the identity is the one from before, and the keys come over.
  expect(await masterKey(userId)).toBe(identity);
  // The keys come over while the app is open. Until then it asks for the recovery key.
  const chats = page.getByRole('navigation', { name: 'Chats' });
  await eventually(
    async () => {
      if (await chats.isVisible()) return true;
      await page.keyboard.press('Escape');
      await dialogOf(page).waitFor({ state: 'hidden' });
      await openDialog(page);
      return chats.waitFor({ timeout: 8_000 }).then(
        () => true,
        () => false,
      );
    },
    { timeoutMs: 180_000 },
  );
  await page.close();
  const back = await backToTestPage(second);
  await openMessenger(back);
  await eventually(
    async () => {
      const state = await lab(back).inspect();
      return state.kind === 'complete' && state.thisDevice === 'ready';
    },
    { timeoutMs: 120_000 },
  );
  // The key of the backup came with the keys of the identity: no recovery key is asked for.
  await eventually(async () => (await lab(back).continueRestore()) === 'restored', {
    timeoutMs: 120_000,
  });
  await eventually(
    async () => (await textsIn(back.browser, roomId)).includes('before the new browser'),
    { timeoutMs: 120_000 },
  );
  expect((await lab(back).ownDevices())?.every((device) => device.confirmed)).toBe(true);

  // The app opens the chats without asking for the key.
  await back.browser.page.close();
  const again = await openApp(back);
  await openDialog(again);
  await seesChats(again);
}, 300_000);
