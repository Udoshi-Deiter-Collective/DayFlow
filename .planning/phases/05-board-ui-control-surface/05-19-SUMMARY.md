---
phase: 05-board-ui-control-surface
plan: 19
subsystem: web-workspace
tags: [board-01, board-02, d-30, d-11, grid, forms, pitfall-9, stage-toggle, card-data, e2e]

requires:
  - phase: 05-board-ui-control-surface
    plan: 09
    provides: bindCardForms, bindHeroForm, WatchCardData, bindingFor, isSampleWatch, isHubSignalId
  - phase: 05-board-ui-control-surface
    plan: 12
    provides: LiveBoardEnginePort, RankedBoardSnapshot.byBreakpoint/order/version
  - phase: 05-board-ui-control-surface
    plan: 15
    provides: orbit data-widget-id/data-hero, fullscreen rows data-watch-id, splitOrbitEntries
  - phase: 05-board-ui-control-surface
    plan: 16
    provides: typed dispatcher, stage handler file, check:actions gate
  - phase: 05-board-ui-control-surface
    plan: 18
    provides: coreTuning.attention.horizonLens (the lens the card data reads)
provides:
  - pickBreakpoint, gridItemsFor, GridItem, GridCols, GRID_COLS (board/gridLayout.ts)
  - loadCardData, CardReads, CardDataOptions, SAMPLE_NOTE, createCardDataCache, CARD_CACHE_CAP (board/cardDataLoader.ts)
  - CardDataProvider, useCardData, useCardDataState, CardDataRequest, CardDataStatus (board/useCardData.ts)
  - BoardGrid (lazy chunk), BoardTile, board.css (.df-grid, .df-tile--{tier}, .df-grid-canvas, .df-stage-toggle)
  - StageView, STAGE_VIEW_KEY ('df_stage_view_v1'), DEFAULT_STAGE_VIEW, parseStageView, loadStageView, saveStageView, useStageView (state/viewPrefs.ts)
  - Registry ids stage:toggle-view, stage:show-orbit, stage:show-grid + handlers
  - LiveBoardEnginePort.cardReads() and CardDataReads (read-only leader store queries)
  - apps/web/e2e/workspace-grid.a11y.spec.ts (9 tests)
affects: [05-20 calm shelf strip + action cluster on BoardTile, 05-21 spread (useCardData/loadCardData, Enter on tile), 05-22 Why badges on BoardTile, 05-25 privacy masking of tiles, 05-27 no-dangerouslySetInnerHTML grep]

tech-stack:
  added: []
  patterns:
    - "Grid = pure projection: gridItemsFor walks snapshot.order, explicit CSS lines from the engine placement for the container-width breakpoint; DOM order never follows raster position"
    - "Card reads come from the engine port (leader store only) through a context provider at the engine mount site; followers/stub publish null"
    - "Form rendering in the workspace: AnyFormInput -> FORM_BUILDERS tree + TWIN_PROJECTORS twin; SVG plus a visually hidden lossless table"
    - "The grid and the form builders load in their own lazy chunk (chunk-BoardGrid); the toggle and board.css are eager"

key-files:
  created:
    - apps/web/src/workspace/board/gridLayout.ts
    - apps/web/src/workspace/board/gridLayout.test.ts
    - apps/web/src/workspace/board/cardDataLoader.ts
    - apps/web/src/workspace/board/cardDataLoader.test.ts
    - apps/web/src/workspace/board/useCardData.ts
    - apps/web/src/workspace/board/BoardGrid.tsx
    - apps/web/src/workspace/board/BoardTile.tsx
    - apps/web/src/workspace/board/board.css
    - apps/web/src/workspace/state/viewPrefs.ts
    - apps/web/src/workspace/state/viewPrefs.test.ts
    - apps/web/e2e/workspace-grid.a11y.spec.ts
  modified:
    - packages/ui/src/actions/groups/stage.ts
    - apps/web/src/workspace/actions/handlers/stage.ts
    - apps/web/src/workspace/orbit/OrbitCard.tsx
    - apps/web/src/workspace/orbit/OrbitFullscreenView.tsx
    - apps/web/src/workspace/state/boardEnginePort.ts (outside files_modified)
    - apps/web/src/workspace/engine/liveEngine.ts (outside files_modified)
    - apps/web/src/workspace/engine/liveEngine.test.ts (outside files_modified)
    - apps/web/src/workspace/WorkspaceApp.tsx (outside files_modified)
    - scripts/check-orphaned-actions.mjs (outside files_modified)

