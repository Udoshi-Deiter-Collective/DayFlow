---
phase: 03-the-nine-forms
plan: 03
subsystem: web-gallery
tags: [react, svg-renderer, gallery, table-twin, flip-toggle, theme-switcher, prefers-color-scheme, localStorage, live-preview, a11y, determinism]

# Dependency graph
requires:
  - phase: 03-the-nine-forms
    plan: 01
    provides: "@widgethub/forms FormTree/FormNode/FormId/SizeTier/DisplayState schema, ladder(), computeDisplayState(), compact(), the per-form *Input contracts (comparator-required)"
  - phase: 02-signals-store-keyless-data
    provides: "apps/web useStoreHost() hook + store-host client; the offline sky.daylight stream; SignalValue envelope; inspector route pattern + token-only CSS convention"
  - phase: 01-foundation-build-gates
    provides: "React 19 + Vite PWA scaffold, @widgethub/tokens THEME_IDS + generated themes.css, scan-raw-colors.mjs + validate:palette build gate, sentinel ThemeSwitcher mechanism"
provides:
  - "?view=gallery route — the permanent forms specimen sheet (visual-regression + axe subject, human-UAT surface)"
  - "FormRenderer: thin React->SVG walker resolving token names to var(--wh-*); no raw-HTML sink (T-03-09)"
  - "Full form x size-tier x data-state enumeration from deterministic fixtures (D-03)"
  - "Keyboard-reachable flip-to-twin toggle on every specimen (D-07/FORM-06)"
  - "Lossless table twin always available (twin-fallback.ts) independent of the peer's tableTwin (D-08)"
  - "App-level ThemeProvider: ?theme= > localStorage > prefers-color-scheme (D-09/FORM-07)"
  - "builders.ts: single-writer cross-worktree seam for Plan-02 builders + tableTwin"
  - "Additive live-preview section bound to offline sky.daylight (D-02)"
affects: [03-04-visual-matrix-axe, 05-salience-placement, 08-widget-sdk-manifest]

# Tech tracking
tech-stack:
  added: []  # no new runtime deps; added the @widgethub/forms workspace dep + tsc project ref to apps/web
  patterns:
    - "Thin React->SVG renderer is the ONLY React binding (D-05): packages/forms stays pure TS; colors resolve token-name -> var(--wh-name) at the boundary, no raw color can enter the SVG"
    - "Cross-worktree integration seam (builders.ts): empty typed registries + hasBuilder() guard so a same-wave not-yet-exported builder renders a typed placeholder instead of breaking the vite build (UNRESOLVED_IMPORT)"
    - "Lossless-twin floor (twin-fallback.ts): the a11y table twin is projected directly from the typed *Input so D-08 holds even before the peer's tableTwin lands"
    - "Context-provider theme state with no DOM output — wrapping the whole app keeps the sentinel's rendered markup byte-identical (T-03-12) while unifying the switcher mechanism (D-09)"
    - "Determinism in fixtures: FIXED_NOW_MS literal epoch constant drives all time-dependent display states; no ambient clock read anywhere in the fixtures"

key-files:
  created:
    - apps/web/src/gallery/FormRenderer.tsx
    - apps/web/src/gallery/Gallery.tsx
    - apps/web/src/gallery/FormCard.tsx
    - apps/web/src/gallery/TableTwinView.tsx
    - apps/web/src/gallery/fixtures.ts
    - apps/web/src/gallery/builders.ts
    - apps/web/src/gallery/twin-fallback.ts
    - apps/web/src/gallery/LivePreview.tsx
    - apps/web/src/gallery/gallery.css
    - apps/web/src/theme/ThemeProvider.tsx
    - apps/web/src/theme/useTheme.ts
  modified:
    - apps/web/src/App.tsx
    - apps/web/src/sentinel/ThemeSwitcher.tsx
    - apps/web/package.json
    - apps/web/tsconfig.json
    - pnpm-lock.yaml

key-decisions:
  - "Added @widgethub/forms as a workspace dependency + tsc project reference to apps/web — the plan's interfaces assume the import but apps/web did not declare it (Rule 3 blocking fix)"
  - "builders.ts seam carries EMPTY registries (no peer builder/tableTwin exports exist in this worktree); the FormCard renders a typed placeholder specimen + the always-available lossless twin, so the surface is complete and the build never hard-fails on a not-yet-present builder"
  - "A local GalleryTwinModel contract + twin-fallback projectors guarantee the a11y table twin now; the orchestrator aligns the peer's TwinModel/tableTwin at merge"
  - "Whole app wrapped in one ThemeProvider (a context provider emits no DOM) rather than per-surface wrappers — preserves the sentinel's byte-identical markup while sharing one theme mechanism"
  - "The 'f' flip shortcut handler sits on the native <button> (interactive), not the card <div> (static) — satisfies the a11y linter and keeps the visible button the primary affordance"

