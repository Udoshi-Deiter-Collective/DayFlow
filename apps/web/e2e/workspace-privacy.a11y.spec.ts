import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-25: the Privacy Curtain (P) as structural redaction (TUNE-04). Financial Watches (the fintech
 * desk, Ethereum, Prediction markets, Solana) and Watches marked private show MASK in place of every
 * name, number and label: in SVG forms, in table twins, on tiles, in the spread, the Why popover and
 * overlay, Orbit nodes, the In-orbit list, Market pulse, the ticker and toasts. The real text is gone
 * from the DOM (no blur), accessible names read "Hidden by Privacy Curtain" or "Hidden watch", masked
 * cards keep their shape, and P again restores everything.
 */

const MASK = '••••';
const CURTAIN_LABEL = 'Hidden by Privacy Curtain';
const GRID_LABEL = 'Board, in order of importance';
const FINANCIAL_IDS = ['fintech', '1', '2', 'solana'] as const;

/** Values and words from the fixtures and the reference data that must never reach the DOM. */
const CURTAINED_TEXT = [
  '$3,248.60',
  '+2.14%',
  '$146.82',
  '4.12%',
  'Fintech story 1',
  'Fintech & money',
  '$64,250',
] as const;

const grid = (page: Page): Locator => page.getByRole('region', { name: GRID_LABEL });
const tiles = (page: Page): Locator => grid(page).locator('.df-tile');
const tile = (page: Page, id: string): Locator => grid(page).locator(`[data-widget-id="${id}"]`);
const viewToggle = (page: Page): Locator => page.getByRole('group', { name: 'Board view' });
const orbitNode = (page: Page, id: string): Locator =>
  page.getByRole('group', { name: 'Interests in orbit' }).locator(`[data-widget-id="${id}"]`);
const toasts = (page: Page): Locator =>
  page.getByRole('list', { name: 'Notifications' }).getByRole('listitem');

/** The page's markup with `&amp;` decoded, so a name such as "Fintech & money" can match. */
const markup = async (page: Page): Promise<string> =>
  (await page.content()).replaceAll('&amp;', '&');

async function open(page: Page, path: string): Promise<void> {
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  // The stub engine (`?engine=stub`, which shelves nothing by itself) has no engine chip.
  if (!path.includes('engine=stub')) {
    await expect(page.locator('main#df-ws-main')).toHaveAttribute(
      'data-engine-status',
      /^(live|follower)$/,
      { timeout: 20_000 },
    );
  }
  await page.mouse.move(0, 0);
}

async function showGrid(page: Page): Promise<void> {
  await viewToggle(page).getByRole('button', { name: 'Grid', exact: true }).click();
  await expect(grid(page)).toBeVisible();
  await expect(tiles(page).first()).toBeVisible();
}

async function showOrbit(page: Page): Promise<void> {
  await viewToggle(page).getByRole('button', { name: 'Orbit', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Interests in orbit' })).toBeVisible();
}

async function curtain(page: Page, on: boolean): Promise<void> {
  await page.keyboard.press('p');
  const masked = page.locator('[data-masked="true"]');
  if (on) await expect(masked.first()).toBeAttached();
  else await expect(masked).toHaveCount(0);
}

/** Open a tile's ⋯ menu (by Watch id; its accessible name may be masked) and run one item. */
async function runMenuItem(page: Page, id: string, item: string): Promise<void> {
  const target = tile(page, id);
  await target.hover();
  const more = target.getByRole('button', { name: /^More actions for / });
  await more.click();
  const menu = page.getByRole('menu', { name: /^More actions for / });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: item }).click();
  await expect(menu).toHaveCount(0);
}

/** Every glyph and every twin cell inside `scope`, read in one evaluate. */
async function maskedContent(scope: Locator): Promise<{
  texts: string[];
  cells: string[];
  svgLabels: string[];
  blurred: number;
}> {
  return scope.evaluate((root) => {
    const all = [root, ...root.querySelectorAll('*')];
    return {
      texts: [...root.querySelectorAll('svg text')].map((t) => t.textContent ?? ''),
      cells: [...root.querySelectorAll('tbody td, tbody th')].map((c) => c.textContent ?? ''),
      svgLabels: [...root.querySelectorAll('svg.df-form-svg')].map(
        (s) => s.getAttribute('aria-label') ?? '',
      ),
      blurred: all.filter((el) => getComputedStyle(el).filter.includes('blur')).length,
    };
  });
}

