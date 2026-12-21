import { expect, type Locator, type Page, test } from '@playwright/test';
import { ALL_ACTIONS } from '../../../packages/ui/dist/actions/registry.js';
import { expectCleanAxe } from './fixtures/axe.js';
import { installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-27 (A11Y-02): The whole Phase 5 surface is keyboard operable and usable at 200% text zoom
 * and at a 640×800 narrow viewport without horizontal scrolling or lost controls, and every
 * registered action in `ALL_ACTIONS` is reachable by keyboard (directly via focusable control or
 * through the ⌘K command palette).
 */

async function open(
  page: Page,
  path: string,
  viewport: { width: number; height: number } = { width: 1280, height: 800 },
): Promise<void> {
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize(viewport);
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  if (path === '/' || path === '/orbit') {
    await expect(page.locator('.df-ws-context-chip--engine')).toHaveAttribute(
      'data-engine-status',
      /^(live|follower)$/,
      { timeout: 20_000 },
    );
  }
  await page.mouse.move(2, 2);
}

const viewToggle = (page: Page): Locator => page.getByRole('group', { name: 'Board view' });
const palette = (page: Page): Locator => page.getByRole('dialog', { name: 'Command palette' });
const combobox = (page: Page): Locator =>
  palette(page).getByRole('combobox', { name: 'Search commands' });

async function setZoom200(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await page.waitForTimeout(120);
}

/**
 * Assert no horizontal document overflow and that visible interactive elements inside `scope`
 * have non-zero bounding boxes inside the horizontal viewport bounds once scrolled into view.
 */
async function assertNoOverflowAndControlsUsable(
  page: Page,
  label: string,
  scopeSelector?: string,
): Promise<void> {
  const overflow = await page.evaluate(() => {
    const el = document.scrollingElement ?? document.documentElement;
    return { scrollWidth: el.scrollWidth, innerWidth: window.innerWidth };
  });
  expect(
    overflow.scrollWidth,
    `${label}: horizontal overflow (${overflow.scrollWidth}px > ${overflow.innerWidth}px)`,
  ).toBeLessThanOrEqual(overflow.innerWidth + 1);

  const root = scopeSelector ? page.locator(scopeSelector) : page.locator('body');
  const controls = root.locator(
    'button:visible:not([disabled]), a[href]:visible, input:visible:not([disabled]), select:visible:not([disabled])',
  );
  const count = await controls.count();
  expect(count, `${label}: expected visible interactive controls`).toBeGreaterThan(0);

  // Verify every visible control inside dialogs/popovers (or up to 28 sampled controls on full page)
  const limit = scopeSelector ? count : Math.min(count, 28);
  const step = count <= limit ? 1 : Math.max(1, Math.floor(count / limit));
  const viewportWidth = page.viewportSize()?.width ?? 1280;

  for (let i = 0; i < count; i += step) {
    const ctrl = controls.nth(i);
    if (!(await ctrl.isVisible())) continue;
    // Skip hidden skip-link unless focused
    const isSkip = await ctrl.evaluate((el) => el.classList.contains('df-ws-skip'));
    if (isSkip) continue;
    await ctrl.scrollIntoViewIfNeeded().catch(() => {});
    const box = await ctrl.boundingBox();
    if (!box) continue;
    expect(box.width, `${label}: control #${i} width`).toBeGreaterThan(0);
    expect(box.height, `${label}: control #${i} height`).toBeGreaterThan(0);
    // Allow controls inside horizontally scrollable chipsets (overflow-x: auto)
    const inHScroll = await ctrl.evaluate((el) => {
      let cur = el.parentElement;
      while (cur) {
        const ox = getComputedStyle(cur).overflowX;
        if (ox === 'auto' || ox === 'scroll') return true;
        cur = cur.parentElement;
      }
      return false;
    });
    if (!inHScroll) {
      expect(
        box.x + box.width,
        `${label}: control #${i} right edge (${Math.round(box.x + box.width)}px) clipped past ${viewportWidth}px`,
      ).toBeLessThanOrEqual(viewportWidth + 2);
    }
  }
}

async function showGrid(page: Page): Promise<void> {
  await viewToggle(page).getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Board, in order of importance' })).toBeVisible();
}

async function openSurface(
  page: Page,
  surface:
    | 'overview-orbit'
    | 'overview-grid'
    | 'orbit'
    | 'watches'
    | 'saved'
    | 'spread'
    | 'l0-popover'
    | 'tune-drawer'
    | 'tune-studio'
    | 'palette'
    | 'why-overlay',
  viewport: { width: number; height: number },
): Promise<string | undefined> {
  if (surface === 'overview-orbit') {
    await open(page, '/', viewport);
    return undefined;
  }
  if (surface === 'overview-grid') {
    await open(page, '/', viewport);
    await showGrid(page);
    return undefined;
  }
  if (surface === 'orbit') {
    await open(page, '/orbit', viewport);
    return undefined;
  }
  if (surface === 'watches') {
    await open(page, '/watches', viewport);
    await expect(page.getByRole('heading', { name: /Watches/i }).first()).toBeVisible();
    return undefined;
  }
  if (surface === 'saved') {
    await open(page, '/saved', viewport);
    await expect(page.getByRole('heading', { name: /Saved bookmarks/i })).toBeVisible();
    return undefined;
  }
  if (surface === 'spread') {
    await open(page, '/', viewport);
    await showGrid(page);
    await page.locator('.df-tile').first().click();
    await expect(page.locator('dialog.df-spread')).toBeVisible();
    return 'dialog.df-spread';
  }
  if (surface === 'l0-popover') {
    await open(page, '/', viewport);
    await page.getByRole('button', { name: 'Tune', exact: true }).click();
    await expect(page.locator('.df-tune-quick')).toBeVisible();
    return '.df-tune-quick';
  }
  if (surface === 'tune-drawer') {
    await open(page, '/', viewport);
    await page.keyboard.press('t');
    await expect(page.getByRole('dialog', { name: 'Tune board' })).toBeVisible();
    return 'dialog.df-tune-dialog';
  }
  if (surface === 'tune-studio') {
    await open(page, '/', viewport);
    await page.keyboard.press('t');
    const dialog = page.getByRole('dialog', { name: 'Tune board' });
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('group', { name: 'Tuning disclosure mode' })
      .getByRole('button', { name: 'Advanced', exact: true })
      .click();
    await expect(dialog.locator('[data-tune-panel="studio"]')).toBeVisible();
    return 'dialog.df-tune-dialog';
  }
  if (surface === 'palette') {
    await open(page, '/', viewport);
    await page.keyboard.press('Control+k');
    await expect(palette(page)).toBeVisible();
    return 'dialog[open]';
  }
  // why-overlay
  await open(page, '/', viewport);
  await page.keyboard.press('w');
  await expect(page.locator('.df-why-overlay')).toBeVisible();
  return '.df-why-overlay';
}

const SURFACES = [
  'overview-orbit',
  'overview-grid',
  'orbit',
  'watches',
  'saved',
  'spread',
  'l0-popover',
  'tune-drawer',
  'tune-studio',
  'palette',
  'why-overlay',
] as const;

test('200% text zoom: zero horizontal scroll, controls operable, and axe clean across Phase 5 surfaces', async ({
  page,
}) => {
  test.setTimeout(120_000);
  for (const surface of SURFACES) {
    const scope = await openSurface(page, surface, { width: 1280, height: 800 });
    await setZoom200(page);
    await assertNoOverflowAndControlsUsable(page, `${surface} @200%`, scope);
    await expectCleanAxe(page, `${surface} @200%`);
  }
});

test('640×800 narrow viewport: zero horizontal scroll, controls operable, and axe clean across Phase 5 surfaces', async ({
  page,
}) => {
  test.setTimeout(120_000);
  for (const surface of SURFACES) {
    const scope = await openSurface(page, surface, { width: 640, height: 800 });
    await assertNoOverflowAndControlsUsable(page, `${surface} @640px`, scope);
    await expectCleanAxe(page, `${surface} @640px`);
  }
});

test('keyboard reachability: Tab walks grid tiles in salience order and every ALL_ACTIONS entry is keyboard reachable', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await open(page, '/', { width: 1440, height: 900 });
  await showGrid(page);

  // Expected salience order from the In-orbit list (on-board items).
  const expectedTileIds = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.df-grid .df-tile[data-widget-id]')].map(
      (el) => el.getAttribute('data-widget-id') ?? '',
    ),
  );
  expect(expectedTileIds.length).toBeGreaterThan(1);

  // Tab from the skip link through the page and record the order grid tiles receive focus.
  const skipLink = page.locator('a.df-ws-skip');
  await skipLink.focus();
  await expect(skipLink).toBeFocused();

  const seenTiles: string[] = [];
  const directActions = new Set<string>();
  for (let step = 0; step < 180; step += 1) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return null;
      return {
        widgetId: el.classList.contains('df-tile') ? el.getAttribute('data-widget-id') : null,
        action: el.getAttribute('data-action'),
      };
    });
    if (info?.action) directActions.add(info.action);
    if (info?.widgetId && !seenTiles.includes(info.widgetId)) {
      seenTiles.push(info.widgetId);
      if (seenTiles.length === expectedTileIds.length) break;
    }
  }
  expect(seenTiles).toEqual(expectedTileIds);

  // Ensure a Watch is focused, then open ⌘K and verify every ALL_ACTIONS entry is reachable.
  const firstTile = page.locator('.df-grid .df-tile').first();
  await firstTile.focus();
  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeVisible();

  const paletteIds = new Set<string>();
  for (const action of ALL_ACTIONS) {
    if (directActions.has(action.id)) continue;
    await combobox(page).fill(action.label);
    const match = palette(page).locator(`[role="option"][data-action-id="${action.id}"]`);
    const fallbackMatch = palette(page).getByRole('option', {
      name: new RegExp(action.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
    });
    const count = (await match.count()) > 0 ? await match.count() : await fallbackMatch.count();
    expect(
      count,
      `Action ${action.id} ("${action.label}") must be reachable via ⌘K`,
    ).toBeGreaterThan(0);
    paletteIds.add(action.id);
  }
  expect(directActions.size + paletteIds.size).toBeGreaterThanOrEqual(ALL_ACTIONS.length);

  await page.keyboard.press('Escape');
  await expect(palette(page)).toHaveCount(0);
  await expectCleanAxe(page, 'keyboard reachability');
});
