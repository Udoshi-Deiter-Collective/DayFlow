import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('Orbit appearance, keyboard return and source fallback across breakpoints', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const headline =
    'Weekend rail work changes service on three lines. Check the revised schedule before leaving home.';
  await page.route('**/*', async (route) => {
    const request = new URL(route.request().url());
    if (request.pathname === '/alpha/news')
      return route.fulfill({
        json: [
          {
            topic: 'local',
            source: 'Fixture',
            beat: 'Transit',
            entries: [
              {
                title: headline,
                date: Date.now(),
                url: 'https://example.org/story',
                image: 'https://example.org/missing-photo',
              },
            ],
          },
        ],
      });
    if (request.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page.goto('/alpha/index.html');
  const root = page.locator('html');
  const lead = page.locator('.lead');
  const menu = page.locator('[data-action="menu"]');
  await expect(root).toHaveAttribute('data-appearance', 'mixed');
  await expect(lead.locator('h1')).toHaveText(headline);
  await expect(lead.locator('.art img')).toHaveCount(0);
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await expect(lead).toHaveCSS('color-scheme', 'light');
  for (const width of [320, 390, 760, 761, 1024, 1099, 1100, 1280, 1536]) {
    await page.setViewportSize({ width, height: 840 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  const sphere = page.locator('#sphere');
  await sphere.focus();
  await page.keyboard.press('ArrowRight');
  const selected = await page.locator('.selected-topic').innerText();
  await page.keyboard.press('Enter');
  await expect(page.locator('.spread')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.selected-topic')).toHaveText(selected);
  for (const mode of ['light', 'dark', 'mixed']) {
    await menu.click();
    await page.locator('[data-action="appearance:' + mode + '"]').click();
    await expect(root).toHaveAttribute('data-appearance', mode);
    await expect(menu).toBeFocused();
    await expect(lead).toHaveCSS('color-scheme', mode === 'dark' ? 'dark' : 'light');
    await expect(root).toHaveCSS('color-scheme', mode === 'light' ? 'light' : 'dark');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      results.violations
        .filter((rule) => ['serious', 'critical'].includes(rule.impact ?? ''))
        .map((v) => [v.id, v.nodes[0]?.target]),
    ).toEqual([]);
    await page.reload();
    await expect(root).toHaveAttribute('data-appearance', mode);
  }
  await page.evaluate(() => localStorage.setItem('wh-alpha-appearance', 'unknown'));
  await page.reload();
  await expect(root).toHaveAttribute('data-appearance', 'mixed');
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(page.locator('.headline-row.current')).toBeVisible();
});

test('explicit themes override storage and invalid choices fall back to system mode', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/?view=sentinel');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-wh-theme', 'emberline-dark');
  await page.getByRole('radio', { name: 'Paper' }).check();
  await page.reload();
  await expect(root).toHaveAttribute('data-wh-theme', 'paper-light');
  await page.goto('/?theme=carbon-dark');
  await expect(root).toHaveAttribute('data-wh-theme', 'carbon-dark');
  await page.evaluate(() => localStorage.setItem('wh-theme', 'unknown'));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/?theme=invalid');
  await expect(root).toHaveAttribute('data-wh-theme', 'emberline-light');
});
