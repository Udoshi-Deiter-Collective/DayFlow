import type { Page } from '@playwright/test';
import { expect, it } from 'vitest';
import { useBrowsers } from './browser.js';
import {
  confirmKey,
  dialogOf,
  introduce,
  openApp,
  openDialog,
  pressIn,
  seesChats,
  seesHeading,
} from './browser-app.js';
import { useRealRelay } from './real-relay.js';
import { newEmail } from './relay-harness.js';

/** Two people who have never used messages meet in the app itself. */

const relay = useRealRelay();
const { newDevice } = useBrowsers(relay);

const setUp = async (page: Page, name: string): Promise<void> => {
  await introduce(page, name);
  await confirmKey(page);
  await seesHeading(page, 'Messages are on');
  await pressIn(page, 'Done');
  await seesChats(page);
};
const write = async (page: Page, to: string, text: string): Promise<void> => {
  await page.getByRole('textbox', { name: `Write to ${to}` }).fill(text);
  await page.keyboard.press('Enter');
};
const sees = (page: Page, text: string): Promise<void> =>
  page.locator('.df-chat__text', { hasText: text }).waitFor({ timeout: 90_000 });

it('leads from an invite link to messages in both directions', async () => {
  const [ann, ben] = [await newDevice(newEmail()), await newDevice(newEmail())];
  await ann.browser.page.close();
  await ben.browser.page.close();
  const annsPage = await openApp(ann);
  await openDialog(annsPage);
  await setUp(annsPage, 'Ann');
  await annsPage.getByRole('button', { name: 'Invite someone' }).click();
  await pressIn(annsPage, 'Make invite');
  const link = new URL(await dialogOf(annsPage).getByLabel('Your link').inputValue());
  await pressIn(annsPage, 'Done');

  // The invite survives a whole setup, and is gone from the address at once.
  const bensPage = await openApp(ben, link.pathname + link.hash);
  await dialogOf(bensPage).waitFor();
  expect(new URL(bensPage.url()).hash).toBe('');
  await setUp(bensPage, 'Ben');
  await seesHeading(bensPage, 'Use an invite');
  await pressIn(bensPage, 'Send request');
  await seesHeading(bensPage, 'Request sent');
  await pressIn(bensPage, 'Done');
  await bensPage.keyboard.press('Escape');
  await dialogOf(bensPage).waitFor({ state: 'hidden' });

  await dialogOf(annsPage).getByRole('button', { name: 'Accept Ben' }).click({ timeout: 60_000 });
  await dialogOf(annsPage).getByRole('button', { name: 'Write to Ben' }).click();
  await annsPage.getByText('Ben hasn’t opened this chat yet').waitFor({ timeout: 60_000 });
  const annsField = annsPage.getByRole('textbox', { name: 'Write to Ben' });
  await annsField.fill('Hello Ben');

  await bensPage.locator('.df-chats__row', { hasText: 'Ann' }).click({ timeout: 90_000 });
  await annsPage
    .getByText('Ben hasn’t opened this chat yet')
    .waitFor({ state: 'hidden', timeout: 60_000 });
  // What was typed before is still there. Plan 04-03 also lets it be sent before and wait.
  expect(await annsField.inputValue()).toBe('Hello Ben');
  await annsField.press('Enter');
  await sees(bensPage, 'Hello Ben');
  await write(bensPage, 'Ann', 'Hello Ann');
  await sees(annsPage, 'Hello Ann');

  // The secret of the invite is in no address and no log.
  const secret = link.hash.slice('#invite='.length);
  expect(secret.length).toBeGreaterThan(20);
  for (const { browser } of [ann, ben]) {
    expect(browser.consoleText().includes(secret)).toBe(false);
    expect(browser.requests().some((r) => r.url().includes(secret))).toBe(false);
  }
}, 240_000);
