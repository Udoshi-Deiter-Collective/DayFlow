import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, STATES_URL, showState } from './fixtures/messenger.js';

/** M6: block, remove, report and the message settings, on the page with prepared data. */

const STATES = [
  ...['M6-block', 'M6-block-many', 'M6-block-none', 'M6-block-unknown', 'M6-remove', 'M6-report'],
  ...['M6-settings', 'M6-block&masked=1', 'M6-report&masked=1'],
];
const press = (page: Page, name: string) =>
  messenger(page).getByRole('button', { name, exact: true }).click();
const asked = (page: Page) => page.locator('[data-asked]');
const heading = (page: Page) => messenger(page).getByRole('heading', { level: 3 });
const fillReport = async (page: Page): Promise<void> => {
  await messenger(page).getByLabel('A threat or violence').check();
  await messenger(page).getByLabel('What happened?').fill('He won’t stop.');
  await press(page, 'Look at the report');
  await expect(heading(page)).toHaveText('This goes to DayFlow (2 of 2)');
};

for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`every screen is clean: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const check = async (label: string): Promise<void> => {
        await expect(heading(page)).toBeFocused();
        await expectCleanAxe(page, `${label}, ${theme}, ${width}`);
        await expectFits(page, `${label}, ${theme}, ${width}`);
      };
      for (const state of STATES) {
        await page.goto(`${STATES_URL}/?state=${state}&theme=${theme}`);
        await check(state);
      }
      await showState(page, 'M6-report', `&theme=${theme}`);
      await messenger(page).getByRole('checkbox').last().check();
      await fillReport(page);
      await check('step 2');
      await showState(page, 'M6-settings', `&theme=${theme}`);
      await press(page, 'Blocked people');
      await check('blocked people');
    });
  }
}

test('a block says what follows, and hides the chats only after the relay said yes', async ({
  page,
}) => {
  const dialog = await showState(page, 'M6-block-many');
  await expect(dialog).toContainText('Hiking group (5 people)');
  await expect(dialog).not.toContainText('Group 9');
  await press(page, 'Show all 9');
  await expect(dialog).toContainText('Group 9 (9 people)');
  const names = await dialog.locator('.df-msg__actions button').allTextContents();
  expect(names).toEqual(['Cancel', 'Report first', 'Block and leave 9 chats']);
  await press(page, 'Block and leave 9 chats');
  await expect(heading(page)).toHaveText('Ben is blocked');
  await expect(asked(page)).toHaveText('block; hide !1,!2,!3,!4,!5,!6,!7,!8,!9');

  await showState(page, 'M6-block', '&refused=1&offline=1');
  await press(page, 'Block and leave 3 chats');
  await expect(dialog.getByRole('alert')).toHaveText('You need a connection to block someone.');
  await expect(asked(page)).toHaveText('block');
});

test('without a list, or without shared chats, a block still works', async ({ page }) => {
  const dialog = await showState(page, 'M6-block-unknown');
  await expect(dialog).toContainText('You also leave any other chat or group you share.');
  await press(page, 'Block');
  await expect(heading(page)).toHaveText('Ben is blocked');
  await showState(page, 'M6-block-none');
  await expect(dialog).not.toContainText('leave');
});

test('"Report first" comes back to the block', async ({ page }) => {
  const dialog = await showState(page, 'M6-block');
  await press(page, 'Report first');
  await expect(heading(page)).toHaveText('Report Ben (1 of 2)');
  await fillReport(page);
  await press(page, 'Send report');
  await expect(heading(page)).toHaveText('Report sent');
  await press(page, 'Block Ben');
  await expect(heading(page)).toHaveText('Block Ben?');
  await expect(dialog.getByRole('button', { name: 'Block and leave 3 chats' })).toBeVisible();
});

test('removing has one text for everyone', async ({ page }) => {
  const dialog = await showState(page, 'M6-remove');
  await expect(dialog).toContainText('You may also leave larger groups you share:');
  await expect(dialog).not.toContainText('Chat with');
  await press(page, 'Remove Tom');
  await expect(asked(page)).toHaveText('remove; removed');
});

test('the preview equals what is sent, also if the message is deleted meanwhile', async ({
  page,
}) => {
  const dialog = await showState(page, 'M6-report');
  await expect(dialog.getByRole('checkbox')).toHaveCount(5);
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(1);
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveAccessibleName(
    /^Ben, .*Give me your address/,
  );
  await page.evaluate(() => window.dispatchEvent(new Event('deleted')));
  await press(page, 'Look at the report');
  await expect(dialog.getByRole('alert')).toHaveText('Choose what it is about.');
  await fillReport(page);
  const box = dialog.getByRole('region', { name: 'What is sent' });
  await expect(box).toContainText('Give me your address or I’ll find it myself.');
  await page.mouse.click(5, 5);
  await expect(box).toBeVisible();

  // A change afterwards makes other bytes, and the preview shows them.
  await press(page, 'Back');
  await dialog.getByRole('checkbox').last().check();
  await press(page, 'Look at the report');
  await expect(box).toContainText('2 messages');
  await expect(box).toContainText('Shortened. Only this part is sent.');
  const texts = await box.locator('.df-msg-preview__text').allTextContents();
  await press(page, 'Send report');
  await expect(heading(page)).toHaveText('Report sent');
  const sent = JSON.parse((await asked(page).textContent()) ?? '') as {
    readonly category: string;
    readonly messages: readonly { readonly text: string }[];
  };
  expect(sent.messages.map(({ text }) => text)).toEqual(texts);
  expect(sent.category).toBe('threat');
});

test('a report that is not taken says why, and all choices stay', async ({ page }) => {
  for (const [more, text] of [
    ['&answer=too_large', 'This report is too large. Choose fewer messages.'],
    ['&answer=limit', 'You’ve sent as many reports as one day allows. Try again tomorrow.'],
    ['&answer=failed&offline=1', 'You need a connection to send a report. Your choices stay here.'],
  ] as const) {
    const dialog = await showState(page, 'M6-report', more);
    await fillReport(page);
    await press(page, 'Send report');
    await expect(dialog.getByRole('alert')).toHaveText(text);
    await press(page, 'Back');
    await expect(dialog.getByLabel('What happened?')).toHaveValue('He won’t stop.');
    await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(1);
  }
});

test('earlier messages can be shown and chosen', async ({ page }) => {
  const dialog = await showState(page, 'M6-report');
  await press(page, 'Show earlier messages');
  await expect(dialog.getByRole('checkbox')).toHaveCount(15);
  await press(page, 'Show earlier messages');
  await expect(dialog.getByRole('checkbox')).toHaveCount(17);
  await expect(dialog.getByRole('button', { name: 'Show earlier messages' })).toBeHidden();
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(1);
});

test('the settings: read marks, and unblocking', async ({ page }) => {
  const dialog = await showState(page, 'M6-settings');
  await expect(dialog.getByRole('button', { name: 'Devices and recovery key' })).toBeHidden();
  await dialog.getByRole('switch').press('Space');
  await expect(dialog.getByRole('switch')).not.toBeChecked();
  await expect(asked(page)).toHaveText('read marks false');
  await press(page, 'Blocked people');
  await press(page, 'Unblock Ben');
  await expect(dialog).toContainText('Unblocking doesn’t make Ben a contact again.');
  await press(page, 'Unblock');
  await expect(heading(page)).toHaveText('Blocked people');
  await expect(dialog.getByRole('listitem')).toHaveCount(1);
  await showState(page, 'M6-settings', '&refused=1');
  await press(page, 'Blocked people');
  await expect(dialog.getByRole('alert')).toHaveText('This didn’t work. Try again later.');
});

test('the Privacy Curtain hides names and texts', async ({ page }) => {
  for (const state of ['M6-block', 'M6-remove', 'M6-report', 'M6-settings']) {
    const dialog = await showState(page, state, '&masked=1');
    await expect(dialog).not.toContainText(/Ben|Tom|Sam|Hiking|address/);
  }
});
