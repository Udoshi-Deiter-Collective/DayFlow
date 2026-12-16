---
phase: 03-the-nine-forms
plan: 07
subsystem: forms / gallery
tags: [forms, accessibility, table-twin, d-08, form-06, gap-closure]
gap_closure: true
requires:
  - "TWIN_PROJECTORS registry (builders.ts) wiring tableTwin per form — pre-existing, compiled but unimported"
  - "computeDisplayState already receiving confidence as an injected arg"
provides:
  - "The rendered gallery/LivePreview twin is the unit-tested lossless tableTwin (via TWIN_PROJECTORS)"
  - "DisplayState carries the real 0..1 confidence; the forecast twin reports the true percentage"
  - "Heat-grid twin lists every cell; horizon-strip twin includes event end times (D-08)"
affects:
  - "packages/forms DisplayState interface (added required field confidence)"
  - "apps/web gallery FormCard + LivePreview twin resolution path"
  - "DELETED apps/web/src/gallery/twin-fallback.ts (no remaining importers)"
tech-stack:
  added: []
  patterns:
    - "Single rendered-and-tested twin path (no divergent fallback projector)"
    - "Required (not optional) DisplayState field so the real confidence is always carried"
key-files:
  created: []
  modified:
    - packages/forms/src/staleness/display-state.ts
    - packages/forms/src/twin/table-twin.ts
    - packages/forms/src/twin/table-twin.test.ts
    - packages/forms/src/forms/arc-meter.test.ts
    - packages/forms/src/forms/stat-tile.test.ts
    - packages/forms/src/forms/baseline-band.test.ts
    - packages/forms/src/forms/forms.test.ts
    - apps/web/src/gallery/FormCard.tsx
    - apps/web/src/gallery/LivePreview.tsx
  deleted:
    - apps/web/src/gallery/twin-fallback.ts
decisions:
  - "Point FormCard/LivePreview at TWIN_PROJECTORS and DELETE twin-fallback.ts (the VERIFICATION-preferred option) — removes the divergence at the root rather than patching the fallback to match"
  - "DisplayState.confidence is a REQUIRED field, not optional — the point is the real value is always carried; a forecast must never fabricate precision"
metrics:
  duration: ~8 min
  tasks: 2
  files: 10
  completed: 2026-12-16
---

# Phase 03 Plan 07: Twin-Disconnection & Fabricated-Confidence Gap Closure Summary

Repointed the gallery and LivePreview to render the unit-tested lossless `tableTwin` (via `TWIN_PROJECTORS`), deleted the divergent `twin-fallback.ts`, and threaded the real injected confidence onto `DisplayState` so the a11y path of record never again reports a fabricated 99% — closing the WR-03 D-08 twin-disconnection and the WR-02 fabricated-confidence defects from 03-VERIFICATION.md.

## What Changed

### Task 1 — Real confidence on DisplayState (WR-02) — commit a87216e
- Added `readonly confidence: number` to the `DisplayState` interface and set it in `computeDisplayState` from the already-received `confidence` arg (no new ambient read — determinism intact).
- Replaced the hardcoded `formatConfidence(0.99)` in `table-twin.ts` `quantTwin` with `formatConfidence(display.confidence)`.
- Added a `table-twin.test.ts` assertion: a forecast fixture with `confidence: 0.6` renders its true `formatConfidence(0.6)` string, contains `(forecast)`, and never contains `99%`. Added a companion assertion that a current (non-forecast) twin has no Confidence row.
- Threaded the required `confidence: 1` onto every `DisplayState` object literal forced by the interface change (fan-out — see Deviations).