key-decisions:
  - "The live port did not expose the store, so the CardDataProvider alone would have had nothing to provide. Added one read-only method, LiveBoardEnginePort.cardReads(): the leader's DbClient narrowed to topicVolume/publisherMix/queryObserved, null while booting, in a follower tab, or after a failure. The provider sits at the engine mount site (WorkspaceApp EngineBoardProvider), not in OrbitCard, because that is the only place that holds the port"
  - "gridItemsFor keeps strict salience order (it never moves an item). Items missing a placement on a live layout get 'auto / span 1' (compact 1x1); the projection already appends new candidates at the end of order, so 'appended' holds without reordering. With no engine layout at all (stub), tiles take their tier footprint so the hero still reads as the hero"
  - "Stage view is stored per device (unscoped key df_stage_view_v1), like keyboard prefs: it is a way of looking, not account data"
  - "Card data 'now' is the snapshot's computedAt and the cache key is (watchId, snapshot version, lens). Each Watch keeps its last data while a newer version loads, so tiles do not flash back to the placeholder on every tick"
  - "Weather & day daylight: the window containing now; otherwise the nearer edge (last sunset in the evening = 0 h left, next sunrise before dawn = the coming day)"
  - "Desk historyDays = prior 24 h blocks (1..lens historyDays) that carry any story, so the binding's provisional rule (< 7 days) matches what the store holds"
  - "Hub signals (hub-*) are never labelled Sample: their tile renders the lead headline as a status row instead of going through the loader"
  - "The view toggle is <fieldset aria-label=\"Board view\"> (Biome useSemanticElements rejects div role=group); fieldset carries the implicit group role"
  - "In grid mode the footer indicator reads 'Board grid' / 'Fullscreen Grid'; orbit mode text is unchanged so existing specs are unaffected"

requirements-completed: [BOARD-01, BOARD-02]

duration: ~30min
completed: 2026-12-20
---

# Phase 5 Plan 19: The Salience Grid as the Orbit Card's Second Face Summary

**The Overview's Orbit card and `/orbit` now have a persisted Orbit ⇄ Grid toggle in their lower-right corner. The grid places Watches by the engine's solved layout for its own container width (12/8/4/2/1 columns), sized by tier with the hero first, in salience DOM order. Each tile renders real Phase 3 forms bound from the retained store (the hero figure paints at 64 px in the workspace), with a visually hidden lossless table twin. Fullscreen renders in a centered canvas capped at 1360 px.**

## Performance

- **Duration:** about 30 min (22:58 to 23:13 EST, plus checks)
- **Tasks:** 3, in 5 commits (TDD RED + GREEN on Task 1, one CSS fix)
- **Files:** 20 changed vs 6d05bc3 (1997 insertions, 35 deletions), 0 deleted

## Accomplishments

### Pure projection (`board/gridLayout.ts`)
- `pickBreakpoint(width, { narrowSingle })` uses core `colsForWidth`. `narrowSingle` turns a 2-column result into 1 and never shrinks a wider grid. NaN and negative widths read as 2.
- `gridItemsFor(snapshot, cols)` returns `{ id, tier, gridColumn: "col+1 / span colSpan", gridRow }` in `snapshot.order`. Shelved ids (tier `shelved` or in `shelvedIds`) are left out.
- 10 tests, including a 300-run fast-check property: DOM order equals the order filtered to visible tiles, with random tiers, placements and raster-shuffled placement lists.

### Card data (`board/cardDataLoader.ts`, `board/useCardData.ts`)
- **Desk:** exactly one `topicVolume` and one `publisherMix` over the active lens span, the same span the engine scores. Returns `DeskCardData` with the lens `windowHours`.
- **Weather & day:** one `queryObserved` per stream. Daylight, moon fraction (from the `fraction` dim), holidays (`v: true` with a `name` dim), and the current weather code and temperature (`kind: current` dims).
- **Sample:** `{ kind: 'sample', label, note: 'Sample watch: add a source to make it yours' }` with no reads.
- **Cache:** `createCardDataCache` is an LRU capped at 64 entries (T-05-19-02). Failed loads are evicted so the next version retries.
- **Hooks:** `useCardDataState` returns `{ data, status: loading | ready | unavailable | error }`; `useCardData` returns the data only.
- 12 loader/cache tests.