function expectAllMasked(content: Awaited<ReturnType<typeof maskedContent>>): void {
  for (const t of content.texts) expect(t).toBe(MASK);
  for (const c of content.cells) expect([MASK, '']).toContain(c);
  for (const l of content.svgLabels) expect(l).toBe(CURTAIN_LABEL);
  expect(content.blurred).toBe(0);
}

test('P masks every glyph and twin cell of financial tiles, structurally and with ARIA', async ({
  page,
}) => {
  await open(page, '/');
  await showGrid(page);
  await expect(grid(page).locator('svg.df-form-svg text').first()).toBeAttached();
  const present = [];
  for (const id of FINANCIAL_IDS) if ((await tile(page, id).count()) > 0) present.push(id);
  expect(present.length).toBeGreaterThan(0);

  await curtain(page, true);
  for (const id of present) {
    const t = tile(page, id);
    await expect(t).toHaveAttribute('data-masked', 'true');
    await expect(t.locator('.df-tile__name')).toContainText(MASK);
    await expect(t.getByRole('img', { name: CURTAIN_LABEL }).first()).toBeAttached();
    expectAllMasked(await maskedContent(t));
  }
  // The fintech desk has real forms: its SVG glyphs and twin cells are all masked, none blurred.
  const fintech = await maskedContent(tile(page, 'fintech'));
  expect(fintech.texts.length).toBeGreaterThan(0);
  expect(fintech.cells.length).toBeGreaterThan(0);
  expect(fintech.texts.join('')).not.toMatch(/\d/);
  await expect(tile(page, 'fintech')).not.toContainText('Fintech & money');
  // Ordinary Watches are untouched.
  await expect(tile(page, 'world')).not.toHaveAttribute('data-masked', 'true');
  await expectCleanAxe(page, '/ grid with Privacy Curtain');
});

test('masked tiles keep their shape: the board does not reflow when the curtain toggles', async ({
  page,
}) => {
  await open(page, '/');
  await showGrid(page);
  const boxes = (): Promise<string[]> =>
    tiles(page).evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return `${el.getAttribute('data-widget-id')}:${r.x},${r.y},${r.width},${r.height}`;
      }),
    );
  const before = await boxes();
  await curtain(page, true);
  expect(await boxes()).toEqual(before);
  await curtain(page, false);
  expect(await boxes()).toEqual(before);
});

test('a Watch marked private is masked on its tile, spread, Why popover, Why overlay and Orbit node', async ({
  page,
}) => {
  await open(page, '/?engine=stub');
  await showGrid(page);
  await curtain(page, true);
  await expect(tile(page, 'world')).not.toHaveAttribute('data-masked', 'true');
  await expect(tile(page, 'world').locator('.df-tile__name')).toHaveText('World news');

  await runMenuItem(page, 'world', 'Mark private');
  const world = tile(page, 'world');
  await expect(world).toHaveAttribute('data-masked', 'true');
  await expect(world.locator('.df-tile__name')).toHaveText(MASK);
  await expect(world.getByRole('button', { name: 'Why is Hidden watch here?' })).toBeAttached();

  // Why popover: named after "Hidden watch", never the Watch.
  await world.hover();
  await world.getByRole('button', { name: 'Why is Hidden watch here?' }).click();
  const popover = page.getByRole('dialog', { name: 'Why Hidden watch is here' });
  await expect(popover).toBeVisible();
  await expect(popover).not.toContainText('World news');
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);

  // The spread: title, forms and stories masked.
  await world.click({ position: { x: 12, y: 60 } });
  const spread = page.getByRole('dialog', { name: 'Hidden watch' });
  await expect(spread).toBeVisible();
  await expect(spread.locator('[data-spread-id="world"]')).toHaveAttribute('data-masked', 'true');
  await expect(spread).not.toContainText('World news');
  expectAllMasked(await maskedContent(spread));
  await expectCleanAxe(page, '/ spread with Privacy Curtain');
  await page.keyboard.press('Escape');
  await expect(spread).toHaveCount(0);

  // The Why overlay (W latches it): the row shows MASK and is named after "Hidden watch".
  await page.keyboard.press('w');
  const row = page.locator('[data-why-row-id="world"]');
  await expect(row).toContainText(MASK);
  await expect(row).not.toContainText('World news');
  await expect(row).toHaveAttribute('aria-label', /Hidden watch/);
  await page.keyboard.press('w');
  await expect(row).toHaveCount(0);

  // The Orbit node and the In-orbit row.
  await showOrbit(page);
  const node = orbitNode(page, 'world');
  await expect(node.locator('.df-orb-node__label')).toHaveText(MASK);
  await expect(node).toHaveAttribute('aria-label', /Hidden watch/);
  const listRow = page
    .getByRole('complementary', { name: 'In orbit ranked list' })
    .locator('[data-watch-id="world"]');
  await expect(listRow).toHaveAttribute('data-masked', 'true');
  await expect(listRow).not.toContainText('World news');
});

