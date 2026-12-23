import { type Download, expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import {
  addPage,
  openNotebook,
  pressUntil,
  row,
  saved,
  showTab,
  tab,
  text,
  title,
  tree,
} from './fixtures/notebook.js';

/** Finding pages, the trash, exports, and moving guest content into an account. */

async function write(page: Page, name: string, body: string): Promise<void> {
  await addPage(page, name);
  await text(page).click();
  await page.keyboard.type(body);
  await saved(page);
}

async function contents(file: Download): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

test('search finds words in the text and shows them, never as HTML', async ({ page }) => {
  await openNotebook(page);
  await write(page, 'Rounds', 'Order potassium <b>now</b>');
  await write(page, 'Shopping', 'milk');
  const search = page.getByRole('searchbox', { name: 'Search pages' });
  const results = page.getByRole('list', { name: 'Search results' });
  await search.fill('potas');
  await expect(tab(page).getByText('1 page found')).toBeVisible();
  await expect(results.locator('mark')).toHaveText('potassium');
  await expect(results).toContainText('<b>now</b>');
  await expectCleanAxe(page);
  await results.getByRole('button').click();
  await expect(title(page)).toHaveValue('Rounds');
  await search.fill('zebra');
  await expect(tab(page).getByText('No page matches.')).toBeVisible();
  await search.fill('');
  await expect(row(page, 'Shopping')).toBeVisible();
});

test('pinned pages and tags give shorter lists, which the curtain hides', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Budget');
  await addPage(page, 'Rounds');
  await tab(page).getByRole('button', { name: 'Pin', exact: true }).click();
  await expect(
    page.getByRole('list', { name: 'Pinned pages' }).getByRole('button', { name: 'Rounds' }),
  ).toBeVisible();
  await page.getByLabel('Tags, separated by commas').fill('#clinic, urgent');
  await page.getByLabel('Tags, separated by commas').press('Tab');
  await tab(page).getByRole('button', { name: '#clinic' }).click();
  await expect(
    page.getByRole('list', { name: 'Pages tagged clinic' }).getByRole('button'),
  ).toHaveText(['Rounds']);
  await expect(tree(page)).toHaveCount(0);
  await expectCleanAxe(page);

  await tab(page).getByRole('button', { name: 'New page' }).focus();
  await page.keyboard.press('p');
  await expect(tree(page)).toBeVisible();
  expect(await tab(page).evaluate((el) => el.outerHTML)).not.toMatch(/clinic|Rounds/);
});

test('trashed pages come back with the pages inside them', async ({ page }) => {
  await openNotebook(page);
  await write(page, 'Clinic', 'keep these words');
  await tab(page).getByRole('button', { name: 'Add a page inside Clinic' }).click();
  await expect(title(page)).toHaveValue('');
  await title(page).fill('Inner');
  await expect(row(page, 'Inner')).toBeVisible();
  await row(page, 'Clinic').click();
  await expect(title(page)).toHaveValue('Clinic');
  await tab(page).getByRole('button', { name: 'Move to trash' }).click();
  await expect(tab(page).getByText('No pages yet.')).toBeVisible();

  await openNotebook(page);
  await tab(page).getByRole('button', { name: 'Trash', exact: true }).click();
  const trash = page.getByRole('region', { name: 'Trash' });
  await expect(trash.getByRole('button', { name: 'Back to pages' })).toBeFocused();
  await expect(trash.getByRole('listitem')).toHaveText(/Clinic with 1 page inside/);
  await expectCleanAxe(page);
  await trash.getByRole('button', { name: 'Restore Clinic' }).click();
  await expect(trash).toContainText('The trash is empty.');
  await trash.getByRole('button', { name: 'Back to pages' }).click();
  await expect(tab(page).getByRole('button', { name: 'Trash', exact: true })).toBeFocused();
  await expect(row(page, 'Inner')).toHaveAttribute('aria-level', '2');
  await row(page, 'Clinic').click();
  await expect(text(page)).toHaveText('keep these words');
});

test('a page exports as Markdown and everything exports as JSON', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Protocols');
  await addPage(page, 'Rounds: 3/4');
  await text(page).click();
  await page.keyboard.type('## Plan\nSee [[prot');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/task Call the lab');
  await page.keyboard.press('Enter');
  await expect(text(page).getByRole('button', { name: 'Complete Call the lab' })).toBeVisible();
  const [markdown] = await Promise.all([
    page.waitForEvent('download'),
    tab(page).getByRole('button', { name: 'Export page' }).click(),
  ]);
  expect(markdown.suggestedFilename()).toBe('Rounds 3 4.md');
  expect(await contents(markdown)).toBe(
    '# Rounds: 3/4\n\n## Plan\n\nSee Protocols\n\n- [ ] Call the lab\n',
  );

  // Straight after typing: the export waits for the words to be saved.
  await text(page).press('Control+End');
  await page.keyboard.type('last words');
  const [all] = await Promise.all([
    page.waitForEvent('download'),
    tab(page).getByRole('button', { name: 'Export all' }).click(),
  ]);
  const data = JSON.parse(await contents(all));
  expect(data.pages).toHaveLength(2);
  expect(data.tasks).toHaveLength(1);
  expect(JSON.stringify(data.pages)).toContain('last words');
});

