---
phase: 03-the-nine-forms
verified: 2026-12-16T13:00:00Z
status: gaps_found
score: 4/5 roadmap success criteria verified
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 4/5
  gaps_closed:
    - "CR-01: TextNode.anchor added; renderer emits textAnchor; bullet value and status-list value/action are end-anchored; flow height derived from segment count (Plan 06 / commit 0aec866)"
    - "WR-01: compact() integer/fraction split before grouping — 12.27 → '12.27', 1284.5 → '1,284.5' (Plan 06 / commit 48aa9ff)"
    - "WR-04: seqFillForArc floors arc-meter fill at ramp index 1; track always strictly lighter than fill including at value:5/100 (Plan 06 / commit 48aa9ff)"
    - "WR-02: DisplayState.confidence carries real value; table-twin no longer hardcodes formatConfidence(0.99) (Plan 07 / commit a87216e)"
    - "WR-03/D-08: TWIN_PROJECTORS wired in FormCard + LivePreview; twin-fallback.ts deleted; lossless tableTwin is now the rendered-and-gated path (Plan 07 / commit 5930d93)"
    - "Baselines regenerated in pinned container for the 60 corrected specimens (bullet/status-list/flow × 5 tiers × 4 themes) post-Plan-06/07 (Plan 08 / commit f01355e)"
    - "Emberline theme pair added (commits cd49fc5): 2 new themes fully integrated, all 343 baselines committed, policy doc and spec updated"
  gaps_remaining:
    - "SC-1: Hero figure fontSize silently dropped by renderer — figure renders at 18px CSS, not 48/64px mark spec"
    - "SC-1: Arc-meter center value/label carry no anchor — start-anchored from box center, rendering off-center and potentially overrunning right edge"
    - "SC-5/FORM-06: Status-list action field absent from tableTwin — reachable only inside role='img' SVG (D-08 violation through the now-rendered twin path)"
  regressions: []
gaps:
  - truth: "All nine forms render per their mark specs at every size tier in all four themes, and the visual-regression matrix is green (SC-1)"
    status: failed
    reason: "Two mark-spec render defects survive into the post-gap-closure codebase. (1) The renderer's text case emits x/y/className/textAnchor/fill but NO fontSize — hero.ts sets fontSize:48/64 on the figure TextNode, the tree-level test passes, but the rendered SVG uses .wh-form-text--value's CSS size (18px). The design spec requires 'at least 48px high' for the hero figure. The 03-08 baselines (and subsequently the cd49fc5 Emberline regeneration) have pinned this 18px render, so the FORM-01 visual gate again protects a defect rather than a correct render. (2) arc-meter.ts places the value and label text nodes at x:CENTER.cx (80) with no anchor field — SVG's default 'start' draws both rightward from the center of a 160px viewBox. At the gallery fixture label length ('Battery health', 'Daylight today') the label overruns the right edge. The CR-01 fix added the anchor field and applied it to bullet/status-list only; the arc-meter center-positioned text was missed."
    artifacts:
      - path: "apps/web/src/gallery/FormRenderer.tsx"
        issue: "line 121-134: text case emits textAnchor={node.anchor} but NOT fontSize={node.fontSize} — hero figure's 48/64px intent is silently dropped; renderer comment at line 52-54 says 'never sets font size inline' but that contradicts node.ts:93-99 and hero.ts:47-57"
      - path: "packages/forms/src/forms/hero.ts"
        issue: "line 47-58: sets fontSize:figureSize (48 or 64) on the figure TextNode; contract mismatch with renderer which never emits the attribute; forms.test.ts:53-62 passes at tree level only (false confidence)"
      - path: "packages/forms/src/forms/arc-meter.ts"
        issue: "lines 61-76: value TextNode at x:CENTER.cx (80) and label TextNode at x:CENTER.cx with no anchor — start-anchored from center, rendering visually off-center and label potentially overrunning 160px viewBox right edge"
    missing:
      - "SUPERSEDED GUIDANCE (2026-12-16, 03-09 halt): fontSize={node.fontSize} WAS added by 0f60210 but is INERT — React renders it as an SVG presentation attribute, which loses the CSS cascade to gallery.css:179 `.wh-form-text--value { font-size: 18px }` (presentation attributes rank below any author stylesheet rule). Empirical proof: in-container regen at HEAD moved 0 of 30 hero PNGs (sha256-identical). Correct fix: emit the override as an inline style (`style={{ fontSize: node.fontSize }}`) which beats class rules, or scope the CSS to not apply when the node carries an explicit size. MUST add a rendered-size regression test (computed-style or Playwright pixel measurement) — FormRenderer.test.ts string-matches `font-size=\"64\"` in markup and cannot observe the cascade, which is how this inert fix passed. Then regenerate hero baselines in pinned container."
      - "In arc-meter.ts: add anchor:'middle' to both value and label TextNodes (x:CENTER.cx intent is center-aligned text). Add arc-meter.test.ts assertions for anchor === 'middle' on both nodes. Regenerate arc-meter baselines in pinned container."
  - truth: "Every form exposes a keyboard-reachable table-view twin, and axe reports zero serious/critical issues (SC-5 / FORM-06)"
    status: failed
    reason: "The status-list table twin maps each row to [status, label, value] only — the action field (e.g. 'Renew', 'Pay') is excluded. The FormRenderer gives the <svg> role='img' + aria-label, so the internal <text> nodes (including the now-correctly-anchored action chips) are not in the assistive-tech tree. The action is therefore reachable ONLY through the chart SVG, violating D-08 / FORM-06 ('no value reachable only through a chart, color, or tooltip'). This gap was introduced by the Plan-07 rewiring: the package tableTwin is now the rendered twin (correct), but its status-list case omits the action column. Neither table-twin.test.ts nor the face-side test exercises a row with action through the twin path."
    artifacts:
      - path: "packages/forms/src/twin/table-twin.ts"
        issue: "lines 213-225: status-list case maps rows to [r.status, r.label, r.value ?? ''] with columns ['Status', 'Item', 'Value'] — r.action is not included"
    missing:
      - "In table-twin.ts status-list case: add r.action ?? '' as a fourth column (e.g. 'Action'). Add a table-twin.test.ts assertion for a row carrying action:'Renew' that the blob contains it. This closes the D-08 gap the tableTwin rewiring created."
