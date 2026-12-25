import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, showState } from './fixtures/messenger.js';

/** The way back with the recovery key: R1 to R3 and L1. */

const KEY = 'EsT7 k2Pq 9aBc dW4x 7hJm N3rt YuZ8 pLq2 bVc6 Xw5e Rt9K mNb4';
const heading = (page: Page, name: string) =>
  messenger(page).getByRole('heading', { name, level: 3 });
const field = (page: Page) => messenger(page).getByLabel('Recovery key');

const STATES = [
  'R1',
  'R1&other=1',
  'R1-cleared',
  'R1-mismatch',
  'R1-again',
  'R2',
  'R2-paused',
  'R3',
  'R3-partly',
  'L1',
];
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`every restore screen is clean: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const state of STATES) {
        await showState(page, state, `&theme=${theme}`);
        const label = `${state}, ${theme}, ${width}`;
        await expectCleanAxe(page, label);
        await expectFits(page, label);
        await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
      }
    });
  }
}

test('a wrong key stays in the field, and the right one brings the messages back', async ({
  page,
}) => {
  await showState(page, 'restore-flow');
  await expect(heading(page, 'Enter your recovery key')).toBeFocused();
  await expect(messenger(page).getByRole('button', { name: 'Use another device' })).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect(field(page)).toHaveAttribute('autocomplete', 'off');
  await expect(field(page)).toHaveAttribute('autocapitalize', 'none');
  await expect(field(page)).toHaveAttribute('spellcheck', 'false');
  for (const [typed, problem] of [
    ['EsT7', 'This key has 4 characters. A full key has 48.'],
    [KEY.replace('E', 'e'), 'This key doesn’t open these messages.'],
  ] as const) {
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type(typed);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await expect(messenger(page).getByRole('alert')).toContainText(problem);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue(typed);
  }
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(KEY);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(heading(page, 'Getting your messages back')).toBeFocused();
  await expect(messenger(page).getByRole('status')).toHaveText('About 40% done');
  await expect(heading(page, 'Your messages are back')).toBeFocused();
  expect(await page.content()).not.toContain('EsT7');
  expect(await page.title()).not.toBe('settled');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Closed')).toBeVisible();
  await expect(page).toHaveTitle('settled');
});

test('a click outside closes only while the field is empty', async ({ page }) => {
  await showState(page, 'restore-flow');
  await field(page).fill('half a key');
  await page.mouse.click(5, 5);
  await expect(field(page)).toHaveValue('half a key');
  await field(page).fill('');
  await page.mouse.click(5, 5);
  await expect(page.getByText('Closed')).toBeVisible();

  await showState(page, 'restore-flow');
  await field(page).fill('half a key');
  await page.keyboard.press('Escape');
  await expect(page.getByText('Closed')).toBeVisible();
  expect(await page.content()).not.toContain('half a key');
});

test('a pause can be ended, and what was lost is said', async ({ page }) => {
  await showState(page, 'restore-flow', '&end=paused');
  await field(page).fill(KEY);
  await messenger(page).getByRole('button', { name: 'Open my messages' }).click();
  await expect(messenger(page).getByRole('status')).toHaveText(
    'Paused. DayFlow continues when it can reach the server.',
  );
  await messenger(page).getByRole('button', { name: 'Try again' }).click();
  await expect(heading(page, 'Your messages are back')).toBeFocused();

  await showState(page, 'restore-flow', '&end=partly');
  await field(page).fill(KEY);
  await messenger(page).getByRole('button', { name: 'Open my messages' }).click();
  await expect(heading(page, 'Most of your messages are back')).toBeFocused();
  await expect(messenger(page)).toContainText('only on this device couldn’t be saved');
});

test('without the key, L1 comes before anything is given up', async ({ page }) => {
  await showState(page, 'restore-flow');
  await messenger(page).getByRole('button', { name: 'I don’t have my key' }).click();
  await expect(heading(page, 'Look for your key first')).toBeFocused();
  await messenger(page).getByRole('button', { name: 'Enter my key' }).click();
  await expect(field(page)).toBeVisible();
  await messenger(page).getByRole('button', { name: 'I don’t have my key' }).click();
  await messenger(page).getByRole('button', { name: 'I have no key and no device' }).click();
  // The relay is asked first, and nothing is given up before the last step.
  await expect(heading(page, 'Start again without your old messages?')).toBeFocused();
  await expect(messenger(page)).toContainText('Nothing is deleted until the last step.');
  await messenger(page).getByRole('button', { name: 'Keep looking for my key' }).click();
  await expect(heading(page, 'Look for your key first')).toBeFocused();
});
