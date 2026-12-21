import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-19: the salience grid as the Orbit card's second face (D-30, D-11, BOARD-01/02). A toggle in
 * the card's lower-right corner switches Orbit ⇄ Grid, the choice persists and `/orbit` follows it;
 * grid DOM order equals the engine's In-orbit order at every breakpoint; one hero, the widest tile,
 * paints its figure at the hero size (Pitfall 9 cascade fix holds in the workspace); the fullscreen
 * grid sits in a centered canvas no wider than 1360 px; Tab walks the tiles in order; axe is clean.
 *
 * Grid assertions are scoped to the grid section: the Orbit's nodes and the In-orbit list rows also
 * carry data-hero, and only one face is mounted at a time.
 */

const GRID_LABEL = 'Board, in order of importance';

const grid = (page: Page): Locator => page.getByRole('region', { name: GRID_LABEL });
const tiles = (page: Page): Locator => grid(page).locator('[data-widget-id]');
const viewToggle = (page: Page): Locator => page.getByRole('group', { name: 'Board view' });
const orbitNodes = (page: Page): Locator => page.getByRole('group', { name: 'Interests in orbit' });

async function open(page: Page, path: string, width = 1440, height = 900): Promise<void> {
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width, height });
  await page.goto(path, { waitUntil: 'networkidle' });
  await waitForEngine(page);
}

/** The engine committed a snapshot, so the order under test is the engine's, not the stub's. */
async function waitForEngine(page: Page): Promise<void> {
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  await expect(page.locator('.df-ws-context-chip--engine')).toHaveAttribute(
    'data-engine-status',
    /^(live|follower)$/,
    { timeout: 20_000 },
  );
}

async function showGrid(page: Page): Promise<void> {
  await viewToggle(page).getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(grid(page)).toBeVisible();
  await expect(tiles(page).first()).toBeVisible();
}

/**
 * Grid tile names and the Overview In-orbit names (engine calm shelf excluded: the shelf strip owns
 * those), read in ONE evaluate so no engine snapshot lands between the two reads.
 */
async function overviewOrder(page: Page): Promise<{ tiles: string[]; rows: string[] }> {
  return page.evaluate((label) => {
    const text = (el: Element | null): string => (el?.textContent ?? '').trim();
    return {
      tiles: [...document.querySelectorAll(`section[aria-label="${label}"] [data-widget-id]`)].map(
        (t) => text(t.querySelector('.df-tile__name')),
      ),
      rows: [...document.querySelectorAll('[aria-label="In orbit ranked list"] .df-headline-row')]
        .filter((r) => r.getAttribute('data-tier') !== 'shelved')
        .map((r) => text(r.querySelector('.df-headline-row__top strong'))),
    };
  }, GRID_LABEL);
}