deferred: []
human_verification:
  - test: "Confirm the Emberline-expanded baseline set (343 PNGs) passes pnpm test:forms in the pinned container at HEAD (post-cd49fc5)"
    expected: "pnpm test:forms green, 343 gallery-*.png against the Emberline-regenerated baselines inside mcr.microsoft.com/playwright:v1.66.0-noble"
    why_human: "The 03-08 container run (commit f01355e) produced 229 baselines and was green; cd49fc5 added 114 more Emberline baselines generated outside the documented container command. The re-verification context states the baselines were regenerated again but cannot confirm the container used was the pinned playwright:v1.66.0-noble tag. A fresh in-container run is the only way to confirm the Emberline specimens pass the visual gate at HEAD."
---

# Phase 3: The Nine Forms — Re-Verification Report

**Phase Goal:** Every quantitative claim the product makes renders through a closed visual grammar that cannot be bypassed, cannot show a pie chart, cannot hide staleness, and always has a table twin
**Verified:** 2026-12-16T13:00:00Z
**Status:** gaps_found
**Re-verification:** Yes — after Plan 06 (render fixes), Plan 07 (twin rewiring + real confidence), Plan 08 (baseline regeneration), and concurrent cd49fc5 Emberline theme expansion

## Goal Achievement

### Prior Gaps — Closure Status

All five gaps from the initial verification are confirmed closed:

| Prior Gap | Fix | Commits | Status |
|-----------|-----|---------|--------|
| CR-01: right-edge text clipped (bullet/status-list/flow) | TextNode.anchor + renderer textAnchor + end-anchor on bullet/status-list; flow height derived from segment count | 0aec866 | CLOSED |
| WR-01: compact() corrupts fractional values | Integer/fraction split in groupThousands before comma insertion | 48aa9ff | CLOSED |
| WR-04: arc-meter track/fill collision at low fractions | seqFillForArc floors fill at ramp index 1 | 48aa9ff | CLOSED |
| WR-02: tableTwin fabricates 99% confidence | DisplayState.confidence carries real value; renderer uses it | a87216e | CLOSED |
| WR-03/D-08: TWIN_PROJECTORS dead; lossy fallback twins rendered | TWIN_PROJECTORS wired in FormCard + LivePreview; twin-fallback.ts deleted | 5930d93 | CLOSED |