### Task 2 — Render the lossless tableTwin, delete the fallback (WR-03 / D-08) — commit 5930d93
- `FormCard.resolveTwin` now dispatches through `TWIN_PROJECTORS` (the real `tableTwin`) instead of the ten `*Twin` functions from `twin-fallback.ts`.
- `LivePreview` fallback render now uses `TWIN_PROJECTORS.arcMeter?.(input, display)` with an undefined-guard that renders the existing empty line rather than crashing.
- Deleted `apps/web/src/gallery/twin-fallback.ts` (blast radius confirmed via `grep -rn "twin-fallback" apps/web/src` → only FormCard + LivePreview; both repointed first). No co-located test existed.
- D-08 is now satisfied through the rendered path: the heat-grid twin maps every `input.cells` entry (`r{row} c{col}` → intensity) and the horizon-strip twin has an `Ends (epoch ms)` column with each event's `endsAt`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Fan-out to four additional test files not in files_modified**
- **Found during:** Task 1
- **Issue:** Making `DisplayState.confidence` a required field breaks compilation of every `DisplayState` object literal across the repo. The plan's `files_modified` listed only `table-twin.test.ts` and `arc-meter.test.ts`, but `stat-tile.test.ts`, `baseline-band.test.ts`, and `forms.test.ts` each carry a `CURRENT: DisplayState` literal.
- **Fix:** Added `confidence: 1` to each `CURRENT` literal (non-forecast). In `forms.test.ts` set the `FORECAST` spread's `confidence: 0.6` for semantic coherence (`forecast: true` with a sub-1 confidence). Explicitly authorized by the plan's "Note on fan-out" instruction to `pnpm typecheck` and fix each literal.
- **Files modified:** packages/forms/src/forms/stat-tile.test.ts, packages/forms/src/forms/baseline-band.test.ts, packages/forms/src/forms/forms.test.ts
- **Commit:** a87216e

**2. [Rule 3 - Blocking] biome formatter line-split on the forecast-confidence row**
- **Found during:** Task 2 (lint gate)
- **Issue:** `formatConfidence(display.confidence)` is longer than the old `0.99` literal, pushing the one-line `if (display.forecast) rows.push(...)` past biome's line-width limit — `pnpm lint` failed on the touched file.
- **Fix:** Applied `biome check --write` on the plan's touched files only; it split the statement across two lines (logic unchanged).
- **Files modified:** packages/forms/src/twin/table-twin.ts
- **Commit:** 5930d93

### Out-of-scope (NOT fixed, logged)
- `pnpm lint` reports 4 pre-existing errors + 55 warnings + 343 infos across the repo (e.g. `vitest.config.ts` suppression comment). None are in the files this plan touched — confirmed by linting the nine touched files in isolation (clean). Left untouched per the scope boundary.

## Verification

All plan gates green:
- `pnpm --filter @widgethub/forms test -- --run` → 10 files, 86 tests passed (includes the new real-confidence assertions).
- `pnpm test` (full vitest) → 47 files, 433 tests passed.
- `pnpm typecheck` (`tsc -b`) → exit 0 (all DisplayState literals carry the required field).
- `pnpm --filter @widgethub/web build` (vite, stricter) → exit 0 (no dangling twin-fallback import).
- `pnpm validate:palette` → 0 blocking failures across all four themes.
- biome check on the nine touched files → clean.

Acceptance-criteria greps all pass: `formatConfidence(0.99)` gone; `formatConfidence(display.confidence)` present; `twin-fallback.ts` deleted with zero dangling importers; `TWIN_PROJECTORS` wired in both FormCard and LivePreview; `Ends (epoch ms)` column present; heat-grid maps `input.cells`.

## Follow-ups for Plan 08

The rendered twin TEXT changed (captions, columns, rows differ from the deleted fallbacks). Per the plan, visual baselines and the gallery a11y/axe gates were deliberately NOT re-run here — Plan 08 must re-run and re-verify `gallery-a11y.spec.ts` and the visual-regression matrix in the pinned container. The a11y spec asserts keyboard reachability/structure (not exact twin wording), so it is expected to still pass, but Plan 08 confirms it.

## Self-Check: PASSED

Files verified present/absent and commits verified in log — see Self-Check section appended below.
