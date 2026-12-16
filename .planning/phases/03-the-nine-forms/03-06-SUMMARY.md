---
phase: 03-the-nine-forms
plan: 06
subsystem: ui
tags: [forms, svg, text-anchor, compact-format, sequential-ramp, render-correctness]

# Dependency graph
requires:
  - phase: 03-the-nine-forms
    provides: the nine-form builders, FormTree schema, FormRenderer, compact() formatter, seq/track token helpers
provides:
  - TextNode.anchor field ('start'|'middle'|'end') on the FormTree schema
  - FormRenderer emits SVG text-anchor from node.anchor
  - End-anchored right-edge text in bullet (value) and status-list (value + action) — no more clipping
  - Segment-count-derived flow box height (no fixed 96) — legend rows stay inside the viewBox
  - Fraction-safe compact() — floats below the compact threshold render correctly
  - seqFillForArc helper flooring the arc-meter fill at ramp index 1 — track is always strictly lighter than fill
affects: [03-07, 03-08, baseline-regeneration, salience-engine]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Right-edge text is positioned at the box edge and drawn leftward via anchor:'end' rather than by guessing a left-of-edge x offset"
    - "A form's box height is derived from its content stack (legend rows) instead of a fixed constant, so growing content cannot overflow the viewBox"
    - "compact() splits integer/fraction BEFORE thousands grouping so the decimal point is never treated as a digit position"
    - "Arc-meter uses a dedicated seqFillForArc (fill floored at ramp index 1) so the track step (fill-2, floored at 0) is always strictly lighter — the heat grid and bullet bands keep raw seqStep"

key-files:
  created: []
  modified:
    - packages/forms/src/tree/node.ts
    - apps/web/src/gallery/FormRenderer.tsx
    - packages/forms/src/forms/bullet.ts
    - packages/forms/src/forms/status-list.ts
    - packages/forms/src/forms/flow.ts
    - packages/forms/src/forms/forms.test.ts
    - packages/forms/src/format/compact.ts
    - packages/forms/src/format/compact.test.ts
    - packages/forms/src/forms/tokens.ts
    - packages/forms/src/forms/arc-meter.ts
    - packages/forms/src/forms/arc-meter.test.ts

key-decisions:
  - "Fix the arc-meter collision by flooring the FILL at ramp index 1 (new seqFillForArc helper) rather than changing the TRACK formula or seqStep — seqStep is shared with the heat grid and bullet bands, which are out of this gap's scope"
  - "Converted flow's BOX const to a bare BOX_WIDTH (dropped the now-unused height) to keep noUnusedLocals satisfied under the stricter vite build"

patterns-established:
  - "Right-edge SVG text uses anchor:'end' at the box edge, never a guessed left-of-edge x"
  - "Content-derived box height for stacking forms"

requirements-completed: [FORM-01]

# Metrics
duration: 11min
completed: 2026-12-16
---

# Phase 3 Plan 06: Nine-Forms Gap Closure (CR-01, WR-01, WR-04) Summary

**Render-correctness gap closure: end-anchored right-edge text (bullet value, status-list value/action), segment-count-derived flow height, fraction-safe compact(), and a collision-free arc-meter track — each pinned by a unit test, with the visual baselines now deliberately stale for Plan 08.**

## Performance

- **Duration:** ~11 min
- **Started:** 2026-12-16T06:48Z
- **Completed:** 2026-12-16T06:52Z
- **Tasks:** 2
- **Files modified:** 11 (6 source, 1 renderer, 4 test additions within those files)

## Accomplishments

- **CR-01 (BLOCKER) closed.** Added an optional `TextNode.anchor` field to the FormTree schema; `FormRenderer` now emits `text-anchor` from it (omitted when `undefined`, so default `start` behavior is unchanged). The bullet value (`compact(input.actual)`) and both status-list right-edge nodes (value + action) are now `anchor:'end'`, so "420" no longer clips to "42" and "Renew" no longer clips off the viewBox.
- **CR-01 flow overflow closed.** The flow box height is now derived from the legend stack (`BAR.y + BAR.height + 16 + (segments.length - 1) * 10 + 16`) instead of a fixed 96, so the fifth legend row ("Other 160") at y≈104 is inside the box. The 5-segment case returns height > 104 (proven by test).
- **WR-01 closed.** `compact()`'s `groupThousands` now splits integer and fraction before inserting comma separators, so a float below the compact threshold (the live daylight path's 12.27) renders "12.27" rather than the corrupted "12,.27". `1284.5` → "1,284.5", `-12.27` → "-12.27".
- **WR-04 closed.** New `seqFillForArc` helper floors the arc-meter FILL at ramp index 1, so `seqTrackFor` (fill-2, floored at 0) always yields a strictly-lighter step — track ≠ fill even at value 5/100 (fraction 0.05) where it previously collided at `--wh-seq-blue-100`.
- All quality gates green: `pnpm --filter @widgethub/forms test` (84 forms tests), full `pnpm test` (431 tests across 47 files), `pnpm typecheck`, `pnpm --filter @widgethub/web build` (stricter vite build), `pnpm validate:palette` (0 raw-color hits, no new tokens).