The Plan-06/07 fixes were unit-pinned by regression tests in arc-meter.test.ts, compact.test.ts, table-twin.test.ts, and forms.test.ts. The refreshed code review (03-REVIEW.md at commit 195f7c7) confirms all five as "RESOLVED." The 439/439 vitest tests pass at HEAD (confirmed by running pnpm test -- --run). The baselines were regenerated to encode the corrected renders (60 of 229 changed in Plan 08 / f01355e, then expanded to 343 by the Emberline commit / cd49fc5).

### New Gaps — Identified by Refreshed Code Review (03-REVIEW.md)

The refreshed code review (03-REVIEW.md at HEAD, commit 195f7c7) raised four new warnings. Three cross into roadmap SC territory:

**New WR-01 (SC-1 violation): Hero figure fontSize silently dropped by renderer**

The renderer's text case emits `x`, `y`, `className`, `textAnchor`, `fill` but NOT `fontSize`. `hero.ts` sets `fontSize: figureSize` (48 or 64) on the hero figure `TextNode`. `node.ts:93-99` documents it as "used ONLY by the hero figure." `forms.test.ts:53-62` asserts `figure?.fontSize >= 48` — but this checks the TREE data, not the rendered SVG. At render time the CSS class `.wh-form-text--value` governs (18px per `gallery.css`). The hero figure therefore renders at 18px, not the designed 48/64px minimum. DESIGN.md §Typography says "a quantitative board has exactly one hero figure at least 48px high." This is a mark-spec violation for the hero form. The 03-08 regenerated baselines, and subsequently the cd49fc5 Emberline regeneration, have pinned the 18px state — the FORM-01 visual gate now protects this defect with 30 hero-form PNG baselines.

**New WR-03 (SC-1 violation): Arc-meter center value/label are start-anchored from box center**

`arc-meter.ts` lines 61-76 place value and label text nodes at `x: CENTER.cx` (80, the horizontal center of a 160px viewBox) with no `anchor` field. SVG's default text alignment is `start` (draw rightward from x). The CR-01 fix added the anchor field and applied it to bullet and status-list; arc-meter's center-positioned text was not in scope for Plan 06. The result: the value renders visibly off-center under the arc, and the label "Battery health" (the gallery fixture) or "Daylight today" (the LivePreview) spans ~80px from x=80, touching or overrunning the 160px viewBox right edge. The baselines have pinned this off-center render.

**New WR-02 (SC-5/FORM-06 violation): Status-list action field absent from tableTwin**

`table-twin.ts` lines 213-225 map each status-list row to `[r.status, r.label, r.value ?? '']` with columns `['Status', 'Item', 'Value']`. `StatusListInput.rows[].action` (e.g. "Renew", "Pay") is excluded. The `FormRenderer` gives the `<svg>` `role="img"` + `aria-label`, so the internal `<text>` nodes — including the now-correctly-anchored action chips — are not exposed to assistive technology. The action is therefore reachable ONLY through the chart SVG, violating D-08 / FORM-06. This gap was introduced by Plan 07's rewiring: the package `tableTwin` is now the rendered twin (correct architectural choice), but its status-list case was missing the action column. Neither `table-twin.test.ts` nor any existing test exercises a row with an `action` value through the twin path.

**New WR-04 (advisory, not a gap): Bullet overflow tone defaults to 'serious'**

`bullet.ts:51-52` falls back to `'serious'` when `input.actual` exceeds every declared band — encoding a lower-is-better assumption. Savings that exceed the best band are painted with `--wh-status-serious` (red). This is a semantic/UX concern raised by the review as a warning (carried from prior WR-05). It is NOT a roadmap SC violation as written ("renders per mark specs at every size tier") unless "per mark spec" is read to include tone semantics for over-range values. Because the roadmap SC does not name tone-encoding rules for the out-of-band case, and because this was deliberately out of scope in Plan 06, this is classified as an advisory anti-pattern rather than a SC-1 gap. It is recorded in the Anti-Patterns section for the next plan to address.

