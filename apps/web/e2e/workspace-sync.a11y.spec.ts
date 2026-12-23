import AxeBuilder from '@axe-core/playwright';
import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  addPage,
  openNotebook,
  row,
  saved,
  showTab,
  tab,
  text,
  tree,
} from './fixtures/notebook.js';
import { startRelay, type TestRelay } from './fixtures/relay.js';

/** Encrypted sync between two browsers with separate storage, through the real relay code. */

const PASS = 'four unrelated words here';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
let relay: TestRelay;
test.beforeEach(async () => {
  relay = await startRelay('sync@example.com');
});
test.afterEach(async ({ browser }) => {
  // The pages keep syncing for as long as they are open, so they close before the relay does.
  await Promise.all(browser.contexts().map((context) => context.close()));
  await relay.close();
});

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Encrypted sync' });
const syncButton = (page: Page, name: string) =>
  tab(page).getByRole('button', { name, exact: true });

const newDevice = async (browser: Browser, width = 1440): Promise<Page> => {
  const page = await (await browser.newContext()).newPage();
  await openNotebook(page, { connect: relay, width });
  return page;
};

const choosePassphrase = async (
  page: Page,
  passphrase: string,
  finish: string,
): Promise<string> => {
  const d = dialog(page);
  await d.getByLabel('New sync passphrase').fill(passphrase);
  await d.getByLabel('Repeat the passphrase').fill(passphrase);
  await d.getByRole('button', { name: 'Continue' }).click();
  const groups = await d.getByTestId('recovery-code').locator('span').allInnerTexts();
  await d.getByLabel('To confirm, type the last group').fill(groups.at(-1) ?? '');
  await d.getByRole('button', { name: finish }).click();
  await expect(d.getByText('Everything is synced')).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Escape');
  return groups.join('-');
};
const setUp = async (page: Page): Promise<string> => {
  await syncButton(page, 'Sync').click();
  return choosePassphrase(page, PASS, 'Turn on sync');
};
const unlock = async (page: Page, button: string, typed: string): Promise<void> => {
  await syncButton(page, button).click();
  await dialog(page).getByLabel('Sync passphrase or recovery code').fill(typed);
  await dialog(page).getByRole('button', { name: 'Unlock sync' }).click();
  await expect(dialog(page).getByText('Everything is synced')).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press('Escape');
};
const syncNow = async (page: Page): Promise<void> => {
  await syncButton(page, 'Synced').click();
  await dialog(page).getByRole('button', { name: 'Sync now' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Sync now' })).toBeEnabled();
  await page.keyboard.press('Escape');
};

test('pages, text, files and tasks reach a second device, and the server sees none of it', async ({
  browser,
}) => {
  const a = await newDevice(browser);
  await addPage(a, 'Lisbon itinerary');
  await text(a).click();
  await a.keyboard.type('Tram twenty-eight at dawn');
  const chooser = a.waitForEvent('filechooser');
  await a.getByRole('button', { name: 'Add image or file' }).click();
  await (await chooser).setFiles({ name: 'passport-scan.png', mimeType: 'image/png', buffer: PNG });
  await expect(a.getByRole('img', { name: 'passport-scan.png' })).toBeVisible();
  await saved(a);
  await setUp(a);

  const b = await newDevice(browser);
  await expect(tree(b)).toHaveCount(0);
  await unlock(b, 'Unlock sync', PASS);
  await row(b, 'Lisbon itinerary').click();
  await expect(text(b)).toContainText('Tram twenty-eight at dawn');
  await expect(b.getByRole('img', { name: 'passport-scan.png' })).toBeVisible();

  // Both write in the same open page.
  await text(b).getByText('Tram twenty-eight').click();
  // For under 200 ms after a page is first clicked, the editor ignores a key that moves the caret.
  await b.waitForTimeout(300);
  await b.keyboard.press('Home');
  await b.keyboard.type('Bring water. ');
  await saved(b);
  await showTab(b, 'Tasks');
  await b.getByRole('textbox', { name: 'Add a task' }).fill('Renew the travel visa');
  await b.keyboard.press('Enter');
  await expect(b.getByRole('row', { name: /Renew the travel visa/ })).toBeVisible();
  await showTab(b, 'Notebook');
  await syncNow(b);
  await syncNow(a);
  await expect(text(a)).toContainText('Bring water. Tram twenty-eight at dawn');
  await showTab(a, 'Tasks');
  await a.getByRole('button', { name: 'All', exact: true }).click();
  await expect(a.getByRole('row', { name: /Renew the travel visa/ })).toBeVisible();

  const wire = relay.sent();
  const readable = Buffer.concat([
    wire,
    ...(wire.toString('latin1').match(/[A-Za-z0-9+/]{24,}={0,2}/g) ?? []).map((s) =>
      Buffer.from(s, 'base64'),
    ),
  ]);
  expect(wire.length).toBeGreaterThan(1_000);
  for (const secret of ['Lisbon', 'Tram', 'passport', 'visa', 'image/png', 'pages', PASS]) {
    expect(readable.includes(secret), secret).toBe(false);
  }
  expect(readable.includes(PNG.subarray(0, 16))).toBe(false);
});

test('sync survives a reload, a lost connection and a changed passphrase', async ({ browser }) => {
  const a = await newDevice(browser);
  await addPage(a, 'First');
  const code = await setUp(a);
  const b = await newDevice(browser);
  await unlock(b, 'Unlock sync', code.toLowerCase());
  await expect(row(b, 'First')).toBeVisible();

  await b.reload();
  await showTab(b, 'Notebook');
  await expect(tab(b)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
  await expect(syncButton(b, 'Synced')).toBeVisible({ timeout: 20_000 });

  relay.setOnline(false);
  await addPage(b, 'Written offline');
  await expect(syncButton(b, 'Sync paused')).toBeVisible({ timeout: 10_000 });
  relay.setOnline(true);
  await b.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(syncButton(b, 'Synced')).toBeVisible();
  await syncNow(a);
  await expect(row(a, 'Written offline')).toBeVisible();

  await syncButton(a, 'Synced').click();
  await dialog(a).getByRole('button', { name: 'Change passphrase' }).click();
  await choosePassphrase(a, 'a very different phrase', 'Change passphrase');
  await addPage(a, 'After the change');
  await syncNow(a);
  await b.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(syncButton(b, 'Unlock sync')).toBeVisible();
  await expect(row(b, 'First')).toBeVisible();
  await syncButton(b, 'Unlock sync').click();
  await dialog(b).getByLabel('Sync passphrase or recovery code').fill(PASS);
  await dialog(b).getByRole('button', { name: 'Unlock sync' }).click();
  await expect(dialog(b).getByRole('alert')).toHaveText(/does not match/);
  await b.keyboard.press('Escape');
  await unlock(b, 'Unlock sync', 'a very different phrase');
  await expect(row(b, 'After the change')).toBeVisible();

  // Deleting the copy asks first and leaves both devices' pages alone.
  await syncButton(a, 'Synced').click();
  await dialog(a).getByRole('button', { name: 'Delete the synced copy…' }).click();
  await dialog(a).getByRole('button', { name: 'Yes, delete the synced copy' }).click();
  await expect(dialog(a).getByLabel('New sync passphrase')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(row(a, 'After the change')).toBeVisible();
  await b.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(syncButton(b, 'Sync')).toBeVisible();
  await expect(row(b, 'After the change')).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`the sync dialog is accessible on a phone, ${theme}`, async ({ browser }) => {
    const page = await newDevice(browser, 390);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    const check = async (): Promise<void> => {
      const { violations } = await new AxeBuilder({ page }).include('dialog').analyze();
      expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual(
        [],
      );
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    };
    await syncButton(page, 'Sync').click();
    const d = dialog(page);
    await d.getByLabel('New sync passphrase').fill('short');
    await d.getByRole('button', { name: 'Continue' }).click();
    await expect(d.getByRole('alert')).toHaveText('Use at least 12 characters.');
    await check();
    await d.getByLabel('New sync passphrase').fill(PASS);
    await d.getByLabel('Repeat the passphrase').fill(PASS);
    await d.getByRole('button', { name: 'Continue' }).click();
    await check();
    await d.getByLabel('To confirm, type the last group').fill('AAAAA');
    await d.getByRole('button', { name: 'Turn on sync' }).click();
    await expect(d.getByRole('alert')).toHaveText(/not the last group/);
    const last = await d.getByTestId('recovery-code').locator('span').last().innerText();
    await d.getByLabel('To confirm, type the last group').fill(last);
    await d.getByRole('button', { name: 'Turn on sync' }).click();
    await expect(d.getByText('Everything is synced')).toBeVisible({ timeout: 20_000 });
    await check();
    await d.getByRole('button', { name: 'Turn off on this device' }).click();
    await expect(d.getByLabel('Sync passphrase or recovery code')).toBeVisible();
    await check();
  });
}
