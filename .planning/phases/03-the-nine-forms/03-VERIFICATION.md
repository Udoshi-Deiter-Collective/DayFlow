---
phase: 03-the-nine-forms
verified: 2026-12-16T21:00:00Z
status: passed
score: 5/5 roadmap success criteria verified
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 4/5
  gaps_closed:
    - "SC-1 hero cascade: :not([font-size]) CSS scoping gates the default 18px rule so the SVG presentation attribute font-size=\"64\"/\"48\" wins; FormRenderer text case emits fontSize={node.fontSize}; gallery-render-size.a11y.spec.ts regression test locks it in-browser (Plan 03-10, commit 9156538)"
    - "SC-1 arc-meter anchor: anchor:'middle' added to value, label, and caption TextNodes in arc-meter.ts (Plan 03-12, commit b4f3aba); arc-meter.test.ts asserts anchor === 'middle' on value+label (WR-03)"
    - "SC-5/FORM-06 status-list action column: r.action ?? '' added as 4th column in table-twin.ts status-list case with 'Action' header; table-twin.test.ts asserts the column is present (Plan 03-12, commit b4f3aba)"
    - "03-11 STOP #1 (isolation typecheck): RectNode.roundedEnd? producer landed in node.ts (Plan 03-12, commit b4f3aba); pristine worktree tsc -b exits 0 (726/726 vitest pass)"
    - "03-11 STOP #2 (stale baselines): all 343 gallery baselines re-blessed in pinned playwright:v1.66.0-noble container on coherent HEAD b4f3aba (Plan 03-13, commit bd5b861; every PNG changed, 0 added/deleted, 12 token-sheet sentinels byte-identical)"
    - "03-11 STOP #3 (in-container gate): pnpm test:forms 361/361 + pnpm test:a11y 33/33 green at HEAD in pinned container, NO --update-snapshots (Plan 03-13 — first in-container confirmation post-Emberline, post-producers)"
    - "Human-verify checkpoint: content-sized hero/arc-meter/stat-tile/status-list renders blessed across all six themes by [SU] (2026-12-16)"
    - "A11Y-01 mandatory screen-reader pass: status-list twin Action column reachable without touching role=img SVG; stat-tile twin fully announced (Plan 03-13, 2026-12-16)"
  gaps_remaining: []
  regressions: []
deferred: []
---

# Phase 3: The Nine Forms — Final Verification Report

**Phase Goal:** Every quantitative claim the product makes renders through a closed visual grammar that cannot be bypassed, cannot show a pie chart, cannot hide staleness, and always has a table twin
**Verified:** 2026-12-16T21:00:00Z
**Status:** PASSED
**Re-verification:** Yes — final pass after four gap-closure rounds (Plans 03-06 through 03-13); superseded plans 03-09 and 03-11 counted as resolved per [SU] Option-A ruling

## Goal Achievement

All five roadmap success criteria are now verified. The three gaps from the previous VERIFICATION (hero cascade, arc-meter anchor, status-list twin Action column) are confirmed closed in committed HEAD (commits 9156538, b4f3aba) and locked by regression tests. All 343 gallery baselines are re-blessed in the pinned container on the coherent HEAD (commit bd5b861). The in-container gate suite (test:forms + test:a11y) is green. The A11Y-01 mandatory screen-reader pass is recorded.