### Observable Truths (Roadmap Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | All nine forms render per mark specs at every size tier in all four themes; visual-regression matrix green | FAILED | Five prior defects confirmed closed (CR-01/WR-01/WR-04/WR-02/WR-03). Two new mark-spec violations identified: (a) hero figure fontSize not emitted by renderer — figure renders at 18px CSS, not 48/64px per DESIGN.md spec; baselines pin the incorrect render. (b) arc-meter center value/label carry no anchor — start-anchored from box center, rendering off-center and potentially overrunning viewBox. The FORM-01 visual gate for hero and arc-meter now protects these defects. |
| SC-2 | Pie/donut/dual-axis absent from union; comparator-less quantitative widget fails linter | VERIFIED | FORM_IDS = 10-member tuple; pie/donut/dual-axis absent (zero grep hits in packages/forms/src/). comparator required: `readonly comparator: ComparatorSpec` with no `?` on QuantitativeInput (types.ts:41). GritQL backstop (comparator-gate.test.ts:83-111) verifies the FORM-02 diagnostic fires. 439/439 vitest green. |
| SC-3 | Shrinking a form steps it down its degradation ladder terminating at stat tile | VERIFIED | ladder.ts LADDERS defined for all 10 forms; pure deterministic `ladder()` function; status-list terminal is count-and-severity-dot (not stat-tile — this was confirmed correct in initial verification). No regression. |
| SC-4 | Data older than 2x cadence renders with age chip + 60% opacity; forecast marks visually distinct | VERIFIED | `computeDisplayState`: `ageMs > 2 * cadenceMs` (strict); no `Date.now()`. `applyDisplayState`: `STALE_OPACITY = 0.6` as a named constant; root group carries it on stale/error. Forecast: `dashed: true` on data line in baseline-band/sparkline; `{opacity:0.85}` on arc-meter fill. Stale+forecast unit tests in forms.test.ts pass. No regression. |
| SC-5 | Every form has keyboard-reachable table-view twin; two light + two dark theme switching works; axe zero serious/critical on gallery | FAILED | Keyboard toggle and axe are verified by gallery-a11y.spec.ts (run green in-container during Plan 08; now covers 6 themes per gallery-a11y.spec.ts). Theme switching: ThemeSwitcher iterates THEME_IDS (now 6: lumen-light, lumen-dark, paper-light, carbon-dark, emberline-light, emberline-dark); ThemeProvider sets data-wh-theme; covers the SC-5 "two light and two dark" requirement and exceeds it. FAIL reason: status-list action field absent from tableTwin — reachable only through the role=img SVG, violating D-08/FORM-06. |

**Score:** 4/5 roadmap success criteria verified (SC-1 and SC-5 fail on new gaps)

