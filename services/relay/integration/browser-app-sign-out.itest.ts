import type { Locator, Page } from '@playwright/test';
import { expect, it } from 'vitest';
import {
  connectPeople,
  type Device,
  interruptAt,
  openMessenger,
  PAGE_ORIGIN,
  pathOf,
  reads,
  startRoom,
  turnOn,
  useBrowsers,
} from './browser.js';
import { backToTestPage, openApp, readKey } from './browser-app.js';
import { backedUp, loseRefresh, withPrecious } from './browser-stores.js';
import { synapseSql, useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';

/** A chosen sign-out deletes the messages in this browser, and only once it has worked. */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

const MARK = 'dayflow-messenger-sign-out';
const question = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Sign out', exact: true });
const press = (within: Page | Locator, name: string): Promise<void> =>
  within.getByRole('button', { name, exact: true }).press('Enter');

const fromMenu = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: /menu/i }).first().press('Enter');
  await page.getByRole('menuitem', { name: 'Sign out' }).press('Enter');
};
const inAccount = (name: string) => async (page: Page) => {
  await page.getByRole('button', { name: /menu/i }).first().press('Enter');
  await page.getByRole('menuitem', { name: 'Account & devices' }).press('Enter');
  await press(page.getByRole('dialog', { name: 'Account & devices' }), name);
};
const onLoginPage = async (page: Page): Promise<void> => {
  await page.goto(`${PAGE_ORIGIN}/#login`);
  await page.reload();
  await press(page, 'Sign out');
};

/** Every trace of the messenger in this browser. */
const left = (page: Page): Promise<readonly string[]> =>
  // As text, because the types of this folder know no IndexedDB.
  page.evaluate<readonly string[]>(`(async () =>
    [...Object.keys(localStorage), ...(await indexedDB.databases()).map(({ name }) => name)]
      .filter((name) => /messenger|matrix/.test(name)))()`);
async function expectNothingLeft(page: Page, device: Device): Promise<void> {
  // It stays open until everything is deleted. On the login page the heading is there from the start.
  await question(page).waitFor({ state: 'hidden', timeout: 60_000 });
  await page.locator('.df-auth-head h1').waitFor();
  expect(await left(page)).toEqual([]);
  await page.reload();
  await page.waitForLoadState('networkidle');
  expect(await left(page)).toEqual([]);
  // The relay ends the Matrix session itself. Asking for it here could end a newer one.
  expect(
    device.browser
      .requests()
      .filter((r) => r.method() === 'DELETE' && pathOf(r) === '/v1/messenger/session'),
  ).toEqual([]);
}
const sessionHasEnded = (userId: string, deviceId: string) =>
  eventually(
    async () =>
      Number(
        await synapseSql(
          `SELECT count(*) FROM access_tokens WHERE user_id = '${userId}' AND device_id = '${deviceId}'`,
        ),
      ) === 0,
    { timeoutMs: 60_000 },
  );
/** Somebody whose messages are on, and whose test page is closed. */
async function withMessages() {
  const ann = await browsers.newDevice();
  const key = await turnOn(ann);
  const ids = await ann.browser.lab.ids();
  await ann.browser.page.close();
  return { ann, key, ids };
}

it.each<[string, (page: Page) => Promise<void>]>([
  ['the menu', fromMenu],
  ['Account & devices', inAccount('Sign out')],
  ['this device in the list', inAccount('Sign out device')],
  ['the login page', onLoginPage],
])('leaves nothing after a sign-out from %s', async (_name, choose) => {
  const { ann, ids } = await withMessages();
  const page = await openApp(ann);
  await choose(page);
  await question(page).waitFor();
  expect(await left(page)).not.toEqual([]);
  await press(question(page), 'Sign out and lose them');
  await expectNothingLeft(page, ann);
  await sessionHasEnded(ids.userId, ids.deviceId);
});

