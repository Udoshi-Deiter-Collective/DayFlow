import type { Locator, Page } from '@playwright/test';
import { expect, it } from 'vitest';
import { addDevice, type Device, openMessenger, turnOn, useBrowsers } from './browser.js';
import { dialogOf, openApp, pressIn, seesChats, seesHeading } from './browser-app.js';
import { useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { text } from './support.js';

/**
 * The person's own devices in the app itself (D1 to D3) and the comparison with one of them
 * (E1 to E4). The first browser runs the app, the second answers from the test page.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

const lab = ({ browser }: Device) => browser.lab;
const rows = (page: Page): Locator => dialogOf(page).locator('.df-msg-device');
const heading = (page: Page, name: RegExp): Promise<void> =>
  dialogOf(page).getByRole('heading', { name, level: 3 }).waitFor({ timeout: 60_000 });

/** Ann's first browser on D1 in the app, with a second browser that nobody has confirmed. */
async function onDevices(): Promise<{
  readonly first: Device;
  readonly second: Device;
  readonly page: Page;
  /** The second browser, as the relay calls it. */
  readonly name: string;
}> {
  const first = await browsers.newDevice();
  await turnOn(first);
  const second = await addDevice(browsers, first);
  await openMessenger(second);
  expect(await lab(second).inspect()).toMatchObject({ thisDevice: 'lacks_keys' });
  await first.browser.page.close();

  const page = await openApp(first);
  await page.getByRole('button', { name: 'DayFlow Messenger' }).first().press('Enter');
  await seesChats(page);
  await page.getByRole('button', { name: 'Messages menu' }).press('Enter');
  await page.getByRole('menuitem', { name: 'Message settings', exact: true }).press('Enter');
  await pressIn(page, 'Devices and recovery key');
  await seesHeading(page, 'Devices and recovery key');
  await rows(page).nth(1).waitFor({ timeout: 60_000 });
  expect(await rows(page).count()).toBe(2);
  await rows(page).filter({ hasText: 'This device' }).getByText('Confirmed').waitFor();
  const other = rows(page).filter({ hasText: 'Not confirmed' });
  await other.waitFor({ timeout: 60_000 });

  // The names are the relay's, not Matrix's.
  const { status, json } = await relay.api(first.person, 'GET', 'messenger/devices');
  expect(status).toBe(200);
  const listed = Array.isArray(json['devices']) ? json['devices'] : [];
  const labels = listed.map((entry: unknown) => text((entry as Record<string, unknown>)['label']));
  expect(labels).toHaveLength(2);
  const name = (
    await other.getByRole('button', { name: /^Check / }).getAttribute('aria-label')
  )?.slice('Check '.length);
  expect(labels).toContain(name);
  return { first, second, page, name: name ?? '' };
}

it('a device that is not mine is signed out of DayFlow from D3', async () => {
  const { first, second, page, name } = await onDevices();
  await pressIn(page, `Check ${name}`);
  await seesHeading(page, 'Is this device yours?');
  await pressIn(page, 'It’s not mine');
  await seesHeading(page, `Sign out ${name}?`);
  // Keeping it changes nothing.
  await pressIn(page, 'Keep it signed in');
  await seesHeading(page, 'Devices and recovery key');
  expect((await relay.api(second.person, 'GET', 'devices/status')).status).toBe(200);

  await pressIn(page, `Sign out ${name}`);
  await seesHeading(page, `Sign out ${name}?`);
  await pressIn(page, 'Sign it out');
  await seesHeading(page, 'Devices and recovery key');
  await dialogOf(page).getByText(`${name} is signed out.`).waitFor({ timeout: 60_000 });
  // It has left DayFlow, not only messages, and the relay lists it no longer.
  expect((await relay.api(second.person, 'GET', 'devices/status')).status).toBe(401);
  await eventually(
    async () => {
      const { json } = await relay.api(first.person, 'GET', 'messenger/devices');
      return Array.isArray(json['devices']) && json['devices'].length === 1;
    },
    { timeoutMs: 60_000 },
  );
  expect((await relay.api(first.person, 'GET', 'devices/status')).status).toBe(200);
});

it('seven emoji on both screens confirm the second browser, and D1 says so', async () => {
  const { second, page, name } = await onDevices();
  await pressIn(page, `Check ${name}`);
  await seesHeading(page, 'Is this device yours?');
  await pressIn(page, 'It’s mine, compare emoji');
  await seesHeading(page, `Compare emoji with ${name}`);
  await pressIn(page, 'Start comparing');

  await eventually(async () => (await lab(second).comparison())?.kind === 'incoming', {
    timeoutMs: 60_000,
  });
  expect(await lab(second).answerComparison('accept')).toBe('done');
  await seesHeading(page, 'Do both screens show the same?');
  await eventually(async () => (await lab(second).comparison())?.kind === 'compare', {
    timeoutMs: 60_000,
  });
  // The same seven, in the same order, with their names for a screen reader.
  const there = await lab(second).comparison();
  const names = there?.kind === 'compare' ? there.emoji.map((emoji) => emoji.name) : [];
  expect(names).toHaveLength(7);
  const shown = await dialogOf(page).getByRole('listitem').allInnerTexts();
  expect(shown).toHaveLength(7);
  for (const [at, emojiName] of names.entries()) expect(shown[at]).toContain(emojiName);

  // One side alone confirms nothing.
  await pressIn(page, 'They are the same');
  expect(await lab(second).inspect()).toMatchObject({ thisDevice: 'lacks_keys' });
  expect(await lab(second).answerComparison('same')).toBe('done');
  await heading(page, / is confirmed$/);
  await pressIn(page, 'Done');
  await seesHeading(page, 'Devices and recovery key');
  await eventually(
    async () => (await rows(page).filter({ hasText: 'Not confirmed' }).count()) === 0,
    {
      timeoutMs: 60_000,
    },
  );
  expect(await rows(page).count()).toBe(2);
  // The confirmed browser gets the keys without the recovery key.
  await eventually(
    async () => {
      const state = await lab(second).inspect();
      return state.kind === 'complete' && state.thisDevice === 'ready';
    },
    { timeoutMs: 120_000 },
  );
});