### Port read seam
- `LiveBoardEnginePort.cardReads()` returns the leader's store narrowed to three read queries. It returns null before boot, in a follower tab and after dispose/failure (unit-tested).
- `LiveStoreHost.dbClient` now includes `publisherMix`. The real store host already provided it.

### Grid surfaces
- **`BoardGrid`:**
  - Measures its own width with `ResizeObserver` (container, not viewport, so 200% zoom drops columns naturally).
  - Uses `repeat(cols, minmax(0, 1fr))`.
  - `<section aria-label="Board, in order of importance" data-cols>`.
  - Imports `@dayflow/ui/forms.css` (Pitfall 9).
  - Loaded lazily as `chunk-BoardGrid-*.js`.
  - Card variant: fills the stage's slot (same clamp height) and scrolls inside.
  - Fullscreen variant: `.df-grid-canvas { max-width: 1360px; margin-inline: auto }`.
- **`BoardTile`:**
  - `<article class="df-tile df-tile--{tier}" data-widget-id data-tier data-hero aria-labelledby tabIndex=0>` with an h3 name, a "Sample" badge, and "Top of your board" on the hero.
  - Each form is a `FormView` plus a visually hidden `TableTwinView`.
  - While loading, a static placeholder (no animation) says "Reading your data". It says "Details show in the tab that owns your board" in a follower tab, and "Could not read this watch from your device" on error.
- **Toggle:** `<fieldset aria-label="Board view" class="df-stage-toggle">` in the footer's third column (lower-right). It holds two `aria-pressed` buttons, `data-action="stage:show-orbit"` / `"stage:show-grid"`, on both OrbitCard and OrbitFullscreenView. The In-orbit list is unchanged.
- **J/K handoff from 05-17:** `/orbit` In-orbit rows now carry `aria-current="true"` on the focused row.

### Registry
- Added `stage:toggle-view` "Switch between Orbit and Grid", `stage:show-orbit` "Show Orbit" and `stage:show-grid` "Show Grid".
- Their handlers call `saveStageView` and toast "Could not save your view choice on this device" if the write is refused.
- `saveStageView` joins the gate's `FORBIDDEN_CALL`.
- `pnpm check:actions`: 54 actions, 8 groups, 30 data-actions, 119 files.

### E2E (`workspace-grid.a11y.spec.ts`, 9 tests)

| # | Test | What it checks |
|---|---|---|
| 1 | Toggle | The toggle is inside the Spatial Orbit card, in its right quarter and bottom quarter. Grid hides the orbit nodes. Reload keeps Grid. `/orbit` shows Grid with Grid pressed. Orbit on `/orbit` brings the globe back. |
| 2–5 | Order at 1440 / 900 / 500 / 360 | Grid tile names equal the Overview In-orbit names (engine shelf excluded), read in one evaluate. `data-cols` is valid, and ≤ 4 at narrow widths. |
| 6 | Hero | Exactly one `[data-hero="true"]` in the grid, with tier hero. It is the first tile, and it is at least as wide as every other tile (1920 px `/orbit`). |
| 7 | Hero size | The hero tile's `svg[data-form-svg="hero"] text.df-form-text--value` computes to 64 px (≥ 48). Every SVG form has a twin table. |
| 8 | Canvas | At 1920 px, `.df-grid-canvas` is ≤ 1360 px wide and centered within its panel (±1 px). Tile ids equal the `/orbit` board rows. |
| 9 | Keyboard and axe | Tab from the first tile visits every tile in DOM order, then reaches the "Board view" toggle (Orbit button). Axe is clean on the Overview orbit face, the Overview grid face and the `/orbit` grid face. |

## Task Commits

1. **Task 1 RED:** `f36319b` test(05-19): add failing tests for grid projection, card data loader and stage view prefs
2. **Task 1 GREEN:** `e0d691b` feat(05-19): grid projection, card data loader and persisted stage view
3. **Task 2:** `dfcf048` feat(05-19): salience grid as the Orbit card's second face with a persisted Orbit/Grid toggle
4. **Task 2 fix:** `5896d06` fix(05-19): top-align the fullscreen grid canvas in the Orbit panel
5. **Task 3:** `a5eef42` test(05-19): grid toggle, per-breakpoint order, hero size, canvas width and keyboard e2e

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The port had no store read path; added `cardReads()` (files outside files_modified)**
- **Issue:** The plan said to add nothing to the port and to pass `db` through a `CardDataProvider` at BoardGrid's mount site. But no mount site holds a DbClient. The store lives privately inside the live engine, and only the leader tab may open it (OPFS). A provider with nothing to provide would leave every measured tile on its placeholder, and the "real forms from retained store data" truth would fail.
- **Fix:**
  - One read-only method, `cardReads()`, on `LiveBoardEnginePort`.
  - `publisherMix` added to the `LiveStoreHost.dbClient` Pick type.
  - A unit test in `liveEngine.test.ts`.
  - `<CardDataProvider port={port}>` wrapped inside `BoardProvider` in `WorkspaceApp.tsx` (3 lines).
