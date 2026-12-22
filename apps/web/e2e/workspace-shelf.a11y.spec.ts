import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-20: the card action cluster (D-12, BOARD-05) and the grid's calm shelf with one shared header
 * count (D-16, D-20, BOARD-06).
 *
 * Tests 1-4 run on `?engine=stub`, whose board shelves nothing by itself, so the shelf holds exactly
 * what the test put there. Tests 5-6 run on the live engine, whose day-0 board already shelves
 * Watches of its own, and prove the accounting and the Orbit side of the chip.
 */

const TOTAL_WATCHES = 13;
const GRID_LABEL = 'Board, in order of importance';

const grid = (page: Page): Locator => page.getByRole('region', { name: GRID_LABEL });
const tiles = (page: Page): Locator => grid(page).locator('.df-tile');
const tileByName = (page: Page, name: string): Locator =>
  tiles(page).filter({ has: page.locator('.df-tile__name', { hasText: name }) });
const viewToggle = (page: Page): Locator => page.getByRole('group', { name: 'Board view' });
const boardRoot = (page: Page): Locator => page.locator('main#df-ws-main');
const shelf = (page: Page): Locator => page.locator('section.df-calm-shelf');
const shelfToggle = (page: Page): Locator => shelf(page).locator('button[aria-expanded]');
const shelfRows = (page: Page): Locator => shelf(page).locator('[data-shelf-row]');
const toasts = (page: Page): Locator =>
  page.getByRole('list', { name: 'Notifications' }).getByRole('listitem');

async function openShelfViaPalette(page: Page): Promise<void> {
  await page.keyboard.press('Control+k');
  const pal = page.getByRole('dialog', { name: 'Command palette' });
  await expect(pal).toBeVisible();
  await pal.getByRole('combobox', { name: 'Search commands' }).fill('Show the calm shelf');
  await page.keyboard.press('Enter');
  await expect(pal).toHaveCount(0);
}

async function open(page: Page, path: string): Promise<void> {
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  // Keep the pointer off the board so only keyboard focus reveals a cluster.
  await page.mouse.move(0, 0);
}

async function waitForEngine(page: Page): Promise<void> {
  await expect(boardRoot(page)).toHaveAttribute('data-engine-status', /^(live|follower)$/, {
    timeout: 20_000,
  });
}

async function showGrid(page: Page): Promise<void> {
  await viewToggle(page).getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(grid(page)).toBeVisible();
  await expect(tiles(page).first()).toBeVisible();
}

async function tileName(tile: Locator): Promise<string> {
  return (await tile.locator('.df-tile__name').innerText()).replace(/^★\s*/, '').trim();
}

/** Open a tile's ⋯ menu and run one item. */
async function runMenuItem(page: Page, name: string, item: string): Promise<void> {
  const tile = tileByName(page, name);
  await tile.hover();
  await tile.getByRole('button', { name: `More actions for ${name}` }).click();
  const menu = page.getByRole('menu', { name: `More actions for ${name}` });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: item }).click();
}

async function expandShelf(page: Page): Promise<void> {
  if ((await shelfToggle(page).getAttribute('aria-expanded')) !== 'true') {
    await shelfToggle(page).click();
  }
  await expect(shelfToggle(page)).toHaveAttribute('aria-expanded', 'true');
}

const opacityOf = (locator: Locator): Promise<string> =>
  locator.evaluate((el) => getComputedStyle(el).opacity);

