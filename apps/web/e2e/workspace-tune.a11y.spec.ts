import { type Browser, expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-24: progressive-disclosure tuning (TUNE-03, D-10, Phase 4 D-11). The header's Tune entry opens
 * the L0 quick popover, whose controls run the same registered actions as ⌘K; the Tune board's
 * Simple mode is the lazy L1 drawer and Advanced the lazy L2 studio; switching between them writes
 * a UI preference only, never the tuning or its ledger. Guest mode, network stubbed, clock pinned.
 */

const CORE_MIRROR_KEY = 'df_tuning_core_v1';
const DISCLOSURE_KEY = 'df_tune_disclosure_v1';

async function start(page: Page, path = '/'): Promise<void> {
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  await expect(page.locator('main#df-ws-main')).toHaveAttribute(
    'data-engine-status',
    /^(live|follower)$/,
    { timeout: 20_000 },
  );
}

const tuneButton = (page: Page): Locator => page.locator('header button[data-action="tune:quick"]');
const quick = (page: Page): Locator => page.getByRole('dialog', { name: 'Quick tune' });
const board = (page: Page): Locator => page.getByRole('dialog', { name: 'Tune board' });
const modes = (page: Page): Locator =>
  board(page).getByRole('group', { name: 'Tuning disclosure mode' });
const palette = (page: Page): Locator => page.getByRole('dialog', { name: 'Command palette' });
const studioCode = (page: Page): Locator => board(page).locator('code.df-tune-code');
const historyList = (page: Page): Locator => board(page).locator('[data-tune-history-count]');

async function openQuick(page: Page): Promise<void> {
  await tuneButton(page).click();
  await expect(quick(page)).toBeVisible();
  await expect(tuneButton(page)).toHaveAttribute('aria-expanded', 'true');
}

async function openBoardFromQuick(page: Page): Promise<void> {
  await openQuick(page);
  await quick(page).getByRole('button', { name: 'Open Tune board' }).click();
  await expect(quick(page)).toHaveCount(0);
  await expect(board(page)).toBeVisible();
}

async function setMode(page: Page, label: 'Simple' | 'Advanced'): Promise<void> {
  const button = modes(page).getByRole('button', { name: label, exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(
    board(page).locator(`[data-tune-panel="${label === 'Simple' ? 'drawer' : 'studio'}"]`),
  ).toBeVisible();
}

async function runFromPalette(page: Page, query: string): Promise<void> {
  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeVisible();
  await palette(page).getByRole('combobox', { name: 'Search commands' }).fill(query);
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
}

/** The exported DF-TUNE-v1 code, read from a fresh guest page in its own browser context. */
async function codeAfterPalettePreset(browser: Browser, query: string): Promise<string> {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await start(page);
    await runFromPalette(page, query);
    await page.keyboard.press('t');
    await expect(board(page)).toBeVisible();
    await setMode(page, 'Advanced');
    return await studioCode(page).innerText();
  } finally {
    await context.close();
  }
}

const readStorage = (page: Page, key: string): Promise<string | null> =>
  page.evaluate((k) => window.localStorage.getItem(k), key);

test('L0: the header Tune popover runs the preset action, matches ⌘K, and focus comes home', async ({
  page,
  browser,
}) => {
  await start(page);
  await openQuick(page);
  const presets = quick(page).getByRole('group', { name: 'Presets' });
  // Keyboard lands inside the panel, on the current preset.
  await expect(presets.getByRole('button', { name: 'Orient', exact: true })).toBeFocused();
  await expectCleanAxe(page, 'Quick tune popover');

  await presets.getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(presets.getByRole('button', { name: 'Focus', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    quick(page).getByRole('group', { name: 'Reading depth' }).getByRole('button', { name: '30 s' }),
  ).toHaveAttribute('aria-pressed', 'true');

  // Escape closes only the popover and returns focus to the header entry.
  await page.keyboard.press('Escape');
  await expect(quick(page)).toHaveCount(0);
  await expect(tuneButton(page)).toBeFocused();
  await expect(tuneButton(page)).toHaveAttribute('aria-expanded', 'false');

  // "Open Tune board" → Advanced: the change is a ledger entry in the studio's history.
  await openBoardFromQuick(page);
  await setMode(page, 'Advanced');
  await expect(historyList(page)).toContainText('Switched preset to Focus');
  const fromPopover = await studioCode(page).innerText();
  expect(fromPopover).toMatch(/^DF-TUNE-v1:\{/);
  expect(fromPopover).toContain('"activePreset":"focus"');

  // The Dialog gives focus back to the element that opened it (05-17 handoff fix).
  await page.keyboard.press('Escape');
  await expect(board(page)).toHaveCount(0);
  await expect(tuneButton(page)).toBeFocused();

  // ⌘K "Preset: Focus" on a fresh guest produces exactly the same profile.
  expect(await codeAfterPalettePreset(browser, 'Preset: Focus')).toBe(fromPopover);
});

test('Time lens "Season" changes the profile the engine reads and the plain-language copy', async ({
  page,
}) => {
  await start(page);
  await openQuick(page);
  const lens = quick(page).getByRole('group', { name: 'Time lens' });
  await expect(lens.getByRole('button', { name: 'Season' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await lens.getByRole('button', { name: 'Season' }).click();
  await expect(lens.getByRole('button', { name: 'Season' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('Escape');

  // The persisted core profile, which the board pushes to the engine (engine.setProfile).
  const mirror = JSON.parse((await readStorage(page, CORE_MIRROR_KEY)) ?? '{}') as {
    readonly profile?: { readonly attention?: { readonly horizonLens?: string } };
  };
  expect(mirror.profile?.attention?.horizonLens).toBe('long_horizon');

  await openBoardFromQuick(page);
  // Simple: the drawer's Time horizon card, written by describeTuningProfile.
  await expect(board(page).locator('[data-tune-card="horizon"]')).toContainText(
    'Looks across the last three months',
  );
  await expect(
    board(page).getByRole('group', { name: 'Time lens' }).getByRole('button', { name: 'Season' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expectCleanAxe(page, 'Tune drawer (Simple)');

  // Advanced: the studio summary says the same, and the change is in the history.
  await setMode(page, 'Advanced');
  await expect(board(page).locator('[data-tune-summary="studio"]')).toContainText(
    'Looks across the last three months',
  );
  await expect(historyList(page)).toContainText('Time lens: last three months');
  await expectCleanAxe(page, 'Tune studio (Advanced)');
});

test('closing the World news faucet is a ledger entry, the spread says so, and the code keeps it local', async ({
  page,
}) => {
  await start(page, '/orbit');
  await openQuick(page);
  const faucets = quick(page).getByRole('group', { name: 'Source faucets' });
  const world = faucets.getByRole('button', { name: 'World news', exact: true });
  await expect(world).toHaveAttribute('aria-pressed', 'true');
  await world.click();
  await expect(world).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(quick(page)).toHaveCount(0);

  // The spread's Why carries the faucet note.
  const worldNode = page
    .getByRole('group', { name: 'Interests in orbit' })
    .locator('button[data-widget-id="world"]');
  await expect(worldNode).toHaveCount(1);
  await worldNode.press('Enter');
  const spread = page.locator('dialog.df-spread');
  await expect(spread.locator('[data-spread-id="world"]')).toBeVisible();
  // The Why can also carry a "Held in place" note while the board settles, so match this one by text.
  await expect(
    spread
      .locator('.df-why__note')
      .filter({ hasText: 'You closed this source: its new stories are not counted' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(spread).toHaveCount(0);

  // The studio shows the same faucet state; the shared code never carries source ids.
  await page.keyboard.press('t');
  await expect(board(page)).toBeVisible();
  await setMode(page, 'Advanced');
  await expect(
    board(page)
      .getByRole('group', { name: 'Source faucets' })
      .getByRole('button', { name: 'World news', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
  await expect(historyList(page)).toContainText('Closed the World news source');
  await expect(studioCode(page)).not.toContainText('desk:');
});

test('D-11: switching Simple ⇄ Advanced never changes the tuning or its ledger', async ({
  page,
}) => {
  await start(page);
  await page.keyboard.press('t');
  await expect(board(page)).toBeVisible();
  await setMode(page, 'Advanced');
  // One real change first, so there is a ledger to watch.
  await board(page).getByRole('button', { name: '10m Deep', exact: true }).click();
  await expect(historyList(page)).toContainText('Reading depth: 10 minutes');
  const code = await studioCode(page).innerText();
  const count = await historyList(page).getAttribute('data-tune-history-count');
  const mirror = await readStorage(page, CORE_MIRROR_KEY);
  const legacy = await readStorage(page, 'df_alpha_tuning_v1');

  for (const label of ['Simple', 'Advanced', 'Simple', 'Advanced'] as const) {
    await setMode(page, label);
  }

  await expect(studioCode(page)).toHaveText(code);
  await expect(historyList(page)).toHaveAttribute('data-tune-history-count', count ?? '');
  expect(await readStorage(page, CORE_MIRROR_KEY)).toBe(mirror);
  expect(await readStorage(page, 'df_alpha_tuning_v1')).toBe(legacy);
  expect(await readStorage(page, DISCLOSURE_KEY)).toBe('"advanced"');

  // The choice is a device preference that survives a reload.
  await page.reload({ waitUntil: 'networkidle' });
  await page.keyboard.press('t');
  await expect(modes(page).getByRole('button', { name: 'Advanced', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('L0, L1 and L2 are separate lazy chunks loaded only when first shown', async ({ page }) => {
  const loaded: string[] = [];
  page.on('request', (request) => {
    const name = new URL(request.url()).pathname.split('/').pop() ?? '';
    if (/Tune(QuickPopover|Drawer|Studio)/.test(name)) loaded.push(name);
  });
  const seen = (chunk: string): boolean => loaded.some((name) => name.includes(chunk));

  await start(page);
  expect(loaded).toEqual([]);

  await openQuick(page);
  await expect.poll(() => seen('TuneQuickPopover')).toBe(true);
  expect(seen('TuneDrawer')).toBe(false);
  expect(seen('TuneStudio')).toBe(false);

  await quick(page).getByRole('button', { name: 'Open Tune board' }).click();
  await expect(board(page).locator('[data-tune-panel="drawer"]')).toBeVisible();
  expect(seen('TuneDrawer')).toBe(true);
  expect(seen('TuneStudio')).toBe(false);
  // Simple shows no raw dials and no code (Phase 4 D-11).
  await expect(board(page).getByRole('slider')).toHaveCount(0);
  await expect(studioCode(page)).toHaveCount(0);

  await setMode(page, 'Advanced');
  expect(seen('TuneStudio')).toBe(true);
  await expect(board(page).getByRole('slider')).toHaveCount(4);
});
