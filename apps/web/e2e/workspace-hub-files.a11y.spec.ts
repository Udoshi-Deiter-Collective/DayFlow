import { expect, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { stubNetwork } from './fixtures/routes.js';

/** The Workspace tab's recent files, shown as desktop icons rather than rows. */

const G = 'application/vnd.google-apps';
const LONG = 'Quarterly outcomes review with every site and appendix, final version 12.pdf';
const DRIVE: ReadonlyArray<readonly [string, string]> = [
  ['Research', `${G}.folder`],
  ['Meeting notes', `${G}.document`],
  ['Budget 2027', `${G}.spreadsheet`],
  ['Board deck', `${G}.presentation`],
  [LONG, 'application/pdf'],
  ['Site photo.png', 'image/png'],
  ['Walkthrough.mp4', 'video/mp4'],
];
const ONEDRIVE: ReadonlyArray<readonly [string, string]> = [
  ['Interview.m4a', 'audio/mp4'],
  ['Export.zip', 'application/octet-stream'],
  ['cohort.sql', 'application/octet-stream'],
  ['Intake survey', `${G}.form`],
  ['LICENSE', 'application/octet-stream'],
];

const listing = (
  source: string,
  files: ReadonlyArray<readonly [string, string]>,
): Record<string, unknown> => ({
  files: files.map(([name, mimeType], i) => ({
    id: `${source}-${i}`,
    name,
    mimeType,
    modifiedTime: `2026-06-${String(14 - i).padStart(2, '0')}T09:00:00Z`,
    url: `https://files.example/${source}/${i}`,
    owner: '',
    source,
  })),
});

async function openFiles(page: Page, query = ''): Promise<void> {
  await stubNetwork(page);
  const stub = (path: string, body: unknown): Promise<unknown> =>
    page.route(`**/v1/integrations/${path}`, (route) => route.fulfill({ json: body }));
  const status = { configured: true, connected: true, drive: true };
  await stub('google/status', status);
  await stub('microsoft/status', status);
  await stub('google/drive/recent', listing('google-drive', DRIVE));
  await stub('microsoft/drive/recent', listing('onedrive', ONEDRIVE));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/hub${query}`);
  await page
    .getByRole('group', { name: 'Hub workspace surface' })
    .getByRole('button', { name: /^Workspace/ })
    .click();
  await expect(page.getByRole('region', { name: 'Recent files' })).toBeVisible();
}

test('recent files are a grid of icons that open the file', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFiles(page);
  const region = page.getByRole('region', { name: 'Recent files' });
  const icons = region.getByRole('link');
  await expect(icons).toHaveCount(DRIVE.length + ONEDRIVE.length);

  const first = await icons.nth(0).boundingBox();
  const second = await icons.nth(1).boundingBox();
  expect(second?.y).toBe(first?.y);
  expect(second?.x).toBeGreaterThan(first?.x ?? 0);

  const budget = region.getByRole('link', { name: /Budget 2027.*Sheet.*Google Drive/ });
  await expect(budget).toHaveAttribute('href', 'https://files.example/google-drive/2');
  await expect(budget).toHaveAttribute('target', '_blank');
  await expect(budget.locator('.df-hub-file__glyph--spreadsheet')).toBeVisible();
  await expect(region.getByRole('link', { name: /Export\.zip.*Archive.*OneDrive/ })).toBeVisible();
  await expect(region.getByRole('link', { name: /Quarterly outcomes/ })).toHaveAttribute(
    'title',
    new RegExp(LONG.replaceAll('.', '\\.')),
  );
});

test('the icons fit a phone without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openFiles(page);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const region = page.getByRole('region', { name: 'Recent files' });
  const inside = await region.evaluate((el) => el.scrollWidth <= el.clientWidth);
  expect(inside).toBe(true);
});

test('the Privacy Curtain hides file names and types', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFiles(page);
  const region = page.getByRole('region', { name: 'Recent files' });
  await page.keyboard.press('p');
  await expect(region.getByText('Budget 2027')).toHaveCount(0);
  expect(await region.innerHTML()).not.toMatch(/Budget 2027|spreadsheet|Sheet/);
  await expect(region.locator('.df-hub-file__glyph--file')).toHaveCount(
    DRIVE.length + ONEDRIVE.length,
  );
});

for (const theme of ['emberline-light', 'emberline-dark']) {
  test(`no serious accessibility findings in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openFiles(page, `?theme=${theme}`);
    await expectCleanAxe(page, `Workspace recent files, ${theme}`);
  });
}