patterns-established:
  - "Gallery specimen selectors for Plan 04: data-testid='gallery' (main), per-specimen data-testid='specimen-{formId}-{tier}-{state}', flip button data-testid='flip-{formId}-{tier}-{state}', live section data-testids live-badge/live-loading/live-empty"
  - "Token-reference hygiene: doc comments must avoid the literal '--wh-' followed by a non-token (Scan B flags it) — refer to tokens by role name in prose"

requirements-completed: [FORM-01, FORM-06, FORM-07]

# Metrics
duration: 15min
completed: 2026-12-16
---

# Phase 3 Plan 03: Forms Gallery, Renderer, Flip-Twin & Theme Switcher Summary

**Built the `?view=gallery` surface for `apps/web`: a thin React→SVG `FormRenderer` that walks a pure-TS `FormTree` (resolving token names to `var(--wh-*)`, no raw-HTML sink), a full form × tier × data-state specimen enumeration from deterministic fixtures, a keyboard-reachable flip-to-lossless-table-twin toggle on every specimen, an app-level four-theme switcher (`?theme=` > localStorage > `prefers-color-scheme`) that keeps the Phase-1 sentinel DOM byte-identical, and an additive live-preview section bound to the offline `sky.daylight` stream — all token-only (palette gate green) and committed across three tasks.**

## Performance

- **Duration:** 15 min
- **Started:** 2026-12-16T07:48:03Z
- **Tasks:** 3 of 3
- **Files:** 16 touched (11 created, 5 modified)

## Accomplishments

- **Gallery route (D-01/FORM-01):** `App.tsx readView()` now dispatches `?view=gallery` to `<Gallery />`. The sentinel default (`/?theme=…`, no `view`) is unchanged, so the Phase-1 redirect guard and baselines hold. The gallery is reached via `?view=gallery&theme=<id>` (the `?theme=` bypasses the `/`→`/alpha` redirect — RESEARCH Pitfall 2).
- **Thin React→SVG renderer (D-05, T-03-09):** `FormRenderer` recursively walks `FormTree` → React SVG elements (`group/rect/line/path/circle/text/arc`), resolving every `TokenColor` name to `var(<name>)`. Text is React children (auto-escaped); the only computed string is the arc `d`, built from numeric node fields. No `dangerouslySetInnerHTML`. The `<svg>` carries `role="img"` + `aria-label={tree.ariaLabel}`.
- **Full enumeration (D-03):** `GALLERY_FIXTURES` provides a typed specimen per form; `Gallery` renders one `<section>` per form (h2), each a grid of every size tier × every data state (normal/forecast/stale/error/provisional). Tiers are shown through `ladder(formId, tier)`, making FORM-04 degradation visible. All nine `SignalValue` kinds are exercised across the fixture set; all timestamps are the fixed `FIXED_NOW_MS` constant (no ambient clock).
- **Flip-to-twin (D-07/FORM-06/D-08):** each `FormCard` has a native `<button>` ("Show table"/"Show chart", `aria-pressed`) that swaps the SVG face for a semantic `<table>` twin in the same footprint. The twin is always available (projected from the typed input by `twin-fallback.ts`), so the lossless a11y backbone works even before the peer's builders land. `tabular-nums` is confined to the twin's numeric cells.
- **App-level theme switcher (D-09/FORM-07):** `ThemeProvider` resolves the initial theme by `?theme=` > `localStorage('wh-theme')` > `prefers-color-scheme`; a persisted value is validated against `THEME_IDS` (T-03-10). `ThemeSwitcher` now consumes `useTheme()` with byte-identical rendered markup (T-03-12). One provider wraps the whole app (no DOM emitted).
- **Additive live preview (D-02/T-03-11):** `LivePreview` binds the offline `sky.daylight` stream from `useStoreHost()` into an arc-meter specimen, visibly badged "not part of the regression matrix", with graceful loading/empty states so the Plan-04 gate never depends on store/network state.

## Task Commits

1. **Task 1: Thin React→SVG FormRenderer + gallery route dispatch** — `aac3afe` (feat)
2. **Task 2: Full-enumeration specimen gallery + keyboard flip-to-twin** — `a6c021e` (feat)
3. **Task 3: App-level four-theme switcher + additive live-preview** — `0b87a5d` (feat)
4. **Docs: log third pre-existing format error as out-of-scope** — `387c7b5` (docs)

## Route & Component Contracts (Plan 04 consumes these)

### `?view=gallery` route contract
- Reach it at **`/?view=gallery&theme=<id>`** (the `?theme=` is REQUIRED to bypass the index.html `/`→`/alpha` redirect). A bare `/gallery` path screenshots the orbit demo and must not be used.
- `readView()` returns `'inspector' | 'sentinel' | 'gallery'`; `view=gallery` → `<Gallery />`.

