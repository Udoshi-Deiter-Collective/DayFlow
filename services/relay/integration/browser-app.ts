import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect } from 'vitest';
import { type Device, PAGE_ORIGIN } from './browser.js';
import { required } from './support.js';

/**
 * The web app as built, in a browser that is signed in already. It takes the place of the test page
 * under the same origin, so both share the sign-in and the encryption store.
 */

const APP_DIR = required('MESSENGER_IT_APP_DIR');

export async function openApp({ browser, person }: Device, address = '/'): Promise<Page> {
  const { context } = browser;
  await context.unrouteAll();
  // To Chromium a page that a route has answered comes from the internet, not from this machine.
  await context.grantPermissions(['local-network-access'], { origin: PAGE_ORIGIN });
  await context.route(`${PAGE_ORIGIN}/**`, async (route, request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/v1/')) {
      // Everybody has an address of their own, or together they use up what one address may do.
      const headers = { ...request.headers(), 'x-forwarded-for': person.remoteAddress };
      return route.continue({ headers }).catch(() => undefined);
    }
    // A service worker would answer in place of this route.
    if (pathname === '/sw.js') return route.fulfill({ status: 404 });
    // The server answers every page of the app with the same file.
    const isPage = path.extname(pathname) === '';
    const file = path.join(APP_DIR, isPage ? 'index.html' : path.normalize(pathname));
    const answer = existsSync(file) ? { path: file } : { status: 404 };
    // It only fails if the page has been closed in the meantime.
    return route.fulfill(answer).catch(() => undefined);
  });
  const page = await context.newPage();
  await page.addInitScript((accountId: string) => {
    localStorage.setItem('df_alpha_live_account', accountId);
  }, person.accountId);
  await page.goto(new URL(address, PAGE_ORIGIN).href);
  return page;
}

/** The test page again. The app has to be closed, because one page owns the messenger. */
export async function backToTestPage({ browser, person }: Device): Promise<Device> {
  await browser.context.unrouteAll();
  const tab = await browser.newTab();
  return { person, browser: { ...browser, ...tab } };
}

export const dialogOf = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'DayFlow Messenger' });

export async function openDialog(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'DayFlow Messenger' }).first().press('Enter');
  await dialogOf(page).waitFor();
  return dialogOf(page);
}

/** The page with the chats, once messages work on this device. */
export const seesChats = (page: Page): Promise<void> =>
  page.getByRole('navigation', { name: 'Chats' }).waitFor({ timeout: 60_000 });

/** A failure names what the page shows in place of what was expected. */
export async function orSays<T>(page: Page, wanted: string, waiting: Promise<T>): Promise<T> {
  try {
    return await waiting;
  } catch {
    const shown = await page
      .locator('body')
      .innerText()
      .catch(() => 'nothing: the page is closed');
    throw new Error(`Not there: ${wanted}. The page shows: ${shown.slice(0, 1200)}`);
  }
}

export const seesHeading = (page: Page, name: string): Promise<void> =>
  orSays(
    page,
    `the heading "${name}"`,
    dialogOf(page).getByRole('heading', { name, level: 3 }).waitFor({ timeout: 60_000 }),
  );

/** From K1. Reads the key from the screen, as a person would. */
export async function readKey(page: Page): Promise<string> {
  const groups = dialogOf(page).locator('.df-msg__key [aria-hidden="true"]');
  await groups.first().waitFor();
  const key = (await groups.allInnerTexts()).map((group) => group.trim()).join(' ');
  expect(key).toMatch(/^(\w{4} ){11}\w{4}$/);
  return key;
}

export const pressIn = (page: Page, name: string): Promise<void> =>
  dialogOf(page).getByRole('button', { name, exact: true }).press('Enter');

/** From K1 through K2, with the right confirmation. */
export async function confirmKey(page: Page): Promise<string> {
  const key = await readKey(page);
  await pressIn(page, 'I’ve saved the key');
  await page.keyboard.press('Tab');
  await page.keyboard.type(key.slice(-9));
  await page.keyboard.press('Enter');
  return key;
}

/** T1 to T3, with the keyboard only. */
export async function introduce(page: Page, name: string): Promise<void> {
  await seesHeading(page, 'Turn on messages');
  await pressIn(page, 'Start setup');
  await seesHeading(page, 'Choose the name people see');
  await page.keyboard.press('Tab');
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await seesHeading(page, 'Choose your age group');
  await dialogOf(page).getByLabel('18 or older').press('Space');
  await pressIn(page, 'Continue');
}