test('the lower-right toggle switches the Orbit card to Grid, and the choice persists and follows to /orbit', async ({
  page,
}) => {
  await open(page, '/');
  const card = page.getByRole('region', { name: 'Spatial Orbit' });
  const toggle = viewToggle(page);
  await expect(card.getByRole('group', { name: 'Board view' })).toBeVisible();
  await expect(toggle.getByRole('button', { name: 'Orbit', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(orbitNodes(page)).toBeVisible();

  // Lower-right corner of the card.
  const cardBox = await card.boundingBox();
  const toggleBox = await toggle.boundingBox();
  if (cardBox === null || toggleBox === null) throw new Error('card or toggle not laid out');
  expect(toggleBox.x + toggleBox.width).toBeGreaterThan(cardBox.x + cardBox.width * 0.75);
  expect(toggleBox.y).toBeGreaterThan(cardBox.y + cardBox.height * 0.75);

  await showGrid(page);
  await expect(toggle.getByRole('button', { name: 'Grid', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(orbitNodes(page)).toHaveCount(0);

  await page.reload({ waitUntil: 'networkidle' });
  await waitForEngine(page);
  await expect(grid(page)).toBeVisible();
  await expect(orbitNodes(page)).toHaveCount(0);

  await page.goto('/orbit', { waitUntil: 'networkidle' });
  await waitForEngine(page);
  await expect(grid(page)).toBeVisible();
  await expect(viewToggle(page).getByRole('button', { name: 'Grid', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  // Switching back on /orbit brings the globe back on both surfaces.
  await viewToggle(page).getByRole('button', { name: 'Orbit', exact: true }).click();
  await expect(orbitNodes(page)).toBeVisible();
  await expect(grid(page)).toHaveCount(0);
});

async function expectGridOrderAt(page: Page, width: number): Promise<void> {
  await open(page, '/', width, 900);
  await showGrid(page);
  const cols = Number(await grid(page).getAttribute('data-cols'));
  expect([12, 8, 4, 2, 1]).toContain(cols);
  if (width <= 500) expect(cols).toBeLessThanOrEqual(4);

  const { tiles: tileNames, rows } = await overviewOrder(page);
  expect(tileNames.length).toBeGreaterThan(0);
  expect(new Set(tileNames).size).toBe(tileNames.length);
  expect(tileNames).toEqual(rows.filter((name) => tileNames.includes(name)));
}

test('grid DOM order equals the In-orbit order at a 1440 px viewport', async ({ page }) => {
  await expectGridOrderAt(page, 1440);
});

test('grid DOM order equals the In-orbit order at a 900 px viewport', async ({ page }) => {
  await expectGridOrderAt(page, 900);
});

test('grid DOM order equals the In-orbit order at a 500 px viewport', async ({ page }) => {
  await expectGridOrderAt(page, 500);
});

test('grid DOM order equals the In-orbit order at a 360 px viewport', async ({ page }) => {
  await expectGridOrderAt(page, 360);
});

test('exactly one hero tile, and it spans the most columns', async ({ page }) => {
  await open(page, '/orbit', 1920, 1080);
  await showGrid(page);
  const hero = grid(page).locator('[data-hero="true"]');
  await expect(hero).toHaveCount(1);
  await expect(hero).toHaveAttribute('data-tier', 'hero');
  // DOM order = salience order: the hero is the first tile.
  await expect(tiles(page).first()).toHaveAttribute('data-hero', 'true');

  const widths = await tiles(page).evaluateAll((els) =>
    els.map((el) => ({
      hero: el.getAttribute('data-hero') === 'true',
      width: el.getBoundingClientRect().width,
    })),
  );
  const heroWidth = widths.find((w) => w.hero)?.width ?? 0;
  for (const w of widths) expect(heroWidth).toBeGreaterThanOrEqual(w.width - 1);
});

test('the hero tile paints its figure at the hero size (Pitfall 9 cascade fix in the workspace)', async ({
  page,
}) => {
  await open(page, '/');
  await showGrid(page);
  const hero = grid(page).locator('[data-hero="true"]');
  const figure = hero.locator('svg[data-form-svg="hero"] text.df-form-text--value').first();
  await expect(figure).toBeVisible({ timeout: 15_000 });
  const px = await figure.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(px).toBeGreaterThanOrEqual(48);
  expect(px).toBe(64);

  // Every SVG form has a lossless table twin for screen readers.
  const svgs = await grid(page).locator('svg.df-form-svg').count();
  const twins = await grid(page).locator('.df-tile__twin table').count();
  expect(svgs).toBeGreaterThan(0);
  expect(twins).toBe(svgs);
});

test('the fullscreen grid sits in a centered canvas no wider than 1360 px, in In-orbit order', async ({
  page,
}) => {
  await open(page, '/orbit', 1920, 1080);
  await showGrid(page);
  const canvas = page.locator('.df-grid-canvas');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  const parent = await canvas.evaluate((el) => {
    const r = (el.parentElement ?? el).getBoundingClientRect();
    return { x: r.x, width: r.width };
  });
  if (box === null) throw new Error('canvas not laid out');
  expect(box.width).toBeLessThanOrEqual(1360);
  expect(box.width).toBeLessThan(1920);
  // Centered: equal free space on both sides within its panel (1 px rounding).
  const left = box.x - parent.x;
  const right = parent.x + parent.width - (box.x + box.width);
  expect(Math.abs(left - right)).toBeLessThanOrEqual(1);

  const order = await page.evaluate(
    (label) => ({
      tiles: [...document.querySelectorAll(`section[aria-label="${label}"] [data-widget-id]`)].map(
        (t) => t.getAttribute('data-widget-id') ?? '',
      ),
      rows: [
        ...document.querySelectorAll(
          '[aria-label="In orbit ranked list"] .df-headline-row[data-watch-id]:not(.df-headline-row--shelved)',
        ),
      ].map((r) => r.getAttribute('data-watch-id') ?? ''),
    }),
    GRID_LABEL,
  );
  expect(order.tiles.length).toBeGreaterThan(0);
  expect(order.tiles).toEqual(order.rows.filter((id) => order.tiles.includes(id)));
});

test('Tab walks every tile in salience order and reaches the view toggle; axe is clean in both views', async ({
  page,
}) => {
  await open(page, '/');
  await expectCleanAxe(page, 'Overview, Orbit face with the Board view toggle');

  await showGrid(page);
  const ids = await tiles(page).evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-widget-id') ?? ''),
  );
  expect(ids.length).toBeGreaterThan(0);

  // Each tile is followed by its action cluster (05-20: one toolbar tab stop), and the grid by the
  // calm shelf toggle; after those come Previous, Next and the toggle's Orbit and Grid buttons.
  await tiles(page).first().focus();
  const visited: string[] = [];
  let reachedToggle = false;
  for (let i = 0; i < ids.length * 2 + 8 && !reachedToggle; i += 1) {
    const stop = await page.evaluate(() => {
      const el = document.activeElement;
      return {
        tile: el?.matches('.df-tile') ? (el.getAttribute('data-widget-id') ?? '') : null,
        toggle: Boolean(el?.closest('[aria-label="Board view"]')),
      };
    });
    if (stop.tile !== null) visited.push(stop.tile);
    reachedToggle = stop.toggle;
    if (!reachedToggle) await page.keyboard.press('Tab');
  }
  expect(visited).toEqual(ids);
  expect(reachedToggle).toBe(true);
  await expect(page.locator(':focus')).toHaveText('Orbit');

  await expect(grid(page).locator('svg.df-form-svg').first()).toBeVisible({ timeout: 15_000 });
  await expectCleanAxe(page, 'Overview, Grid face');

  await page.goto('/orbit', { waitUntil: 'networkidle' });
  await waitForEngine(page);
  await expect(grid(page)).toBeVisible();
  await expectCleanAxe(page, '/orbit, Grid face');
});
