import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { stubNetwork } from './fixtures/routes.js';

/** Hub Notebook tab against the real worker and OPFS database (docs/superpowers specs 2026-12-23). */

async function openNotebook(
  page: Page,
  { query = '', width = 1440 }: { readonly query?: string; readonly width?: number } = {},
): Promise<void> {
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width, height: 900 });
  await page.goto(`/hub${query}`);
  await page
    .getByRole('group', { name: 'Hub workspace surface' })
    .getByRole('button', { name: 'Notebook' })
    .click();
  await expect(tab(page)).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
}

const tab = (page: Page): Locator => page.getByRole('region', { name: 'Notebook', exact: true });
const tree = (page: Page): Locator => page.getByRole('treegrid', { name: 'Pages' });
const row = (page: Page, name: string): Locator => tree(page).getByRole('row', { name });
const title = (page: Page): Locator => page.getByRole('textbox', { name: 'Page title' });
const text = (page: Page): Locator => page.getByRole('textbox', { name: 'Page text' });
const saved = (page: Page): Promise<void> =>
  expect(tab(page).getByText('Saved', { exact: true })).toBeVisible();

async function addPage(page: Page, name: string): Promise<void> {
  const before = await tree(page).getByRole('row').count();
  await tab(page).getByRole('button', { name: 'New page' }).click();
  await expect(tree(page).getByRole('row')).toHaveCount(before + 1);
  await expect(title(page)).toBeFocused();
  await expect(title(page)).toHaveValue('');
  await title(page).fill(name);
  await expect(row(page, name)).toBeVisible();
}

/** Press a key until focus reaches the element with this name. */
const pressUntil = (page: Page, key: string, name: string): Promise<void> =>
  expect(async () => {
    await page.keyboard.press(key);
    await expect(page.locator(':focus')).toHaveAccessibleName(name, { timeout: 100 });
  }).toPass({ timeout: 5_000, intervals: [0] });

test('a page keeps its title, text and formatting after a reload', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Rounds');
  await text(page).click();
  await page.keyboard.type('Check ');
  await page.getByRole('button', { name: 'Bold' }).click();
  await page.keyboard.type('potassium');
  await saved(page);

  await openNotebook(page);
  await expect(title(page)).toHaveValue('Rounds');
  await expect(text(page)).toHaveText('Check potassium');
  await expect(text(page).locator('strong')).toHaveText('potassium');
});

test('text typed just before switching pages is kept', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'First');
  await text(page).click();
  await page.keyboard.type('quick note');
  await addPage(page, 'Second');
  await expect(text(page)).toHaveText('');
  await row(page, 'First').click();
  await expect(text(page)).toHaveText('quick note');
});

test('pages nest, and move with the keyboard alone', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Alpha');
  await addPage(page, 'Beta');
  await tree(page).getByRole('button', { name: 'Add a page inside Alpha' }).click();
  await expect(title(page)).toHaveValue('');
  await title(page).fill('Inner');
  await expect(row(page, 'Inner')).toHaveAttribute('aria-level', '2');

  // Entering the tree lands on the row used last; arrow keys do the rest, as for any keyboard user.
  await row(page, 'Alpha').focus();
  await pressUntil(page, 'ArrowDown', 'Beta');
  await pressUntil(page, 'ArrowRight', 'Move Beta');
  await page.keyboard.press('Enter');
  await expect(page.locator(':focus')).toHaveAccessibleName(/^Insert/);
  await pressUntil(page, 'ArrowUp', 'Drop on Alpha');
  await page.keyboard.press('Enter');
  await expect(row(page, 'Beta')).toHaveAttribute('aria-level', '2');

  await page.getByRole('button', { name: 'Undo: Page moved' }).click();
  await expect(row(page, 'Beta')).toHaveAttribute('aria-level', '1');
});

test('two tabs edit one page, and the second carries on when the first closes', async ({
  page,
  context,
}) => {
  await openNotebook(page);
  await addPage(page, 'Shared');
  await text(page).click();
  await page.keyboard.type('from one');
  await saved(page);
  const other = await context.newPage();
  await openNotebook(other);
  await expect(text(other)).toHaveText('from one');
  await text(other).click();
  await other.keyboard.press('Control+End');
  await other.keyboard.type(' and two');
  await expect(text(page)).toHaveText('from one and two');

  await page.close();
  await other.keyboard.type(' and more');
  await saved(other);
  await openNotebook(other);
  await expect(text(other)).toHaveText('from one and two and more');
});

test('trashing a page can be undone', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Draft');
  await tab(page).getByRole('button', { name: 'Move to trash' }).click();
  await expect(page.getByText('No pages yet. Add one to start writing.')).toBeVisible();
  await page.getByRole('button', { name: 'Undo: Page moved to trash' }).click();
  await expect(row(page, 'Draft')).toBeVisible();
});

test('a link is checked before it is saved', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Links');
  await text(page).click();
  await page.getByRole('button', { name: 'Link', exact: true }).click();
  const address = page.getByRole('textbox', { name: 'Link address' });
  await address.fill('javascript:alert(1)');
  await address.press('Enter');
  await expect(page.getByText('Enter a web or email address.')).toBeVisible();
  await address.fill('example.org');
  await address.press('Enter');
  await expect(text(page).getByRole('link', { name: 'example.org' })).toHaveAttribute(
    'href',
    'https://example.org/',
  );
});

test('on a phone the page list and the page are separate steps', async ({ page }) => {
  await openNotebook(page, { width: 390 });
  await tab(page).getByRole('button', { name: 'New page' }).click();
  await title(page).fill('Pocket');
  await expect(tree(page)).toBeHidden();
  await page.getByRole('button', { name: 'All pages' }).click();
  await expect(row(page, 'Pocket')).toBeVisible();
  await expect(text(page)).toBeHidden();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('the Privacy Curtain removes page text from the document', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Secret plan');
  await text(page).click();
  await page.keyboard.type('hidden words');
  await saved(page);
  await tab(page).getByRole('button', { name: 'New page' }).focus();
  await page.keyboard.press('p');
  await expect(
    page.getByText('Pages are hidden while the Privacy Curtain is drawn.'),
  ).toBeVisible();
  const html = await tab(page).evaluate((el) => el.outerHTML);
  expect(html).not.toContain('Secret plan');
  expect(html).not.toContain('hidden words');
});

test('typing straight after a toolbar button goes into the page', async ({ page }) => {
  await openNotebook(page);
  await addPage(page, 'Fast');
  await text(page).click();
  // These letters are workspace shortcuts when focus is anywhere else.
  await page.getByRole('button', { name: 'Italic' }).click();
  await page.keyboard.type('pt');
  await expect(text(page).locator('em')).toHaveText('pt');
});

for (const theme of ['emberline-light', 'emberline-dark']) {
  test(`no serious accessibility findings in ${theme}`, async ({ page }) => {
    await openNotebook(page, { query: `?theme=${theme}` });
    await addPage(page, 'Audit');
    await text(page).click();
    await page.getByRole('button', { name: 'Checklist' }).click();
    await page.keyboard.type('item');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Table', exact: true }).click();
    await expect(page.getByRole('toolbar', { name: 'Table' })).toBeVisible();
    await saved(page);
    await expectCleanAxe(page, 'Notebook with a page open');
    await page.setViewportSize({ width: 320, height: 800 });
    await expectCleanAxe(page, 'Notebook on a phone');
  });
}
