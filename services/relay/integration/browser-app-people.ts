import type { Locator, Page } from '@playwright/test';
import { expect } from 'vitest';
import { type Browsers, type Device, PAGE_ORIGIN } from './browser.js';
import { confirmKey, dialogOf, introduce, pressIn, seesChats, seesHeading } from './browser-app.js';
import { eventually, newEmail } from './relay-harness.js';

/** People in the app as built, behind the web server of the live site, and what they do there. */

export const LONG = 90_000;

export interface Someone {
  readonly device: Device;
  readonly page: Page;
}

/** Signed in, set up, and at the chats. */
export async function setUpPerson(
  newDevice: Browsers['newDevice'],
  name: string,
  before: (device: Device) => Promise<void> = async () => undefined,
): Promise<Someone> {
  const device = await newDevice(newEmail());
  const { context, page } = device.browser;
  await context.addInitScript((accountId: string) => {
    localStorage.setItem('df_alpha_live_account', accountId);
  }, device.person.accountId);
  await before(device);
  await page.goto(`${PAGE_ORIGIN}/messages`);
  await introduce(page, name);
  await confirmKey(page);
  await seesHeading(page, 'Messages are on');
  await pressIn(page, 'Done');
  await seesChats(page);
  return { device, page };
}

export const list = (page: Page): Locator => page.getByRole('navigation', { name: 'Chats' });
export const row = (page: Page, name: string): Locator =>
  list(page)
    .locator('.df-chats__row')
    .filter({ has: page.locator('.df-chats__name', { hasText: name }) });
export const chat = (page: Page): Locator => page.locator('.df-chat');
export const message = (page: Page, content: string): Locator =>
  chat(page).locator('.df-chat__message').filter({ hasText: content }).last();
export const open = async (page: Page, name: string): Promise<void> => {
  await row(page, name).click({ timeout: LONG });
  await chat(page).getByRole('heading', { name, level: 2 }).waitFor();
};
export const write = async (page: Page, content: string): Promise<void> => {
  await page.getByRole('textbox').fill(content);
  await page.keyboard.press('Enter');
};
export const sees = (page: Page, content: string): Promise<void> =>
  message(page, content).waitFor({ timeout: LONG });
/** Gone to the server, so that it can be answered, reported or deleted. */
export const isSent = (page: Page, content: string): Promise<unknown> =>
  eventually(async () => !/Sending|Waiting/.test(await message(page, content).innerText()), {
    timeoutMs: LONG,
  });
export const choose = async (
  page: Page,
  menu: Locator,
  ...entries: readonly string[]
): Promise<void> => {
  await menu.click();
  for (const name of entries) await page.getByRole('menuitem', { name, exact: true }).click();
};
export const closeDialog = async (page: Page): Promise<void> => {
  await page.keyboard.press('Escape');
  await dialogOf(page).waitFor({ state: 'hidden' });
};

/** The link of a new invite, as the screen shows it. The dialog stays on that screen. */
export async function makeLink(page: Page): Promise<string> {
  // From the contacts if they are open, else from the page.
  if (await dialogOf(page).isVisible()) await pressIn(page, 'Invite someone');
  else await page.getByRole('button', { name: 'Invite someone' }).first().click();
  await pressIn(page, 'Make invite');
  return dialogOf(page).getByLabel('Your link').inputValue();
}

/** The second one opens the link, the first one accepts. Ends with the first one's contacts open. */
export async function meetByLink(
  from: Page,
  to: Page,
  toName: string,
  link?: string,
): Promise<void> {
  const address = link ?? (await makeLink(from));
  await pressIn(from, 'Done');
  await to.goto(address);
  await seesHeading(to, 'Use an invite');
  expect(new URL(to.url()).hash).toBe('');
  await pressIn(to, 'Send request');
  await seesHeading(to, 'Request sent');
  await closeDialog(to);
  await dialogOf(from)
    .getByRole('button', { name: `Accept ${toName}` })
    .click({ timeout: LONG });
  await dialogOf(from)
    .getByRole('button', { name: `Write to ${toName}` })
    .waitFor({ timeout: LONG });
}

/** A chat of two in which both have written, so that nothing waits for anybody. */
export async function chatOfTwo(
  [from, fromName]: readonly [Page, string],
  [to, toName]: readonly [Page, string],
): Promise<void> {
  await dialogOf(from)
    .getByRole('button', { name: `Write to ${toName}` })
    .click();
  await chat(from).waitFor({ timeout: LONG });
  await write(from, `Hello ${toName}`);
  await open(to, fromName);
  await sees(to, `Hello ${toName}`);
  await write(to, `Hello ${fromName}`);
  await sees(from, `Hello ${fromName}`);
}
