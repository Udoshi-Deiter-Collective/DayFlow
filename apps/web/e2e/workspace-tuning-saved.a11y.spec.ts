import { expect, test } from '@playwright/test';
import { openApp } from './fixtures/signed-in.js';

test('signing in does not claim that the tuning was lost', async ({ page }) => {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.body?.textContent?.includes('it could not be saved')) {
        document.documentElement.dataset['falseAlarm'] = 'yes';
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await openApp(page, {});
  await page.reload();
  await expect(page.getByRole('button', { name: /menu/i }).first()).toBeVisible();
  await page.waitForTimeout(4000);
  await expect(page.locator('html')).not.toHaveAttribute('data-false-alarm', 'yes');
});
