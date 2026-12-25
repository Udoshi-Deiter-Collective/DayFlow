import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { messenger, ok, openApp, STATES_URL } from './fixtures/messenger.js';

/** The chats are a window over the workspace. Minimized, it goes back to its button. */

const OFF = { 'GET /v1/messenger/status': ok({ available: false }) };
const box = (page: Page): Locator => page.getByRole('dialog', { name: 'Messenger', exact: true });
const opener = (page: Page): Locator => page.getByRole('button', { name: 'Open the window' });
const minimize = (page: Page): Locator => box(page).getByRole('button', { name: 'Minimize' });
const row = (page: Page, name: string): Locator =>
  page.locator('.df-chats__row').filter({ has: page.getByText(name, { exact: true }) });
const field = (page: Page): Locator => page.getByRole('textbox');
const show = async (page: Page, more = ''): Promise<void> => {
  await page.goto(`${STATES_URL}/?state=M1-window&more=1${more}`);
  await expect(box(page)).toBeVisible();
};

for (const theme of ['light', 'dark'] as const) {
  for (const [width, height] of [
    [1280, 800],
    [320, 640],
  ] as const) {
    test(`the window is clean and fits: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await show(page, `&theme=${theme}`);
      await row(page, 'Maria').click();
      await expect(field(page)).toBeVisible();
      await expectCleanAxe(page, `window, ${theme}, ${width}`);
      const place = await box(page).boundingBox();
      expect(place?.width).toBeLessThan(width);
      expect(place?.height).toBeLessThan(height);
      // The writing field is inside, not below the edge.
      const writing = await field(page).boundingBox();
      expect((writing?.y ?? 0) + (writing?.height ?? 0)).toBeLessThan(
        (place?.y ?? 0) + (place?.height ?? 0),
      );
    });
  }
}

test('minimized and opened again, the same chat and the unsent text are there', async ({
  page,
}) => {
  await show(page);
  await minimize(page).click();
  await expect(box(page)).toHaveCount(0);
  await opener(page).click();
  await row(page, 'Maria').click();
  await field(page).fill('Not sent yet');
  await minimize(page).click();
  await expect(box(page)).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
  await opener(page).click();
  await expect(page.getByRole('region', { name: 'Chat with Maria', exact: true })).toBeVisible();
  await expect(field(page)).toHaveValue('Not sent yet');
});

test('Escape goes one step back at a time: dialog, chat, window', async ({ page }) => {
  await show(page);
  await minimize(page).click();
  await opener(page).click();
  await row(page, 'Maria').click();
  await expect(field(page)).toBeFocused();
  await page.getByRole('button', { name: 'Messages menu' }).click();
  await expect(page.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  await expect(field(page)).toBeVisible();

  await page.getByRole('button', { name: 'Contacts' }).click();
  await expect(messenger(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(messenger(page)).toHaveCount(0);
  await expect(field(page)).toBeVisible();

  await field(page).focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('.df-chat')).toHaveCount(0);
  await expect(box(page)).toBeVisible();
  await expect(row(page, 'Maria')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(box(page)).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
});

test('in the app it opens over the view that is there, also from its address', async ({ page }) => {
  await openApp(page, OFF);
  await page.getByRole('button', { name: 'Hub', exact: true }).click();
  await expect(page).toHaveURL(/\/hub$/);
  const button = page.getByRole('button', { name: 'DayFlow Messenger' }).first();
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await button.click();
  await expect(messenger(page)).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(page).toHaveURL(/\/hub$/);
  await page.keyboard.press('Escape');
  await expect(messenger(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(page).toHaveURL(/\/hub$/);

  await page.goto('/messages');
  await expect(messenger(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(messenger(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/overview$/);
});