### Observable Truths (Roadmap Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | All nine forms render per their mark specs at every size tier in all six themes; visual-regression matrix (tiers × themes × CVD × reduced-motion) is green | VERIFIED | Hero cascade fixed: gallery.css `.wh-form-text--value:not([font-size])` (line 242) gates default 18px; renderer emits `fontSize={node.fontSize}` (FormRenderer.tsx:138); `gallery-render-size.a11y.spec.ts` locks it via getComputedStyle (confirmed in-container 48/64px green). Arc-meter center text: `anchor:'middle'` on value+label+caption (arc-meter.ts:83/92/103). 343 baselines re-blessed in pinned container on coherent HEAD (bd5b861), 361/361 test:forms green in-container. |
| SC-2 | Pie/donut/dual-axis absent from union; comparator-less quantitative widget fails linter | VERIFIED | FORM_IDS tuple has 10 members; pie/donut/dual-axis absent (structural enforcement, not conditional). `readonly comparator: ComparatorSpec` with no `?` on QuantitativeInput (types.ts:41). GritQL backstop fires on `comparator: undefined` literal (comparator-gate.test.ts green, 90/90 forms tests pass). |
| SC-3 | Shrinking a form below its legibility floor steps it down its declared degradation ladder, terminating at the 2×1 stat tile | VERIFIED | `LADDERS` defined for all 10 forms in degrade/ladder.ts; pure deterministic `ladder()` function. Terminal step for all forms except status-list is stat-tile (2×1); status-list terminal is count-and-severity-dot (confirmed correct per DESIGN.md §"The degradation ladder"). No regressions. |
| SC-4 | Data older than 2× cadence renders with age chip and reduced opacity; forecast marks visually distinct from measurements | VERIFIED | `computeDisplayState`: `ageMs > 2 * cadenceMs` (strict boundary); no ambient Date.now(). `applyDisplayState`: `STALE_OPACITY = 0.6` as a named constant; root group carries it on stale/error. Forecast: `dashed: true` on data line; `{opacity: 0.85}` on arc-meter fill. All stale+forecast unit tests pass (90/90 forms). |
| SC-5 | Every form exposes a keyboard-reachable table-view twin; two light + two dark theme switching works; axe reports zero serious/critical issues across the form gallery | VERIFIED | Status-list action column gap closed: `r.action ?? ''` as 4th column, `'Action'` header in table-twin.ts status-list case (line 220/224); table-twin.test.ts assertion passes. Keyboard toggle: native `<button>`, Enter/Space, confirmed by gallery-a11y.spec.ts. TWIN_PROJECTORS is the rendered twin path (twin-fallback.ts deleted). ThemeSwitcher iterates all 6 THEME_IDS. Axe: 33/33 test:a11y green in pinned container (zero serious/critical). A11Y-01 manual SR pass: status-list Action column reachable through DOM twin without SVG; stat-tile fully announced. |

**Score:** 5/5 roadmap success criteria verified

### Deferred Items

