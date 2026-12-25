import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { expectFits, messenger, STATES_URL, showState } from './fixtures/messenger.js';

/** M5: groups, on the page with prepared data. */

const STATES = [
  ...['M5-new', 'M5-invited', 'M5-invited&refused=1', 'M5-details', 'M5-details-mine'],
  ...[
    'M5-details-maker-left',
    'M5-leave',
    'M5-leave-two',
    'M5-details&masked=1',
    'M5-new&masked=1',
  ],
];
for (const theme of ['light', 'dark'] as const) {
  for (const width of [1280, 320]) {
    test(`every screen is clean: ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const state of STATES) {
        await page.goto(`${STATES_URL}/?state=${state}&theme=${theme}`);
        const label = `${state}, ${theme}, ${width}`;
        await expect(messenger(page).getByRole('heading', { level: 3 })).toBeFocused();
        await expectCleanAxe(page, label);
        await expectFits(page, label);
      }
    });
  }
}

const press = (page: Page, name: string) =>
  messenger(page).getByRole('button', { name, exact: true }).click();
const asked = (page: Page) => page.locator('[data-asked]');

test('a group is made with the keyboard, and what is missing is said', async ({ page }) => {
  const dialog = await showState(page, 'M5-new');
  await expect(dialog).toContainText('Everyone in the group sees the names of all the others');
  await press(page, 'Make group');
  await expect(dialog).toContainText('Give the group a name.');
  await expect(dialog).toContainText('Choose at least one person.');
  await dialog.getByLabel('Name of the group').focus();
  await page.keyboard.type('Hiking');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await expect(dialog.getByRole('status')).toHaveText('1 person chosen');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await expect(dialog.getByRole('status')).toHaveText('2 people chosen');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(asked(page)).toHaveText('create Hiking: ben, tom');
  await expect(page.getByText('Closed')).toBeVisible();
});

test('a refusal names nobody and keeps what was typed', async ({ page }) => {
  const dialog = await showState(page, 'M5-new', '&refused=1');
  await dialog.getByLabel('Name of the group').fill('Hiking');
  await dialog.getByRole('checkbox', { name: 'Ben' }).check();
  await press(page, 'Make group');
  await expect(dialog.getByRole('alert')).toHaveText(
    'This group can’t be made with these people right now. Nobody was invited.',
  );
  await expect(dialog.getByLabel('Name of the group')).toHaveValue('Hiking');
});

test('the details show who is there, and only the maker can remove', async ({ page }) => {
  const dialog = await showState(page, 'M5-details');
  await expect(dialog.getByRole('listitem')).toContainText([
    'You',
    'Ann',
    'Ben',
    'Lea · Not a contact',
    'Tom · Invited',
    '1 more person is invited',
  ]);
  await expect(dialog).toContainText('Made by Ann · 6 people');
  await press(page, 'More about Ben');
  await expect(dialog.getByRole('heading', { name: 'Ben' })).toBeFocused();
  const names = await dialog.locator('.df-msg__actions button').allTextContents();
  expect(names).toEqual(['Back', 'Write', 'Report', 'Block']);
  await press(page, 'Back');
  await press(page, 'More about Lea');
  expect(await dialog.locator('.df-msg__actions button').allTextContents()).toEqual([
    'Back',
    'Block',
  ]);

  await showState(page, 'M5-details-mine');
  await press(page, 'More about Ben');
  await press(page, 'Remove from group');
  await expect(asked(page)).toHaveText('remove ben');

  await showState(page, 'M5-details-maker-left');
  await expect(dialog).toContainText('Ann made this group and has left.');
  await expect(dialog).toContainText('You can’t write in this group right now.');
});

test('everybody can rename a group, with the keyboard, and a failure changes nothing', async ({
  page,
}) => {
  const dialog = await showState(page, 'M5-details');
  await press(page, 'Rename');
  await expect(dialog.getByRole('heading', { name: 'Rename group' })).toBeFocused();
  const name = dialog.getByLabel('Name of the group');
  await expect(name).toHaveValue('Hiking group');
  await expectCleanAxe(page);
  // The same name, and no name, are no new name.
  await name.press('Enter');
  await expect(dialog.getByText('The group has this name already.')).toBeVisible();
  await name.fill('   ');
  await name.press('Enter');
  await expect(dialog.getByText('Give the group a name.')).toBeVisible();
  await expect(asked(page)).toHaveText('');
  await name.fill('Hiking 2027');
  await name.press('Enter');
  await expect(asked(page)).toHaveText('rename Hiking 2027');
  await expect(dialog.getByRole('heading', { name: 'Hiking group' })).toBeFocused();

  await showState(page, 'M5-details', '&refused=1');
  await press(page, 'Rename');
  await dialog.getByLabel('Name of the group').fill('Other');
  await press(page, 'Save name');
  await expect(dialog.getByRole('alert')).toHaveText('The name wasn’t changed. Try again later.');
  await expect(dialog.getByLabel('Name of the group')).toHaveValue('Other');
  await press(page, 'Back');
  await expect(dialog.getByRole('heading', { name: 'Hiking group' })).toBeFocused();

  // Under the curtain there is no name to change.
  await showState(page, 'M5-details', '&masked=1');
  await press(page, 'Rename');
  await expect(dialog.getByLabel('Name of the group')).toHaveCount(0);
  await expect(dialog).not.toContainText('Hiking');
});

test('people are added later, and a refusal is said', async ({ page }) => {
  const dialog = await showState(page, 'M5-details', '&refused=1');
  await press(page, 'Add people');
  await expect(dialog.getByRole('checkbox')).toHaveCount(1);
  await dialog.getByRole('checkbox').check();
  await press(page, 'Add people');
  await expect(dialog.getByRole('alert')).toContainText('can’t be added right now.');
  await expect(asked(page)).toHaveText('invite maria');
});

test('leaving: "Stay" comes first, and a failure leaves everything', async ({ page }) => {
  const dialog = await showState(page, 'M5-leave', '&refused=1');
  await expect(dialog).toContainText('Leave “Hiking group”?');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Stay' })).toBeFocused();
  await press(page, 'Leave group');
  await expect(dialog.getByRole('alert')).toHaveText('This didn’t work. Try again later.');
  await expect(page.getByText('Open', { exact: true })).toBeAttached();
  await showState(page, 'M5-leave-two');
  await expect(dialog).toContainText('Maria stays your contact.');
  await press(page, 'Leave chat');
  await expect(page.getByText('Closed')).toBeVisible();
});

test('the Privacy Curtain hides every name', async ({ page }) => {
  for (const state of [
    'M5-new',
    'M5-invited',
    'M5-details-maker-left',
    'M5-leave',
    'M5-leave-two',
  ]) {
    const dialog = await showState(page, state, '&masked=1');
    await expect(dialog).not.toContainText(/Ann|Ben|\bLea\b|Maria|Sam|Hiking/);
  }
});
