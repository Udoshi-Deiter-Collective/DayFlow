import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import {
  addPage,
  openNotebook,
  row,
  saved,
  showTab,
  tab,
  text,
  title,
} from './fixtures/notebook.js';

/** Notebook commands, page links and tasks on pages. */

const menu = (page: Page, name: string): Locator => page.getByRole('listbox', { name });
const active = (page: Page): Locator => page.locator('[role="option"][aria-selected="true"]');
const link = (page: Page, name: string): Locator => text(page).getByRole('button', { name });

test('commands format the page and are announced from the text', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Plan');
  await text(page).click();
  await page.keyboard.type('/');
  await expect(menu(page, 'Commands')).toBeVisible();
  const id = await active(page).getAttribute('id');
  await expect(text(page)).toHaveAttribute('aria-activedescendant', id ?? '');
  await expectCleanAxe(page);

  await page.keyboard.press('ArrowUp');
  await expect(active(page)).toHaveText(/Divider/);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('heading 2');
  await expect(active(page)).toHaveText(/Heading 2/);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Today');
  await expect(text(page).getByRole('heading', { level: 2 })).toHaveText('Today');
  await expect(text(page)).not.toHaveAttribute('aria-activedescendant', /./);

  await page.keyboard.press('Enter');
  await page.keyboard.type('/tab');
  await page.keyboard.press('Tab');
  await expect(text(page).getByRole('table')).toBeVisible();
});

test('a slash stays ordinary text where it should', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Plan');
  await text(page).click();
  await page.keyboard.type('and/or this / that');
  await expect(menu(page, 'Commands')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await page.keyboard.type('/head');
  await expect(menu(page, 'Commands')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page, 'Commands')).toHaveCount(0);
  await expect(text(page)).toContainText('/head');
  await page.keyboard.press('Enter');
  await page.keyboard.type('```');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/etc');
  await expect(menu(page, 'Commands')).toHaveCount(0);
  await expect(text(page).locator('pre')).toHaveText('/etc');
});

test('a command typed in front of existing text leaves that text alone', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Plan');
  await text(page).click();
  await page.keyboard.type('keep these words');
  // ProseMirror ignores a jump to the page start within 200 ms of gaining focus.
  await saved(page);
  await page.keyboard.press('Home');
  await page.keyboard.type('/heading 1');
  await expect(active(page)).toHaveText(/Heading 1/);
  await page.keyboard.press('Enter');
  await expect(text(page).getByRole('heading', { level: 1 })).toHaveText('keep these words');
});

test('leaving the text closes the menu', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Plan');
  await text(page).click();
  await page.keyboard.type('/');
  await expect(menu(page, 'Commands')).toBeVisible();
  await title(page).click();
  await expect(menu(page, 'Commands')).toHaveCount(0);
});

test('page links follow renames, list where they come from and survive the trash', async ({
  page,
}) => {
  await openNotebook(page);
  await addPage(page, 'Protocols');
  await addPage(page, 'Rounds');
  await text(page).click();
  await page.keyboard.type('See [[prot');
  await expect(active(page)).toHaveText(/Protocols/);
  await page.keyboard.press('Enter');
  await expect(link(page, 'Protocols')).toBeVisible();
  await saved(page);

  await link(page, 'Protocols').click();
  await expect(title(page)).toHaveValue('Protocols');
  await title(page).fill('Care protocols');
  await expect(row(page, 'Care protocols')).toBeVisible();
  await tab(page)
    .getByRole('region', { name: 'Linked from' })
    .getByRole('button', { name: 'Rounds' })
    .click();
  await expect(title(page)).toHaveValue('Rounds');
  await expect(link(page, 'Care protocols')).toBeVisible();

  await link(page, 'Care protocols').click();
  await tab(page).getByRole('button', { name: 'Move to trash' }).click();
  await expect(title(page)).toHaveValue('Rounds');
  await expect(text(page)).toContainText('Care protocols (in trash)');
  await expect(link(page, 'Care protocols')).toHaveCount(0);
});

test('a link can create the page it names, inside this one', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Rounds');
  await text(page).click();
  await page.keyboard.type('[[Ward notes]]');
  await expect(active(page)).toHaveText(/Create page: Ward notes/);
  await page.keyboard.press('Enter');
  await expect(link(page, 'Ward notes')).toBeVisible();
  await expect(text(page)).toHaveText('Ward notes');
  await expect(row(page, 'Ward notes')).toHaveAttribute('aria-level', '2');
});

test('a task made on a page is the same task everywhere', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Clinic');
  await text(page).click();
  await page.keyboard.type('/task Call the lab tomorrow 9am');
  await expect(active(page)).toHaveText(/Add task: Call the lab/);
  await page.keyboard.press('Enter');
  await expect(text(page).getByRole('button', { name: 'Call the lab', exact: true })).toBeVisible();
  await expect(text(page)).toContainText('Tomorrow');
  await expect(text(page)).not.toContainText('/task');
  await saved(page);
  await expectCleanAxe(page);

  await text(page).getByRole('button', { name: 'Complete Call the lab' }).click();
  await expect(text(page).getByRole('button', { name: 'Reopen Call the lab' })).toBeVisible();
  await text(page).getByRole('button', { name: 'Reopen Call the lab' }).click();
  await expect(text(page).getByRole('button', { name: 'Complete Call the lab' })).toBeVisible();

  await text(page).getByRole('button', { name: 'Call the lab', exact: true }).click();
  const details = page.getByRole('complementary', { name: 'Task details' });
  await expect(details.getByLabel('Title')).toHaveValue('Call the lab');
  await details
    .getByRole('region', { name: 'On pages' })
    .getByRole('button', { name: 'Clinic' })
    .click();
  await expect(title(page)).toHaveValue('Clinic');

  await text(page).getByRole('button', { name: 'Remove Call the lab from this page' }).click();
  await expect(text(page)).not.toContainText('Call the lab');
  await saved(page);
  await showTab(page, 'Tasks');
  await page.getByRole('button', { name: 'All', exact: true }).last().click();
  await expect(page.getByRole('grid').getByText('Call the lab')).toBeVisible();
});

test('an existing task can be linked, and says so when it is deleted', async ({ page }) => {
  await openNotebook(page);
  await showTab(page, 'Tasks');
  await page.getByRole('textbox', { name: 'Add a task' }).fill('Order gloves');
  await page.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByRole('grid').getByText('Order gloves')).toBeVisible();
  await showTab(page, 'Notebook');
  await addPage(page, 'Supplies');
  await text(page).click();
  await page.keyboard.type('/link a task');
  await page.keyboard.press('Enter');
  await page.keyboard.type('glov');
  await expect(active(page)).toHaveText(/Order gloves/);
  await page.keyboard.press('Enter');
  await saved(page);
  await text(page).getByRole('button', { name: 'Order gloves', exact: true }).click();
  await page.getByRole('button', { name: 'Delete task' }).click();
  await showTab(page, 'Notebook');
  await expect(text(page)).toContainText('This task was deleted');
});
