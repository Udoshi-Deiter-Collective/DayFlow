import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxeAtRest } from './fixtures/axe.js';
import { advanceTicks, installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-14: the override layer (BOARD-05, D-17). Pin and 24 h mute from the existing Inspector buttons
 * each show a reasoned toast with its own 30 s Undo; up to three stack, and undoing one never
 * touches another. The mute persists across a reload in workspace state and, through the live
 * engine's store, in `muted_topic` (a refused write would show "Saved on this device only for
 * now"). The snooze/shelve/private cluster UI lands in 05-19; its logic is unit-tested.
 */

const TOTAL_WATCHES = 13;
const OFFLINE_NOTICE = 'Saved on this device only for now';

async function openWorkspace(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
}

/** The store-owning engine is up, so ledger and mute writes go straight to SQLite. */
async function expectEngineLive(page: Page): Promise<void> {
  await expect(page.locator('main#df-ws-main')).toHaveAttribute(
    'data-engine-status',
    /^(live|follower)$/,
    { timeout: 20_000 },
  );
}

const inOrbitRows = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'In orbit ranked list' }).locator('.df-headline-row');
/** Rows not muted. Since 05-25 the list also shows the calm shelf, muted rows included (D-16). */
const unmutedRows = (page: Page): Locator =>
  page
    .getByRole('complementary', { name: 'In orbit ranked list' })
    .locator('.df-headline-row:not([data-shelf-reason="muted"])');
const toasts = (page: Page): Locator =>
  page.getByRole('list', { name: 'Notifications' }).getByRole('listitem');
const toast = (page: Page, text: string): Locator => toasts(page).filter({ hasText: text });
/**
 * Muted Watches on the Orbit's dimmed calm-shelf ring (D-16). Since 05-20 the header has one
 * "Calm shelf · N" chip for the whole shelf, so the muted count is read from the ring's reasons.
 */
const mutedOnShelf = (page: Page): Locator =>
  page
    .getByRole('group', { name: 'Interests in orbit' })
    .locator('button[aria-label$="shelved: Muted"]');

async function focusWatch(page: Page, name: string): Promise<void> {
  await inOrbitRows(page).filter({ hasText: name }).first().click();
}

async function muteFromInspector(page: Page, name: string): Promise<void> {
  await focusWatch(page, name);
  await page.getByRole('button', { name: `Mute ${name} for 24 hours` }).click();
}

async function start(page: Page): Promise<void> {
  await installClock(page);
  await stubNetwork(page);
  await openWorkspace(page);
  await expectEngineLive(page);
}

test('pin from the Inspector shows a reasoned undo toast, and Undo restores', async ({ page }) => {
  await start(page);
  await focusWatch(page, 'Culture');
  await page.getByRole('button', { name: 'Pin Culture as hero' }).click();

  const pinned = toast(page, 'Pinned Culture');
  await expect(pinned).toBeVisible();
  await expect(pinned).toContainText('Stays at the top of your board');
  await expect(page.getByRole('button', { name: 'Unpin Culture' })).toBeVisible();

  await pinned.getByRole('button', { name: 'Undo: Pinned Culture' }).click();
  await expect(pinned).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pin Culture as hero' })).toBeVisible();
  // Undo never stacks a second undo toast.
  await expect(toasts(page)).toHaveCount(0);
  await expect(page.getByText(OFFLINE_NOTICE)).toHaveCount(0);
});

test('two mutes stack two toasts; undoing the first leaves the second muted', async ({ page }) => {
  await start(page);
  await muteFromInspector(page, 'Culture');
  await muteFromInspector(page, 'Social');

  await expect(toasts(page)).toHaveCount(2);
  await expect(mutedOnShelf(page)).toHaveCount(2);
  await expect(unmutedRows(page)).toHaveCount(TOTAL_WATCHES - 2);

  await toast(page, 'Muted Culture for 24 hours')
    .getByRole('button', { name: 'Undo: Muted Culture for 24 hours' })
    .click();

  await expect(toasts(page)).toHaveCount(1);
  await expect(toast(page, 'Muted Social for 24 hours')).toBeVisible();
  await expect(mutedOnShelf(page)).toHaveCount(1);
  await expect(unmutedRows(page).filter({ hasText: 'Culture' })).toHaveCount(1);
  await expect(unmutedRows(page).filter({ hasText: 'Social' })).toHaveCount(0);
  await expect(unmutedRows(page)).toHaveCount(TOTAL_WATCHES - 1);
});

test('undo toasts expire 30 s after their action', async ({ page }) => {
  await start(page);
  await muteFromInspector(page, 'Culture');
  await expect(toasts(page)).toHaveCount(1);

  // The clock also runs on by itself, so leave a slow machine room on both sides of the 30 s.
  await advanceTicks(page, 20_000);
  await expect(toast(page, 'Muted Culture for 24 hours')).toBeVisible();
  await advanceTicks(page, 12_000);
  await expect(toasts(page)).toHaveCount(0);
  // Expiry is not an undo: the mute stays.
  await expect(mutedOnShelf(page)).toHaveCount(1);
});

test('a mute survives a reload and stays shelved as muted', async ({ page }) => {
  await start(page);
  await muteFromInspector(page, 'Culture');
  await expect(toast(page, 'Muted Culture for 24 hours')).toBeVisible();
  await expect(mutedOnShelf(page)).toHaveCount(1);
  // The ledger row and the muted_topic upsert both went through the store: a refused or failed
  // write would raise the notice once its worker round trip settles (real time, not the page clock).
  await page.waitForTimeout(750);
  await expect(page.getByText(OFFLINE_NOTICE)).toHaveCount(0);

  await page.reload({ waitUntil: 'networkidle' });
  await expectEngineLive(page);
  await expect(mutedOnShelf(page)).toHaveCount(1);
  await expect(unmutedRows(page)).toHaveCount(TOTAL_WATCHES - 1);
  await expect(unmutedRows(page).filter({ hasText: 'Culture' })).toHaveCount(0);
  // A fresh page has no undo left to offer.
  await expect(toasts(page)).toHaveCount(0);

  // Unmuting from Tune still works; the calm shelf chip leads to the shelf itself (05-20).
  await page.keyboard.press('t');
  await expect(page.getByRole('button', { name: 'Unmute Culture' })).toBeVisible();
  await page.getByRole('button', { name: 'Unmute Culture' }).click();
  await expect(toast(page, 'Unmuted Culture')).toContainText(/Muted .+ ago/);
  await page.waitForTimeout(750);
  await expect(page.getByText(OFFLINE_NOTICE)).toHaveCount(0);
});

test('three stacked undo toasts are axe-clean and each keeps its own Undo', async ({ page }) => {
  await start(page);
  await muteFromInspector(page, 'Culture');
  await muteFromInspector(page, 'Social');
  await focusWatch(page, 'World news');
  await page.getByRole('button', { name: 'Pin World news as hero' }).click();

  await expect(toasts(page)).toHaveCount(3);
  for (const text of [
    'Muted Culture for 24 hours',
    'Muted Social for 24 hours',
    'Pinned World news',
  ]) {
    await expect(page.getByRole('button', { name: `Undo: ${text}` })).toBeVisible();
  }
  await expectCleanAxeAtRest(page, '/ (three undo toasts)');

  // A fourth action evicts the oldest toast without running its undo.
  await muteFromInspector(page, 'Tech & work');
  await expect(toasts(page)).toHaveCount(3);
  await expect(toast(page, 'Muted Culture for 24 hours')).toHaveCount(0);
  await expect(mutedOnShelf(page)).toHaveCount(3);
});
