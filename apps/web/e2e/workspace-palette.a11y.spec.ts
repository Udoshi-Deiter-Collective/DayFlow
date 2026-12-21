import { expect, type Locator, type Page, test } from '@playwright/test';
// The built registry module only (not the @dayflow/ui barrel, which also loads React FormView).
import { ALL_ACTIONS } from '../../../packages/ui/dist/actions/registry.js';
import { expectCleanAxe } from './fixtures/axe.js';
import { installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-17: the ⌘K command palette (D-18, BOARD-07) and rapid keyboard triage (D-19, TUNE-03). The
 * palette lists every registered action and runs it through the same dispatcher as its button;
 * J/K step focus in salience order, S snoozes, X shelves, M mutes for 24 h and Z undoes, on the
 * Overview and the Orbit; single-key shortcuts can be turned off from the palette and the choice
 * survives a reload (WCAG 2.1.4), while Ctrl/⌘K keeps working.
 */

async function start(page: Page, path = '/'): Promise<void> {
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path, { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  await expect(page.locator('.df-ws-context-chip--engine')).toHaveAttribute(
    'data-engine-status',
    /^(live|follower)$/,
    { timeout: 20_000 },
  );
}

const palette = (page: Page): Locator => page.getByRole('dialog', { name: 'Command palette' });
const combobox = (page: Page): Locator =>
  palette(page).getByRole('combobox', { name: 'Search commands' });
const options = (page: Page): Locator => palette(page).getByRole('option');
const hintButton = (page: Page): Locator =>
  page.getByRole('button', { name: /^Open command palette/ });
const rail = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'In orbit ranked list' });
/** On-board rows; the calm shelf follows them in the same list since 05-25 (D-16). */
const rows = (page: Page): Locator =>
  rail(page).locator('.df-headline-row:not(.df-headline-row--shelved)');
const currentRow = (page: Page): Locator =>
  rail(page).locator('.df-headline-row[aria-current="true"]');
/**
 * Muted Watches on the Orbit's dimmed calm-shelf ring (D-16). Since 05-20 the header has one
 * "Calm shelf · N" chip for the whole shelf, so the muted count is read from the ring's reasons.
 */
const mutedOnShelf = (page: Page): Locator =>
  page
    .getByRole('group', { name: 'Interests in orbit' })
    .locator('button[aria-label$="shelved: Muted"]');
const toast = (page: Page, text: string): Locator =>
  page.getByRole('list', { name: 'Notifications' }).getByRole('listitem').filter({ hasText: text });

/** The Watch name a rail row shows (without the pinned star). */
async function rowName(row: Locator): Promise<string> {
  return (await row.locator('strong').innerText()).replace(/^★\s*/, '').trim();
}

async function openPaletteWithKeys(page: Page): Promise<void> {
  await page.keyboard.press('Control+k');
  await expect(palette(page)).toBeVisible();
  await expect(combobox(page)).toBeFocused();
}

async function runFromPalette(page: Page, query: string): Promise<void> {
  await openPaletteWithKeys(page);
  await combobox(page).fill(query);
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
}

test('Ctrl+K, "pin", Enter pins the focused Watch exactly like the Inspector button', async ({
  page,
}) => {
  await start(page);
  await rows(page).filter({ hasText: 'Culture' }).first().click();
  await expect(currentRow(page)).toContainText('Culture');

  await openPaletteWithKeys(page);
  await combobox(page).fill('pin');
  await expect(options(page).first()).toHaveAttribute('data-action-id', 'widget:pin');
  await expect(options(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(combobox(page)).toHaveAttribute(
    'aria-activedescendant',
    (await options(page).first().getAttribute('id')) ?? '',
  );
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);

  // The same handler as the Inspector's Pin: reasoned undo toast, the button flips to Unpin.
  const pinned = toast(page, 'Pinned Culture');
  await expect(pinned).toBeVisible();
  await expect(pinned).toContainText('Stays at the top of your board');
  await expect(page.getByRole('button', { name: 'Unpin Culture' })).toBeVisible();
  await pinned.getByRole('button', { name: 'Undo: Pinned Culture' }).click();
  await expect(page.getByRole('button', { name: 'Pin Culture as hero' })).toBeVisible();
});

test('the empty palette lists every registered action (BOARD-07 parity)', async ({ page }) => {
  await start(page);
  await openPaletteWithKeys(page);
  await expect(options(page)).toHaveCount(ALL_ACTIONS.length);
  const listed = await options(page).evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-action-id')),
  );
  expect(listed).toEqual(ALL_ACTIONS.map((a) => a.id));
  await expect(palette(page).getByRole('status')).toContainText(`${ALL_ACTIONS.length} commands`);

  // Fuzzy matching: a subsequence finds the action; nonsense finds nothing and says so.
  await combobox(page).fill('snz');
  await expect(options(page).first()).toHaveAttribute('data-action-id', 'widget:snooze');
  await combobox(page).fill('qqqqq');
  await expect(options(page)).toHaveCount(0);
  await expect(palette(page).getByRole('status')).toHaveText('No matching commands');
});

