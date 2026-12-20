import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/**
 * Shared WCAG 2.2 AA gate for Phase 5 specs. Only serious/critical findings block: moderate/minor
 * axe output is advisory and would make every cosmetic change a test failure. No rule is disabled
 * here — a contrast finding is a real token-role finding and must be fixed, not suppressed.
 */
export async function expectCleanAxe(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
    .analyze();
  const blocking = results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => [v.id, v.nodes[0]?.target]);
  expect(blocking, `WCAG 2.2 AA violations on ${label}`).toEqual([]);
}
