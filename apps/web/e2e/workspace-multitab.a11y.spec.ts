import { expect, type Locator, type Page, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-27: Multi-tab single ownership (Web Locks + BroadcastChannel).
 * Two tabs open in one browser context show the same engine order; exactly one owns the store
 * (`live`) while the other mirrors (`follower`); pinning in the follower propagates to the leader;
 * closing the leader promotes the follower to `live`.
 */

const engineChip = (page: Page): Locator => page.locator('main#df-ws-main');
const inOrbitRows = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'In orbit ranked list' }).locator('.df-headline-row');

const rowIds = async (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[aria-label="In orbit ranked list"] .df-headline-row[data-watch-id]',
      ),
    ].map((el) => el.getAttribute('data-watch-id') ?? ''),
  );

async function openTab(page: Page): Promise<void> {
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Workspace views' })).toBeVisible();
  await expect(engineChip(page)).toHaveAttribute('data-engine-status', /^(live|follower)$/, {
    timeout: 20_000,
  });
  await expect(inOrbitRows(page).first()).toBeVisible();
  await page.mouse.move(2, 2);
}

test('two tabs share engine order under one owner; follower pin propagates and closing leader promotes follower', async ({
  context,
}) => {
  test.setTimeout(60_000);
  const tabA = await context.newPage();
  await openTab(tabA);
  await expect(engineChip(tabA)).toHaveAttribute('data-engine-status', 'live', { timeout: 20_000 });

  const tabB = await context.newPage();
  await openTab(tabB);
  await expect(engineChip(tabB)).toHaveAttribute('data-engine-status', 'follower', {
    timeout: 20_000,
  });

  // Both tabs display the exact same In-orbit order.
  // The leader may still be placing its first stories, so read both each time.
  await expect(async () => {
    const [orderA, orderB] = await Promise.all([rowIds(tabA), rowIds(tabB)]);
    expect(orderB).toEqual(orderA);
    expect(orderA.length).toBeGreaterThan(2);
  }).toPass({ timeout: 10_000 });

  // Pin a non-hero Watch ("World news") in follower tab B via ⌘K so the intent forwards to leader A.
  await tabB
    .getByRole('complementary', { name: 'In orbit ranked list' })
    .locator('.df-headline-row[data-watch-id="world"]')
    .click();
  await tabB.keyboard.press('Control+k');
  const pal = tabB.getByRole('dialog', { name: 'Command palette' });
  await expect(pal).toBeVisible();
  await pal.getByRole('combobox', { name: 'Search commands' }).fill('Pin focused Watch');
  await tabB.keyboard.press('Enter');
  await expect(pal).toHaveCount(0);

  // Leader tab A reflects the pin (either order moves World news up or the pin star/state updates).
  const worldRowA = tabA
    .getByRole('complementary', { name: 'In orbit ranked list' })
    .locator('.df-headline-row[data-watch-id="world"]');
  await expect
    .poll(
      async () => {
        const text = (await worldRowA.innerText()).trim();
        const idsA = await rowIds(tabA);
        return text.includes('★') || idsA.indexOf('world') <= 1;
      },
      { timeout: 15_000 },
    )
    .toBe(true);

  await expectCleanAxe(tabB, 'follower tab');

  // Closing leader tab A releases the Web Lock and promotes follower tab B to live owner.
  await tabA.close();
  await expect(engineChip(tabB)).toHaveAttribute('data-engine-status', 'live', {
    timeout: 20_000,
  });
  await expectCleanAxe(tabB, 'promoted leader tab');
});
