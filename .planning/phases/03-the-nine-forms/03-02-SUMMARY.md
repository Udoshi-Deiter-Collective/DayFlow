---
phase: 03-the-nine-forms
plan: 02
subsystem: forms
tags: [typescript, form-builders, svg-primitives, form-tree, display-state, table-twin, pure-functions, mark-specs, lumen, accessibility]

# Dependency graph
requires:
  - phase: 03-the-nine-forms
    plan: 01
    provides: "FormNode/FormTree schema, closed FormId union, ComparatorSpec + per-form *Input types, SizeTier, DisplayState, ladder, compact, formatAge, --wh-* token manifest"
  - phase: 02-signals-store
    provides: "@widgethub/core SignalValue/Unit types; apps inspector format.ts (formatValue/formatConfidence source to port)"
  - phase: 01-foundation
    provides: "@widgethub/tokens ThemeId; palette validator build gate; biome strict config"
provides:
  - "Ten pure form builders (input, tier, theme, display) => FormTree — the nine Lumen forms + the hero figure (FORM-01)"
  - "applyDisplayState — the single UNIFORM FORM-05 treatment (stale 60% + age chip; forecast/provisional/error labels)"
  - "tableTwin(input, display) => TwinModel — the lossless text model every form flips to (FORM-06 / D-08)"
  - "Ported formatValue/formatConfidence in-package (every SignalValue kind as text; no apps/ boundary crossing)"
  - "tokens.ts token vocabulary + seqStep/seqTrackFor (arc track = lighter SAME-ramp step, never gray)"
  - "tree-walk.ts pure tree utilities (nodesOfKind/allText/rootOpacity/allColorTokens) for Plan-03 renderer + tests"
affects: [03-03-gallery-renderer, 05-salience-placement, 08-widget-sdk-manifest]

# Tech tracking
tech-stack:
  added: []  # zero runtime deps added; builds only on @widgethub/core + @widgethub/tokens (type-only) + @widgethub/forms Plan-01 contracts
  patterns:
    - "Pure builder signature (input, tier, theme, display) => FormTree shared across all ten renderables (FormBuilder<Input>)"
    - "Uniform display-state treatment factored into applyDisplayState(root, display, layout) — stale/forecast/error/provisional applied once, never per-form"
    - "Token-name-only colors (bare --wh-* strings, never var() wrapped) so neither the raw-color scan nor the token-reference scan fires"
    - "Stable entity→slot categorical assignment: flow reads class.slot (identity), never a positional index — removing a series cannot repaint survivors"
    - "Arc unfilled track = a LIGHTER step of the SAME sequential ramp via seqTrackFor (never a gray/chrome/ink token) — the product's named invariant"
    - "Twin is pure serializable data (no view-framework/DOM); formatValue is the losslessness backbone across all nine SignalValue kinds"

key-files:
  created:
    - packages/forms/src/format/value.ts
    - packages/forms/src/forms/tokens.ts
    - packages/forms/src/forms/builder.ts
    - packages/forms/src/forms/display.ts
    - packages/forms/src/forms/tree-walk.ts
    - packages/forms/src/forms/stat-tile.ts
    - packages/forms/src/forms/hero.ts
    - packages/forms/src/forms/bullet.ts
    - packages/forms/src/forms/sparkline.ts
    - packages/forms/src/forms/arc-meter.ts
    - packages/forms/src/forms/baseline-band.ts
    - packages/forms/src/forms/horizon-strip.ts
    - packages/forms/src/forms/flow.ts
    - packages/forms/src/forms/heat-grid.ts
    - packages/forms/src/forms/status-list.ts
    - packages/forms/src/twin/table-twin.ts
    - packages/forms/src/forms/stat-tile.test.ts
    - packages/forms/src/forms/arc-meter.test.ts
    - packages/forms/src/forms/baseline-band.test.ts
    - packages/forms/src/forms/forms.test.ts
    - packages/forms/src/twin/table-twin.test.ts
  modified:
    - packages/forms/src/tree/node.ts   # added GroupNode.opacity + TextNode.fontSize
    - packages/forms/src/index.ts       # export the ten builders, applyDisplayState, tableTwin/TwinModel, formatValue/formatConfidence, tree-walk helpers