test('after sign-in, guest tasks and pages move only when the user agrees', async ({ page }) => {
  await openNotebook(page);
  await write(page, 'Guest notes', 'written before signing in');
  await showTab(page, 'Tasks');
  await page.getByRole('textbox', { name: 'Add a task' }).fill('Guest task');
  await page.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByRole('grid').getByText('Guest task')).toBeVisible();

  await openNotebook(page, { email: 'someone@example.com' });
  const offer = page.getByText('1 task and 1 page were saved on this device');
  await expect(offer).toBeVisible();
  await expect(tab(page).getByText('No pages yet.')).toBeVisible();
  await showTab(page, 'Tasks');
  await expect(offer).toBeVisible();
  await showTab(page, 'Notebook');
  await page.getByRole('button', { name: 'Move to my account' }).click();
  await expect(page.getByText('Moved 1 task and 1 page to your account')).toBeVisible();
  await expect(offer).toHaveCount(0);
  await expect(title(page)).toHaveValue('Guest notes');
  await expect(text(page)).toHaveText('written before signing in');

  await openNotebook(page);
  await expect(tab(page).getByText('No pages yet.')).toBeVisible();
});

test('the page list works by keyboard on a phone', async ({ page }) => {
  await openNotebook(page, { width: 390 });
  await tab(page).getByRole('button', { name: 'New page' }).click();
  await expect(title(page)).toBeFocused();
  await title(page).fill('Rounds');
  await tab(page).getByRole('button', { name: 'All pages' }).click();
  await expect(tree(page)).toBeVisible();
  await pressUntil(page, 'ArrowDown', 'Rounds');
  await page.keyboard.press('Enter');
  await expect(tab(page).getByRole('button', { name: 'All pages' })).toBeFocused();
  await expect(title(page)).toHaveValue('Rounds');
});

test('a new page takes focus once, not again when the curtain lifts', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Rounds');
  const add = tab(page).getByRole('button', { name: 'New page' });
  await add.focus();
  await page.keyboard.press('p');
  await expect(title(page)).toHaveCount(0);
  await page.keyboard.press('p');
  await expect(title(page)).toHaveValue('Rounds');
  await expect(add).toBeFocused();
});

test('a title typed just before leaving is kept', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Draft');
  page.on('dialog', (dialog) => void dialog.accept());
  await title(page).fill('Final');
  await page.reload();
  await openNotebook(page);
  await expect(title(page)).toHaveValue('Final');
});

test('text typed as a guest in one tab survives a move made in another', async ({
  page,
  context,
}) => {
  await openNotebook(page);
  await write(page, 'Shared', 'start');
  const other = await context.newPage();
  await openNotebook(other, { email: 'someone@example.com' });
  await expect(other.getByRole('button', { name: 'Move to my account' })).toBeVisible();
  await text(page).press('Control+End');
  await page.keyboard.type(' and the last words');
  await other.getByRole('button', { name: 'Move to my account' }).click();
  await expect(title(other)).toHaveValue('Shared');
  await expect(text(other)).toHaveText('start and the last words');
});

test('guest pages written after a first move can be moved too', async ({ page, context }) => {
  await openNotebook(page);
  await addPage(page, 'First');
  const other = await context.newPage();
  await openNotebook(other, { email: 'someone@example.com' });
  const move = other.getByRole('button', { name: 'Move to my account' });
  await move.click();
  await expect(row(other, 'First')).toBeVisible();
  await expect(move).toHaveCount(0);
  await addPage(page, 'Second');
  await move.click();
  await expect(row(other, 'Second')).toBeVisible();
});

test('the tasks listed for a page follow an edit in another tab', async ({ page, context }) => {
  await openNotebook(page);
  await write(page, 'Shared', 'start');
  const other = await context.newPage();
  await openNotebook(other);
  await expect(title(other)).toHaveValue('Shared');
  await text(page).press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/task Call the lab');
  await page.keyboard.press('Enter');
  const list = other.getByRole('region', { name: 'Tasks on this page' });
  await expect(list.getByText('Call the lab')).toBeVisible();
});

test('when storage crashes, the page stays on screen with a warning', async ({ page }) => {
  await page.addInitScript(() => {
    const workers: Worker[] = [];
    const Original = window.Worker;
    window.Worker = class extends Original {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        workers.push(this);
      }
    };
    Object.assign(window, {
      crashWorkers: () => {
        for (const w of workers) w.dispatchEvent(new ErrorEvent('error', { message: 'crashed' }));
      },
    });
  });
  await openNotebook(page);
  await write(page, 'Draft', 'words to keep');
  await page.evaluate(() => (window as unknown as { crashWorkers(): void }).crashWorkers());
  await expect(tab(page).getByText('DayFlow lost its storage')).toBeVisible();
  await expect(text(page)).toHaveText('words to keep');
});
