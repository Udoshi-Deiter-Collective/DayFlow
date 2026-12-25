import { expect, test } from '@playwright/test';
import { expectCleanAxe } from './fixtures/axe.js';

/** The public product tour is a page of its own: accessible, at home on a phone, and it calls nobody. */

for (const [name, width] of [
  ['desktop', 1440],
  ['phone', 320],
] as const) {
  test(`the product tour is clean and fits (${name})`, async ({ page }) => {
    const elsewhere: string[] = [];
    const errors: string[] = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (/^https?:$/.test(url.protocol) && url.hostname !== '127.0.0.1') elsewhere.push(r.url());
      if (url.pathname.startsWith('/v1/')) elsewhere.push(r.url());
    });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/discover');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expectCleanAxe(page, `/discover (${name})`);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
    await page.keyboard.press('p');
    await expectCleanAxe(page, `/discover (${name}, curtain)`);
    expect(errors).toEqual([]);
    expect(elsewhere).toEqual([]);
  });
}
