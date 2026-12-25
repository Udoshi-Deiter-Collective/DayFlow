import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { STATES_URL } from './fixtures/slot.js';

/** The shared pieces under the messenger's screens, on the page with prepared states. */

test.use({ baseURL: STATES_URL });

const show = async (page: Page, state: string, theme: 'light' | 'dark' = 'light') => {
  await page.goto(`/?state=${state}&theme=${theme}`);
  await expect(page.getByRole('dialog', { name: 'DayFlow Messenger' })).toBeVisible();
};
const field = (page: Page) => page.getByLabel('Recovery key');

for (const theme of ['light', 'dark'] as const) {
  test(`a dialog with a field has no axe findings: ${theme}`, async ({ page }) => {
    for (const state of ['field', 'field-error']) {
      await show(page, state, theme);
      await expectCleanAxe(page, `${state}, ${theme}`);
    }
  });
}

test('a field links its hint and its error, and says nothing of an error without one', async ({
  page,
}) => {
  await show(page, 'field-error');
  await expect(field(page)).toHaveJSProperty('tagName', 'TEXTAREA');
  await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(field(page)).toHaveAccessibleDescription(
    '12 groups of 4 characters. There is a typing error in this key.',
  );
  await expect(page.getByRole('alert')).toHaveText('There is a typing error in this key.');

  await show(page, 'field');
  // Exactly what encrypted sync had before the field was shared.
  const html = await field(page).evaluate((el) =>
    (el.parentElement?.outerHTML ?? '').replaceAll(el.id, 'ID'),
  );
  expect(html).toBe(
    '<div class="df-tasks__field"><label for="ID">Recovery key</label>' +
      '<input id="ID" class="df-tasks__input" autocomplete="off" spellcheck="false" aria-describedby="ID-hint" type="text" value="">' +
      '<p id="ID-hint" class="df-tasks__hint">12 groups of 4 characters.</p></div>',
  );
});

test('a click outside closes the dialog only where nothing can be lost', async ({ page }) => {
  await show(page, 'field');
  await page.mouse.click(5, 5);
  await expect(page.getByText('Closed')).toBeVisible();

  for (const close of [
    () => page.keyboard.press('Escape'),
    () => page.getByRole('button', { name: 'Close dialog' }).click(),
  ]) {
    await show(page, 'field-error');
    await field(page).fill('half a key');
    await page.mouse.click(5, 5);
    await expect(field(page)).toHaveValue('half a key');
    await close();
    await expect(page.getByText('Closed')).toBeVisible();
  }
});

test('hidden text and the warning icon work without the stylesheet of the Hub', async ({
  page,
}) => {
  await show(page, 'field-error');
  const hidden = await page.getByText('Warning:').boundingBox();
  expect([hidden?.width, hidden?.height]).toEqual([1, 1]);
  await expect(page.locator('p svg path')).toHaveCount(3);
});
