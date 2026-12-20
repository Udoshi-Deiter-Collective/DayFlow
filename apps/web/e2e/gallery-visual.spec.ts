import { expect, test } from '@playwright/test';
import { CVD_TYPES, cvdFilterMatrix } from '../src/gallery/cvd-filter.js';

/**
 * The structured forms visual-regression matrix (D-10). The policy — the core grid, every pruning,
 * and the expected baseline count — is docs/forms-matrix-policy.md; this file implements exactly
 * that matrix and MUST stay in agreement with it (the count is the combinatorial-explosion tripwire,
 * RESEARCH Pitfall 3). It is picked up by the existing `visual` Playwright project because that
 * project's testMatch (/visual\.spec\.ts/) is UNANCHORED and matches this filename too — no edit to
 * the shared single-writer playwright.config.ts (T-03-15).
 *
 * The gallery is reached at /?view=gallery&theme=<id>. The ?theme= is REQUIRED: it bypasses the
 * index.html "/ -> /alpha" redirect (which only passes through when a theme param is present —
 * 03-03-SUMMARY, RESEARCH Pitfall 2). A bare /gallery would screenshot the orbit demo.
 *
 * Determinism: all fixtures are computed against a FIXED epoch (fixtures.ts FIXED_NOW_MS), so the
 * data-state treatments are reproducible byte-for-byte. maxDiffPixelRatio stays at the config
 * default (0.001) — not loosened here.
 */

const THEME_IDS = [
  'lumen-light',
  'lumen-dark',
  'paper-light',
  'carbon-dark',
  'emberline-light',
  'emberline-dark',
] as const;

// The five size tiers, fully crossed with form × theme in the core grid (FORM-04 ladder visible).
const TIERS = ['hero', 'primary', 'standard', 'compact', 'shelved'] as const;

// The ten renderables (nine forms + the hero figure).
const FORM_IDS = [
  'stat-tile',
  'bullet',
  'arc-meter',
  'sparkline',
  'baseline-band',
  'horizon-strip',
  'flow',
  'heat-grid',
  'status-list',
  'hero',
] as const;

// The five data states are normal / forecast / stale / error / provisional. `normal` is part of the
// core grid (every form × tier × theme), so the data-state group adds only the four NON-normal
// states on the reference tier (see the policy's count reconciliation).
const NON_NORMAL_STATES = ['forecast', 'stale', 'error', 'provisional'] as const;

// The tier-independent dimensions are captured on this one reference tier (policy §Reference tier).
const REFERENCE_TIER = 'standard';
// The single specimen used for CVD and reduced-motion captures.
const REFERENCE_FORM = 'stat-tile';

const GALLERY_READY = '[data-testid="gallery"]';

