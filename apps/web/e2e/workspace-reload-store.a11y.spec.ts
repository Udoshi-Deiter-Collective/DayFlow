import { expect, type Page, test } from '@playwright/test';
import { installClock } from './fixtures/clock.js';
import { stubNetwork } from './fixtures/routes.js';

/**
 * 05-FIX-opfs-reload-handle: a reload must come back to the live engine, never "Simple ordering".
 * On reload the new document wins the leader lock as soon as the old one unloads, but the old DB
 * worker can hold the store's OPFS access handles for about a second longer. The new DB worker
 * retries the open with bounded backoff instead of failing the session. Each reload below follows a
 * store write, which is when the old worker held its handles longest in measurement.
 */

const RELOADS = 3;

async function expectEngineLive(page: Page): Promise<void> {
  await expect(page.locator('.df-ws-context-chip--engine')).toHaveAttribute(
    'data-engine-status',
    /^(live|follower)$/,
    { timeout: 20_000 },
  );
}

const mutedChip = (page: Page) => page.getByRole('button', { name: 'Manage muted topics' });

test('back-to-back reloads after a store write each come back live', async ({ page }) => {
  test.setTimeout(120_000);
  await installClock(page);
  await stubNetwork(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expectEngineLive(page);

  await page
    .getByRole('complementary', { name: 'In orbit ranked list' })
    .locator('.df-headline-row')
    .filter({ hasText: 'Culture' })
    .first()
    .click();
  await page.getByRole('button', { name: 'Mute Culture for 24 hours' }).click();
  await expect(mutedChip(page)).toHaveText('1 muted');

  for (let i = 0; i < RELOADS; i += 1) {
    // The overrides spec's 750 ms settle: at this offset the old DB worker is most often still busy
    // when the page unloads, so it holds its handles longest (4 of 20 runs failed before the fix).
    await page.waitForTimeout(750);
    await page.reload({ waitUntil: 'networkidle' });
    await expectEngineLive(page);
    await expect(mutedChip(page)).toHaveText('1 muted');
  }
});