it('deletes nothing if the sign-out never arrived, and everything if its answer was lost', async () => {
  const { ann } = await withMessages();
  const page = await openApp(ann);
  await fromMenu(page);
  const never = await interruptAt(page, (r) => pathOf(r) === '/v1/auth/logout', 'before');
  await press(question(page), 'Sign out and lose them');
  await question(page).getByRole('alert').getByText('Nothing was deleted').waitFor();
  expect(await left(page)).not.toContain(MARK);
  await never.restore();
  await press(question(page), 'Stay signed in');
  await page.close();
  const tab = await backToTestPage(ann);
  await openMessenger(tab);
  await tab.browser.page.close();

  const again = await openApp(ann);
  await fromMenu(again);
  const lost = await interruptAt(again, (r) => pathOf(r) === '/v1/auth/logout', 'lost');
  await press(question(again), 'Sign out and lose them');
  await lost.happened;
  await expectNothingLeft(again, ann);
});

it('finishes at the next start if the page was closed in the middle', async () => {
  const { ann } = await withMessages();
  const page = await openApp(ann);
  await fromMenu(page);
  const closed = await interruptAt(page, (r) => pathOf(r) === '/v1/auth/logout', 'close');
  await press(question(page), 'Sign out and lose them').catch(() => undefined);
  await closed.happened;
  const next = await openApp(ann);
  await eventually(async () => (await left(next)).length === 0, { timeoutMs: 60_000 });
});

it('deletes what another tab has open', async () => {
  const ann = await browsers.newDevice();
  await turnOn(ann);
  const page = await openApp(ann);
  await fromMenu(page);
  await question(page).getByText('We can’t reach your backup right now.').waitFor();
  await press(question(page), 'Sign out and lose them');
  await expectNothingLeft(page, ann);
});

it('deletes a store that was kept after an unclear end too', async () => {
  const precious = await withPrecious(relay, browsers);
  const { ann } = precious;
  await loseRefresh(precious);
  const again = { ...ann, person: await browsers.signIn(ann.browser, ann.person.email) };
  const page = await openApp(again);
  await eventually(async () => (await left(page)).includes('dayflow-messenger-note'));
  await fromMenu(page);
  await press(question(page), 'Sign out and lose them');
  await expectNothingLeft(page, again);
});

it('leads someone without the key to a new one, and signs nobody out', async () => {
  const { ann, key, ids } = await withMessages();
  const page = await openApp(ann);
  await fromMenu(page);
  await question(page)
    .getByText('Your backup is done. You can continue.')
    .waitFor({ timeout: 60_000 });
  await press(question(page), 'Continue');
  await press(question(page), 'Make a new recovery key');

  // The question is gone, and the messages page asks why. Nothing was deleted or ended.
  const dialog = page.getByRole('dialog', { name: 'DayFlow Messenger' });
  await dialog.getByRole('heading', { name: 'Why do you need a new key?' }).waitFor();
  expect(new URL(page.url()).pathname).toBe('/messages');
  expect(await left(page)).not.toEqual([]);
  const tokens = await synapseSql(
    `SELECT count(*) FROM access_tokens WHERE user_id = '${ids.userId}' AND device_id = '${ids.deviceId}'`,
  );
  expect(Number(tokens)).toBeGreaterThan(0);

  await press(dialog, 'I lost my key');
  const spaceless = (text: string): string => text.replace(/\s+/g, '');
  const shown = spaceless(await readKey(page));
  expect(shown).toHaveLength(48);
  expect(shown).not.toBe(spaceless(key));
});

it('waits for the key of a message that came while the messenger was closed', async () => {
  const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
  await connectPeople(relay, ann.person, ben.person);
  const key = await turnOn(ann);
  await turnOn(ben);
  const { userId } = await ann.browser.lab.ids();
  const roomId = await startRoom(ann, ben);
  await ann.browser.page.close();
  expect(await backedUp(userId)).toBe(0);
  await ben.browser.lab.send(roomId, 'while you were away');

  const page = await openApp(ann);
  await fromMenu(page);
  await question(page)
    .getByText('Your backup is done. You can continue.')
    .waitFor({ timeout: 60_000 });
  expect(await backedUp(userId)).toBeGreaterThan(0);
  await press(question(page), 'Continue');
  await press(question(page), 'I have my key, sign out');
  await expectNothingLeft(page, ann);
  await page.close();

  const back = { ...ann, person: await browsers.signIn(ann.browser, ann.person.email) };
  const tab = await backToTestPage(back);
  await openMessenger(tab);
  await tab.browser.lab.restore(key);
  await reads(tab.browser, roomId, 'while you were away');
});
