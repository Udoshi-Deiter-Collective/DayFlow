---
phase: 03-the-nine-forms
verified: 2026-12-16T09:15:00Z
status: gaps_found
score: 4/5 roadmap success criteria verified
overrides_applied: 0
gaps:
  - truth: "All nine forms render per their mark specs at every size tier in all four themes, and the visual-regression matrix is green"
    status: failed
    reason: "Three forms have text-clipping defects in the committed baselines. bullet.ts positions the value text at x:BOX.width-16 with SVG's default start anchor — a 420 value renders as '42'. status-list action chips truncate to two characters ('Re', 'Pa'). flow's fifth legend row falls outside the fixed-height viewBox and is invisible. The visual-regression matrix has pinned these corrupted renders as baselines, so the FORM-01 gate now actively protects the defect. Additionally, compact() corrupts fractional values (groupThousands receives float abs, e.g. 12.27 → '12,.27'), live-reachable via the LivePreview arc-meter, and the gallery renders fallback twins (twin-fallback.ts) rather than the unit-tested tableTwin, with heatGridTwin explicitly lossy (peak-per-row summary) and horizonStripTwin omitting event end times — violating D-08 for those two forms."
    artifacts:
      - path: "packages/forms/src/tree/node.ts"
        issue: "TextNode has no anchor field — SVG text always uses start anchor, so right-edge values are clipped"
      - path: "packages/forms/src/forms/bullet.ts"
        issue: "line 91: value text at x:BOX.width-16 with no anchor; '420' renders as '42' in baselines"
      - path: "packages/forms/src/forms/status-list.ts"
        issue: "lines 44-63: action chips at BOX_WIDTH-PAD; 'Renew'→'Re', 'Pay'→'Pa' in baselines"
      - path: "packages/forms/src/forms/flow.ts"
        issue: "line 18: fixed BOX.height 96; fifth legend at y=104 falls outside viewBox — 'Other 160' invisible"
      - path: "packages/forms/src/format/compact.ts"
        issue: "lines 32-40: groupThousands(abs) where abs is Math.abs(n) — a float like 12.27 produces '12,.27'"
      - path: "apps/web/src/gallery/twin-fallback.ts"
        issue: "lines 171-193: heatGridTwin is 'lossless-but-summarised' (peak-per-row only, not all cells); lines 141-155: horizonStripTwin omits endsAt — event duration is encoded in SVG but absent from the rendered twin (D-08 violation)"
      - path: "apps/web/src/gallery/builders.ts"
        issue: "TWIN_PROJECTORS (line 135) is fully wired to the real tableTwin but is never consumed — FormCard and LivePreview import twin-fallback.ts projectors directly (dead code; the wrong twin is being rendered)"
      - path: "packages/forms/src/twin/table-twin.ts"
        issue: "line 115: hardcodes formatConfidence(0.99) for every forecast — gallery fixture uses confidence 0.6, the a11y twin incorrectly reports 99% (the twin is the a11y path of record)"
      - path: "packages/forms/src/forms/tokens.ts"
        issue: "line 106: seqTrackFor: Math.max(0, fillIndex-2) — when fillIndex is 0 or 1, track === fill (same --wh-seq-blue-100 token); the named invariant 'track is a LIGHTER step' breaks at low fractions"
    missing:
      - "Add readonly anchor?: 'start' | 'middle' | 'end' to TextNode in node.ts; honor it in FormRenderer (textAnchor prop on <text>); set anchor:'end' on bullet value, status-list action chips, and any other right-edge text"
      - "In flow.ts: derive FormTree height from segment count instead of fixed 96 (height = BAR.y + BAR.height + 16 + segments.length * 10 + chipRoom)"
      - "Regenerate the 229 gallery baselines inside the pinned playwright:v1.66.0-noble container after text-anchor fix"
      - "Fix groupThousands in compact.ts to split integer and fraction parts before inserting comma separators (review WR-01 fix pattern)"
      - "Fix TWIN_PROJECTORS dead code: point FormCard.resolveTwin to TWIN_PROJECTORS instead of twin-fallback.ts projectors; or make heatGridTwin list all cells (not just peaks) and add endsAt/duration columns to horizonStripTwin"
      - "Fix tableTwin hardcoded 0.99 confidence: either add confidence:number to DisplayState (set in computeDisplayState) or drop the row"
      - "Fix arc-meter track/fill collision: floor fill at index 1 for arc-meter, or guarantee separation in seqTrackFor; add arc-meter.test.ts case with value:5 asserting track !== fill"