key-decisions:
  - "Added GroupNode.opacity to the tree schema so applyDisplayState can dim a whole form root to 60% (FORM-05 stale/error); groups previously carried only transform"
  - "Added TextNode.fontSize to the tree schema so the hero figure's two-size 48/64 scale is first-class serializable/testable data, not a transform-string hack"
  - "Arc track step = fill step minus 2 (floored at the lightest ramp step) via seqTrackFor — guarantees a strictly lighter SAME-ramp token, never gray"
  - "Flow stacking + Other-bucket order driven by class.slot (stable entity identity), so a survivor keeps its color when a sibling is removed (§Color Categorical rule)"
  - "tableTwin dispatches on an AnyFormInput discriminant ({ form: FormId } & *Input); quantitative forms share a quantTwin helper, non-quantitative (status/horizon) emit their own columns"
  - "flow twin share % is of the class total (sum of amounts), not the comparator target — the twin reports what the mark encodes"

patterns-established:
  - "Mark-spec geometry pinned in MARK/HERO_SCALE/STAT_TILE_BOX constants (builder.ts) so the pixel rules live in one place"
  - "Separation = a 2px surface-colored gap/ring (RectNode width shrink / an under-disc CircleNode), NEVER a stroke around a mark"
  - "Comment hygiene for the palette gate: no literal var(--wh-...) and no <angle-bracket> placeholders in builder/twin source (both trip substring scans)"

requirements-completed: [FORM-01, FORM-05, FORM-06]

# Metrics
duration: 16min
completed: 2026-12-16
---

# Phase 3 Plan 02: The Nine Forms — Builders + Table Twin Summary

**Built the ten renderables — the nine Lumen forms plus the hero figure — as pure `(input, tier, theme, display) => FormTree` builders emitting serializable token-colored SVG-primitive trees per their exact DESIGN_SYSTEM mark specs, with the confidence/staleness treatment factored into one uniform `applyDisplayState` helper, and the lossless `tableTwin` text model every form flips to (FORM-06/D-08) proven losslessly across all nine SignalValue kinds.**

## Performance