test('the cluster shows on keyboard focus; snooze moves the tile to the shelf and Wake brings it back', async ({
  page,
}) => {
  await open(page, '/?engine=stub');
  await showGrid(page);
  const total = await tiles(page).count();
  const first = tiles(page).first();
  const name = await tileName(first);
  await expect(boardRoot(page)).not.toHaveAttribute('data-shelf-count');

  // Calm at rest; keyboard focus inside the tile reveals its cluster only.
  expect(await opacityOf(tiles(page).nth(1).getByRole('toolbar'))).toBe('0');
  await first.focus();
  await page.keyboard.press('Tab');
  const toolbar = first.getByRole('toolbar', { name: `Actions for ${name}` });
  await expect(toolbar.getByRole('button', { name: `Pin ${name}` })).toBeFocused();
  expect(await opacityOf(toolbar)).toBe('1');
  expect(await opacityOf(tiles(page).nth(1).getByRole('toolbar'))).toBe('0');

  // Arrow keys rove inside the one toolbar tab stop.
  await page.keyboard.press('ArrowRight');
  const snooze = toolbar.getByRole('button', { name: `Snooze ${name} for 4 hours` });
  await expect(snooze).toBeFocused();
  await expect(snooze).toHaveAttribute('data-action', 'widget:snooze');
  await page.keyboard.press('Enter');

  await expect(tileByName(page, name)).toHaveCount(0);
  await expect(tiles(page)).toHaveCount(total - 1);
  await expect(toasts(page).filter({ hasText: `Snoozed ${name} for 4 hours` })).toBeVisible();
  // Focus moved to the tile now in its place, not to <body>.
  await expect(tiles(page).first()).toBeFocused();

  await expect(boardRoot(page)).toHaveAttribute('data-shelf-count', '1');
  await expect(shelfToggle(page)).toHaveText(/^Calm shelf · 1/);
  await expect(shelfToggle(page)).toHaveAttribute('aria-expanded', 'false');
  await expandShelf(page);
  const row = shelfRows(page).filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(/Snoozed until \S+/);

  await row.getByRole('button', { name: `Wake ${name}` }).click();
  await expect(tileByName(page, name)).toHaveCount(1);
  await expect(tiles(page)).toHaveCount(total);
  await expect(boardRoot(page)).not.toHaveAttribute('data-shelf-count');
  await expect(shelf(page)).toHaveCount(0);
});

test('⋯ → Mute for 24 hours puts the Watch on the shelf as muted, with an undo toast', async ({
  page,
}) => {
  await open(page, '/?engine=stub');
  await showGrid(page);
  const name = await tileName(tiles(page).nth(1));

  await runMenuItem(page, name, 'Mute for 24 hours');
  await expect(tileByName(page, name)).toHaveCount(0);
  const undoToast = toasts(page).filter({ hasText: `Muted ${name} for 24 hours` });
  await expect(undoToast).toBeVisible();
  await expect(undoToast.getByRole('button', { name: /^Undo: / })).toBeVisible();

  await expect(boardRoot(page)).toHaveAttribute('data-shelf-count', '1');
  await expandShelf(page);
  const row = shelfRows(page).filter({ hasText: name });
  await expect(row).toContainText(/Muted until \S+/);
  await expect(row).toHaveAttribute('data-shelf-reason', 'muted');
  await expect(row.getByRole('button', { name: `Unmute ${name}` })).toBeVisible();

  await undoToast.getByRole('button', { name: /^Undo: / }).click();
  await expect(tileByName(page, name)).toHaveCount(1);
  await expect(boardRoot(page)).not.toHaveAttribute('data-shelf-count');
});

test('⋯ → Mark private flags the tile (masking lands in 05-25) and the menu offers to unmark', async ({
  page,
}) => {
  await open(page, '/?engine=stub');
  await showGrid(page);
  const name = await tileName(tiles(page).nth(2));
  await expect(tileByName(page, name)).not.toHaveAttribute('data-private', 'true');

  await runMenuItem(page, name, 'Mark private');
  await expect(tileByName(page, name)).toHaveAttribute('data-private', 'true');
  // Private is not a shelf reason: the tile stays on the board.
  await expect(boardRoot(page)).not.toHaveAttribute('data-shelf-count');

  await runMenuItem(page, name, 'Unmark private');
  await expect(tileByName(page, name)).not.toHaveAttribute('data-private', 'true');
});

test('seven shelved Watches page in mindful batches: five, then "Show 2 more"', async ({
  page,
}) => {
  await open(page, '/?engine=stub');
  await showGrid(page);
  const total = await tiles(page).count();
  const shelved: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    const name = await tileName(tiles(page).first());
    await runMenuItem(page, name, 'Shelve');
    await expect(tileByName(page, name)).toHaveCount(0);
    shelved.push(name);
  }
  await expect(tiles(page)).toHaveCount(total - 7);
  await expect(boardRoot(page)).toHaveAttribute('data-shelf-count', '7');

  await expandShelf(page);
  await expect(shelfRows(page)).toHaveCount(5);
  const more = shelf(page).getByRole('button', { name: 'Show 2 more' });
  await expect(more).toBeVisible();
  for (const row of await shelfRows(page).all()) {
    await expect(row).toContainText('Shelved by you');
  }

  await more.click();
  await expect(shelfRows(page)).toHaveCount(7);
  await expect(shelf(page).getByRole('button', { name: /^Show \d+ more$/ })).toHaveCount(0);
  // Focus lands on the first newly shown row, not back at the top.
  await expect(shelfRows(page).nth(5).getByRole('button')).toBeFocused();
  const rowNames = await shelfRows(page).locator('.df-calm-shelf__name').allInnerTexts();
  expect([...rowNames].sort()).toEqual([...shelved].sort());

  // Return one: it goes back to the board and the counts follow.
  await shelfRows(page)
    .first()
    .getByRole('button', { name: /^Return .+ to the board$/ })
    .click();
  await expect(boardRoot(page)).toHaveAttribute('data-shelf-count', '6');
  await expect(tiles(page)).toHaveCount(total - 6);
});

