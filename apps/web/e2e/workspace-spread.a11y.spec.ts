import { expect, type Locator, type Page, test } from '@playwright/test';
import { TICK_VISIBLE_MS } from '../src/workspace/engine/cadence.js';
import { expectCleanAxe } from './fixtures/axe.js';
import { advanceTicks, installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';
import { addCustomWatch } from './fixtures/watches.js';

/**
 * 05-21: the shared widget spread (D-13, D-14, BOARD-03) and the M0 proof on device-direct sources
 * (D-31, D-32). One spread opens with Enter on a grid tile or an Orbit node, through `widget:open`.
 * A click on either only shows the interest in the panel beside the board. It renders the full forms with their visible table twins, a Why section from the
 * engine's decomposition, the action cluster, stories, History and an honest provenance footer.
 *
 * Every test runs the live engine with the device-direct connectors stubbed from their Phase 2
 * fixtures (Open-Meteo, holidays, NASA RSS) and the news desks from `news-groups.json`; solar/lunar
 * is computed on the device. The clock starts at FIXED_NOW_MS (2026-06-15 12:00 UTC).
 */

const GRID_LABEL = 'Board, in order of importance';

const grid = (page: Page): Locator => page.getByRole('region', { name: GRID_LABEL });
const tileById = (page: Page, id: string): Locator =>
  grid(page).locator(`.df-tile[data-widget-id="${id}"]`);
const viewToggle = (page: Page): Locator => page.getByRole('group', { name: 'Board view' });
const orbitNode = (page: Page, id: string): Locator =>
  page.getByRole('group', { name: 'Interests in orbit' }).locator(`button[data-widget-id="${id}"]`);
const inOrbitRow = (page: Page, id: string): Locator =>
  page
    .getByRole('complementary', { name: 'In orbit ranked list' })
    .locator(`.df-headline-row[data-watch-id="${id}"]`);
const spread = (page: Page): Locator => page.locator('dialog.df-spread');
const spreadFor = (page: Page, id: string): Locator =>
  spread(page).locator(`[data-spread-id="${id}"]`);
const footer = (page: Page): Locator => spread(page).locator('.df-spread__provenance');
const whyHeadline = (page: Page): Locator => spread(page).locator('.df-why__headline');
const historyRows = (page: Page): Locator => spread(page).locator('.df-spread__history-row');
const stage = (page: Page): Locator => page.locator('.df-orbit-stage');

async function open(
  page: Page,
  path: string,
  reducedMotion: 'reduce' | 'no-preference' = 'reduce',
) {
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  await expect(page.locator('main#df-ws-main')).toHaveAttribute('data-engine-status', 'live', {
    timeout: 20_000,
  });
  // Keep the pointer off the stage unless a test puts it there (pointer within = freeze).
  await page.mouse.move(2, 2);
}

async function showGrid(page: Page): Promise<void> {
  await viewToggle(page).getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(grid(page)).toBeVisible();
}

async function showOrbit(page: Page): Promise<void> {
  await viewToggle(page).getByRole('button', { name: 'Orbit', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Interests in orbit' })).toBeVisible();
}

/** Bring an engine-shelved Watch onto the grid through the calm shelf's Pin (05-20). */
async function pinFromShelf(page: Page, name: string): Promise<void> {
  const shelf = page.locator('section.df-calm-shelf');
  const toggle = shelf.locator('button[aria-expanded]');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const pin = shelf.getByRole('button', { name: `Pin ${name} to the board` });
  const more = shelf.getByRole('button', { name: /^Show \d+ more$/ });
  while ((await pin.count()) === 0 && (await more.count()) > 0) await more.click();
  await pin.click();
}

/** Close the spread with Escape and check focus went back to the element that opened it. */
async function closeAndExpectFocus(page: Page, opener: Locator): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(spread(page)).toHaveCount(0);
  await expect(opener).toBeFocused();
}

/** Same reads as `workspace-orbit`: satellite transforms, node boxes and the globe yaw. */
async function motionSample(page: Page): Promise<string> {
  return page.evaluate(() =>
    JSON.stringify({
      yaw: document.querySelector('canvas.df-orbit-earth-canvas')?.getAttribute('data-yaw'),
      sats: [...document.querySelectorAll<HTMLElement>('.df-sat-link')].map(
        (a) => a.style.transform,
      ),
      nodes: [...document.querySelectorAll<HTMLElement>('.df-orb-node')].map((b) => {
        const r = b.getBoundingClientRect();
        return `${r.x.toFixed(1)},${r.y.toFixed(1)}`;
      }),
    }),
  );
}

test('M0: Weather & day opened from a grid tile renders daylight, sun times and the moon, fetched by the device', async ({
  page,
}) => {
  await open(page, '/');
  await showGrid(page);
  // On day 0 the engine shelves Weather & day; its one-step way back from the calm shelf is Pin.
  await pinFromShelf(page, 'Weather & day');
  const tile = tileById(page, 'weather');
  await expect(tile).toBeVisible();
  await tile.focus();
  await page.keyboard.press('Enter');

  const body = spreadFor(page, 'weather');
  await expect(body).toBeVisible();
  await expect(spread(page).getByRole('heading', { level: 2 })).toHaveText('Weather & day');

  // Arc-meter (daylight elapsed), horizon strip (Sunrise/Sunset) and status list (moon phase).
  await expect(body.locator('svg[data-form-svg="arc-meter"]')).toBeVisible({ timeout: 20_000 });
  const strip = body
    .locator('.df-spread__form')
    .filter({ has: page.locator('svg[data-form-svg="horizon-strip"]') });
  await expect(strip).toHaveCount(1);
  await expect(strip.locator('.df-spread__twin')).toContainText('Sunrise');
  await expect(strip.locator('.df-spread__twin')).toContainText('Sunset');
  const status = body
    .locator('.df-spread__form')
    .filter({ has: page.locator('svg[data-form-svg="status-list"]') });
  await expect(status.locator('.df-spread__twin')).toContainText(
    /(New|Full) moon|(Waxing|Waning) (crescent|gibbous)|(First|Last) quarter/,
  );
  // The larger twin is visible here, not collapsed: one per SVG form.
  const svgs = await body.locator('svg.df-form-svg').count();
  expect(svgs).toBeGreaterThanOrEqual(3);
  await expect(body.locator('.df-spread__twin table')).toHaveCount(svgs);
  await expect(body.locator('.df-spread__twin table').first()).toBeVisible();

  await expect(footer(page)).toContainText('fetched by your device');
  await expect(footer(page)).toContainText('Open-Meteo');
  await expect(whyHeadline(page)).not.toBeEmpty();
  await expectCleanAxe(page, 'Weather & day spread');

  await closeAndExpectFocus(page, tile);
});

test("M0: Space & science opened from an Orbit node shows its story volume from NASA's feed", async ({
  page,
}) => {
  await open(page, '/');
  const node = orbitNode(page, '4');
  await expect(node).toHaveCount(1);
  await node.click();
  await expect(node).toHaveAttribute('aria-current', 'true');
  await expect(spread(page)).toHaveCount(0);
  await node.press('Enter');

  const body = spreadFor(page, '4');
  await expect(body).toBeVisible();
  // The headline figures lead: a stat tile and a sparkline, each with a numeric twin cell.
  const statTile = body
    .locator('.df-spread__form')
    .filter({ has: page.locator('svg[data-form-svg="stat-tile"]') });
  await expect(statTile).toHaveCount(1, { timeout: 20_000 });
  await expect(body.locator('svg[data-form-svg="sparkline"]')).toHaveCount(1);
  await expect(statTile.locator('.df-spread__twin td').first()).toHaveText(/\d/);
  // The publisher breakdown names NASA, not the source's internal id.
  const flow = body
    .locator('.df-spread__form')
    .filter({ has: page.locator('svg[data-form-svg="flow"]') });
  await expect(flow).toHaveCount(1);
  await expect(flow.locator('.df-spread__twin')).not.toContainText(/[0-9A-HJKMNP-TV-Z]{26}/);

  await expect(footer(page)).toContainText("From NASA's public feed");
  await expect(footer(page)).toContainText('fetched by your device');
  await expectCleanAxe(page, 'Space & science spread');

  // Escape returns focus to the node that opened it.
  await page.mouse.move(2, 2);
  await closeAndExpectFocus(page, node);
});

test('In-orbit list on /orbit focuses without a modal; World news spread says the DayFlow server gathered its stories', async ({
  page,
}) => {
  await open(page, '/orbit');
  const row = inOrbitRow(page, 'world');
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(row).toHaveAttribute('aria-current', 'true');
  await expect(spread(page)).toHaveCount(0);

  const node = orbitNode(page, 'world');
  await expect(node).toHaveCount(1);
  await node.press('Enter');

  await expect(spreadFor(page, 'world')).toBeVisible();
  await expect(footer(page)).toContainText('gathered by the DayFlow server');
  await expect(footer(page)).not.toContainText('your device');
  // The Why section: a plain-language headline and sentence from the engine's decomposition.
  const why = spread(page).locator('.df-spread__why');
  await expect(why.getByRole('heading', { name: "Why it's here" })).toBeVisible();
  await expect(whyHeadline(page)).not.toBeEmpty();
  await expect(why.locator('.df-why__sentence')).toContainText(/\.$/);
  // Stories are links that open the publisher's page in a new tab without an opener.
  const links = spread(page).locator('.df-spread__story a');
  if ((await links.count()) > 0) {
    await expect(links.first()).toHaveAttribute('target', '_blank');
    await expect(links.first()).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(links.first()).toHaveAttribute('href', /^https:\/\//);
  }
  expect(await spread(page).locator('.df-spread__story').count()).toBeLessThanOrEqual(5);

  await closeAndExpectFocus(page, node);
});

test('the Why for a sample Watch starts with "Sample" and makes no claim about a usual', async ({
  page,
}) => {
  // Every default Watch has a live source, so only a Watch the user adds is a sample.
  await open(page, '/');
  await addCustomWatch(page, 'Brooklyn jazz');
  const node = page
    .getByRole('group', { name: 'Interests in orbit' })
    .locator('button[data-widget-id]')
    .filter({ hasText: 'Brooklyn jazz' });
  // A new Watch reads "ranking on the next update" until the engine has ticked with it. An open
  // spread holds the board, and so does the focus it hands back, so tick with both gone.
  await expect(async () => {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await advanceTicks(page, TICK_VISIBLE_MS);
    await node.focus();
    await page.keyboard.press('Enter');
    await expect(spread(page)).toBeVisible();
    const headline = await whyHeadline(page).innerText();
    if (!headline.startsWith('Sample')) {
      await page.keyboard.press('Escape');
      await expect(spread(page)).toHaveCount(0);
    }
    expect(headline).toMatch(/^Sample/);
  }).toPass({ timeout: 30_000 });
  const sentence = spread(page).locator('.df-why__sentence');
  await expect(sentence).toHaveText(/^Sample/);
  await expect(sentence).not.toContainText('usual');
  await expect(spread(page).locator('.df-spread__why')).not.toContainText('Surprise');
  await expect(footer(page)).toHaveText(/Sample watch: no source yet/);

  await closeAndExpectFocus(page, node);
});

test('Pin and Unpin from the spread are recorded in its History, newest first', async ({
  page,
}) => {
  await open(page, '/');
  await showGrid(page);
  const tile = tileById(page, 'culture');
  await expect(tile).toBeVisible();
  // A click on the tile body (not its cluster) only shows it in the panel; Enter opens the spread.
  await tile.locator('.df-tile__name').click();
  await expect(tile).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.df-inspector-card')).toContainText('Culture');
  await expect(spread(page)).toHaveCount(0);
  await tile.press('Enter');
  await expect(spreadFor(page, 'culture')).toBeVisible();
  await expect(spread(page).getByText('No changes yet.')).toBeVisible({ timeout: 10_000 });

  // The spread's cluster is always visible; the ⋯ menu opens inside the modal and is axe-clean.
  const cluster = spread(page).getByRole('toolbar', { name: 'Actions for Culture' });
  await expect(cluster).toBeVisible();
  await cluster.getByRole('button', { name: 'More actions for Culture' }).click();
  const menu = page.getByRole('menu', { name: 'More actions for Culture' });
  await expect(menu.getByRole('menuitem', { name: 'Mute for 24 hours' })).toBeFocused();
  await expectCleanAxe(page, 'spread action menu open');
  // Escape closes the menu only; the spread stays open with focus back on ⋯.
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(spread(page)).toBeVisible();
  await expect(cluster.getByRole('button', { name: 'More actions for Culture' })).toBeFocused();

  await cluster.getByRole('button', { name: 'Pin Culture' }).click();
  await expect(historyRows(page).first()).toContainText('Pinned', { timeout: 10_000 });
  const unpin = cluster.getByRole('button', { name: 'Unpin Culture' });
  await expect(unpin).toBeVisible();
  // The Why section still explains the placement while the board holds still for the spread.
  await expect(whyHeadline(page)).not.toBeEmpty();

  // The inverse is recorded too, newest first.
  await unpin.click();
  await expect(historyRows(page).first()).toContainText('Unpinned', { timeout: 10_000 });
  await expect(historyRows(page).nth(1)).toContainText('Pinned');
  await expect(historyRows(page)).toHaveCount(2);
  await expectCleanAxe(page, 'spread after pin');
});

test('the spread freezes Orbit motion while open and returns focus to its opener in every view', async ({
  page,
}) => {
  await open(page, '/', 'no-preference');
  await expect(stage(page)).toHaveAttribute('data-motion', 'ambient');

  // Orbit node by keyboard: focus moves into the spread, so only the spread holds the motion.
  const node = orbitNode(page, 'world');
  await node.focus();
  await page.keyboard.press('Enter');
  await expect(spreadFor(page, 'world')).toBeVisible();
  await page.mouse.move(2, 2);
  await expect(stage(page)).toHaveAttribute('data-motion', 'frozen');
  const held = await motionSample(page);
  await page.waitForTimeout(500);
  expect(await motionSample(page)).toBe(held);
  await expectCleanAxe(page, 'spread over the Orbit');
  await closeAndExpectFocus(page, node);
  // Focus on the node is itself a freeze reason; moving it off the stage lets motion run again.
  await page
    .getByRole('navigation', { name: 'Workspace views' })
    .getByRole('button')
    .first()
    .focus();
  await expect(stage(page)).toHaveAttribute('data-motion', 'ambient');

  // Grid tile.
  await showGrid(page);
  const tile = grid(page).locator('.df-tile').first();
  await tile.focus();
  await page.keyboard.press('Enter');
  await expect(spread(page)).toBeVisible();
  await expect(spread(page).locator('[data-spread-id]')).toHaveAttribute(
    'data-spread-id',
    (await tile.getAttribute('data-widget-id')) ?? '',
  );
  await closeAndExpectFocus(page, tile);

  // Orbit node on the fullscreen Orbit (left-rail In-orbit rows focus in place without opening a modal).
  await showOrbit(page);
  await page.goto('/orbit', { waitUntil: 'networkidle' });
  const row = inOrbitRow(page, 'culture');
  await row.click();
  await expect(row).toHaveAttribute('aria-current', 'true');
  await expect(spread(page)).toHaveCount(0);

  const fsNode = orbitNode(page, 'culture');
  await fsNode.focus();
  await page.keyboard.press('Enter');
  await expect(spreadFor(page, 'culture')).toBeVisible();
  // Escape closes the spread, not the fullscreen Orbit.
  await closeAndExpectFocus(page, fsNode);
  await expect(page).toHaveURL(/\/orbit$/);
});
