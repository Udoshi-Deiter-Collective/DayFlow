import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { advanceTicks, installClock } from './fixtures/clock.js';
import { FIXED_NOW_MS, stubNetwork } from './fixtures/routes.js';

/**
 * 05-22: explainability everywhere (BOARD-03/04, D-14/D-15, DF-042). Every card has a Why button
 * (pin · snooze · why · ⋯) whose popover shows the spread's Why content; holding `?` shows the
 * board-wide overlay (rank, score and dominant term per widget, in salience order) until it is let
 * go; `W` latches it until W or Escape. The overlay is the same in Grid and Orbit, and while it is
 * open the board does not move (engine focus lock + ADR-0014 freeze).
 *
 * Every test runs the live engine on the stubbed fixtures at FIXED_NOW_MS (2026-06-15 12:00 UTC).
 */

const GRID_LABEL = 'Board, in order of importance';

/** The default desk fixture, the base the spike test adds fresh stories to. */
const NEWS_GROUPS = JSON.parse(
  readFileSync(fileURLToPath(new URL('./fixtures/news-groups.json', import.meta.url)), 'utf8'),
) as ReadonlyArray<{ readonly topic: string; readonly entries: readonly unknown[] }>;

const grid = (page: Page): Locator => page.getByRole('region', { name: GRID_LABEL });
const viewToggle = (page: Page): Locator => page.getByRole('group', { name: 'Board view' });
const overlay = (page: Page): Locator => page.getByRole('region', { name: 'Why this order' });
const overlayRows = (page: Page): Locator => overlay(page).locator('[data-why-row-id]');
const popover = (page: Page): Locator => page.locator('.df-why-popover[role="dialog"]');
const spread = (page: Page): Locator => page.locator('dialog.df-spread');
const stage = (page: Page): Locator => page.locator('.df-orbit-stage');
const palette = (page: Page): Locator => page.getByRole('dialog', { name: 'Command palette' });
const toast = (page: Page, text: string): Locator =>
  page.getByRole('list', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: text });

async function open(
  page: Page,
  path = '/',
  reducedMotion: 'reduce' | 'no-preference' = 'reduce',
): Promise<void> {
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  await expect(page.locator('main#df-ws-main')).toHaveAttribute('data-engine-status', 'live', {
    timeout: 20_000,
  });
  // Keep the pointer off the board and the stage (pointer within = focus lock / freeze).
  await page.mouse.move(2, 2);
}

async function showGrid(page: Page): Promise<void> {
  await viewToggle(page).getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(grid(page)).toBeVisible();
  await page.mouse.move(2, 2);
}

