import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-13: the live salience engine mounted in the shipped workspace (D-27). The board is ordered by
 * the engine; nothing leaves it without being counted (BOARD-06); each scenario is its own board
 * with one hero (research Pattern 4); `?engine=stub` and a worker that cannot load both fall back
 * to the 5.1 stub, and the header says which. Guest mode, fully network-stubbed, axe on every test.
 */

const TOTAL_WATCHES = 13;

async function openWorkspace(page: Page, path = '/'): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
}

const engineChip = (page: Page): Locator => page.locator('.df-ws-context-chip--engine');
const boardRoot = (page: Page): Locator => page.locator('main#df-ws-main');
const inOrbitRows = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'In orbit ranked list' }).locator('.df-headline-row');
const inOrbitNames = (page: Page): Locator => inOrbitRows(page).locator('strong');
/**
 * The hero row of the In-orbit list. Scoped since 05-15: the Orbit's docked node also carries
 * `data-hero="true"`, so "one hero" is asserted per surface (workspace-orbit.a11y.spec.ts checks
 * the Orbit's own dock).
 */
const listHero = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'In orbit ranked list' }).locator('[data-hero="true"]');
const orbitNodeNames = (page: Page): Locator =>
  page.getByRole('group', { name: 'Interests in orbit' }).locator('.df-orb-node__label');
const scenarioButton = (page: Page, label: string): Locator =>
  page
    .getByRole('group', { name: 'Workspace scenarios' })
    .getByRole('button', { name: label, exact: true });

const names = async (locator: Locator): Promise<string[]> =>
  (await locator.allInnerTexts()).map((t) => t.replace(/^★\s*/, '').trim());

/** Wait until the engine has committed a snapshot for this board (live, or learning on day 1). */
async function expectEngineLive(page: Page): Promise<void> {
  const chip = engineChip(page);
  await expect(chip).toHaveAttribute('data-engine-status', /^(live|follower)$/, {
    timeout: 20_000,
  });
  await expect(chip).toHaveText(/^(Live|Learning your usual · day [1-7] of 7)$/);
  const version = Number(await boardRoot(page).getAttribute('data-engine-version'));
  expect(version).toBeGreaterThanOrEqual(1);
}

/** A number from a header chip such as "1 muted" / "6 outside this scenario"; 0 when absent. */
async function chipCount(page: Page, pattern: RegExp): Promise<number> {
  const chip = page.locator('.df-ws-context').getByText(pattern);
  if ((await chip.count()) === 0) return 0;
  return Number.parseInt((await chip.innerText()).trim(), 10);
}

test('engine goes live and the In-orbit list follows engine order', async ({ page }) => {
  await installClock(page);
  await stubNetwork(page);
  await openWorkspace(page);

  await expectEngineLive(page);
  await expect(inOrbitRows(page).first()).toBeVisible();
  await expect(orbitNodeNames(page).first()).toBeAttached();

  // Fresh profile: cold start, day 1 of 7.
  await expect(engineChip(page)).toHaveText('Learning your usual · day 1 of 7');
  await expect(inOrbitRows(page)).toHaveCount(TOTAL_WATCHES);
  await expect(listHero(page)).toHaveCount(1);

  const ranked = await names(inOrbitNames(page));
  const nodes = (await orbitNodeNames(page).allTextContents()).map((t) => t.trim());
  expect(nodes).toEqual(ranked);

  // D-32 rename and the R3 sample label are visible on the engine-ordered board.
  expect(ranked).toContain('Weather & day');
  await expect(
    inOrbitRows(page).filter({ hasText: 'Live music' }).getByText('Sample', { exact: true }),
  ).toBeVisible();
  await expect(
    inOrbitRows(page).filter({ hasText: 'World news' }).getByText('Sample', { exact: true }),
  ).toHaveCount(0);
  await expectCleanAxe(page, '/ (engine live)');
});