- **Duration:** ~16 min
- **Tasks:** 3 of 3
- **Files:** 23 (21 created, 2 modified), +2,296 lines
- **Tests:** 79 forms tests green (44 new in this plan atop Plan 01's 35); 415 across the whole repo

## Accomplishments

- **FORM-01 — ten builders per mark spec.** stat-tile (2×1 terminal), hero (≥48 px figure, comparator mandatory), bullet (bar ≤24 px + target tick + bands), sparkline/sparkband (2 px line + surface-ring end marker + 10% IQR wash), arc-meter (180–270° arc), baseline-band (line vs shaded envelope — the product signature), horizon-strip (now-marker + proportional event blocks), flow (stacked allocation, 7 + Other), heat-grid (day×hour, one sequential hue), status-list (≤5 rows, dot+icon+label). Every color is a bare `--wh-*` token name; every tree is pure data that JSON round-trips.
- **The arc-meter named invariant.** The unfilled track is a LIGHTER step of the SAME sequential blue ramp (`seqTrackFor`), proven by a named test to be a `--wh-seq-blue-N00` token and explicitly NOT any gray/chrome/ink/muted token, and strictly lighter than the fill.
- **FORM-05 — uniform display state.** `applyDisplayState` wraps every form root: stale → 60% opacity + an "as of …" age chip; forecast → a dashed/textured data mark + a "forecast" label; error → dimmed + "last updated …" chip with the last-known value kept; provisional → dotted envelope + "provisional" label. A stale fixture that rendered without the chip/dimming fails a test (the highest-severity defect class).
- **Forecast is visually distinct from a measurement** — a named test asserts a forecast dashes the data line AND adds a "forecast" label, while a measurement does neither.
- **Categorical stability** — flow assigns color from the entity's own `slot`; a named test removes a middle series and proves the survivors keep their exact token.
- **FORM-06 / D-08 — lossless table twin.** `tableTwin(input, display) => TwinModel` renders every encoded value as text (series with units/periods, the comparator in words per kind, signed deltas, and the display state in words). A round-trip test proves the `formatValue()` string for all nine SignalValue kinds appears in the twin — nothing is chart-only.
- **No ambient clock / no entropy** in any builder (verified by grep + determinism tests); `nowMs` arrives on the horizon-strip input. Package stays replay-deterministic.

## Exported Surface (Plan 03 renders against this — no exploration needed)

From `@widgethub/forms` (`packages/forms/src/index.ts`):

```typescript
// The shared builder signature + mark-spec geometry
export type FormBuilder<Input> =
  (input: Input, tier: SizeTier, theme: ThemeId, display: DisplayState) => FormTree;
export const MARK: { barMaxThickness:24; dataEndRadius:4; lineWidth:2; markerRadius:4;
  separation:2; cellMin:10; washOpacity:0.1 };
export const HERO_SCALE: { base:48; large:64 };
export const STAT_TILE_BOX: { width:148; height:72 };

// The ten builders (all FormBuilder<their *Input>)
export const statTile, hero, bullet, sparkline, arcMeter,
  baselineBand, horizonStrip, flow, heatGrid, statusList;

// The uniform display-state treatment (FORM-05)
export const applyDisplayState:
  (root: FormNode, display: DisplayState,
   layout: { chipX:number; chipBaseY:number; chipStep?:number }) => GroupNode;
export const isDimmed: (display: DisplayState) => boolean;   // stale || error
export const STALE_OPACITY = 0.6;

// The lossless table twin (FORM-06 / D-08)
export interface TwinModel {
  caption: string; columns: readonly string[];
  rows: readonly (readonly string[])[]; stateNote: string | null;
}
export type AnyFormInput = { form: FormId } & <that form's *Input>;   // discriminated on `form`
export const tableTwin:          (input: AnyFormInput, display: DisplayState) => TwinModel;
export const comparatorInWords:  (c: ComparatorSpec, unit?: string|null) => string;
export const stateInWords:       (display: DisplayState) => string | null;
export const signalSeriesTwin:   (caption, series:{label,value:SignalValue,unit?}[], display) => TwinModel;

// Ported formatters (every SignalValue kind as text)
export const formatValue:      (value: SignalValue, unit?: string|null) => string;
export const formatConfidence: (confidence: number) => string;

// Pure tree utilities (renderer + tests)
export const walk, nodesOfKind, allText, textBlob, rootOpacity, allColorTokens;
```

### Tree-schema additions (packages/forms/src/tree/node.ts)

- `GroupNode.opacity?: number` — the FORM-05 stale/error treatment dims the whole form root to `STALE_OPACITY` (0.6).
- `TextNode.fontSize?: number` — used ONLY by the hero figure to carry its explicit ≥48 px scale (48 or 64) as serializable data (no transform-string hack).

### applyDisplayState contract (the uniform FORM-05 treatment)

Returns a `GroupNode` wrapping the form root. Appends chip/label text nodes in a bottom-left stack at `layout.chipX` / `layout.chipBaseY` (stepping up by `chipStep`, default 12). When `isDimmed` (stale OR error) the wrapping group carries `opacity: 0.6`. Chips are `variant:'chip'` text with `--wh-ink-muted` fill. Order: stale-age chip → error "last updated" chip → "forecast" → "provisional". The builder is responsible for the data-mark treatment (dashing the line for forecast, dotting the envelope for provisional); the helper owns the dimming + the words.

### Quantitative vs event-based forms (comparator-bearing)

| Form | Input base | Comparator | Twin columns |
|------|-----------|-----------|--------------|
| stat-tile, hero, bullet, arc-meter, sparkline, baseline-band, flow, heat-grid | `QuantitativeInput` | REQUIRED | Field / Value |
| status-list | own (`StatusListInput`) | none (state rides on dot+icon+label) | Status / Item / Value |
| horizon-strip | own (`HorizonStripInput`, carries `nowMs`) | none (event schedule) | Event / Starts / Ends |

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `GroupNode` had no opacity field for the FORM-05 whole-form dim**
- **Found during:** Task 1 (building `applyDisplayState`)
- **Issue:** The stale/error treatment dims the entire form root to 60%, but `GroupNode` carried only `kind`/`children`/`transform` — nowhere to express group opacity, so the highest-severity FORM-05 treatment could not be rendered as data.
- **Fix:** Added `readonly opacity?: number` to `GroupNode` (used by `applyDisplayState`; a test reads it via `rootOpacity`).
- **Files modified:** `packages/forms/src/tree/node.ts`
- **Commit:** `3f462b6`

**2. [Rule 1 - Bug] Hero figure size was smuggled through a group `transform` string**
- **Found during:** Task 1 (hero test — the transform disappeared once `applyDisplayState` wrapped the root in a new group, so the figure-size was unreadable).
- **Issue:** Encoding `font-size:48` in a `transform` string is brittle and not first-class data; it broke the ≥48 px assertion after the display wrapper was applied.
- **Fix:** Added `readonly fontSize?: number` to `TextNode`; the hero's `value` text node carries its explicit 48/64 size. The test reads the value node's `fontSize`.
- **Files modified:** `packages/forms/src/tree/node.ts`, `packages/forms/src/forms/hero.ts`
- **Commit:** `3f462b6`

### Comment-hygiene adjustments (palette/AC gate, not functional)

The token-reference scan flags the literal `var(--wh-*)` substring and the acceptance greps are substring-based, so three doc comments were reworded (not code changes): removed a literal `var(--wh-*)` from `tokens.ts` (tripped the palette gate — the exact Wave-1 pitfall), reworded `Date.now`/`Math.random`/`apps/web`/`React`/`<angle-bracket>` mentions in `builder.ts`/`value.ts`/`table-twin.ts` so the determinism, no-apps-import, and twin-pure-data acceptance greps read clean. No behavior changed.

Minor biome formatter/import-order auto-fixes were applied inline per task (`biome check --write`) and are not tracked as functional deviations.

## Deferred Issues

None introduced by this plan. The Plan-01 deferred items (pre-existing alpha-WIP lint noise outside this plan's files) are unchanged — this plan added zero new lint errors to `packages/forms/**` (biome clean, exit 0).

## Known Stubs

None. All ten builders and the twin are fully implemented against real inputs with unit coverage; no empty-array-to-UI stubs, no placeholder text, no TODO/FIXME. The `theme` builder argument is intentionally not yet consumed by the geometry (token names are theme-resolved by the renderer in Plan 03 via CSS custom properties) — this is by design, not a stub: the builders emit theme-agnostic token NAMES and the renderer resolves them per the active theme.

## Verification Results

- `pnpm exec vitest run --project forms`: **79 passed** (10 files) — ten builders, mark-spec invariants (arc-track-not-gray, forecast-distinct, stale-opacity+chip, hero≥48, flow-caps-7+Other, repaint-survivors, status-never-hue-alone, heat-grid-sequential), twin losslessness across all 9 SignalValue kinds, comparator-in-words ×4, staleness-in-words ×5.
- `pnpm test` (whole repo): **415 passed** (46 files) — no regressions.
- `pnpm typecheck` (`tsc -b`): green.
- `pnpm validate:palette`: **exit 0** — 4 themes PASS, 0 raw-color hits, 0 bad token references (the integration pitfall gate is clean).
- `pnpm exec biome check packages/forms/src/`: clean (34 files, no fixes).
- Grep gates: no `Date.now`/`Math.random`, no raw hex, no `apps/web` import anywhere in `packages/forms/src/`.

## Self-Check: PASSED

All 16 created source files + the SUMMARY verified present on disk; all 3 task commits (`3f462b6`, `f1d0bec`, `5fff5b1`) verified in git history.
