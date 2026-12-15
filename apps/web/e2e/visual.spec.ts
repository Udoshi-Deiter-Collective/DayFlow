import { expect, test } from '@playwright/test';

// The Phase-1 matrix is 4 theme surfaces x 2 motion settings = 8 baselines. The theme ids are a
// LITERAL array rather than an import from @widgethub/tokens, so adding a fifth theme fails this
// spec loudly (a missing baseline) instead of silently skipping it.
const THEME_IDS = ['lumen-light', 'lumen-dark', 'paper-light', 'carbon-dark'] as const;

const MOTION_SETTINGS = ['no-preference', 'reduce'] as const;

// Expected --wh-surface-chart per theme, from packages/tokens/generated/themes.css. A pixel diff
// can be defeated by a 1-pixel threshold; a computed-value assertion cannot.
const EXPECTED_SURFACE_CHART: Record<(typeof THEME_IDS)[number], string> = {
  'lumen-light': '#fcfcfb' /* palette-allow: expected rendered --wh-surface-chart value */,
  'lumen-dark': '#1a1a19' /* palette-allow: expected rendered --wh-surface-chart value */,
  'paper-light': '#faf7f0' /* palette-allow: expected rendered --wh-surface-chart value */,
  'carbon-dark': '#17181a' /* palette-allow: expected rendered --wh-surface-chart value */,
};

for (const theme of THEME_IDS) {
  for (const motion of MOTION_SETTINGS) {
    test(`token sheet renders: ${theme} / reduced-motion:${motion}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: motion });
      await page.goto(`/?theme=${theme}`);
      await expect(page.locator('h1')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`token-sheet-${theme}-${motion}.png`, {
        fullPage: true,
      });
    });
  }

  test(`--wh-surface-chart computed value: ${theme}`, async ({ page }) => {
    await page.goto(`/?theme=${theme}`);
    await expect(page.locator('h1')).toBeVisible();
    const actual = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--wh-surface-chart').trim(),
    );
    expect(actual).toBe(EXPECTED_SURFACE_CHART[theme]);
  });
}
