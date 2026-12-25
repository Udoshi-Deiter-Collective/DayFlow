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

const openWorkspaceTab = async (page: Page): Promise<void> => {
  await page.goto('/hub');
  await page
    .getByRole('group', { name: 'Hub workspace surface' })
    .getByRole('button', { name: /^Workspace/ })
    .click();
};

test('Dropbox files join the others, and a large Dropbox fills in by itself', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await stubNetwork(page);
  const status = { configured: true, connected: true, email: 'box@example.com' };
  await page.route('**/v1/integrations/dropbox/status', (route) => route.fulfill({ json: status }));
  const untyped = 'application/octet-stream';
  let asked = 0;
  let finish = false;
  await page.route('**/v1/integrations/dropbox/recent', (route) => {
    asked += 1;
    const files: Array<readonly [string, string]> = [['Early.xlsx', untyped]];
    if (finish) files.unshift(['Newest plan.docx', untyped]);
    return route.fulfill({ json: { ...listing('dropbox', files), complete: finish } });
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWorkspaceTab(page);
  const region = page.getByRole('region', { name: 'Recent files' });
  await expect(region.getByRole('link', { name: /Early\.xlsx.*Sheet.*Dropbox/ })).toBeVisible();
  await expect(region.getByRole('status')).toContainText('Still looking through your Dropbox');
  await expectCleanAxe(page, 'Workspace recent files, Dropbox still loading');
  finish = true;
  await expect(region.getByRole('link', { name: /Newest plan\.docx.*Document/ })).toBeVisible();
  await expect(region.getByRole('status')).toHaveCount(0);
  const settled = asked;
  await page.waitForTimeout(2_000); // Longer than the pause between requests.
  expect(asked).toBe(settled);
});

test('the Dropbox connection explains itself before it can be used', async ({ page }) => {
  await stubNetwork(page);
  let configured = false;
  await page.route('**/v1/integrations/dropbox/status', (route) =>
    route.fulfill({ json: { configured, connected: false, email: null } }),
  );
  const card = page.getByRole('dialog').locator('section', { hasText: 'Dropbox (Recent Files)' });
  const openCard = async (): Promise<void> => {
    await openWorkspaceTab(page);
    await page.getByRole('button', { name: /^Files \(/ }).click();
    await page.getByRole('button', { name: 'Connect Dropbox', exact: true }).click();
  };
  await openCard();
  await expect(card).toContainText('Not yet enabled by your workspace administrator');
  configured = true;
  await openCard();
  await expect(card).toContainText('Sign in to your DayFlow account to connect Dropbox');
  await expectCleanAxe(page, 'Connections dialog with Dropbox');
});

test('Chat, Files and Work each suggest their own services', async ({ page }) => {
  await stubNetwork(page);
  await page.route('**/v1/integrations/github/status', (route) =>
    route.fulfill({ json: { configured: true, connected: true, email: null } }),
  );
  await openWorkspaceTab(page);
  const card = page.getByRole('article').filter({
    has: page.getByRole('group', { name: 'Filter workspace activity' }),
  });
  const offers = card.locator('.df-cmd-empty').locator('button, a');
  const names = async (filter: string): Promise<string[]> => {
    await card.getByRole('button', { name: new RegExp(`^${filter} \\(`) }).click();
    return offers.allInnerTexts();
  };
  expect(await names('Files')).toEqual([
    'Connect Google Drive',
    'Connect OneDrive',
    'Connect Dropbox',
  ]);
  // GitHub is connected already.
  expect(await names('Work')).toEqual(['Connect Canvas', 'Connect Google Classroom']);
  expect(await names('Chat')).toEqual([
    'DayFlow Messenger',
    'Connect Slack',
    'Connect Microsoft Teams',
    'Open Discord',
  ]);
  await page.setViewportSize({ width: 320, height: 900 });
  await expectCleanAxe(page, 'the Chat filter at 320 px');
  await card.getByRole('button', { name: 'DayFlow Messenger' }).click();
  await expect(page.getByRole('dialog', { name: 'DayFlow Messenger' })).toBeVisible();
  await expect(page).toHaveURL(/\/hub$/);
});

test('Workspace services and configure panels show official logos on the right side of buttons', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await stubNetwork(page);
  const configured = { configured: true, connected: false, email: null };
  for (const provider of ['google', 'microsoft', 'slack', 'github', 'dropbox', 'spotify']) {
    await page.route(`**/v1/integrations/${provider}/status`, (route) =>
      route.fulfill({ json: configured }),
    );
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openWorkspaceTab(page);

  // Every Workspace App Dock button has an official logo positioned to the right of its label.
  const tiles = page.locator('.df-hub-app-tile');
  const tileCount = await tiles.count();
  expect(tileCount).toBeGreaterThanOrEqual(20);
  for (let i = 0; i < tileCount; i += 1) {
    const tile = tiles.nth(i);
    const copyBox = await tile.locator('.df-hub-app-tile__copy').boundingBox();
    const logo = tile.locator('svg[data-service-logo]');
    await expect(logo).toBeVisible();
    const logoBox = await logo.boundingBox();
    expect(logoBox && copyBox && logoBox.x >= copyBox.x + copyBox.width - 2).toBe(true);
  }

  // Empty-state connect buttons in Workspace have official logos on the right side.
  for (const label of ['Connect Slack', 'Connect Google Drive', 'Connect Canvas']) {
    const btn = page.getByRole('button', { name: label, exact: true });
    const labelBox = await btn.locator('> span').first().boundingBox();
    const logoBox = await btn.locator('svg[data-service-logo]').last().boundingBox();
    expect(labelBox && logoBox && logoBox.x > labelBox.x).toBe(true);
  }

  // Manage suite connections configure panel has official logos on the right side of provider buttons.
  await page.getByRole('button', { name: 'Connect Slack', exact: true }).click();
  const connDialog = page.getByRole('dialog', { name: 'Manage suite connections' });
  await expect(connDialog).toBeVisible();
  const connButtons = connDialog.locator('.df-hub-conn-card button:has(svg[data-service-logo])');
  const connBtnCount = await connButtons.count();
  expect(connBtnCount).toBeGreaterThanOrEqual(8);
  for (let i = 0; i < connBtnCount; i += 1) {
    const btn = connButtons.nth(i);
    const textBox = await btn.locator('> span').first().boundingBox();
    const logoBox = await btn.locator('svg[data-service-logo]').last().boundingBox();
    expect(textBox && logoBox && logoBox.x > textBox.x).toBe(true);
  }
  await expectCleanAxe(page, 'Connections configure panel with service logos');
  await page.keyboard.press('Escape');

  // Manage scenarios configure panel has official logos on the right side of orbiting portal buttons.
  await page.getByRole('button', { name: 'Custom portal' }).click();
  const scDialog = page.getByRole('dialog', { name: 'Manage scenarios' });
  await expect(scDialog).toBeVisible();
  const portalSection = scDialog.locator('section', { hasText: 'Orbiting portals' });
  const portalButtons = portalSection.locator('button.df-cat-chip');
  const portalCount = await portalButtons.count();
  expect(portalCount).toBeGreaterThanOrEqual(15);
  for (let i = 0; i < portalCount; i += 1) {
    const btn = portalButtons.nth(i);
    const textBox = await btn.locator('> span').first().boundingBox();
    const logoBox = await btn.locator('svg[data-service-logo]').last().boundingBox();
    expect(textBox && logoBox && logoBox.x > textBox.x).toBe(true);
  }
  await expectCleanAxe(page, 'Scenarios configure panel with service logos');
});
