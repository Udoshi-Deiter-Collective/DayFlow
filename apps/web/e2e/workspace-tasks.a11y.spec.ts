import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { stubNetwork } from './fixtures/routes.js';

/** Hub Tasks tab against the real worker and OPFS database (docs/superpowers specs 2026-12-23). */

async function openTasks(page: Page, query = ''): Promise<void> {
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/hub${query}`);
  await page
    .getByRole('group', { name: 'Hub workspace surface' })
    .getByRole('button', { name: /^Tasks/ })
    .click();
  await expect(tab(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
}

const tab = (page: Page): Locator => page.getByRole('region', { name: 'Tasks', exact: true });
const rows = (page: Page): Locator => tab(page).getByRole('row');
const view = (page: Page, name: RegExp): Locator =>
  page.getByRole('group', { name: 'Task view' }).getByRole('button', { name });
const details = (page: Page): Locator => page.getByRole('complementary', { name: 'Task details' });

async function add(page: Page, text: string): Promise<void> {
  const input = page.getByRole('textbox', { name: 'Add a task' });
  await input.fill(text);
  await input.press('Enter');
  await expect(input).toHaveValue('');
}

test('a task survives a reload, and completing it can be undone', async ({ page }) => {
  await openTasks(page);
  await add(page, 'Call the lab !high #work');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('Call the lab');
  await expect(rows(page)).toContainText('High priority');

  await openTasks(page);
  await expect(rows(page)).toContainText('Call the lab');

  await page.getByRole('button', { name: 'Complete Call the lab' }).click();
  await expect(page.getByText('Nothing is due today.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo: Task completed' }).click();
  await expect(rows(page)).toContainText('Call the lab');
});

test('details save as you type, and deleting closes them', async ({ page }) => {
  await openTasks(page);
  await add(page, 'Draft report');
  await rows(page).click();
  await expect(details(page).getByRole('textbox', { name: 'Title' })).toBeFocused();
  await details(page).getByRole('textbox', { name: 'Notes' }).fill('Ask Sam for figures');
  await details(page).getByRole('combobox', { name: 'Repeat' }).selectOption('weekly');
  await details(page).getByRole('textbox', { name: 'New subtask' }).fill('Collect data');
  await details(page).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(details(page).getByRole('button', { name: 'Collect data' })).toBeVisible();
  await expect(details(page).getByRole('textbox', { name: 'New subtask' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(details(page)).toHaveCount(0);
  await expect(rows(page).first()).toBeFocused();

  await openTasks(page);
  await expect(rows(page)).toContainText('Every week');
  await rows(page).first().click();
  await expect(details(page).getByRole('textbox', { name: 'Notes' })).toHaveValue(
    'Ask Sam for figures',
  );
  await details(page).getByRole('button', { name: 'Delete task' }).click();
  await expect(details(page)).toHaveCount(0);
  await view(page, /^All/).click();
  await expect(page.getByText('No open tasks. Add one above.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo: Task deleted' }).click();
  await expect(rows(page)).toHaveCount(2);
});

test('tasks can be reordered with the keyboard alone', async ({ page }) => {
  await openTasks(page);
  await view(page, /^All/).click();
  for (const title of ['One', 'Two', 'Three']) await add(page, title);
  await expect(rows(page)).toHaveCount(3);

  // The way a keyboard user gets there: into the list, down to the row, across to its handle.
  await rows(page).first().focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(rows(page).nth(2)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Reorder Three' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  const order = async (): Promise<string[]> =>
    (await rows(page).locator('.df-task__title').allInnerTexts()).map((t) => t.trim());
  await expect.poll(order).not.toEqual(['One', 'Two', 'Three']);
  const moved = await order();
  expect(moved.indexOf('Three')).toBeLessThan(2);

  await openTasks(page);
  await view(page, /^All/).click();
  await expect.poll(order).toEqual(moved);
});

test('two tabs share one list, and the second carries on when the first closes', async ({
  context,
}) => {
  test.setTimeout(60_000);
  const a = await context.newPage();
  await openTasks(a);
  const b = await context.newPage();
  await openTasks(b);
  await add(a, 'From the first tab');
  await expect(rows(b)).toContainText('From the first tab');
  await add(b, 'From the second tab');
  await expect(rows(a)).toHaveCount(2);

  await a.close();
  await add(b, 'After the first tab closed');
  await expect(rows(b)).toHaveCount(3);
  await openTasks(b);
  await expect(rows(b)).toHaveCount(3);
});

test('the Privacy Curtain removes task text from the page', async ({ page }) => {
  await openTasks(page);
  await add(page, 'Oncology referral #clinic');
  await expect(rows(page)).toContainText('Oncology referral');
  await tab(page).getByRole('button', { name: 'Export' }).focus();
  await page.keyboard.press('p');
  await expect(tab(page).locator('[data-masked="true"]')).toHaveCount(1);
  const html = await page.content();
  expect(html).not.toContain('Oncology');
  expect(html).not.toContain('#clinic');
  await rows(page).click();
  await expect(details(page)).toHaveCount(0);
});

test('the storage notice stays dismissed', async ({ page }) => {
  // Headless Chromium always declines persistent storage, so the notice shows on the first add.
  await openTasks(page);
  const notice = page.getByText('Your browser may clear saved tasks');
  await add(page, 'First');
  await expect(notice).toBeVisible();
  await page.getByRole('button', { name: 'Got it' }).click();
  await openTasks(page);
  await add(page, 'Second');
  await expect(rows(page)).toHaveCount(2);
  await expect(notice).toHaveCount(0);
});

test('export downloads every open and completed task', async ({ page }) => {
  await openTasks(page);
  await add(page, 'Keep me');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export' }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(/^dayflow-tasks-\d{4}-\d\d-\d\d\.json$/);
  const stream = await file.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  expect(data).toMatchObject({ format: 'dayflow-content', version: 1 });
  expect(data.tasks.map((t: { title: string }) => t.title)).toEqual(['Keep me']);
});

for (const theme of ['emberline-light', 'emberline-dark']) {
  test(`no serious accessibility findings in ${theme}`, async ({ page }) => {
    await openTasks(page, `?theme=${theme}`);
    await expectCleanAxe(page, 'empty Tasks tab');
    await add(page, 'Overdue thing');
    await rows(page).click();
    await details(page).getByLabel('Due date').fill('2026-01-05');
    await expect(rows(page)).toContainText('Overdue');
    await expectCleanAxe(page, 'Tasks tab with details open');
    await page.setViewportSize({ width: 320, height: 800 });
    await expectCleanAxe(page, 'Tasks tab on a phone');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
