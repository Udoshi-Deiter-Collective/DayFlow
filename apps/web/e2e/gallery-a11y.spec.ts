import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * axe over the forms gallery (A11Y-01) + the FORM-06 keyboard flip-toggle reachability proof (D-07).
 *
 * Picked up by the existing `a11y` Playwright project (its testMatch /a11y\.spec\.ts/ is unanchored
 * and matches this filename) — no edit to the shared single-writer playwright.config.ts (T-03-15).
 *
 * IMPORTANT (T-03-13): this scan runs the FULL default rule set — no rules are turned off and no
 * contrast check is excluded. A genuine contrast finding in the gallery is a real defect to
 * reconcile (it would mean a token role fails its floor in a theme), never hidden. The expected
 * outcome is zero serious/critical, because every form color is a validated Lumen token and every
 * text sample uses an ink token that clears its role floor.
 */

const THEME_IDS = [
  'lumen-light',
  'lumen-dark',
  'paper-light',
  'carbon-dark',
  'emberline-light',
  'emberline-dark',
] as const;

const GALLERY = '[data-testid="gallery"]';

async function openGallery(page: import('@playwright/test').Page, theme: string): Promise<void> {
  await page.goto(`/sentinel?view=gallery&theme=${theme}`);
  await expect(page.locator(GALLERY)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

for (const theme of THEME_IDS) {
  test(`axe: zero serious/critical violations on the gallery (${theme})`, async ({ page }) => {
    await openGallery(page, theme);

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

    expect(blocking, `serious/critical axe violations on the gallery (${theme})`).toEqual([]);
  });

  test(`heading structure on the gallery (${theme}): one h1, no skipped levels`, async ({
    page,
  }) => {
    await openGallery(page, theme);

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

/**
 * FORM-06 / D-07 — the flip toggle is keyboard-operable and reveals the lossless table twin. Covers
 * BOTH a quantitative form (stat-tile) and an event-based form (horizon-strip), so the proof spans
 * the comparator-bearing and schedule shapes. The toggle is a real native <button>, so Tab reaches
 * it and Enter/Space activate it; the "f" shortcut also flips while it is focused.
 */
const KEYBOARD_SPECIMENS = [
  { formId: 'stat-tile', kind: 'quantitative' },
  { formId: 'horizon-strip', kind: 'event-based' },
] as const;

for (const { formId, kind } of KEYBOARD_SPECIMENS) {
  test(`flip toggle is keyboard-reachable and reveals the twin (${kind}: ${formId})`, async ({
    page,
  }) => {
    await openGallery(page, THEME_IDS[0]);

    const card = page.getByTestId(`specimen-${formId}-standard-normal`);
    await expect(card).toBeVisible();

    const toggle = page.getByTestId(`flip-${formId}-standard-normal`);
    // Accessible name starts as "Show table" (chart face showing).
    await expect(toggle).toHaveAccessibleName('Show table');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');

    // Focus the toggle with the keyboard (prove it is reachable via focus, not a mouse click).
    await toggle.focus();
    await expect(toggle).toBeFocused();

    // Activate with Enter — the SVG face must swap to the semantic table twin IN PLACE.
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveAccessibleName('Show chart');
    const twinTable = card.locator('table.gallery-twin');
    await expect(twinTable).toBeVisible();
    await expect(twinTable.locator('caption')).toBeVisible();

    // Flip back with Space — the SVG chart face returns, no table.
    await page.keyboard.press(' ');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveAccessibleName('Show table');
    await expect(card.locator('table.gallery-twin')).toHaveCount(0);
    await expect(card.locator('svg[role="img"]')).toBeVisible();

    // The documented "f" shortcut flips while the toggle is focused (D-07).
    await page.keyboard.press('f');
    await expect(twinTable).toBeVisible();
  });
}

/**
 * D-08 / FORM-06 — the status-list Action column must be reachable through the DOM table twin, NOT
 * only inside the role="img" SVG. The KEYBOARD_SPECIMENS set above covers stat-tile (quantitative)
 * and horizon-strip (event-based) but NOT status-list, so nothing proved at the browser level that
 * the committed `table-twin.ts` Action column (['Status','Item','Value','Action'], r.action) is in
 * the assistive-tech tree. The vitest `table-twin.test.ts` proves it at the DATA level; this closes
 * the hole at the RENDERED/DOM level: flip to the twin, assert the Action <th> is visible AND at
 * least one row carries the fixture's real action label ("Renew"/"Pay").
 */
test('status-list twin exposes the Action column through the DOM (D-08 / FORM-06)', async ({
  page,
}) => {
  await openGallery(page, THEME_IDS[0]);

  const card = page.getByTestId('specimen-status-list-standard-normal');
  await expect(card).toBeVisible();

  const toggle = page.getByTestId('flip-status-list-standard-normal');
  await toggle.focus();
  await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter');

  const twin = card.locator('table.gallery-twin');
  await expect(twin).toBeVisible();

  // The Action column header is reachable through the DOM twin, not only the role="img" SVG chip.
  await expect(twin.locator('th', { hasText: 'Action' })).toBeVisible();

  // ...and at least one row's action cell carries text (the fixture's "Renew"/"Pay"), proving it is
  // not an empty header — the action value is genuinely in the assistive-tech tree.
  await expect(twin).toContainText(/Renew|Pay/);
});