---

# Phase 3: The Nine Forms — Verification Report

**Phase Goal:** Every quantitative claim the product makes renders through a closed visual grammar that cannot be bypassed, cannot show a pie chart, cannot hide staleness, and always has a table twin
**Verified:** 2026-12-16T09:15:00Z
**Status:** gaps_found
**Re-verification:** No — initial verification

## Goal Achievement

### Observable Truths (Roadmap Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | All nine forms render per mark specs at every size tier in all four themes; visual-regression matrix green | FAILED | Three forms have confirmed text-clipping defects pinned into baselines: bullet value "420" renders as "42" (no text-anchor on right-edge placement); status-list actions "Renew"/"Pay" clipped to "Re"/"Pa"; flow fifth legend row invisible at y=104 outside fixed-96 viewBox. Additionally, compact() corrupts floats (live-reachable via LivePreview) and two fallback twins are lossy (heatGrid peak-only; horizonStrip missing endsAt). |
| SC-2 | Pie/donut/dual-axis absent from union; comparator-less quantitative widget fails linter | VERIFIED | FORM_IDS tuple has exactly 10 members (9 forms + hero); pie/donut/dual-axis absent (grep returns 0); comparator is required on QuantitativeInput (line 41 types.ts: `readonly comparator: ComparatorSpec`); GritQL backstop registers diagnostics for `comparator: undefined` and `as any` patterns scoped to packages/forms/**; biome.json wires it correctly |
| SC-3 | Shrinking a form steps it down its degradation ladder terminating at stat tile (status-list at count-and-severity-dot) | VERIFIED | ladder.ts defines LADDERS for all 10 forms; status-list: ['status-list', 'count-and-severity-dot'] (not stat-tile); every other form terminates at stat-tile; ladder() is a pure deterministic function; 426 vitest tests green per execution context |
| SC-4 | Data older than 2x cadence renders with age chip + reduced opacity; forecast marks visually distinct | VERIFIED | computeDisplayState: `const isStale = ageMs > 2 * cadenceMs` (strict greater than); display-state.ts has no Date.now; applyDisplayState wraps root at opacity 0.6 when stale/error; forecast adds dashed data line + "forecast" label text node; named tests for arc-track-not-gray, forecast-distinct, stale-opacity+chip |
| SC-5 | Every form has keyboard-reachable table twin; four-theme switching works; axe zero serious/critical on gallery | VERIFIED | FormCard uses native `<button>` ("Show table"/"Show chart", aria-pressed); gallery-a11y.spec.ts proves keyboard focus → Enter → table visible → Space → chart returns; axe scans all four themes with full WCAG 2.2 tag set, zero serious/critical; ThemeProvider: ?theme= > localStorage > prefers-color-scheme; THEME_IDS validated; 229 container-generated baselines |

**Score:** 4/5 roadmap success criteria verified

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/forms/src/tree/form-ids.ts` | Closed FormId union (9+hero) | VERIFIED | 10-member tuple; pie/donut/dual-axis absent |
| `packages/forms/src/forms/types.ts` | ComparatorSpec + required comparator | VERIFIED | `readonly comparator: ComparatorSpec` (no ?) |
| `packages/forms/src/degrade/ladder.ts` | Pure ladder function | VERIFIED | LADDERS defined per form; status-list terminal is count-and-severity-dot |
| `packages/forms/src/staleness/display-state.ts` | Injected nowMs, >2x boundary | VERIFIED | `ageMs > 2 * cadenceMs`; no Date.now |
| `tools/grit/comparator-required.grit` | GritQL backstop | VERIFIED | register_diagnostic for undefined/as any/as unknown as |
| `packages/forms/src/forms/*.ts` (10 builders) | All 10 form builders | VERIFIED (with defects) | All 10 builders exist and are non-stub; text-anchor defect in bullet/status-list/flow |
| `packages/forms/src/twin/table-twin.ts` | Lossless table twin | PARTIAL | tableTwin exists and is unit-tested lossless; hardcodes 0.99 confidence; TWIN_PROJECTORS dead (FormCard uses twin-fallback.ts, not tableTwin) |
| `apps/web/src/gallery/Gallery.tsx` | Gallery specimen sheet | VERIFIED | One `<main data-testid="gallery">`, one h1, aria-labelledby sections per form |
| `apps/web/src/gallery/FormRenderer.tsx` | Safe React→SVG walker | VERIFIED | No dangerouslySetInnerHTML; token names resolved via colorVar(token) → `var(${token})`; role=img aria-label |
| `apps/web/src/gallery/FormCard.tsx` | Keyboard flip-to-twin | VERIFIED | Native `<button>` with aria-pressed; Enter/Space operate it; "f" shortcut |
| `apps/web/src/gallery/fixtures.ts` | Deterministic fixtures | VERIFIED | 9 SignalValue kinds (grep count 23); 5 data states (count 20); no Date.now |
| `apps/web/src/theme/ThemeProvider.tsx` | Theme precedence | VERIFIED | ?theme= > localStorage > prefers-color-scheme; THEME_IDS validated; data-wh-theme set |
| `apps/web/e2e/gallery-visual.spec.ts` | Visual-regression matrix | VERIFIED (with defects) | 229 baselines present; matrix policy doc present with named rationales; baselines pin CR-01 defects |
| `apps/web/e2e/gallery-a11y.spec.ts` | axe + keyboard reachability | VERIFIED | WCAG 2.2 full tag set; zero serious/critical; keyboard flip proof for stat-tile and horizon-strip |
| `apps/web/src/gallery/cvd-filter.ts` | CVD feColorMatrix | VERIFIED | Recovered from culori basis-vector sampling; color-interpolation-filters=sRGB noted |
| `docs/forms-matrix-policy.md` | Named rationale per pruning | VERIFIED | Fully-crossed core grid + named rationales + 229 expected count tripwire |
| `scripts/scan-raw-colors.mjs` | Alpha demo exclusion | VERIFIED | SCAN_EXCLUDED_PREFIXES = ['apps/web/public/alpha/']; dated rationale comment |
| `docs/alpha-demo-design.md` | Scope ruling recorded | VERIFIED | "separate surface" language present; exclusion rationale recorded |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| biome.json plugins[] | tools/grit/comparator-required.grit | plugin path + includes packages/forms/** | WIRED | Line 50 biome.json: `"includes": ["packages/forms/**"]` |
| packages/forms/src/index.ts | form-ids.ts | named re-export of FormId + FORM_IDS | WIRED | Confirmed |
| apps/web/src/App.tsx readView() | Gallery.tsx | ?view=gallery dispatch | WIRED | Lines 26, 30, 39: `if (view === 'gallery') return 'gallery'` |
| apps/web/src/gallery/FormRenderer.tsx | packages/forms FormTree | walks FormNode tree; token→var(--wh-*) | WIRED | colorVar(token) = `var(${token})`; all node kinds handled |
| apps/web/src/gallery/builders.ts FORM_BUILDERS | @widgethub/forms builders | all 10 builders adapted 4-arg→3-arg | WIRED | Commit 2fac36e wired all 10 entries |
| apps/web/src/gallery/FormCard.tsx resolveTwin | twin-fallback.ts (NOT TWIN_PROJECTORS) | FormCard imports twin-fallback directly | PARTIAL | twin-fallback.ts is used (not dead); TWIN_PROJECTORS is dead code; but twin-fallback's heatGridTwin is lossy and horizonStripTwin omits endsAt |
| apps/web/e2e/gallery-visual.spec.ts | Gallery.tsx | navigates ?view=gallery&theme=<id> | WIRED | Confirmed from spec line 22 |
| apps/web/e2e/gallery-a11y.spec.ts | FormCard flip toggle | keyboard Tab → Enter → table visible | WIRED | Confirmed from spec lines 93-114 |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|--------------|--------|-------------------|--------|
| LivePreview.tsx | hours (ArcMeterInput.value) | daylightHours(live.latest.value) | Yes — real store data | FLOWING (but compact(hours) can corrupt fractional values — WR-01) |
| FormCard.tsx (twin) | twin (GalleryTwinModel) | twin-fallback.ts projectors | Yes — real fixture data, but lossy for heat-grid/horizon-strip | HOLLOW for heatGrid/horizonStrip (D-08 violation) |
| table-twin.ts confidence row | "99% (forecast)" | Hardcoded literal 0.99 | No — fabricated | DISCONNECTED (WR-02) |

### Behavioral Spot-Checks

Step 7b: SKIPPED — requires running the Vite dev server and Playwright; can only be done in the pinned container. The gate status is confirmed from the SUMMARYs (426/426 vitest green, tsc clean, vite build green, validate:palette exit 0, 229 baselines green) with the caveat that CR-01 defects are confirmed from committed baseline PNGs.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|------------|-------------|--------|----------|
| FORM-01 | 03-02, 03-03, 03-04 | All nine forms render per mark specs at every size tier | BLOCKED | Ten builders exist and are substantive; but bullet/status-list/flow have text-clipping defects confirmed in baselines; compact() corrupts fractions on live path |
| FORM-02 | 03-01 | Every quantitative widget declares a comparator; linter rejects omissions | SATISFIED | Required field on QuantitativeInput; GritQL backstop in biome.json; meta-test proves plugin fires |
| FORM-03 | 03-01 | Pie/donut/dual-axis absent from form union | SATISFIED | FORM_IDS has 10 members; banned forms structurally absent |
| FORM-04 | 03-01, 03-04 | Every form degrades down its declared ladder | SATISFIED | LADDERS defined per form; ladder() is pure and total; status-list terminal is count-and-severity-dot |
| FORM-05 | 03-01, 03-02, 03-04 | Stale data never rendered as current; forecasts visually distinct | SATISFIED | computeDisplayState: strict >2x boundary, injected nowMs; applyDisplayState: 0.6 opacity + age chip; forecast: dashed line + label |
| FORM-06 | 03-02, 03-03, 03-04 | Every form has keyboard-reachable table-view twin | PARTIAL | FormCard flip toggle keyboard-operable (axe green); tableTwin exists and is unit-tested lossless; but gallery renders twin-fallback.ts (not tableTwin); heatGridTwin lossy; horizonStripTwin omits endsAt |
| FORM-07 | 03-03, 03-04 | User can switch between two light + two dark themes | SATISFIED | ThemeProvider: ?theme= > localStorage > prefers-color-scheme; all four themes; axe green on all four |
| A11Y-01 | 03-04 | WCAG 2.2 AA: axe zero serious/critical in CI; keyboard operability | SATISFIED | gallery-a11y.spec.ts: WCAG 2.2 full tag set; zero serious/critical; flip toggle keyboard proof |

### Anti-Patterns Found

| File | Location | Pattern | Severity | Impact |
|------|----------|---------|----------|--------|
| packages/forms/src/forms/bullet.ts | line 91 | `x: BOX.width - 16` with no text-anchor on TextNode — SVG default start anchor clips right-edge text | BLOCKER | "420" renders as "42" in visual baseline — a displayed-data corruption |
| packages/forms/src/forms/status-list.ts | lines 44-63 | Action text at BOX_WIDTH-PAD with no anchor — clipped to 2 chars | BLOCKER | "Renew"→"Re", "Pay"→"Pa" in baselines |
| packages/forms/src/forms/flow.ts | line 18, 65-75 | Fixed BOX.height=96; legend at y=64+i*10; fifth row at y=104 outside viewBox | BLOCKER | "Other 160" invisible; with 7+Other cap, four of eight labels would be lost |
| packages/forms/src/format/compact.ts | lines 32-40 | groupThousands(abs) where abs is Math.abs(n) — does not split integer/fraction | WARNING | compact(12.27)→"12,.27"; live-reachable via LivePreview daylightHours |
| packages/forms/src/twin/table-twin.ts | line 115 | `formatConfidence(0.99)` hardcoded for every forecast | WARNING | Fabricated 99% regardless of real confidence (gallery fixture uses 0.6) |
| apps/web/src/gallery/twin-fallback.ts | lines 171-193 | heatGridTwin: "lossless-but-summarised" — peak-per-row only | WARNING | D-08: "no value reachable only through a chart" violated for heat-grid cells |
| apps/web/src/gallery/twin-fallback.ts | lines 141-155 | horizonStripTwin: omits endsAt column entirely | WARNING | D-08: event duration encoded in SVG block width is unreachable as text |
| apps/web/src/gallery/builders.ts | lines 135-149 | TWIN_PROJECTORS fully wired to real tableTwin but never imported anywhere | WARNING | Dead code — the unit-tested lossless twin is not the rendered twin |
| packages/forms/src/forms/tokens.ts | line 106 | seqTrackFor: Math.max(0, fillIndex-2) produces track===fill when fillIndex≤1 | WARNING | Arc-meter named invariant ("track is a LIGHTER step") breaks at fraction<~0.17 |

### Gaps Summary

**Root cause cluster 1 — text-anchor omission (CR-01):**
`TextNode` in the form tree schema has no `anchor` field. The FormRenderer always emits SVG `<text>` without `textAnchor`, so SVG's default `start` anchor draws every text string rightward from its x position. Forms that intentionally position text at the right edge of their viewBox (bullet's value at x:BOX.width-16, status-list's action chips at x:BOX_WIDTH-PAD) have their text clipped. Flow's issue is related but different — a fixed-height box that is too short to contain the full legend stack. These three defects are confirmed against the committed visual baselines. Because the baselines captured the clipped state, the visual-regression gate now actively protects these defects: fixing them will fail CI until baselines are regenerated.

**Root cause cluster 2 — twin rendering path disconnection (WR-03):**
The orchestrator's commit 2fac36e wired `TWIN_PROJECTORS` in `builders.ts` to the real `tableTwin`, but `FormCard.resolveTwin` and `LivePreview` were left importing `twin-fallback.ts` projectors directly — `TWIN_PROJECTORS` is never consumed. The result is that the unit-tested lossless twin (table-twin.test.ts, 24 SignalValue-kind assertions) is not the twin users actually see. The fallback twins have already diverged: `heatGridTwin` is explicitly "lossless-but-summarised" (peak-per-row, not all cells), and `horizonStripTwin` omits `endsAt` entirely, violating D-08 for those two forms.

**Root cause cluster 3 — compact fractional corruption (WR-01):**
`groupThousands` calls `String(intValue)` where `intValue` is `Math.abs(n)` — a float. For `n=12.27`, `String(12.27)` is `"12.27"`, and the loop treats the decimal point as a digit position, producing `"12,.27"`. This is live-reachable today: `LivePreview.daylightHours()` returns `Math.round(x*100)/100` (a two-decimal float), which feeds `compact()` for the arc-meter label and ariaLabel. The deterministic fixture matrix never catches it because every fixture value is an integer.

**Additional correctness issues (WR-02, WR-04):** tableTwin fabricates 99% confidence for every forecast; arc-meter track and fill become identical at fraction < ~0.17 (the named invariant breaks exactly at extreme low values where it matters most). Both are correctness defects but do not block the core phase goal as severely as the text-clipping cluster.

---

_Verified: 2026-12-16T09:15:00Z_
_Verifier: Claude (gsd-verifier)_
