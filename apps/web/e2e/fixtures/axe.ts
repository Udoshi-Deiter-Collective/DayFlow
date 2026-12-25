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

const engineVersion = (page: Page): Promise<string | null> =>
  page.locator('main#df-ws-main').getAttribute('data-engine-version');

/** Let two animation frames run, so the stage has placed its nodes for the current layout. */
const nextFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => done()));
      }),
  );

/**
 * axe on a board that holds still. A reorder changes the node sizes and the stage height at once,
 * and the nodes move on the next frame, before it paints; axe can measure the moment in between. So
 * a scan counts only if no engine version landed during it. On a settled board every finding fails.
 */
export async function expectCleanAxeAtRest(page: Page, label: string): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const before = await engineVersion(page);
    await nextFrames(page);
    const failure = await expectCleanAxe(page, label).then(
      () => null,
      (error: unknown) => error,
    );
    if (failure === null) return;
    if ((await engineVersion(page)) === before) throw failure;
  }
  throw new Error(`the board never held still for axe on ${label}`);
}