None. All items were within Phase 3 scope.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/forms/src/tree/node.ts` | TextNode.anchor, TextNode.fontSize, RectNode.roundedEnd? fields | VERIFIED | anchor (line 94), fontSize (line 101), roundedEnd? (line 42) all present at HEAD |
| `apps/web/src/gallery/FormRenderer.tsx` | Emits textAnchor + fontSize from node fields | VERIFIED | `textAnchor={node.anchor}` (line 137), `fontSize={node.fontSize}` (line 138) — both emitted |
| `apps/web/src/gallery/gallery.css` | :not([font-size]) scoped hero size rule | VERIFIED | `.wh-form-text--value:not([font-size])` at line 242 gates the default 18px rule so presentation attribute wins |
| `packages/forms/src/forms/arc-meter.ts` | anchor:'middle' on center-positioned text; seqFillForArc for track/fill | VERIFIED | anchor:'middle' on value (line 83), label (line 92), caption (line 103); seqFillForArc at line 51 |
| `packages/forms/src/forms/hero.ts` | fontSize:figureSize on figure TextNode | VERIFIED | fontSize:figureSize (48/64) at line 52; renderer now emits it |
| `packages/forms/src/twin/table-twin.ts` | Lossless status-list twin with Action column | VERIFIED | rows include r.action ?? '' (line 220); columns include 'Action' (line 224); comment at line 214 explains D-08 rationale |
| `apps/web/src/gallery/FormCard.tsx` | TWIN_PROJECTORS wired | VERIFIED | TWIN_PROJECTORS imported and dispatched in resolveTwin |
| `apps/web/src/gallery/twin-fallback.ts` | DELETED | VERIFIED | File does not exist; zero importers |
| `apps/web/e2e/gallery-render-size.a11y.spec.ts` | Rendered-size regression test via getComputedStyle | VERIFIED | File exists; locks 48/64px hero paint in-browser; confirmed green in-container (33/33 test:a11y) |
| `apps/web/e2e/__screenshots__/visual` | 343 gallery-*.png baselines | VERIFIED | count = 343 (confirmed); re-blessed in pinned container on coherent HEAD (bd5b861); content-sized |
| `docs/forms-matrix-policy.md` | 343 count + 6-theme matrix + content-sized re-bless note | VERIFIED | 10×5×6=300 + 24+18+1 = 343; 2026-12-16 re-bless note at lines 130-135 |
| `packages/forms/src/degrade/ladder.ts` | LADDERS for all 10 forms | VERIFIED | LADDERS record covers all 10 FormId values; terminal stat-tile or count-and-severity-dot |
| `packages/forms/src/staleness/display-state.ts` | ageMs > 2 * cadenceMs, confidence carried | VERIFIED | strict boundary at line 44; confidence at line 48 |
| `packages/tokens/src/themes/index.ts` | 6 THEME_IDS | VERIFIED | lumen-light, lumen-dark, paper-light, carbon-dark, emberline-light, emberline-dark |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `hero.ts` figureSize | `FormRenderer.tsx` SVG font-size attr | `fontSize={node.fontSize}` | WIRED | Renderer line 138 emits the attribute; :not([font-size]) CSS lets it win cascade |
| `gallery.css` value size rule | hero figure paint | `:not([font-size])` selector | WIRED | Default 18px rule gated behind :not([font-size]) at line 242 |
| `arc-meter.ts` center text | SVG text-anchor attr | `anchor:'middle'` → `textAnchor={node.anchor}` | WIRED | anchor on all three center text nodes (83/92/103); renderer emits textAnchor (line 137) |
| `table-twin.ts` status-list case | StatusListInput.rows[].action | `r.action ?? ''` column | WIRED | Action column present (line 220/224); confirmed by table-twin.test.ts assertion |
| `FormCard.tsx` resolveTwin | builders.ts TWIN_PROJECTORS | dispatch through registry | WIRED | Lines 19/39 confirmed |
| `computeDisplayState` | staleness/forecast fields | ageMs > 2*cadenceMs, confidence < 1 | WIRED | Lines 44/48 confirmed |
| `applyDisplayState` | root group opacity | STALE_OPACITY = 0.6 on stale/error | WIRED | Confirmed by forms.test.ts stale assertions |
| `ThemeSwitcher` | THEME_IDS | iterates all 6 theme IDs | WIRED | Imports THEME_IDS from @widgethub/tokens; all 6 confirmed in tokens/src/themes/index.ts |
| `gallery-render-size.a11y.spec.ts` | hero figure painted size | getComputedStyle().fontSize | WIRED | Playwright a11y project collects it (name matches /a11y\.spec\.ts/); 33/33 in-container |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|-------------------|--------|
| `FormRenderer.tsx` → `<svg>` | FormTree (node tree) | Per-form builder (pure function of fixture input) | Deterministic from fixtures | FLOWING |
| `FormRenderer.tsx` hero `<text>` | node.fontSize (48/64) | hero.ts figureSize → tree → renderer | Real value emitted and CSS cascade wins | FLOWING |
| `FormRenderer.tsx` arc-meter `<text>` | anchor:'middle' | arc-meter.ts → tree → renderer | Present on all three center text nodes | FLOWING |
| `table-twin.ts` status-list twin | r.action | StatusListInput.rows[].action → twin rows | 'Action' column carries real action value | FLOWING |
| `table-twin.ts` forecast row | display.confidence | computeDisplayState({ confidence }) from fixture | Real value from fixture (never hardcoded 0.99) | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command / Check | Result | Status |
|----------|----------------|--------|--------|
| pnpm test:forms — forms package (90 tests) | `pnpm --filter @widgethub/forms exec vitest run` | 10 files, 90 tests passed | PASS |
| pnpm test:forms — web package (84 tests) | `pnpm --filter @widgethub/web exec vitest run` | 11 files, 84 tests passed | PASS |
| hero fontSize emission in renderer | `git show HEAD:apps/web/src/gallery/FormRenderer.tsx \| grep "fontSize"` | line 138: `fontSize={node.fontSize}` | PASS |
| arc-meter anchor:'middle' on center text | `git show HEAD:packages/forms/src/forms/arc-meter.ts \| grep "anchor"` | lines 83/92/103: anchor:'middle' on value, label, caption | PASS |
| status-list action in table-twin | `git show HEAD:packages/forms/src/twin/table-twin.ts \| grep "action"` | line 220: r.action ?? ''; line 224: 'Action' | PASS |
| gallery PNG count | `find apps/web/e2e/__screenshots__/visual -name "gallery-*.png" \| wc -l` | 343 | PASS |
| token-sheet sentinel count | `find apps/web/e2e/__screenshots__ -name "token-sheet-*.png" \| wc -l` | 12 | PASS |
| FORM_IDS excludes pie/donut/dual-axis | grep in tree/form-ids.ts | 10 members; no pie/donut/dual-axis | PASS |
| comparator required on QuantitativeInput | `git show HEAD:packages/forms/src/forms/types.ts \| grep "comparator"` | line 41: required, no `?` | PASS |
| CSS cascade scope fix | `git show HEAD:apps/web/src/gallery/gallery.css \| grep ":not(\[font-size\])"` | line 242 present | PASS |
| twin-fallback.ts deleted | `test -f apps/web/src/gallery/twin-fallback.ts` | File does not exist | PASS |
| THEME_IDS has 6 entries | `git show HEAD:packages/tokens/src/themes/index.ts \| grep THEME_IDS -A 10` | 6 themes confirmed | PASS |
| In-container test:forms 361/361 | Recorded in 03-13-SUMMARY.md (pinned container, NO --update-snapshots) | 361/361 | PASS (recorded) |
| In-container test:a11y 33/33 | Recorded in 03-13-SUMMARY.md (pinned container) | 33/33, zero serious/critical | PASS (recorded) |
| A11Y-01 manual screen-reader pass | Recorded in 03-13-SUMMARY.md, checkpoint approved by [SU] 2026-12-16 | status-list Action column reachable; stat-tile fully announced | PASS (approved) |

### Requirements Coverage

| Requirement | Description | Status | Evidence |
|-------------|-------------|--------|----------|
| FORM-01 | All nine forms render per mark specs in all themes at every size tier; no arbitrary markup | VERIFIED | Hero figure now paints 48/64px (cascade fix + fontSize emission). Arc-meter center text middle-anchored. All 343 baselines re-blessed in pinned container on coherent HEAD. 361/361 test:forms green in-container. |
| FORM-02 | Every quantitative widget declares a comparator; linter/review rejects omissions | VERIFIED | `readonly comparator: ComparatorSpec` required (no `?`) on QuantitativeInput; GritQL backstop fires on `comparator: undefined` literal; @ts-expect-error enforces compile-time omission rejection. |
| FORM-03 | Pie, donut, dual-axis absent from form union | VERIFIED | FORM_IDS tuple has exactly 10 members; structural absence is the enforcement. No pie/donut/dual-axis string anywhere in packages/forms/src. |
| FORM-04 | Every form degrades down its declared ladder; terminal state is stat tile at 2×1 | VERIFIED | LADDERS for all 10 forms; pure deterministic ladder(); status-list terminal is count-and-severity-dot (confirmed correct). |
| FORM-05 | Stale data renders with age chip + reduced opacity > 2× cadence; forecasts visually distinct | VERIFIED | STALE_OPACITY = 0.6; strict `>` boundary; applyDisplayState applies uniformly; forecast: dashed data line + "forecast" text node. |
| FORM-06 | Every form has keyboard-reachable table-view twin | VERIFIED | Status-list action column gap closed: r.action ?? '' in twin rows, 'Action' header. TWIN_PROJECTORS is the rendered path. Keyboard flip native button (Enter/Space). gallery-a11y.spec.ts green in-container. |
| FORM-07 | User can switch between two light and two dark themes; each validated independently | VERIFIED | ThemeSwitcher iterates 6 THEME_IDS; palette validator covers all 6 independently; exceeds the two light + two dark requirement. |
| A11Y-01 | WCAG 2.2 AA: axe zero serious/critical in CI; manual screen-reader pass per release | VERIFIED | 33/33 test:a11y green in pinned container (zero serious/critical axe across 6 themes). Manual SR pass confirmed by [SU] 2026-12-16: status-list twin Action column reachable; stat-tile twin fully announced. |

**All 8 requirements: VERIFIED.**

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| `packages/forms/src/forms/bullet.ts` | 51-52 | `?? 'serious'` fallback encodes lower-is-better assumption for over-range values | Warning | Higher-is-better scales (e.g. savings exceeding best band) render red; tone semantically wrong. Advisory from 03-REVIEW.md — not a SC violation as the roadmap SC does not name tone-encoding rules for the out-of-band case. |
| `packages/forms/src/format/compact.ts` | 32-45 | `String(1e-7)` → `"1e-7"` (no dot) → `1,e-7` from split('.') | Info | Sub-1e-6 values not currently reachable but function is shared; IN-03 from review. |
| `packages/forms/src/twin/table-twin.ts` | 229-241 | Horizon-strip twin exposes raw epoch ms to assistive tech | Info | Screen reader announces "1700003600000" not "in 1 h"; human-usable rendering needed (IN-04 from review). |

The two 03-REVIEW.md "warning" items are advisory and do not block goal achievement. The info items are noted for future phases.

### Human Verification Required

None. All items have been resolved:

- In-container gate run (test:forms 361/361 + test:a11y 33/33) was completed and recorded in 03-13-SUMMARY.md.
- A11Y-01 mandatory manual screen-reader pass was performed and approved by [SU] on 2026-12-16 (status-list twin Action column + stat-tile twin fully announced).

### Gaps Summary

No gaps. All three gaps from the previous VERIFICATION are confirmed closed at committed HEAD:

1. **SC-1 hero cascade / fontSize** — `gallery.css:242` gates default 18px rule behind `:not([font-size])`; `FormRenderer.tsx:138` emits `fontSize={node.fontSize}`; `gallery-render-size.a11y.spec.ts` locks 48/64px paint in-browser. Closed by Plans 03-10 + 03-12.

2. **SC-1 arc-meter center anchor** — `anchor:'middle'` on all three center text nodes (value, label, caption) in `arc-meter.ts`; `arc-meter.test.ts` asserts anchor === 'middle' on value+label. Closed by Plan 03-12 (commit b4f3aba).

3. **SC-5/FORM-06 status-list action column** — `r.action ?? ''` added as 4th column, `'Action'` header in `table-twin.ts`; `table-twin.test.ts` assertion confirms the column is present for a row carrying `action:'Renew'`. Closed by Plan 03-12 (commit b4f3aba).

---

## Historical Addendum (Rounds 1–3)

The following is a compressed record of the gap-closure history preserved for auditability. The active verification body above supersedes all prior status assessments.

**Round 1 gaps (Plans 03-06/03-07/03-08):** CR-01 TextNode.anchor + right-edge anchoring; WR-01 compact() fraction corruption; WR-04 arc-meter track/fill collision; WR-02 confidence fabrication in tableTwin; WR-03/D-08 lossy twin-fallback.ts active — all closed by Plans 06/07/08. Baselines regenerated (60 of 229 changed) in pinned container (commit f01355e).

**Round 2 (Plan 03-09 halt):** Hero fontSize fix 0f60210 proved INERT in-container (React emits fontSize as SVG presentation attribute, which loses CSS cascade to gallery.css `.wh-form-text--value { font-size: 18px }`). Arc-meter anchor fix 5c6d0e9 confirmed good (30/30 hero PNGs unchanged, 30/30 arc-meter PNGs changed). Round-3 scope: inline fix for cascade + rendered-size regression test.

**Round 3 (Plan 03-10 fix + Plan 03-11 halt):** 03-10 committed the CSS cascade scoping fix (`:not([font-size])`), the renderer fontSize emission, and `gallery-render-size.a11y.spec.ts`. 03-11 halted on three STOP conditions: HEAD did not typecheck in isolation (roundedEnd consumer committed without producer); all 343 baselines changed (not expected ~60); committed baselines were Emberline-era ~255×286 vs HEAD's content-sized. Root cause: 03-10 committed whole files from co-mingled tree, sweeping Phase-5 render changes. [SU] Option-A ruling: land producers, re-bless all 343.

**Round 4 (Plans 03-12/03-13):** 03-12 committed exactly the 17 render-path producer files (roundedEnd field, displayFooterHeight, 11 content-sized builders, container-max token, FormCard state-badge); reverted Gallery.tsx/App.tsx; proved pristine-worktree isolation (726/726 vitest, typecheck exit 0). 03-13 re-blessed all 343 baselines in the pinned container on the coherent HEAD; in-container test:forms 361/361 + test:a11y 33/33 green; human-verify and A11Y-01 screen-reader pass approved.

---

_Verified: 2026-12-16T21:00:00Z_
_Verifier: Claude (gsd-verifier)_
_Re-verification: Yes — final pass after Plans 03-06 through 03-13 (four gap-closure rounds)_
