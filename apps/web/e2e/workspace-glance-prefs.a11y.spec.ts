import { expect, type Locator, type Page, test } from '@playwright/test';
import { fakeLive } from './fixtures/live.js';
import { openNotebook } from './fixtures/notebook.js';

/** What is chosen in Glance stays chosen, here and on another device; and Speak is never silent. */

const EMAIL = 'someone@example.com';
const drawer = (page: Page): Locator =>
  page.getByRole('dialog', { name: 'Glance personal assistant' });
const openGlance = async (page: Page): Promise<void> => {
  await expect(page.getByRole('group', { name: 'Hub workspace surface' })).toBeVisible();
  await page.locator(':focus').evaluateAll((els) => {
    for (const el of els) (el as HTMLElement).blur();
  });
  await page.keyboard.press('g');
  await expect(drawer(page)).toBeVisible();
};

test('Pro and Web survive closing at once, a reload, and reach another device', async ({
  page,
  browser,
}) => {
  let memory: unknown = { v: 4, prefs: { modelMode: 'fast', webSearch: 'auto' } };
  let revision = 1;
  const cloud = (target: Page): Promise<unknown> =>
    target.route('**/v1/assistant/memory', (route) => {
      if (route.request().method() === 'PUT') {
        memory = (route.request().postDataJSON() as { memory: unknown }).memory;
        revision += 1;
      }
      return route.fulfill({ json: { memory, revision: `r${revision}`, updatedAt: null } });
    });

  await openNotebook(page, { email: EMAIL });
  await fakeLive(page);
  await cloud(page);
  await openGlance(page);
  await drawer(page).getByRole('button', { name: 'Flash' }).click();
  await drawer(page)
    .getByRole('button', { name: /Web: auto/ })
    .click();
  await page.keyboard.press('Escape'); // Sooner than the usual wait before sending.
  // A slow machine sends the first choice on its own, before the second is made.
  await expect.poll(() => memory).toMatchObject({ prefs: { modelMode: 'deep', webSearch: 'on' } });

  await page.reload();
  await openGlance(page);
  await expect(drawer(page).getByRole('button', { name: 'Pro' })).toBeVisible();
  await expect(drawer(page).getByRole('button', { name: /Web: on/ })).toBeVisible();

  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const other = await context.newPage();
  await openNotebook(other, { email: EMAIL });
  await fakeLive(other);
  await cloud(other);
  await openGlance(other);
  await expect(drawer(other).getByRole('button', { name: 'Pro' })).toBeVisible();
  await expect(drawer(other).getByRole('button', { name: /Web: on/ })).toBeVisible();
  await context.close();
});

test('Speak says at once that it is getting ready, can be stopped, and admits a failure', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'speechSynthesis', { value: undefined });
  });
  await openNotebook(page, { email: EMAIL });
  await fakeLive(page);
  let release = (): void => {};
  await page.route('**/v1/assistant/tts', async (route) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.fulfill({ status: 502, json: {} }).catch(() => {});
  });
  await openGlance(page);
  await drawer(page).getByRole('textbox', { name: 'Message Glance' }).fill('/help');
  await page.keyboard.press('Enter');
  const speak = drawer(page).getByRole('button', { name: 'Read message aloud' }).last();
  const stop = drawer(page).getByRole('button', { name: 'Stop reading message aloud' });
  await speak.click();
  await expect(drawer(page).getByText('Getting ready to read aloud…')).toBeVisible();
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(page.getByText('could not be read aloud')).toHaveCount(0);
  await speak.click();
  await expect(stop).toBeVisible();
  await page.waitForTimeout(200);
  release();
  await expect(page.getByText('could not be read aloud')).toBeVisible();
});