async function showOrbit(page: Page): Promise<void> {
  await viewToggle(page).getByRole('button', { name: 'Orbit', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Interests in orbit' })).toBeVisible();
  await page.mouse.move(2, 2);
}

/** Overlay row ids and the on-board (not dimmed) node ids, read in one evaluate. */
async function orderNow(page: Page): Promise<{ rows: string[]; nodes: string[] }> {
  return page.evaluate(() => ({
    rows: [...document.querySelectorAll<HTMLElement>('[data-why-row-id]')].map(
      (el) => el.getAttribute('data-why-row-id') ?? '',
    ),
    nodes: [
      ...document.querySelectorAll<HTMLElement>(
        '.df-orb-node[data-widget-id]:not(.df-orb--dimmed)',
      ),
    ].map((el) => el.getAttribute('data-widget-id') ?? ''),
  }));
}

/** Every row reads "N. Name — score 0.00 — reason", ranked 1..n. */
async function expectRowShape(page: Page): Promise<number> {
  const texts = await overlayRows(page).allInnerTexts();
  expect(texts.length).toBeGreaterThan(1);
  texts.forEach((text, i) => {
    expect(text).toMatch(new RegExp(`^${i + 1}\\. .+ — score -?\\d+\\.\\d{2} — .+$`));
  });
  return texts.length;
}

test('the hero card Why button opens a popover with the same Why as the spread', async ({
  page,
}) => {
  await open(page);
  await showGrid(page);

  const hero = grid(page).locator('.df-tile[data-hero="true"]');
  await expect(hero).toHaveCount(1);
  const name = (await hero.locator('.df-tile__name').innerText()).replace(/^★\s*/, '').trim();
  const id = await hero.getAttribute('data-widget-id');
  expect(id).not.toBeNull();

  // D-12 order: pin · snooze · why · ⋯, and the Why button runs the registry action.
  const toolbar = hero.getByRole('toolbar', { name: `Actions for ${name}` });
  const labels = await toolbar
    .locator('[data-cluster-item]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-action') ?? 'menu'));
  expect(labels).toEqual([
    expect.stringMatching(/^widget:pin$/),
    expect.stringMatching(/^widget:(un)?snooze$/),
    'why:explain',
    'menu',
  ]);

  const whyButton = toolbar.getByRole('button', { name: `Why is ${name} here?` });
  await hero.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(whyButton).toBeFocused();
  await page.keyboard.press('Enter');

  const dialog = popover(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-label', `Why ${name} is here`);
  await expect(whyButton).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
  const headline = (await dialog.locator('.df-why__headline').innerText()).trim();
  expect(headline.length).toBeGreaterThan(0);
  await expect(dialog.locator(`[data-why-popover-id="${id}"]`)).toHaveCount(1);
  await expectCleanAxe(page, 'Why popover on the hero tile');

  // Escape closes only the popover and returns focus to its Why button.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(whyButton).toBeFocused();

  // The spread's Why section says the same thing for the same Watch.
  await hero.focus();
  await page.keyboard.press('Enter');
  await expect(spread(page).locator(`[data-spread-id="${id}"]`)).toBeVisible();
  await expect(spread(page).locator('.df-why__headline')).toHaveText(headline);

  // The spread's own cluster has the Why button too; its popover opens inside the modal.
  const spreadWhy = spread(page).getByRole('button', { name: `Why is ${name} here?` });
  await spreadWhy.click();
  await expect(popover(page)).toBeVisible();
  await expect(popover(page).locator('.df-why__headline')).toHaveText(headline);
  await page.keyboard.press('Escape');
  await expect(popover(page)).toHaveCount(0);
  await expect(spread(page)).toBeVisible();
  await expect(spreadWhy).toBeFocused();
});

test('holding ? shows the overlay in salience order and letting go hides it', async ({ page }) => {
  await open(page);
  await showOrbit(page);
  await expect(overlay(page)).toHaveCount(0);

  await page.keyboard.down('?');
  await expect(overlay(page)).toBeVisible();
  await expect(overlay(page)).toHaveAttribute('data-why-mode', 'hold');
  const count = await expectRowShape(page);
  const order = await orderNow(page);
  // The overlay lists the board in the same order the Orbit (and so the In-orbit list) shows it.
  expect(order.rows).toEqual(order.nodes);
  expect(order.rows).toHaveLength(count);
  // While it shows, the Orbit is frozen.
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');

  await page.keyboard.up('?');
  await expect(overlay(page)).toHaveCount(0);
  await expect(page.locator('.df-why-badge')).toHaveCount(0);

  // '/' still opens Search (no regression from the ? hold under the same key).
  await page.keyboard.press('/');
  await expect(page.getByRole('dialog', { name: 'Search board' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Search board' })).toHaveCount(0);
});

test('W latches the overlay until W again, and Escape closes it too', async ({ page }) => {
  await open(page);
  await showOrbit(page);

  await page.keyboard.press('w');
  await expect(overlay(page)).toBeVisible();
  await expect(overlay(page)).toHaveAttribute('data-why-mode', 'latched');
  // Latched: it stays after the key is up, and a ? keyup does not close it.
  await page.keyboard.up('?');
  await expect(overlay(page)).toBeVisible();

  // Arrow keys move through the rows; a row is a button that explains that widget.
  const first = overlayRows(page).first();
  await first.focus();
  await page.keyboard.press('ArrowDown');
  await expect(overlayRows(page).nth(1)).toBeFocused();
  await expect(overlayRows(page).nth(1)).toHaveAttribute('aria-current', 'true');
  await expectCleanAxe(page, 'Why overlay latched (Orbit)');

  await page.keyboard.press('w');
  await expect(overlay(page)).toHaveCount(0);

  await page.keyboard.press('w');
  await expect(overlay(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(overlay(page)).toHaveCount(0);
  // Escape was spent on the overlay: the Overview is still there.
  await expect(page.getByRole('group', { name: 'Interests in orbit' })).toBeVisible();
});

test('the fullscreen Orbit and Grid show the same overlay rows and per-widget badges', async ({
  page,
}) => {
  await open(page, '/orbit');
  await showOrbit(page);

  await page.keyboard.press('w');
  await expect(overlay(page)).toBeVisible();
  const count = await expectRowShape(page);
  const orbitOrder = await orderNow(page);
  expect(orbitOrder.rows).toEqual(orbitOrder.nodes);

  // Each on-board node wears "rank · term"; shelved (dimmed) nodes do not.
  const onBoard = page.locator('.df-orb-node:not(.df-orb--dimmed)');
  await expect(onBoard.locator('.df-why-badge')).toHaveCount(count);
  await expect(page.locator('.df-orb--dimmed .df-why-badge')).toHaveCount(0);
  await expect(onBoard.first().locator('.df-why-badge')).toHaveText(/^1 · \S/);

  // Switch to Grid with the overlay latched: the same rows, and each tile has its badge. The order
  // is held, but scores stay live, so compare readings with no tick between them.
  await expect(async () => {
    await viewToggle(page).getByRole('button', { name: 'Orbit', exact: true }).click();
    await expect(overlay(page)).toBeVisible();
    const rowTexts = await overlayRows(page).allInnerTexts();
    await showGrid(page);
    await expect(overlay(page)).toBeVisible();
    expect(await overlayRows(page).allInnerTexts()).toEqual(rowTexts);
  }).toPass({ timeout: 15_000 });
  const tiles = grid(page).locator('.df-tile');
  await expect(tiles).toHaveCount(count);
  await expect(tiles.locator('.df-why-badge')).toHaveCount(count);
  await expect(tiles.first().locator('.df-why-badge')).toHaveText(/^1 · \S/);
  const tileIds = await tiles.evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-widget-id')),
  );
  expect(tileIds).toEqual(orbitOrder.rows);
  await expectCleanAxe(page, 'Why overlay latched (fullscreen Grid)');

  // Escape closes the overlay first; the fullscreen view stays.
  await page.keyboard.press('Escape');
  await expect(overlay(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/orbit$/);
});

test('while latched, a minute of engine ticks with a story spike does not move the board', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await open(page, '/', 'no-preference');
  await showOrbit(page);

  await page.keyboard.press('w');
  await expect(overlay(page)).toBeVisible();
  const before = await orderNow(page);
  expect(before.rows).toEqual(before.nodes);
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');
  const yaw = await page.locator('canvas.df-orbit-earth-canvas').getAttribute('data-yaw');

  // A spike: the last on-board desk suddenly has a pile of fresh stories.
  const spikeTopic = 'culture';
  const spike = Array.from({ length: 40 }, (_, i) => ({
    title: `Spike story ${i + 1}`,
    url: `https://example.org/${spikeTopic}/spike-${i + 1}`,
    date: FIXED_NOW_MS + 60_000 - i * 1000,
  }));
  let spiked = 0;
  await page.unroute('**/alpha/news**');
  await page.route('**/alpha/news**', (route) => {
    spiked += 1;
    const body = NEWS_GROUPS.map((g) =>
      g.topic === spikeTopic ? { ...g, entries: [...spike, ...g.entries] } : g,
    );
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  await page.getByRole('button', { name: 'Refresh live feeds' }).click();
  await page.mouse.move(2, 2);
  await expect.poll(() => spiked).toBeGreaterThan(0);
  // A minute of engine ticks, in four jumps (each fires every due timer once; running 3,600
  // animation frames of the globe would only test the machine's speed).
  const main = page.locator('main#df-ws-main');
  const version = async (): Promise<number> =>
    Number(await main.getAttribute('data-engine-version'));
  const firstVersion = await version();
  for (let i = 0; i < 4; i += 1) {
    await advanceTicks(page, 15_000);
  }
  // The engine did tick, and is still the one ordering the board.
  await expect.poll(version).toBeGreaterThan(firstVersion);
  await expect(main).toHaveAttribute('data-engine-status', 'live');

  // Focus lock: the rows and the Orbit are exactly where they were; motion is still frozen.
  const after = await orderNow(page);
  expect(after.rows).toEqual(before.rows);
  expect(after.nodes).toEqual(before.nodes);
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');
  await expect(page.locator('canvas.df-orbit-earth-canvas')).toHaveAttribute('data-yaw', yaw ?? '');

  await page.keyboard.press('Escape');
  await expect(overlay(page)).toHaveCount(0);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a board locked before the engine first places it holds that first placement', async ({
  page,
}) => {
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  // Hold the engine's code until a text field has the focus, which locks the board.
  let release = (): void => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/engine-worker*', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'load' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(palette(page).getByRole('combobox')).toBeFocused();
  const main = page.locator('main#df-ws-main');
  await expect(main).not.toHaveAttribute('data-engine-status', 'live');
  release();
  await expect(main).toHaveAttribute('data-engine-status', 'live', { timeout: 20_000 });
  // Every node in order, the calm shelf's included.
  const order = (): Promise<(string | null)[]> =>
    page
      .locator('.df-orb-node[data-widget-id]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-widget-id')));
  const first = await order();

  // Everything the engine learns while the lock holds waits for the user to finish: here, a pile of
  // fresh stories on the last desk of the board.
  const topic = 'tech';
  const spike = Array.from({ length: 40 }, (_, i) => ({
    title: `Spike story ${i + 1}`,
    url: `https://example.org/${topic}/spike-${i + 1}`,
    date: FIXED_NOW_MS + 60_000 - i * 1000,
  }));
  await page.unroute('**/alpha/news**');
  await page.route('**/alpha/news**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        NEWS_GROUPS.map((g) =>
          g.topic === topic ? { ...g, entries: [...spike, ...g.entries] } : g,
        ),
      ),
    }),
  );
  const fetched = page.waitForResponse((r) => r.url().includes('/alpha/news'));
  // A click would move the focus out of the palette and release the lock.
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('[aria-label="Refresh live feeds"]')?.click(),
  );
  await fetched;
  const version = async (): Promise<number> =>
    Number(await main.getAttribute('data-engine-version'));
  for (let i = 0; i < 3; i += 1) {
    const before = await version();
    await expect
      .poll(async () => {
        await advanceTicks(page, 15_000);
        return version();
      })
      .toBeGreaterThan(before);
    expect(await order()).toEqual(first);
  }
  await expect(main).toHaveAttribute('data-engine-status', 'live');
});