### FormRenderer node→SVG mapping
| FormNode kind | SVG element | Color fields → `var()` | Notes |
|---|---|---|---|
| `group` | `<g transform>` | — | recurses children |
| `rect` | `<rect x y width height rx>` | `fill` | `rx`=radius, `opacity` |
| `line` | `<line x1 y1 x2 y2>` | `stroke` | `strokeLinecap="round"`; `dashed`→`4 3` |
| `path` | `<path d>` | `stroke`, `fill` (else `none`) | `dashed`→`4 3`; round caps/joins |
| `circle` | `<circle cx cy r>` | `fill` | `opacity` |
| `text` | `<text x y class=wh-form-text--{variant}>` | `fill` | content is React children (escaped) |
| `arc` | `<path d>` (arc built from angles) | `stroke` | `strokeWidth`=thickness, round cap |
- `<svg viewBox="0 0 {w} {h}" role="img" aria-label={tree.ariaLabel} preserveAspectRatio="xMidYMid meet">`.

### FormCard flip-toggle markup (for the Plan-04 axe keyboard assertion)
```
<div class="gallery-card[ gallery-card--placeholder]" data-testid="specimen-{formId}-{tier}-{state}"
     data-form data-tier data-state>
  <p class="gallery-card__caption">…</p>
  <div class="gallery-card__stage">  <!-- FormRenderer <svg> OR TableTwinView <table>, same footprint -->
  <button type="button" class="gallery-card__toggle" aria-pressed={showTwin}
          onClick onKeyDown data-testid="flip-{formId}-{tier}-{state}">Show table|Show chart</button>
  <span class="gallery-card__shortcut" aria-hidden="true">press f to flip</span>
</div>
```
- The flip is a real native `<button>` → Enter/Space operate it; `aria-pressed` reflects state; the `f` key (handled on the button) is the documented shortcut.

### Gallery heading/section structure + data-testids (Plan-04 matrix selectors)
- `<main class="gallery" data-testid="gallery">` with exactly one `<h1>`.
- One `<section class="gallery-section" aria-labelledby="gallery-{formId}-heading">` per form, each with an `<h2 id="gallery-{formId}-heading">`; no skipped heading levels.
- Live section: `<section class="gallery-live" aria-labelledby="gallery-live-heading">` with `<h2>`, `data-testid` badges `live-badge` / `live-loading` / `live-empty`.
- Specimen grid: `.gallery-grid` → `FormCard` per `(formId, tier, state)` with the `specimen-` / `flip-` testids above.

### TableTwinView (FORM-06) shape
- Semantic `<table class="gallery-twin">`: `<caption>`, `<th scope="col">` column headers, first cell of each row `<th scope="row">`, numeric cells `.gallery-twin__num`, a `<tfoot>` row with the staleness/confidence state note in words. `font-variant-numeric: tabular-nums` applies here only.

### ThemeProvider precedence (D-09/FORM-07)
1. `?theme=<id>` (validated vs `THEME_IDS`) — wins for Playwright pinning, never broken.
2. else `localStorage['wh-theme']` (validated; invalid → ignored, T-03-10).
3. else `prefers-color-scheme: dark ? 'lumen-dark' : 'lumen-light'`.
- `applyTheme` sets `data-wh-theme` on `document.documentElement`; `setTheme` persists to `localStorage['wh-theme']`. `useTheme()` returns `{ theme, setTheme }`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `@widgethub/forms` not a dependency of `apps/web`**
- **Found during:** Task 2 (vite build failed with `Rolldown failed to resolve import "@widgethub/forms"`).
- **Issue:** The plan's `<interfaces>` imports `FORM_IDS`, `ladder`, `computeDisplayState`, and the form types from `@widgethub/forms`, but `apps/web/package.json` only declared core/store/connectors/tokens. Without the workspace dependency the runtime import is unresolvable; without the tsc project reference `tsc -b` cannot see the forms types.
- **Fix:** Added `"@widgethub/forms": "workspace:*"` to `apps/web/package.json` dependencies, added `{ "path": "../../packages/forms/tsconfig.json" }` to `apps/web/tsconfig.json` references, and reinstalled (updates `pnpm-lock.yaml`). The lockfile is normally Plan-01-owned; this is the minimal `workspace:*` addition this plan needs and the peer worktree does not touch `apps/web/package.json`, so the orchestrator reconciles at merge.
- **Files modified:** `apps/web/package.json`, `apps/web/tsconfig.json`, `pnpm-lock.yaml`
- **Commit:** `a6c021e`

