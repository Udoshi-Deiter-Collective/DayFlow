import { expect, test } from '@playwright/test';

/**
 * Rendered-size regression (VERIFICATION round-3, FORM-01). The hero figure carries fontSize:64/48
 * as a TextNode override. React emits it as the SVG presentation attribute font-size="64", which
 * ranks BELOW author stylesheet rules — so a renderer-only fix is INERT unless gallery.css stops its
 * default `.df-form-text--value` size rule from matching the hero text (it scopes behind
 * `:not([font-size])`). This test reads the PAINTED font-size in-browser via getComputedStyle, so it
 * FAILS on a cascade defeat that FormRenderer.test.ts's markup string-match cannot observe (that is
 * exactly how the inert fix 0f60210 false-greened).
 *
 * Collected by the existing `a11y` Playwright project: its testMatch /a11y\.spec\.ts/ is unanchored
 * and matches this filename, so it runs in a real browser via `pnpm test:a11y` — no edit to the
 * shared single-writer playwright.config.ts. This is a render-correctness assertion, which belongs
 * with the a11y/behavior project, not the pixel-diff `visual` project.
 */
const PAGE = '/sentinel?view=gallery&theme=lumen-light';

// The hero <text class="df-form-text--value"> at the hero tier must paint 64px (DESIGN.md: the hero
// figure is "at least 48px high"; the hero/primary tier is the large 64px step). A floor of >= 48
// guards the whole class of cascade defeats; the exact toBe(64) guards the hero-tier value.
test('hero figure PAINTS at its 64px mark-spec size (not the ~20px CSS default)', async ({
  page,
}) => {
  await page.goto(PAGE);
  const heroCard = page.getByTestId('specimen-hero-hero-normal');
  await expect(heroCard).toBeVisible();
  const figure = heroCard.locator('svg[data-form-svg="hero"] text.df-form-text--value').first();
  await expect(figure).toBeVisible();
  const px = await figure.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(px).toBeGreaterThanOrEqual(48);
  expect(px).toBe(64);
});

test('hero figure PAINTS at 48px at a base tier', async ({ page }) => {
  await page.goto(PAGE);
  const card = page.getByTestId('specimen-hero-standard-normal');
  await expect(card).toBeVisible();
  const figure = card.locator('svg[data-form-svg="hero"] text.df-form-text--value').first();
  await expect(figure).toBeVisible();
  const px = await figure.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(px).toBe(48);
});

// A non-hero value (bullet) carries NO fontSize override, so it keeps its small per-form CSS size —
// proving the `:not([font-size])` scoping does not leak the 64px onto every value text.
test('a non-hero value text stays at its small per-form size (scoping does not leak)', async ({
  page,
}) => {
  await page.goto(PAGE);
  const card = page.getByTestId('specimen-bullet-standard-normal');
  await expect(card).toBeVisible();
  const value = card.locator('svg[data-form-svg="bullet"] text.df-form-text--value').first();
  await expect(value).toBeVisible();
  const px = await value.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(px).toBeLessThan(48);
});