## Task Commits

Each task was committed atomically (TDD: a single commit per task carrying the failing-then-passing test alongside its fix):

1. **Task 1: Add TextNode.anchor, honor it in the renderer, end-anchor right-edge text, derive flow height** - `0aec866` (fix)
2. **Task 2: Fraction-safe compact() + collision-free arc-meter track** - `48aa9ff` (fix)

**Plan metadata:** (final docs commit — this SUMMARY + STATE + ROADMAP + REQUIREMENTS)

## Files Created/Modified

- `packages/forms/src/tree/node.ts` - Added optional `anchor?: 'start' | 'middle' | 'end'` to `TextNode` with JSDoc
- `apps/web/src/gallery/FormRenderer.tsx` - `<text>` now emits `textAnchor={node.anchor}` (React omits the attr when undefined)
- `packages/forms/src/forms/bullet.ts` - value TextNode is `anchor:'end'` at `x: BOX.width - 16`
- `packages/forms/src/forms/status-list.ts` - value and action TextNodes are `anchor:'end'` at their right-edge x
- `packages/forms/src/forms/flow.ts` - height derived from segment count; `BOX` const reduced to `BOX_WIDTH` (dropped unused `height`)
- `packages/forms/src/forms/forms.test.ts` - three new CR-01 assertions (bullet end-anchor, status-list end-anchor, flow 5-segment height > 104)
- `packages/forms/src/format/compact.ts` - `groupThousands` splits integer/fraction before grouping (WR-01)
- `packages/forms/src/format/compact.test.ts` - fractional cases (12.27, 1284.5, -12.27, 0.5)
- `packages/forms/src/forms/tokens.ts` - new `seqFillForArc` helper (fill floored at ramp index 1)
- `packages/forms/src/forms/arc-meter.ts` - uses `seqFillForArc` instead of raw `seqStep`
- `packages/forms/src/forms/arc-meter.test.ts` - value:5 case asserting track strictly lighter than fill (WR-04)

## Decisions Made

- **Fix the arc collision on the FILL, not the TRACK or seqStep.** `seqStep` is shared by the heat grid and bullet bands, which are outside this gap. Adding `seqFillForArc` (fill floored at ramp index 1) is a surgical, arc-meter-only change that guarantees a lighter track step below it, leaving the shared ramp untouched.
- **Drop the unused `BOX.height` in flow.** With height now computed, the fixed 96 is dead; converting `BOX = { width, height }` to a bare `BOX_WIDTH = 280` keeps `noUnusedLocals` satisfied under the stricter vite build.

## Deviations from Plan

None - plan executed exactly as written. Both tasks followed the verbatim CR-01/WR-01/WR-04 fixes in the plan's `<action>` blocks; no bugs, missing functionality, or blocking issues were discovered. Scope discipline held: no info-level (IN-01..06) or WR-05 changes, and only the files in `files_modified` were touched.

## Issues Encountered

None. The `docs/emberline-DESIGN.md` untracked file observed in `git status` is unrelated to this plan (not in `files_modified`) and was deliberately left untracked and uncommitted.

## Known Stubs

None. All changes are pure data/geometry/format fixes; no placeholder values, empty data sources, or TODO/FIXME markers were introduced.

## Baselines Are Now STALE — Plan 08 Must Regenerate (explicit handoff)

**The visual-regression baselines currently PIN the old defects and are now stale.** This plan changed the source geometry and formatting (end-anchored text shifts glyph positions; flow box height grows from 96; the arc-meter track token changes at low fractions; compact output changes for floats). Running `pnpm test:forms` (the Playwright visual project) WILL FAIL until the baselines are regenerated **in the pinned container** by **Plan 08**. This is expected and by design — `test:forms` was deliberately NOT run in this plan. Do not regenerate baselines outside the pinned container.

## Next Phase Readiness

- The source render-correctness defects behind the FORM-01 BLOCKER are fixed and unit-pinned. FORM-01's "every quantitative claim renders legibly and honestly" is now satisfied at the source level.
- Plan 03-07 runs next on this same working tree and also edits `packages/forms/src/forms/arc-meter.test.ts`; this plan's work is committed cleanly (HEAD at `48aa9ff`) so 07 sees the final state.
- Plan 08 owns baseline regeneration in the pinned container — the sole remaining step to turn `test:forms` green.

## Self-Check: PASSED

All 11 modified files and the SUMMARY exist on disk; both task commits (`0aec866`, `48aa9ff`) are present in the git log.

---
*Phase: 03-the-nine-forms*
*Completed: 2026-12-16*
