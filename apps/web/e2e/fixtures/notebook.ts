import { expect, type Locator, type Page } from '@playwright/test';
import type { TestRelay } from './relay.js';
import { stubNetwork } from './routes.js';

/** Drives the Hub Notebook tab against the real worker and OPFS database. */

export async function openNotebook(
  page: Page,
  {
    query = '',
    width = 1440,
    email,
    relay = {},
    connect,
  }: {
    readonly query?: string;
    readonly width?: number;
    /** Open as this signed-in account instead of as a guest. */
    readonly email?: string;
    /** More relay answers for a signed-in account, by the end of the path. */
    readonly relay?: Readonly<Record<string, unknown>>;
    /** Sign in through a running relay instead. */
    readonly connect?: Pick<TestRelay, 'signIn'>;
  } = {},
): Promise<void> {
  await stubNetwork(page);
  if (connect !== undefined) await connect.signIn(page);
  else if (email !== undefined) {
    // The rest of the relay is down, not refusing: a 401 would sign the account out again.
    await page.route('**/v1/**', (route) => {
      const { pathname } = new URL(route.request().url());
      const answer: unknown = pathname.endsWith('/auth/refresh')
        ? {
            accessToken: 'e2e-token',
            account: { id: 'acct-e2e', email, displayName: 'Test' },
            deviceStatus: 'approved',
          }
        : pathname.endsWith('/auth/providers')
          ? { email: true }
          : (Object.entries(relay).find(([end]) => pathname.endsWith(end))?.[1] ?? null);
      return route.fulfill({
        status: answer === null ? 503 : 200,
        contentType: 'application/json',
        body: JSON.stringify(answer ?? { error: 'unavailable' }),
      });
    });
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/hub${email === undefined && connect === undefined ? query : '?oauth=ok'}`);
  await showTab(page, 'Notebook');
  await expect(tab(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
}

export const tab = (page: Page): Locator =>
  page.getByRole('region', { name: 'Notebook', exact: true });
export const tree = (page: Page): Locator => page.getByRole('treegrid', { name: 'Pages' });
export const row = (page: Page, name: string): Locator => tree(page).getByRole('row', { name });
export const title = (page: Page): Locator => page.getByRole('textbox', { name: 'Page title' });
export const text = (page: Page): Locator => page.getByRole('textbox', { name: 'Page text' });
export const saved = (page: Page): Promise<void> =>
  expect(tab(page).getByText('Saved', { exact: true })).toBeVisible();

export async function addPage(page: Page, name: string): Promise<void> {
  const before = await tree(page).getByRole('row').count();
  await tab(page).getByRole('button', { name: 'New page' }).click();
  await expect(tree(page).getByRole('row')).toHaveCount(before + 1);
  await expect(title(page)).toBeFocused();
  await expect(title(page)).toHaveValue('');
  await title(page).fill(name);
  await expect(row(page, name)).toBeVisible();
}

/** Press a key until focus reaches the element with this name. */
export const pressUntil = (page: Page, key: string, name: string): Promise<void> =>
  expect(async () => {
    await page.keyboard.press(key);
    await expect(page.locator(':focus')).toHaveAccessibleName(name, { timeout: 100 });
  }).toPass({ timeout: 5_000, intervals: [0] });

export const showTab = (
  page: Page,
  name: 'Notebook' | 'Tasks' | 'Mail' | 'Calendar',
): Promise<void> =>
  page.getByRole('group', { name: 'Hub workspace surface' }).getByRole('button', { name }).click();