test('every Watch is accounted for after a mute', async ({ page }) => {
  await installClock(page);
  await stubNetwork(page);
  await openWorkspace(page);
  await expectEngineLive(page);

  const target = inOrbitRows(page).filter({ hasText: 'Culture' }).first();
  await target.click();
  await page.getByRole('button', { name: 'Mute Culture for 24 hours' }).click();

  await expect(page.getByRole('button', { name: 'Manage muted topics' })).toHaveText('1 muted');
  await expect(inOrbitRows(page)).toHaveCount(TOTAL_WATCHES - 1);
  expect(await names(inOrbitNames(page))).not.toContain('Culture');

  const visible = await inOrbitRows(page).count();
  const muted = await chipCount(page, /^\d+ muted$/);
  const outside = await chipCount(page, /^\d+ outside this scenario$/);
  expect(visible + muted + outside).toBe(TOTAL_WATCHES);
  await expect(listHero(page)).toHaveCount(1);
  await expectCleanAxe(page, '/ (after mute)');
});

test('scenario Work is its own board with one hero and an outside count', async ({ page }) => {
  await installClock(page);
  await stubNetwork(page);
  await openWorkspace(page);
  await expectEngineLive(page);

  await scenarioButton(page, 'Work').click();
  await expect(scenarioButton(page, 'Work')).toHaveAttribute('aria-pressed', 'true');

  const outsideChip = page.getByRole('button', { name: '6 outside this scenario' });
  await expect(outsideChip).toBeVisible();
  await expect(inOrbitRows(page)).toHaveCount(TOTAL_WATCHES - 6);
  await expect(listHero(page)).toHaveCount(1, { timeout: 20_000 });

  const ranked = await names(inOrbitNames(page));
  const nodes = (await orbitNodeNames(page).allTextContents()).map((t) => t.trim());
  expect(nodes).toEqual(ranked);
  expect(ranked).not.toContain('Culture');
  await expectCleanAxe(page, '/ (Work board)');

  // The outside chip opens the scenario editor, where the board's members are chosen.
  await outsideChip.click();
  await expect(page.getByRole('dialog', { name: 'Manage scenarios' })).toBeVisible();
  await page.keyboard.press('Escape');

  await scenarioButton(page, 'ALL').click();
  await expect(page.getByText(/outside this scenario$/)).toHaveCount(0);
  await expect(inOrbitRows(page)).toHaveCount(TOTAL_WATCHES);
});

test('?engine=stub forces the stub and keeps the 5.1 order', async ({ page }) => {
  await installClock(page);
  await stubNetwork(page);
  await openWorkspace(page, '/?engine=stub');

  await expect(boardRoot(page)).toHaveAttribute('data-engine-status', 'stub');
  await expect(engineChip(page)).toHaveCount(0);
  await expect(page.getByText('Simple ordering')).toHaveCount(0);
  await expect(inOrbitRows(page)).toHaveCount(TOTAL_WATCHES);

  // The 5.1 stub: urgent ("Alert me") Watches first, then by update volume, then recency.
  const ranked = await names(inOrbitNames(page));
  expect(ranked.slice(0, 2)).toEqual(['Around town', 'Live music']);
  expect(ranked).toHaveLength(TOTAL_WATCHES);
  const nodes = (await orbitNodeNames(page).allTextContents()).map((t) => t.trim());
  expect(nodes).toEqual(ranked);
  await expect(listHero(page)).toHaveCount(1);
  await expectCleanAxe(page, '/?engine=stub');
});

test('engine failure falls back to simple ordering and the board still renders', async ({
  page,
}) => {
  await installClock(page);
  await stubNetwork(page);
  await page.route('**/engine-worker*.js', (route) =>
    route.fulfill({ status: 500, contentType: 'text/plain', body: 'unavailable' }),
  );
  await openWorkspace(page);

  await expect(engineChip(page)).toHaveText('Simple ordering', { timeout: 20_000 });
  await expect(engineChip(page)).toHaveAttribute('data-engine-status', 'failed');
  await expect(inOrbitRows(page)).toHaveCount(TOTAL_WATCHES);
  await expect(listHero(page)).toHaveCount(1);
  await expectCleanAxe(page, '/ (engine failed)');
});