- D-27 asks that the port be extended rather than bypassed, and this does that. The method cannot write.
- **Files:** `state/boardEnginePort.ts`, `engine/liveEngine.ts`, `engine/liveEngine.test.ts`, `WorkspaceApp.tsx`
- **Commit:** `e0d691b` (port, engine, test), `dfcf048` (WorkspaceApp)

**2. [Rule 2 - Gate] `saveStageView` added to `FORBIDDEN_CALL` in `scripts/check-orphaned-actions.mjs`**
- This follows the 05-16/05-17 convention that newly registered mutators go through dispatch only.
- **Commit:** `dfcf048`

**3. [Rule 1 - lint/a11y] `<fieldset aria-label="Board view">` instead of `<div role="group">`**
- Biome `useSemanticElements` rejects `div role="group"`. The acceptance grep `aria-label="Board view"` still matches in both files.
- `tabIndex={0}` on the tile `<article>` carries a justified `biome-ignore lint/a11y/noNoninteractiveTabindex`. The plan requires a focusable tile region, and 05-21 turns it into the spread trigger.
- **Commit:** `dfcf048`

**4. [Rule 1 - Bug] The fullscreen grid floated mid-panel**
- **Issue:** `.df-orbit-panel` is `justify-content: space-between`, so a short grid sat vertically centered (seen in a scratch screenshot).
- **Fix:** `.df-grid-canvas { flex: 1 1 auto }`.
- **Commit:** `5896d06`

### Interpretations
- **Lazy grid chunk:** the plan does not mention one. Without it, the ten form builders and twins would land in `chunk-WorkspaceApp`. `board.css` is imported eagerly by OrbitCard and OrbitFullscreenView, so the toggle is styled before the grid ever loads.
- **`useCardData` signature:** it takes one request object (`watchId, name, version, now, lens`) rather than `(watchId, engine version)`, because the loader also needs the lens and the instant. `useCardDataState` adds the load status for placeholders.
- **The hero badge "Top of your board"** is visible copy, so the one-hero invariant shows on screen as well as in `data-hero`.
- **key_link `OrbitCard → stage:toggle-view`:** the plan's task action specifies the two toggle buttons dispatch `stage:show-orbit` / `stage:show-grid` (an explicit two-option segmented control is clearer than a flip). `stage:toggle-view` is registered and handled and is reachable from ⌘K, but no OrbitCard control dispatches it, so a literal grep of that key_link pattern in OrbitCard does not match. The real link is OrbitCard → `stage:show-orbit`/`stage:show-grid`.
- **Test 6** runs on `/orbit` at 1920 px, where the grid has 8 columns, so "widest" is meaningful. The card at 1440 px is 4 columns, where hero and other tiles can tie.

---

**Total deviations:** 4 auto-fixed (1 blocking with out-of-scope files, 1 gate, 1 lint/a11y, 1 layout bug) and 5 interpretations. No new dependencies.

## Issues Encountered

- **Pre-existing, not fixed:** `workspace-orbit.a11y.spec.ts:279` "drifting satellites never cover an interest node" failed in the full run. The parallel Orbit fix agent owns it; this plan did not touch the orbit stage, its layout or its CSS.
- **Data freshness:** on a fresh load, the first grid render can show desk counts of 0 until the first ingest tick lands. The next snapshot version refreshes them; a scratch check saw "Around town" go from 0 to 5 within a few seconds.

## Handoffs for later plans

- **05-20 (shelf strip, action cluster):**
  - Mount `CalmShelf` at the bottom of `BoardGrid` (both variants). `BoardGrid` already excludes shelved ids; pass `shelvedEntries` and the engine-shelved entries (`tier === 'shelved'`) to it.
  - The `ActionCluster` goes in `.df-tile__head`.
  - The per-card "Close this source" control (05-18 handoff) should dispatch `tune:faucet-toggle` with `targetId`.