test('with single keys off, ? and W do nothing, but the palette still shows the overlay', async ({
  page,
}) => {
  await open(page);
  await showOrbit(page);

  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeVisible();
  await palette(page).getByRole('combobox', { name: 'Search commands' }).fill('single-key');
  await page.keyboard.press('Enter');
  await expect(toast(page, 'Single-key shortcuts are off')).toBeVisible();

  await page.keyboard.down('?');
  await expect(overlay(page)).toHaveCount(0);
  await page.keyboard.up('?');
  await page.keyboard.press('w');
  await expect(overlay(page)).toHaveCount(0);

  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeVisible();
  await palette(page).getByRole('combobox', { name: 'Search commands' }).fill('show why');
  const option = palette(page).locator('[data-action-id="why:overlay-latch"]');
  await expect(option).toHaveText(/Show why for the whole board/);
  // Single keys are off, so the W hint is hidden in the palette.
  await expect(option.locator('kbd')).toHaveCount(0);
  await option.click();
  await expect(palette(page)).toHaveCount(0);
  await expect(overlay(page)).toBeVisible();
  await expect(overlay(page)).toHaveAttribute('data-why-mode', 'latched');
  await expectCleanAxe(page, 'Why overlay from the palette');

  // The overlay's own Hide button (why:overlay-close) closes it; Escape still would.
  await overlay(page).getByRole('button', { name: 'Hide' }).click();
  await expect(overlay(page)).toHaveCount(0);
});
