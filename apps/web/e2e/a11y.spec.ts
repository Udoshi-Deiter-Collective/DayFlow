import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const THEME_IDS = ['lumen-light', 'lumen-dark', 'paper-light', 'carbon-dark'] as const;

// IMPORTANT: no disableRules, no color-contrast exclusion. A genuine contrast finding on the
// sentinel sheet is a real finding about the token roles and must be reconciled with plan 04's
// rule set (recorded in the summary), never suppressed. Expected outcome is zero, because every
// text sample on the sheet uses an ink token that clears its role floor.
for (const theme of THEME_IDS) {
  test(`axe: zero serious/critical violations on ${theme}`, async ({ page }) => {
    await page.goto(`/?theme=${theme}`);
    await expect(page.locator('h1')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();

    const blocking = results.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );

    if (blocking.length > 0) {
      for (const violation of blocking) {
        console.error(`[axe] ${violation.id} (${violation.impact}): ${violation.help}`);
        for (const node of violation.nodes) {
          console.error(`  target: ${JSON.stringify(node.target)}`);
        }
      }
    }

    expect(blocking, `serious/critical axe violations on ${theme}`).toEqual([]);
  });

  test(`heading structure on ${theme}: one h1, no skipped levels`, async ({ page }) => {
    await page.goto(`/?theme=${theme}`);
    await expect(page.locator('h1')).toBeVisible();

    const h1Count = await page.locator('h1').count();
    expect(h1Count, 'exactly one <h1>').toBe(1);

    const levels = await page
      .locator('h1, h2, h3, h4, h5, h6')
      .evaluateAll((nodes) => nodes.map((n) => Number(n.tagName.slice(1))));

    expect(levels[0], 'document starts at h1').toBe(1);
    for (let i = 1; i < levels.length; i += 1) {
      const current = levels[i] ?? 0;
      const previous = levels[i - 1] ?? 0;
      // A level may stay, go up any amount, or descend by at most one — never skip downward.
      expect(current - previous, `no skipped heading level at index ${i}`).toBeLessThanOrEqual(1);
    }
  });
}