- **05-21 (spread):**
  - Reuse `useCardDataState` / `loadCardData` with `bindSpreadForms`.
  - BoardTile has no key handler yet, so add Enter / click → `widget:open` on the `<article>`.
  - Set `motionFreeze.set('spread', open)`. The grid face has no ambient motion, but the orbit face does.
- **05-17 handoff, Overview side (not done here: `OverviewDeck.tsx` is outside this plan):**
  - Add `aria-current="true"` to the focused Overview In-orbit row.
  - Then switch the J/K assertion in `workspace-palette.a11y.spec.ts` from `.current` to `aria-current`.
  - `/orbit` rows already carry it.
- **Follower tabs:** only the leader tab reads the store, so a follower's measured tiles show "Details show in the tab that owns your board". If that matters, forward card reads over the leader channel, as is done for writes.
- **05-25 (privacy):** tiles render watch names and form text unmasked today. BoardTile is the place for `isCurtained` / `MaskedText` and the redacted form inputs (`redactAnyFormInput` already exists in `@dayflow/ui`).
- **05-22 (Why badges):** render `.df-why-badge` inside `.df-tile__head`.
- **Bundle:** `chunk-WorkspaceApp` is 47,435 B gzip (77.2% of 60 KB), up from 44,879 at 05-18. The +2.5 kB covers the toggle, view prefs, the card-data provider, the hook, the loader and core's `HORIZON_WINDOWS`. The main chunk is unchanged at 90,772 B gzip.

## Known Stubs

None. Samples are intentionally labelled "Sample" (R3, 05-09). The tile placeholder is a real loading/unavailable/error state with explicit copy, not a stub.

## Threat Model Coverage

- **T-05-19-01 (mitigate):** BoardTile/BoardGrid render store-derived strings only as React text nodes (headings, SVG `<text>` via FormView, table cells). There is no `dangerouslySetInnerHTML` in `board/`; `grep -rn dangerouslySetInnerHTML apps/web/src/workspace/board` is empty.
- **T-05-19-02 (mitigate):** the card cache is capped at 64 (`CARD_CACHE_CAP`, tested). Each Watch makes a fixed number of reads per version: 2 for a desk, 5 for Weather & day, 0 for a sample. Failed loads are not cached.
- **T-05-19-03 (mitigate):** `parseStageView` accepts only `'orbit'` / `'grid'`. Malformed JSON, other strings, objects and `__proto__` read as `'orbit'` (tested).

## Self-Check: PASSED

- **Files:** all 11 created files exist. `git log 6d05bc3..HEAD --diff-filter=D --name-only` lists nothing.
- **Commits:** f36319b, e0d691b, dfcf048, 5896d06 and a5eef42 are on the branch.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 146 files, 1476 passed, 1 skipped (baseline 1450 + 26 new) |
| `pnpm check:actions` | clean: 54 actions, 8 groups, 30 data-actions, 119 files |
| `pnpm test:check-actions` | 9/9 |
| `pnpm test:core:coverage` | 457 passed, thresholds met |
| `pnpm boundaries` | no violations (580 modules, 1701 dependencies) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` (fresh dist) | exit 0; `chunk-BoardGrid-*.js` is its own chunk |
| `pnpm test:perf` | all pass. Main 90,772 B gzip (49.2%). Workspace 47,435 B gzip (77.2%) |
| `pnpm test:bundle` | clean, 36 assets |
| `pnpm validate:palette` | 0 blocking, 0 raw-color hits |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines: `public/alpha/orbit.js`, `world-atlas.js`) |

- **Playwright,** with a scratch config on port 4399 (deleted before committing):
  - `workspace-grid.a11y.spec.ts`: 9/9.
  - Full a11y project: 95/96. The only failure is the known `workspace-orbit` satellites test (:279), owned by the parallel fix agent.
- **Acceptance greps:** all match.
  - `export const gridItemsFor`, `export const loadCardData` and `export const STAGE_VIEW_KEY = 'df_stage_view_v1'`.
  - `export function BoardGrid`, and `aria-label="Board view"` in both OrbitCard and OrbitFullscreenView.
  - `max-width: 1360px` in board.css, and `FormView` in BoardTile.
  - `stage:toggle-view` in the registry and the handler (not in OrbitCard; see Interpretations).
  - `grep -c "^test("` on the spec returns 9.
