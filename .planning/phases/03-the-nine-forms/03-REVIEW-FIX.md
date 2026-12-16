---
phase: 03-the-nine-forms
fixed_at: 2026-12-16T12:50:59Z
review_path: .planning/phases/03-the-nine-forms/03-REVIEW.md
iteration: 1
findings_in_scope: 4
fixed: 4
skipped: 0
status: all_fixed
---

# Phase 3: Code Review Fix Report

**Fixed at:** 2026-12-16T12:50:59Z
**Source review:** .planning/phases/03-the-nine-forms/03-REVIEW.md
**Iteration:** 1

**Summary:**
- Findings in scope: 4 (fix_scope: critical_warning — 0 Critical, 4 Warning; 5 Info findings out of scope)
- Fixed: 4
- Skipped: 0

Each fix was pinned with a regression test (TDD pattern per the phase's existing suites). Full
quality gates verified after the last fix: `pnpm typecheck` clean, `pnpm test` 445/445 across 48
files, `pnpm --filter @widgethub/web build` succeeds, `pnpm validate:palette` 0 failures across all
six themes, `biome check` clean on every touched file.

## Fixed Issues

### WR-01: Hero figure renders at 18 px — the renderer silently drops `TextNode.fontSize`

**Files modified:** `apps/web/src/gallery/FormRenderer.tsx`, `apps/web/src/gallery/FormRenderer.test.ts` (new)
**Commit:** 0f60210
**Applied fix:** The renderer's `text` case now emits `fontSize={node.fontSize}`, mirroring the
CR-01 `textAnchor` plumbing, so the hero figure renders at the 48/64 px two-size scale instead of
the CSS class's 18 px. Updated the `textClass` doc comment ("never sets a font size inline") to name
the explicit per-node override exception. Added a new render-level test file (justified by the
finding's explicit fix instruction) using `react-dom/server` `renderToStaticMarkup`: asserts
`font-size="64"` at the hero tier, `font-size="48"` at base tiers, and that exactly ONE font-size
attribute appears (no leak onto label/comparator text) — closing the false-confidence gap where the
tree-level `forms.test.ts` invariant passed while the rendered SVG dropped the attribute.

### WR-02: Status-list table twin drops the `action` field (D-08 losslessness)

**Files modified:** `packages/forms/src/twin/table-twin.ts`, `packages/forms/src/twin/table-twin.test.ts`
**Commit:** fb44d21
**Applied fix:** The status-list twin case now maps `r.action ?? ''` into a fourth cell and adds the
`'Action'` column header, so the face's SVG action chip (inside a `role="img"` SVG, invisible to
AT) is no longer a value reachable only through a chart. The gallery's generic `toGalleryTwin` /
`TableTwinView` render arbitrary columns, so no consumer change was needed. Added a twin test with a
row carrying `action: 'Renew'` asserting the column and the action text are present in the twin.

### WR-03: Arc-meter value and label start-anchored from the box center (CR-01 family)

**Files modified:** `packages/forms/src/forms/arc-meter.ts`, `packages/forms/src/forms/arc-meter.test.ts`
**Commit:** 5c6d0e9
**Applied fix:** Added `anchor: 'middle'` to both center-positioned text nodes (value at
`CENTER.cx`/`CENTER.cy`, label at `+18`), completing the CR-01 anchor sweep that previously covered
only bullet and status-list. The value now centers under the arc and a moderate-length label
("Battery health", "Daylight today") no longer overruns the 160 px viewBox right edge. Added a test
asserting `anchor === 'middle'` on both nodes using the gallery's real "Battery health" label.

### WR-04: Bullet overflow tone defaults to 'serious' — wrong for higher-is-better scales

**Files modified:** `packages/forms/src/forms/bullet.ts`, `packages/forms/src/forms/forms.test.ts`
**Commit:** 17cf2e7
**Applied fix:** An actual exceeding every band now falls back to the LAST band's tone
(`input.bands[input.bands.length - 1]?.tone`) before the degenerate no-bands `'serious'` default, so
savings better than the best band on a good-at-top scale paints `--wh-status-good`, not red. Added a
test with `actual: 120` above a `[serious→50, good→100]` band scale asserting the actual bar (the
one rect on a reserved STATUS token) wears `--wh-status-good`.

## Skipped Issues

None — all in-scope findings were fixed.

## Visual-Baseline Staleness (for the follow-up pinned-container run)

Two fixes change rendered SVG output, making the committed Playwright visual baselines stale for
those specimens. Per the phase constraint, baselines were NOT regenerated here (requires the pinned
`playwright:v1.66.0-noble` container; handled by a separate plan) and `pnpm test:forms` /
`pnpm test:a11y` were NOT run. The follow-up container run must regenerate:

- **hero** specimens — all tiers × states × the 6-theme matrix (WR-01: the figure now renders at
  48/64 px instead of 18 px; the previously pinned 18 px hero baselines protect the defect).
- **arc-meter** specimens — all tiers × states × themes, plus any LivePreview captures using the
  arc-meter path (WR-03: value/label now middle-anchored instead of start-anchored from center).
- **status-list twin captures only** — any visual spec that captures the FLIPPED (table-twin) state
  of a status-list specimen gains an "Action" column (WR-02). The SVG face is unchanged.
- **bullet** — NO baseline change: WR-04 alters output only when `actual` exceeds every band; the
  gallery fixture (actual 420, bands to 600) stays in-band, byte-identical render.

These renderer-side fixes close the source half of the open VERIFICATION.md render-fidelity gaps;
baseline regeneration remains the open half.

---

_Fixed: 2026-12-16T12:50:59Z_
_Fixer: Claude (gsd-code-fixer)_
_Iteration: 1_