**Note on "four themes" in SC-1 wording:** ROADMAP.md SC-1 still reads "all four themes" (pre-Emberline wording). The actual implementation now covers six themes; the two original light and two original dark themes are all verified. The roadmap text is stale — coverage exceeds the written contract. This should be a ROADMAP update, not a verification gap.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/forms/src/tree/node.ts` | TextNode.anchor field | VERIFIED | `readonly anchor?: 'start' \| 'middle' \| 'end'` at line 92 |
| `apps/web/src/gallery/FormRenderer.tsx` | Emits textAnchor from node.anchor | VERIFIED | `textAnchor={node.anchor}` at line 128; NO fontSize emission (gap) |
| `packages/forms/src/forms/bullet.ts` | anchor:'end' on value TextNode | VERIFIED | line 95: `anchor: 'end'` |
| `packages/forms/src/forms/status-list.ts` | anchor:'end' on value + action | VERIFIED | lines 52, 63: `anchor: 'end'` on both |
| `packages/forms/src/forms/flow.ts` | Height derived from segment count | VERIFIED | lines 88-91: `legendBottom + 16` from `segments.length` |
| `packages/forms/src/format/compact.ts` | Integer/fraction split | VERIFIED | line 37: `const [int, frac] = String(value).split('.')` |
| `packages/forms/src/forms/tokens.ts` | seqFillForArc helper | VERIFIED | lines 117-122: floors fill at ramp index 1 |
| `packages/forms/src/forms/arc-meter.ts` | Uses seqFillForArc; center text anchored | PARTIAL | seqFillForArc used at line 34 (VERIFIED); value/label text nodes have no anchor field (GAP — start-anchored from center) |
| `packages/forms/src/forms/hero.ts` | Emits fontSize on figure TextNode | VERIFIED (data only) | fontSize:figureSize set at line 57 on tree data; renderer does NOT emit it (GAP) |
| `packages/forms/src/staleness/display-state.ts` | DisplayState.confidence field | VERIFIED | `readonly confidence: number` at line 24; set at line 49 |
| `packages/forms/src/twin/table-twin.ts` | Lossless twin with real confidence | PARTIAL | formatConfidence(display.confidence) at line 116 (VERIFIED); status-list action column absent (GAP — D-08) |
| `apps/web/src/gallery/FormCard.tsx` | TWIN_PROJECTORS wired | VERIFIED | `TWIN_PROJECTORS` imported and used in resolveTwin (lines 19, 39) |
| `apps/web/src/gallery/LivePreview.tsx` | TWIN_PROJECTORS wired | VERIFIED | `TWIN_PROJECTORS.arcMeter` at line 88 |
| `apps/web/src/gallery/twin-fallback.ts` | DELETED | VERIFIED | File does not exist; zero remaining importers (grep confirms) |
| `apps/web/e2e/__screenshots__/visual` | 343 gallery-*.png baselines | VERIFIED (count) | `find … -name "gallery-*.png" \| wc -l` = 343; matches policy doc tripwire |
| `docs/forms-matrix-policy.md` | 343 count + 6-theme matrix | VERIFIED | Updated by cd49fc5: 10×5×6=300 + 24 + 18 + 1 = 343; Emberline added |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `bullet.ts` valueText | `node.ts` TextNode.anchor | `anchor: 'end'` | WIRED | line 95 confirmed |
| `status-list.ts` value/action TextNodes | `node.ts` TextNode.anchor | `anchor: 'end'` | WIRED | lines 52, 63 confirmed |
| `FormRenderer.tsx` text case | SVG `text-anchor` attr | `textAnchor={node.anchor}` | WIRED | line 128 confirmed |
| `arc-meter.ts` value/label TextNodes | `node.ts` TextNode.anchor | anchor:'middle' (MISSING) | NOT_WIRED | No anchor field on center-positioned text nodes (new WR-03) |
| `FormRenderer.tsx` text case | SVG `font-size` attr | `fontSize={node.fontSize}` (MISSING) | NOT_WIRED | Renderer emits no fontSize; hero figure renders at CSS default 18px (new WR-01) |
| `arc-meter.ts` | `tokens.ts` seqFillForArc | `const fillToken = seqFillForArc(fraction)` | WIRED | line 34 confirmed |
| `computeDisplayState` | `DisplayState.confidence` | confidence carried on return | WIRED | line 49 confirmed |
| `table-twin.ts` forecast row | `DisplayState.confidence` | `formatConfidence(display.confidence)` | WIRED | line 116; zero "0.99" literals remain |
| `table-twin.ts` status-list case | `StatusListInput.rows[].action` | action column in twin rows | NOT_WIRED | action excluded from [status, label, value] tuple (D-08 gap) |
| `FormCard.tsx` resolveTwin | `builders.ts` TWIN_PROJECTORS | dispatch through registry | WIRED | lines 19, 39 confirmed |
| `LivePreview.tsx` | `builders.ts` TWIN_PROJECTORS.arcMeter | `TWIN_PROJECTORS.arcMeter?.(input, display)` | WIRED | line 88 confirmed |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|-------------------|--------|
| `FormRenderer.tsx` → `<svg>` | FormTree (node tree) | Per-form builder (pure function of fixture input) | Deterministic from fixtures | FLOWING |
| `table-twin.ts` forecast row | `display.confidence` | `computeDisplayState({ confidence })` from fixture | Real value from fixture (0.6) | FLOWING |
| `table-twin.ts` status-list action | `r.action` | `StatusListInput.rows[].action` | Present in fixture but excluded from twin output | DISCONNECTED (gap) |
| `FormRenderer.tsx` hero figure | `node.fontSize` | `hero.ts` figureSize (48/64) | Set on tree data but not emitted by renderer | DISCONNECTED (gap) |

### Behavioral Spot-Checks

| Behavior | Command / Check | Result | Status |
|----------|----------------|--------|--------|
| vitest suite (all 439 tests) | `pnpm test -- --run` | 47 files, 439 tests passed | PASS |
| TypeScript compilation | `pnpm typecheck` (tsc -b) | Exit 0 | PASS |
| Vite production build | `pnpm --filter @widgethub/web build` | Exit 0, 309 modules | PASS |
| Palette validation (6 themes) | `pnpm validate:palette` | 0 blocking failures, all 6 themes PASS | PASS |
| Gallery PNG count | `find apps/web/e2e/__screenshots__/visual -name "gallery-*.png" \| wc -l` | 343 | PASS |
| twin-fallback.ts deleted | `test -f apps/web/src/gallery/twin-fallback.ts` | File does not exist | PASS |
| compact() fraction fix | `grep "split('.')" packages/forms/src/format/compact.ts` | Line 37 hit | PASS |
| seqFillForArc in tokens + arc-meter | `grep -n "seqFillForArc"` both files | Match in both | PASS |
| formatConfidence(0.99) gone | `grep "formatConfidence(0.99)" packages/forms/src/twin/table-twin.ts` | Zero hits | PASS |
| hero.ts fontSize NOT emitted by renderer | `grep "fontSize" apps/web/src/gallery/FormRenderer.tsx` | Zero hits in text case | FAIL — hero renders at 18px CSS |
| arc-meter anchor on center text | `grep "anchor" packages/forms/src/forms/arc-meter.ts` | Zero anchor fields on value/label nodes | FAIL — start-anchored from center |
| status-list action in tableTwin | `grep "action" packages/forms/src/twin/table-twin.ts` on status-list case | action not in row mapping | FAIL — D-08 gap |
| In-container pnpm test:forms + test:a11y at HEAD (343 baselines) | Container run required | Not confirmed at HEAD (see human verification) | ? SKIP |

### Requirements Coverage

| Requirement | Description | Status | Evidence |
|-------------|-------------|--------|----------|
| FORM-01 | All nine forms render per mark specs in both themes at every size tier; no arbitrary markup | PARTIAL | 7 of 9 forms verified per mark spec. Hero figure renders at 18px not 48/64px (mark spec violation). Arc-meter center text start-anchored from center (mark spec violation). Closed: bullet/status-list/flow text-clipping defects (CR-01), compact() fraction corruption (WR-01), arc-meter track collision (WR-04). |
| FORM-02 | Every quantitative widget declares a comparator; linter/review rejects omissions | VERIFIED | `readonly comparator: ComparatorSpec` required on QuantitativeInput; GritQL backstop tested and confirmed firing |
| FORM-03 | Pie, donut, dual-axis absent from form union | VERIFIED | FORM_IDS tuple has 10 members; absence IS the enforcement (structural, not conditional) |
| FORM-04 | Every form degrades down its ladder; terminal state is stat tile at 2×1 | VERIFIED | ladder.ts with LADDERS for all 10 forms; pure deterministic function; status-list terminal is count-and-severity-dot (confirmed correct) |
| FORM-05 | Stale data renders with age chip + reduced opacity > 2× cadence; forecasts visually distinct | VERIFIED | STALE_OPACITY = 0.6; strict `>` boundary; applyDisplayState applies uniformly; forecast: dashed data line + "forecast" text node |
| FORM-06 | Every form has keyboard-reachable table-view twin | PARTIAL | Keyboard flip verified (native `<button>`, Enter/Space); TWIN_PROJECTORS now the rendered path (WR-03 closed). New gap: status-list action column absent from tableTwin — D-08 violated for status-list. |
| FORM-07 | User can switch between two light and two dark themes; each validated independently | VERIFIED | ThemeSwitcher iterates THEME_IDS (6 themes: lumen-light, lumen-dark, paper-light, carbon-dark, emberline-light, emberline-dark); palette validator covers all 6; exceeds the "two light + two dark" requirement |
| A11Y-01 | WCAG 2.2 AA: axe zero serious/critical in CI; manual screen-reader pass per release | PARTIAL | Axe gate was green in-container during Plan 08 (19 tests, all 6 themes). Container run at HEAD (343 baselines) is unconfirmed. Status-list action inaccessible through twin (D-08 — if axe catches it via ARIA, this may become a critical violation at next run). Manual screen-reader pass is a human-verification item. |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| `apps/web/src/gallery/FormRenderer.tsx` | 121-134 | `fontSize` on TextNode never emitted in SVG `<text>` output | Blocker | Hero figure renders at 18px CSS instead of designed 48/64px; baselines pin wrong state; FORM-01 violated |
| `packages/forms/src/forms/arc-meter.ts` | 61-76 | Center-positioned text nodes (x:CENTER.cx) carry no `anchor` field | Blocker | Start-anchored from box center → off-center rendering; potential right-edge overrun; FORM-01 violated |
| `packages/forms/src/twin/table-twin.ts` | 213-225 | status-list rows exclude `r.action` from twin output | Blocker | Action value unreachable through a11y path; D-08 / FORM-06 violated |
| `packages/forms/src/forms/bullet.ts` | 51-52 | `?? 'serious'` fallback encodes lower-is-better assumption | Warning | Over-the-top-band actuals (e.g. savings exceeding best band) paint red; tone semantically wrong for higher-is-better scales (WR-04 from review) |
| `packages/forms/src/forms/format/compact.ts` | 32-45 | `String(1e-7)` → `"1e-7"` (no dot) → `1,e-7` from split('.') | Info | Sub-1e-6 values not currently reachable but function is shared formatter; IN-03 from review |
| `packages/forms/src/twin/table-twin.ts` | 226-238 | Horizon-strip twin exposes raw epoch ms to assistive tech | Info | Screen reader hears "1700003600000" not "in 1 h"; human-usable rendering needed (IN-04 from review) |
| `.planning/ROADMAP.md` | SC-1 line 78 | SC-1 reads "all four themes" — codebase has six themes | Info | Stale wording; coverage exceeds contract; update ROADMAP SC-1 to say "all six themes" |

### Human Verification Required

#### 1. In-container gate run at HEAD (343 baselines)

**Test:** Run `pnpm test:forms` and `pnpm test:a11y` inside `mcr.microsoft.com/playwright:v1.66.0-noble` with the current working tree (343 gallery baselines, 6-theme matrix).
**Expected:** test:forms green (expected ~343 baseline comparisons + visual-project assertions); test:a11y green (zero serious/critical axe violations across 6 themes; keyboard flip reachable).
**Why human:** The Plan 08 container run (commit f01355e) was green against 229 baselines (4 themes). The Emberline expansion (cd49fc5) added 114 new PNGs. The re-verification context notes these were generated but cannot confirm the pinned container tag was used. If font rendering for the Emberline-themed specimens was done on the host rather than in the container, the new baselines may false-pass or false-fail CI.

#### 2. Manual screen-reader pass on the gallery

**Test:** With a screen reader (NVDA on Windows or VoiceOver on macOS), navigate the gallery in lumen-light, flip a stat-tile and a status-list form to their table twins, and verify the status-list twin exposes status/label/value (and, once the action gap is fixed, action).
**Expected:** Every cell in the table twin is announced; the action column is reachable without touching the SVG chart.
**Why human:** The D-08 gap for status-list action cannot be caught by axe (axe does not check whether specific data fields are present in a twin). Manual SR pass is required by A11Y-01 "manual screen-reader pass per release."

### Gaps Summary

Two new gaps emerged from the refreshed code review (03-REVIEW.md at HEAD, commit 195f7c7) despite the five prior gaps being confirmed closed:

**Gap 1 — SC-1: Hero figure fontSize not emitted (renderer regression from CR-01 fix window)**

The original CR-01 fix added the `anchor` field plumbing to the renderer. The reviewer correctly notes this was the moment to also add `fontSize` plumbing — same per-node attribute pattern. It was missed. The fix is a one-line addition to the renderer's text case and a comment update: `fontSize={node.fontSize}`. The hero baselines (30 PNGs: 10 tiers × 3 themes per form spec, actually 5 tiers × 6 themes = 30) must be regenerated in the pinned container after the fix.

**Gap 2 — SC-1 / SC-5: Arc-meter center text start-anchored (scope miss from CR-01 fix)**

Plan 06 applied `anchor:'end'` to right-edge text in bullet and status-list. Arc-meter's center-positioned text also needs an anchor (`'middle'`) but was out of Plan 06's scope. The fix is adding `anchor: 'middle'` to both TextNodes in arc-meter.ts and regenerating the arc-meter baselines (similarly 5 tiers × 6 themes = 30 PNGs).

**Gap 3 — SC-5 / FORM-06: Status-list action excluded from tableTwin (new gap from Plan 07 rewiring)**

Plan 07's architectural fix (replacing twin-fallback.ts with TWIN_PROJECTORS) was correct and necessary. The tableTwin's status-list case needs one additional column to be fully lossless. The fix is a 2-line edit to table-twin.ts (add `r.action ?? ''` and 'Action' column) plus a test assertion. This does not require baseline regeneration (the twin is text, not a pixel capture).

**Root cause pattern:** All three are "scope misses" from gap-closure plans that were narrowly scoped to named defects. The renderer fix window for anchor (Plan 06) was also the right moment for fontSize; the arc-meter anchor fix was missed because it was not in Plan 06's files_modified; the tableTwin action field was missed because Plan 07 focused on the twin routing switch, not a full column audit.

---

## Execution Addendum — 2026-12-16, Plan 03-09 STOP-condition halt

Plan 03-09 (container-side baseline regen + gate re-run) halted at its Step-5 delta reconciliation on the plan's own STOP condition. **The committed hero fontSize fix (`0f60210`) is empirically inert.**

**Evidence:** The in-container regen (`playwright:v1.66.0-noble`, `--update-snapshots`, at HEAD) changed only the 30 arc-meter PNGs. All 30 hero PNGs re-captured sha256-identical to the pre-regen audit — the hero figure still paints at 18px.

**Root cause:** `FormRenderer.tsx:131` emits `fontSize={node.fontSize}`, which React renders as the SVG *presentation attribute* `font-size="64"`. Per the CSS cascade, presentation attributes rank below every author stylesheet rule, so `gallery.css:179` `.wh-form-text--value { font-size: 18px }` always wins. `FormRenderer.test.ts` passes because it string-matches `font-size="64"` in serialized markup — a check that cannot observe paint-time cascade (false green).

**Gap status updates:**
- Gap 1 hero half: STILL OPEN — the `missing` guidance in frontmatter has been superseded in place (inline `style={{ fontSize }}` or scoped CSS, plus a rendered-size regression test).
- Gap 1 arc-meter half: fix (`5c6d0e9`, `anchor: 'middle'` → `text-anchor`) is CONFIRMED GOOD — its 30 baselines legitimately changed in the regen. The regenerated PNGs were deliberately reverted (not committed) because blessing arc-meter alone would leave the hero half falsely green at the next regen. Re-capture both together once the hero paints correctly.
- Gap 2 (SC-5/FORM-06 twin Action column): fix `fb44d21` is present on disk; unproven in-container because the halt occurred before the verify pass. No evidence against it.

**State after halt:** No commits from 03-09; no SUMMARY.md; working tree clean on all plan-owned paths; no product source modified (scope guard honored). Audit hashes: `/tmp/pre-regen.sha256`, `/tmp/post-regen.sha256`.

**Required next action:** A round-3 gap plan must (a) make the hero figure's explicit size actually win the cascade (recommended: inline style in the renderer text case), (b) add a rendered-size regression test that can catch cascade defeats (computed-style assertion or Playwright measurement), then (c) re-run the 03-09 procedure (container regen of hero + arc-meter, full 343 gate suite, human-verify + A11Y-01 screen-reader pass).

---

_Verified: 2026-12-16T13:00:00Z_
_Verifier: Claude (gsd-verifier)_
_Re-verification: Yes — after Plans 06, 07, 08 gap closure and Emberline expansion_
_Addendum: 2026-12-16 — 03-09 execution halt; hero fix inert (CSS cascade), arc-meter fix confirmed, superseded guidance updated in gap 1_