**2. [Rule 3 - Blocking] Doc-comment token-reference false positives (Scan B)**
- **Found during:** Task 1 (the integration-note pitfall).
- **Issue:** `scan-raw-colors.mjs` Scan B flagged the literal `--wh-name`/bare `--wh-` prefix inside doc comments (`var(--wh-name)` example text, a CSS comment) as dangling token references.
- **Fix:** Reworded the renderer/CSS comments to refer to tokens by role name, avoiding the literal `--wh-` + non-token. `validate:palette` exits 0.
- **Files modified:** `apps/web/src/gallery/FormRenderer.tsx`, `apps/web/src/gallery/gallery.css`
- **Commit:** `aac3afe`

**3. [Rule 1 - Bug] a11y: interaction on a static element**
- **Found during:** Task 2 lint.
- **Issue:** The `f`-shortcut `onKeyDown` was attached to the card `<div>` (a non-interactive/static element), tripping `noStaticElementInteractions`.
- **Fix:** Moved the `onKeyDown` to the native `<button>` (interactive) — the shortcut now fires while the toggle is focused, and the button remains the primary affordance per D-07.
- **Files modified:** `apps/web/src/gallery/FormCard.tsx`
- **Commit:** `a6c021e`

Minor biome formatter line-collapse auto-fixes were applied inline per task and are not tracked as functional deviations.

## Known Stubs

**`FORM_BUILDERS` / `TWIN_PROJECTORS` are empty registries in `builders.ts` — INTENTIONAL cross-worktree seam.**
- **File/line:** `apps/web/src/gallery/builders.ts:89` (`export const FORM_BUILDERS = {}`) and `:105` (`export const TWIN_PROJECTORS = {}`).
- **Reason:** Plan 02's ten form builders and `tableTwin` land in the SAME wave in a SEPARATE worktree and are NOT exported from `@widgethub/forms` in this worktree. A static import of those names would break the vite build (UNRESOLVED_IMPORT). The plan prescribes a typed placeholder fallback; this seam is the "thin, obvious integration point the orchestrator can verify after both worktrees merge."
- **Does NOT flow fake data to the UI:** when a builder is absent the `FormCard` renders an explicit "Builder pending" placeholder specimen AND the always-available lossless table twin (projected from the real fixture input by `twin-fallback.ts`), so no specimen is a silently-empty real form.
- **Resolution point:** the orchestrator wires `FORM_BUILDERS`/`TWIN_PROJECTORS` to the peer's real exports at merge (one line each); the Plan-04 visual-regression matrix — which runs only after BOTH 02 and 03 complete — is the reconciliation gate. `LivePreview` uses the same seam (`FORM_BUILDERS.arcMeter`).

## Deferred Issues

Pre-existing Biome **formatter** errors in files OUTSIDE this plan's scope (logged in `deferred-items.md`): `packages/connectors/src/ics/normalize.test.ts`, `packages/connectors/src/open-meteo/normalize.test.ts`, and `scripts/scan-raw-colors.mjs` — all three verified present at the wave-2 base commit `35e4f9c` and untouched here. This plan added **zero** new lint errors; every file it created or modified lints clean.

## Verification Results

- `pnpm --filter @widgethub/web build` (vite, stricter than tsc): **green**.
- `pnpm typecheck` (`tsc -b`, incl. the new apps/web → forms project reference): **green**.
- `pnpm validate:palette`: **green** — 0 raw-color hits, 0 bad token references, 0 blocking failures across all four surfaces (success-criteria gate).
- `scan-raw-colors.mjs`: **no hits** in `apps/web/src/gallery/**` or `apps/web/src/theme/**`.
- `pnpm exec biome check` on all created/modified files: **0 errors**.
- Forms foundation vitest (untouched): **35/35 pass**.
- Acceptance greps: all Task 1/2/3 criteria pass — gallery dispatch, token→var() resolution, no raw-HTML sink, svg aria-label; 9 SignalValue kinds + 5 data states in fixtures, real-button flip toggle, semantic twin table, tabular-nums only in the twin, one `<h1>`, aria-labelledby sections, no ambient clock in fixtures; theme precedence + THEME_IDS + data-wh-theme + useTheme in the switcher; live section binds sky.daylight, is marked additive, and handles empty/loading.

## Threat Flags

None. No new network endpoint, auth path, or trust boundary beyond the plan's threat model. `LivePreview` reads read-only from the local device store (T-03-11, already registered); the renderer emits React SVG only with no raw-HTML sink (T-03-09); `localStorage` theme values are validated vs `THEME_IDS` (T-03-10); the sentinel DOM is unchanged (T-03-12).

## Self-Check: PASSED

All 11 created files verified present on disk; the SUMMARY is present; all 4 task/doc commits (`aac3afe`, `a6c021e`, `0b87a5d`, `387c7b5`) verified in git history.