/** Navigate to the gallery at a theme and wait for it to be painted with fonts ready. */
async function openGallery(page: import('@playwright/test').Page, theme: string): Promise<void> {
  await page.goto(`/sentinel?view=gallery&theme=${theme}`);
  await expect(page.locator(GALLERY_READY)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

/** The element-screenshot locator for one specimen cell. */
function specimen(
  page: import('@playwright/test').Page,
  formId: string,
  tier: string,
  state: string,
): import('@playwright/test').Locator {
  return page.getByTestId(`specimen-${formId}-${tier}-${state}`);
}

// ---------------------------------------------------------------------------
// Core grid: form × tier × theme (normal state). 10 × 5 × 6 = 300 baselines.
// ---------------------------------------------------------------------------
for (const theme of THEME_IDS) {
  for (const formId of FORM_IDS) {
    for (const tier of TIERS) {
      test(`core grid: ${formId} / ${tier} / ${theme}`, async ({ page }) => {
        await openGallery(page, theme);
        const cell = specimen(page, formId, tier, 'normal');
        await expect(cell).toBeVisible();
        await expect(cell).toHaveScreenshot(`gallery-${formId}-${tier}-${theme}.png`);
      });
    }
  }

  // -------------------------------------------------------------------------
  // Data states on the reference tier, per theme. 4 non-normal × 6 themes = 24.
  // (The normal state on the reference tier is already covered by the core grid.)
  // The four treatments proven here are tier-independent (policy §Data states):
  //   - forecast    → dashed data mark + "forecast" label (distinct from a measurement)
  //   - stale       → 60% opacity + "as of …" age chip (a stale number never reads current)
  //   - error       → dimmed, last-known value kept + "last updated …" chip
  //   - provisional → dotted envelope + "provisional" label (not enough history yet)
  // -------------------------------------------------------------------------
  for (const state of NON_NORMAL_STATES) {
    test(`data state: ${REFERENCE_FORM} / ${REFERENCE_TIER} / ${state} / ${theme}`, async ({
      page,
    }) => {
      await openGallery(page, theme);
      const cell = specimen(page, REFERENCE_FORM, REFERENCE_TIER, state);
      await expect(cell).toBeVisible();
      await expect(cell).toHaveScreenshot(`gallery-${REFERENCE_FORM}-${state}-${theme}.png`);
    });
  }

  // -------------------------------------------------------------------------
  // CVD on the reference tier, per theme, via a capture-time feColorMatrix (D-11).
  // 3 CVD × 6 themes = 18 baselines. The filter is injected, the shot is taken,
  // then the filter is removed — zero product-runtime cost.
  // -------------------------------------------------------------------------
  for (const cvd of CVD_TYPES) {
    test(`CVD: ${cvd} / ${REFERENCE_FORM} / ${REFERENCE_TIER} / ${theme}`, async ({ page }) => {
      await openGallery(page, theme);
      const matrix = cvdFilterMatrix(cvd);

      // Inject an SVG filter (color-interpolation-filters="sRGB" — the gamma space culori's matrix
      // was recovered in; see cvd-filter.ts) and apply it to the gallery root at capture time only.
      await page.evaluate((values) => {
        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('width', '0');
        svg.setAttribute('height', '0');
        svg.setAttribute('aria-hidden', 'true');
        svg.style.position = 'absolute';
        const filter = document.createElementNS(NS, 'filter');
        filter.setAttribute('id', 'df-cvd');
        filter.setAttribute('color-interpolation-filters', 'sRGB');
        const fe = document.createElementNS(NS, 'feColorMatrix');
        fe.setAttribute('type', 'matrix');
        fe.setAttribute('values', values);
        filter.appendChild(fe);
        svg.appendChild(filter);
        document.body.appendChild(svg);
        const root = document.querySelector('[data-testid="gallery"]') as HTMLElement | null;
        if (root) root.style.filter = 'url(#df-cvd)';
      }, matrix);

      const cell = specimen(page, REFERENCE_FORM, REFERENCE_TIER, 'normal');
      await expect(cell).toBeVisible();
      await expect(cell).toHaveScreenshot(`gallery-cvd-${cvd}-${theme}.png`);

      // Clear the capture-time filter so nothing persists past this shot.
      await page.evaluate(() => {
        const root = document.querySelector('[data-testid="gallery"]') as HTMLElement | null;
        if (root) root.style.filter = '';
        document.getElementById('df-cvd')?.closest('svg')?.remove();
      });
    });
  }
}

// ---------------------------------------------------------------------------
// Reduced motion: ONE reference specimen (policy §Reduced motion). The forms are
// static SVG — there is no form-level motion — so this single baseline is a live
// tripwire, not matrix coverage. If a form ever animates, this starts to differ.
// ---------------------------------------------------------------------------
test('reduced motion: reference specimen is identical under reduce', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGallery(page, THEME_IDS[0]);
  const cell = specimen(page, REFERENCE_FORM, REFERENCE_TIER, 'normal');
  await expect(cell).toBeVisible();
  await expect(cell).toHaveScreenshot(
    `gallery-${REFERENCE_FORM}-${REFERENCE_TIER}-reduce-${THEME_IDS[0]}.png`,
  );
});