test('live engine: visible tiles + the shelf chip + outside this scenario account for every Watch', async ({
  page,
}) => {
  await open(page, '/');
  await waitForEngine(page);
  await showGrid(page);
  const name = await tileName(tiles(page).nth(1));
  await runMenuItem(page, name, 'Mute for 24 hours');
  await expect(tileByName(page, name)).toHaveCount(0);
  await expect(shelfRows(page).filter({ hasText: name })).toHaveCount(0); // collapsed

  // One evaluate, so no engine snapshot lands between the reads.
  const counts = await page.evaluate((label) => {
    const main = document.querySelector('main#df-ws-main');
    const outside = document.querySelector('[data-outside-count]');
    const strip = document.querySelector('section.df-calm-shelf');
    return {
      tiles: document.querySelectorAll(`section[aria-label="${label}"] .df-tile`).length,
      shelf: Number(main?.getAttribute('data-shelf-count') ?? 0),
      strip: Number(strip?.getAttribute('data-shelf-count') ?? 0),
      outside: Number(outside?.getAttribute('data-outside-count') ?? 0),
    };
  }, GRID_LABEL);
  expect(counts.shelf).toBeGreaterThanOrEqual(1);
  expect(counts.strip).toBe(counts.shelf);
  expect(counts.tiles + counts.shelf + counts.outside).toBe(TOTAL_WATCHES);

  // Engine order: the board's own shelf first, user-shelved after it; page through every batch.
  await expandShelf(page);
  const more = shelf(page).getByRole('button', { name: /^Show \d+ more$/ });
  while ((await more.count()) > 0) await more.click();
  await expect(shelfRows(page)).toHaveCount(counts.shelf);
  const row = shelfRows(page).filter({ hasText: name });
  await expect(row).toHaveAttribute('data-shelf-reason', 'muted');
  // Every row says why it is there and offers a way back (or says when it returns).
  for (const r of await shelfRows(page).all()) {
    await expect(r.locator('.df-calm-shelf__reason')).not.toBeEmpty();
    expect(await r.locator('button, .df-calm-shelf__quiet').count()).toBe(1);
  }
});

test('board:shelf-show via ⌘K focuses the Orbit shelf ring, and in Grid opens the strip; axe is clean expanded', async ({
  page,
}) => {
  await open(page, '/');
  await waitForEngine(page);
  await expect(page.locator('.df-ws-context [data-action="board:shelf-show"]')).toHaveCount(0);
  const count = Number(await boardRoot(page).getAttribute('data-shelf-count'));
  expect(count).toBeGreaterThan(0);

  // Orbit view: the dimmed outer ring holds the same N, and ⌘K → Show the calm shelf focuses its first node.
  const ring = page
    .getByRole('group', { name: 'Interests in orbit' })
    .locator('.df-orb-node.df-orb--dimmed');
  await expect(ring).toHaveCount(count);
  await openShelfViaPalette(page);
  await expect(ring.first()).toBeFocused();

  // From another view it comes back to the Overview first.
  await page
    .getByRole('navigation', { name: 'Workspace views' })
    .getByRole('button', {
      name: 'Watches',
    })
    .click();
  await openShelfViaPalette(page);
  await expect(ring.first()).toBeFocused();

  // Grid view: it expands the strip and focuses its heading.
  await showGrid(page);
  await expect(shelfToggle(page)).toHaveAttribute('aria-expanded', 'false');
  await openShelfViaPalette(page);
  await expect(shelfToggle(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(shelfToggle(page)).toBeFocused();
  await expect(shelfRows(page)).toHaveCount(Math.min(count, 5));
  await expectCleanAxe(page, 'Overview, Grid face with the calm shelf expanded');

  // An open ⋯ menu is axe-clean too.
  const name = await tileName(tiles(page).first());
  await tileByName(page, name).hover();
  await tileByName(page, name)
    .getByRole('button', { name: `More actions for ${name}` })
    .click();
  await expect(page.getByRole('menu', { name: `More actions for ${name}` })).toBeVisible();
  await expectCleanAxe(page, 'Grid tile action menu open');
  await page.keyboard.press('Escape');
  await expect(
    tileByName(page, name).getByRole('button', { name: `More actions for ${name}` }),
  ).toBeFocused();
});