test('muting a private Watch under the curtain says MASK in the undo toast, not its name', async ({
  page,
}) => {
  await open(page, '/?engine=stub');
  await showGrid(page);
  await runMenuItem(page, 'world', 'Mark private');
  await curtain(page, true);

  await runMenuItem(page, 'world', 'Mute for 24 hours');
  const toast = toasts(page).filter({ hasText: 'Muted' });
  await expect(toast).toContainText(`Muted ${MASK} for 24 hours`);
  await expect(toast).not.toContainText('World news');
  await expect(
    toast.getByRole('button', { name: 'Undo: Muted Hidden watch for 24 hours' }),
  ).toBeVisible();
  // The calm shelf row is masked too.
  const shelfRow = page.locator('section.df-calm-shelf [data-watch-id="world"]');
  await page.locator('section.df-calm-shelf button[aria-expanded]').click();
  await expect(shelfRow).toHaveAttribute('data-masked', 'true');
  await expect(shelfRow.getByRole('button', { name: /Hidden watch/ })).toBeVisible();
  await expect(shelfRow).not.toContainText('World news');
});

test('with the curtain on, no curtained value or name is anywhere in the DOM or the a11y tree', async ({
  page,
}) => {
  await open(page, '/');
  // The ticker is opt-in; turn it on so its market and headline streams are scanned too.
  await page.keyboard.press('t');
  const tune = page.getByRole('dialog', { name: /Tune/ });
  await tune.getByRole('button', { name: 'Ticker: Off' }).click();
  await page.keyboard.press('Escape');
  await expect(tune).toHaveCount(0);

  // Unmasked, the values are on the page, so the scan below has something to find.
  await expect(page.locator('body')).toContainText('$3,248.60');
  const unmasked = await markup(page);
  const shown = CURTAINED_TEXT.filter((value) => unmasked.includes(value));
  // Every one of them: a value that stops rendering would make the masked scan prove nothing.
  expect(shown).toEqual([...CURTAINED_TEXT]);
  await curtain(page, true);
  for (const view of ['orbit', 'grid'] as const) {
    if (view === 'grid') await showGrid(page);
    const html = await markup(page);
    const text = await page.locator('body').innerText();
    const tree = await page.locator('body').ariaSnapshot();
    for (const value of CURTAINED_TEXT) {
      expect(html, `${view}: DOM contains ${value}`).not.toContain(value);
      expect(text, `${view}: text contains ${value}`).not.toContain(value);
      expect(tree, `${view}: a11y tree contains ${value}`).not.toContain(value);
    }
  }
});

test('P again restores every name, figure and twin; axe is clean both ways', async ({ page }) => {
  await open(page, '/');
  await showGrid(page);
  const fintech = tile(page, 'fintech');
  // Its forms draw once the stories are in; sampled earlier, there is no structure to compare.
  await expect.poll(async () => (await maskedContent(fintech)).texts.length).toBeGreaterThan(0);
  const before = await maskedContent(fintech);
  await curtain(page, true);
  await expectCleanAxe(page, '/ masked');
  await curtain(page, false);
  await expect(fintech).not.toHaveAttribute('data-masked', 'true');
  // Figures can legitimately change while the curtain is down (story ingest lands), so compare
  // structure and prove nothing is still masked rather than demanding identical values.
  const after = await maskedContent(fintech);
  expect(after.texts.length).toBe(before.texts.length);
  expect(after.cells.length).toBe(before.cells.length);
  expect(after.svgLabels.length).toBe(before.svgLabels.length);
  expect(after.texts.filter((t) => t === MASK)).toEqual([]);
  expect(after.cells.filter((c) => c === MASK)).toEqual([]);
  expect(after.svgLabels.filter((l) => l === CURTAIN_LABEL)).toEqual([]);
  expect(after.blurred).toBe(0);
  await expect(page.getByRole('img', { name: CURTAIN_LABEL })).toHaveCount(0);
  await expect(page.locator('body')).toContainText('$3,248.60');
  await expectCleanAxe(page, '/ unmasked');
});