test('J/K step focus in In-orbit order; S snoozes off the list, M mutes and Z undoes', async ({
  page,
}) => {
  await start(page);
  const total = await rows(page).count();
  const first = await rowName(rows(page).nth(0));
  const second = await rowName(rows(page).nth(1));
  await expect(currentRow(page)).toContainText(first);

  await page.keyboard.press('j');
  await expect(currentRow(page)).toContainText(second);
  await page.keyboard.press('k');
  await expect(currentRow(page)).toContainText(first);
  await page.keyboard.press('j');
  await expect(currentRow(page)).toContainText(second);

  await page.keyboard.press('s');
  await expect(toast(page, `Snoozed ${second} for 4 hours`)).toBeVisible();
  await expect(rows(page)).toHaveCount(total - 1);
  await expect(rows(page).filter({ hasText: second })).toHaveCount(0);

  await page.keyboard.press('z');
  await expect(rows(page)).toHaveCount(total);
  await expect(rows(page).filter({ hasText: second })).toHaveCount(1);

  // M mutes whichever Watch is focused now; Z undoes that too.
  const focused = await rowName(currentRow(page));
  await page.keyboard.press('m');
  await expect(toast(page, `Muted ${focused} for 24 hours`)).toBeVisible();
  await expect(mutedOnShelf(page)).toHaveCount(1);
  await page.keyboard.press('z');
  await expect(mutedOnShelf(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(total);

  // Nothing left to undo is said, not silently ignored.
  await page.keyboard.press('z');
  await expect(toast(page, 'Nothing to undo')).toBeVisible();

  // Typing in a field never triggers triage keys.
  await openPaletteWithKeys(page);
  await combobox(page).fill('sxmz');
  await page.keyboard.press('Escape');
  await expect(rows(page)).toHaveCount(total);
});

test('on the Orbit, S and X move the focused Watch onto the calm shelf; Z brings it back', async ({
  page,
}) => {
  await start(page, '/orbit');
  const board = rail(page).locator('.df-headline-row:not(.df-headline-row--shelved)');
  const shelved = rail(page).locator('.df-headline-row--shelved');
  const shelfHeading = rail(page).getByRole('heading', { name: /^Calm shelf · \d+$/ });
  // The seeded board may already shelve something (paused/essential-only); count from there.
  const total = await board.count();
  const shelf0 = await shelved.count();

  await page.keyboard.press('j');
  const snoozed = await rowName(currentRow(page));
  await page.keyboard.press('s');
  await expect(toast(page, `Snoozed ${snoozed} for 4 hours`)).toBeVisible();
  await expect(shelfHeading).toHaveText(`Calm shelf · ${shelf0 + 1}`);
  await expect(board).toHaveCount(total - 1);
  await expect(shelved.filter({ hasText: snoozed })).toHaveCount(1);

  await page.keyboard.press('x');
  await expect(shelfHeading).toHaveText(`Calm shelf · ${shelf0 + 2}`);
  await expect(board).toHaveCount(total - 2);

  await page.keyboard.press('z');
  await expect(shelfHeading).toHaveText(`Calm shelf · ${shelf0 + 1}`);
  await expect(board).toHaveCount(total - 1);
  await expect(shelved.filter({ hasText: snoozed })).toHaveCount(1);
});

test('single-key shortcuts turn off from the palette and stay off after a reload', async ({
  page,
}) => {
  await start(page);
  const tune = page.getByRole('dialog', { name: 'Tune board' });

  await runFromPalette(page, 'single-key');
  await expect(toast(page, 'Single-key shortcuts are off')).toBeVisible();

  const total = await rows(page).count();
  await page.keyboard.press('t');
  await page.keyboard.press('j');
  await page.keyboard.press('s');
  await expect(tune).toHaveCount(0);
  await expect(rows(page)).toHaveCount(total);

  // Persisted: still off after a reload. (The engine status is not needed for this.)
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  await page.keyboard.press('t');
  await expect(tune).toHaveCount(0);

  // Ctrl+K still opens the palette, and the hint list hides single keys but keeps ⌘K.
  await openPaletteWithKeys(page);
  await expect(
    options(page).filter({ hasText: 'Snooze focused watch' }).locator('kbd'),
  ).toHaveCount(0);
  await expect(options(page).filter({ hasText: 'Open command palette' }).locator('kbd')).toHaveText(
    /^(Ctrl K|⌘K)$/,
  );
  await combobox(page).fill('single-key');
  await page.keyboard.press('Enter');
  await expect(toast(page, 'Single-key shortcuts are on')).toBeVisible();
  await page.keyboard.press('t');
  await expect(tune).toBeVisible();
});

test('the palette is keyboard operable, axe-clean, and Escape returns focus to the hint', async ({
  page,
}) => {
  await start(page);
  await expect(hintButton(page)).toHaveAttribute('data-action', 'palette:open');
  await expect(hintButton(page)).toHaveText(/^(Ctrl K|⌘K)$/);

  await hintButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(palette(page)).toBeVisible();
  await expect(combobox(page)).toBeFocused();
  await expect(combobox(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(combobox(page)).toHaveAttribute('aria-controls', 'df-palette-list');

  const activeId = (): Promise<string | null> =>
    combobox(page).getAttribute('aria-activedescendant');
  const firstId = await activeId();
  await page.keyboard.press('ArrowDown');
  const secondId = await activeId();
  expect(secondId).not.toBe(firstId);
  await expect(palette(page).locator(`[id="${secondId}"]`)).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('ArrowUp');
  expect(await activeId()).toBe(firstId);
  await page.keyboard.press('End');
  await expect(options(page).last()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(options(page).first()).toHaveAttribute('aria-selected', 'true');

  await expectCleanAxe(page, '/ (command palette open)');

  await page.keyboard.press('Escape');
  await expect(palette(page)).toHaveCount(0);
  await expect(hintButton(page)).toBeFocused();

  // A pointer click on the hint opens it too, and running a dialog action hands focus onward.
  await hintButton(page).click();
  await combobox(page).fill('search');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Search board' })).toBeVisible();
});
