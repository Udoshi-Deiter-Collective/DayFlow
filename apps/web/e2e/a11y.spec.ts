import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const THEME_IDS = [
  'lumen-light',
  'lumen-dark',
  'paper-light',
  'carbon-dark',
  'emberline-light',
  'emberline-dark',
] as const;

// IMPORTANT: no disableRules, no color-contrast exclusion. A genuine contrast finding on the
// sentinel sheet is a real finding about the token roles and must be reconciled with plan 04's
// rule set (recorded in the summary), never suppressed. Expected outcome is zero, because every
// text sample on the sheet uses an ink token that clears its role floor.
for (const theme of THEME_IDS) {
  test(`axe: zero serious/critical violations on ${theme}`, async ({ page }) => {
    await page.goto(`/sentinel?theme=${theme}`);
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
    await page.goto(`/sentinel?theme=${theme}`);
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

// This is the browser proof of the opfs-sahpool worker path + the SIG-01 hash verdict; Node tests
// cover SQL correctness but cannot boot the real OPFS VFS (RESEARCH pitfall 1). Lives in a11y.spec.ts
// because the a11y Playwright project's testMatch only matches a11y.spec.ts and playwright.config.ts
// is a shared single-writer file. Live-network connector fetch remains the human UAT checkpoint
// (02-VALIDATION). The block relies ONLY on the local solar/lunar source (no network) so it is
// deterministic in CI: solar/lunar is computed on-device and always produces signals, even offline.
test.describe('inspector — opfs-sahpool + hash verdict', () => {
  test('boots the real OPFS worker, proves the SIG-01 MATCH verdict, and passes axe', async ({
    page,
  }) => {
    // Open the inspector surface (?view=inspector). This import graph spawns the opfs-sahpool DB
    // worker (new Worker(new URL('./db-worker.ts', …))) — the real browser VFS Node cannot exercise.
    await page.goto('/sentinel?view=inspector&theme=lumen-light');
    await expect(page.getByTestId('inspector')).toBeVisible();

    // Wait for the worker to boot, seed the day-0 defaults, and produce signals. The network defaults
    // (Open-Meteo / NASA / nager.date) may stall in CI with no network — that is honest (D-08) — but
    // the LOCAL solar/lunar source always lands rows, so a stream row appears without any network.
    await expect(page.locator('[data-testid^="stream-row-"]').first()).toBeVisible({
      timeout: 30_000,
    });
    // The sky.daylight stream is the always-available local proof row.
    await expect(page.getByTestId('stream-row-sky.daylight')).toBeVisible();

    // Drop & rebuild the derived tables and assert the hash-match verdict reads MATCH (SIG-01 in a
    // real browser with the real opfs-sahpool VFS — byte-identical rebuild proven by hand-visible UI).
    await page.getByTestId('rebuild-btn').click();
    const verdict = page.getByTestId('rebuild-verdict');
    await expect(verdict).toBeVisible({ timeout: 15_000 });
    await expect(verdict).toHaveText(/MATCH/);
    await expect(verdict).not.toHaveText(/MISMATCH/);

    // Axe over the inspector — zero serious/critical (the inspector is new UI under the a11y gate).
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

    expect(blocking, 'serious/critical axe violations on the inspector').toEqual([]);
  });
});
