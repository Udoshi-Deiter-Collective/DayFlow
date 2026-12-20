---
phase: 05-board-ui-control-surface
plan: 07
subsystem: ui
tags: [why-overlay, describePlacement, privacy-curtain, redaction, reducer, pure, tdd]

requires:
  - phase: 05-board-ui-control-surface
    provides: "05-01 WidgetScore.overrideApplied (WR-02); 05-02 @dayflow/ui package, GalleryTwinModel"
provides:
  - "describePlacement(input): PlacementExplanation, TERM_LABELS, HoldState, PlacementInput"
  - "SalienceDecomposition = WidgetScore + firedRecipes (defined in @dayflow/ui; core has no such type)"
  - "whyOverlayReducer, INITIAL_WHY_OVERLAY, WhyOverlayState, WhyOverlayEvent"
  - "MASK, redactText, redactAnyFormInput (RedactedFormInput with masked: true), redactTwinModel"
affects: [05-10, 05-12, 05-21, 05-22, 05-23, 05-25, Why popover, Privacy Curtain, FormView masking]

tech-stack:
  added: []
  patterns:
    - "Why copy comes only from fixed phrase maps over the real decomposition; time formatting injected"
    - "Structural redaction: geometry survives, every glyph is masked; `masked: true` tells FormView to blank <text>"
    - "No-op reducer events return the input reference (React bail-out); changes return fresh objects"

key-files:
  created:
    - packages/ui/src/why/describePlacement.ts
    - packages/ui/src/why/describePlacement.test.ts
    - packages/ui/src/why/overlay.ts
    - packages/ui/src/why/overlay.test.ts
    - packages/ui/src/privacy/redact.ts
    - packages/ui/src/privacy/redact.test.ts
  modified:
    - packages/ui/src/index.ts

key-decisions:
  - "SalienceDecomposition is defined in @dayflow/ui as `WidgetScore & { firedRecipes }` because no such type exists in core at the Wave-2 base and 05-06 does not add it; downstream plans (05-10/05-12) should import it from @dayflow/ui"
  - "Any override (pin/mute/snooze) yields terms [] — the override owns the placement, not a scoring term"
  - "Sample Watches drop the D term entirely and skip the provisional clause, so neither 'Surprise' nor 'usual' can appear"
  - "Desk ratio < 1 reads 'Quieter than usual'; weather-day or missing/non-finite ratio reads 'Different from your usual' (no invented volume figure)"
  - "Redaction also masks `unit` (core Unit is `string`); closed enums form/kind/status/tone are kept as structure"

requirements-completed: [BOARD-03, BOARD-04, TUNE-04]

duration: ~6min
completed: 2026-12-20
---

# Phase 5 Plan 07: Why copy, overlay reducer and structural redaction Summary

**`@dayflow/ui` now has three pure modules that every Why and privacy surface reuses. `describePlacement` explains a placement from the engine's real decomposition: the override, the top terms, rules that matched (marked as not affecting order) and the hold state. `whyOverlayReducer` is the single ?/W state machine. `redactAnyFormInput` and `redactTwinModel` mask every string but keep a card's geometry.**

## Performance

- **Duration:** about 6 min
- **Completed:** 2026-12-20
- **Tasks:** 2 (4 commits: TDD RED + GREEN for each)
- **Files:** 6 created, 1 modified

## Accomplishments

- **`describePlacement`:** the headline is chosen in this order: override, then sample, then top term, then "Steady: nothing unusual".
  - Overrides read "Pinned by you", "Muted by you", "Snoozed until {formatTime}", or "Snoozed by you" when the end time is unknown.
  - Terms are ranked by |contribution| with a floor of 0.02 and a cap of 3; ties are broken by `SALIENCE_TERM_ORDER`. Q is ranked by magnitude and labelled "Quiet for a while".
  - D with a desk ratio reads "Busier/Quieter than usual: r.r× your usual volume". N uses `hoursSinceNew` when it is known.
  - A provisional clause is added when the ratio is null and the kind is not sample.
  - `ruleNote`, `holdNote` and `tuningNote` are added by conditional spread, so no field is ever `undefined`.
  - It uses no React, no `Date` and no `Intl`.
- **`whyOverlayReducer`:**
  - toggle opens at index 0; toggle or escape closes.
  - next and prev wrap around, and do nothing while closed or when there are no items.
  - `set-count` sanitizes NaN and negative counts to 0 and clamps the focused index.
  - `privacy-on` keeps the overlay open and sets `redacted`.
  - Every switch is exhaustive, with a `never` default.
- **`redactAnyFormInput`:**
  - Uses an exhaustive switch over all ten forms.
  - Masks label, unit, comparator label/period, status-row label/value/action, event labels and flow-class names.
  - Keeps every number and every enum, and adds `masked: true`.
- **`redactTwinModel`:** masks every cell and keeps caption, columns, stateNote and `numeric` alignment.
- **Redaction tests:**
  - A leaf-walk over all ten specimens proves no input content string survives.
  - The leaf paths and types stay identical, so the shape is kept, and numeric leaves are unchanged.
  - Redaction is idempotent, and deep-frozen inputs survive.

## Task Commits

1. **Task 1: describePlacement and overlay reducer:** `29eb832` (test, RED), `9563862` (feat, GREEN)
2. **Task 2: Structural redaction and barrel:** `a946f03` (test, RED), `62856cc` (feat, GREEN)

## Files Created/Modified

- `packages/ui/src/why/describePlacement.ts`: `SalienceDecomposition`, `HoldState`, `PlacementInput`, `PlacementExplanation`, `TERM_LABELS`, `describePlacement`
- `packages/ui/src/why/overlay.ts`: `WhyOverlayState`, `WhyOverlayEvent`, `INITIAL_WHY_OVERLAY`, `whyOverlayReducer`
- `packages/ui/src/privacy/redact.ts`: `MASK`, `redactText`, `RedactedFormInput`, `redactAnyFormInput`, `redactTwinModel`, plus the "geometry survives, every glyph is masked" contract in the header
- `packages/ui/src/{why,privacy}/*.test.ts`: 64 new tests (93 total in the `ui` project)
- `packages/ui/src/index.ts`: barrel exports for all of the above (single Wave-2 writer)

## Decisions Made

See `key-decisions` in the frontmatter. The most consequential one is that `SalienceDecomposition` lives in `@dayflow/ui`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `SalienceDecomposition` does not exist in `@dayflow/core`**
- **Found during:** Task 1
- **Issue:** The plan's `<interfaces>` describes `SalienceDecomposition { components; weights; contributions; firedRecipes; ... }` from core. Core at base `0354bdb` only has `WidgetScore { widgetId; score; decomposition: ScoreDecomposition[]; tier: SizeTier; overrideApplied? }`, where each entry already carries signed weight, value and contribution. `FiredRecipe` is evaluated separately. Plan 05-06 does not add the type either.
- **Fix:** Defined `export interface SalienceDecomposition extends WidgetScore { readonly firedRecipes: readonly FiredRecipe[] }` in `describePlacement.ts` and exported it from the ui barrel. `Tier` maps to core's `SizeTier`.
- **Follow-up:** 05-10's `EngineSnapshot.decompositions` and 05-12's `RankedBoardItem.decomposition` should import this type from `@dayflow/ui`, or core can adopt an identical alias later.
- **Files modified:** `packages/ui/src/why/describePlacement.ts`
- **Commit:** `9563862`

**2. [Rule 3 - Blocking] Gallery fixtures are not reachable from `packages/ui`**
- **Found during:** Task 2
- **Issue:** The plan says to reuse the `formRegistry` fixtures, but `formRegistry.ts` has no fixtures. The gallery fixtures are in `apps/web/src/gallery/fixtures.ts`, which `packages/ui` may not import (boundaries rule).
- **Fix:** Wrote one specimen per form in `redact.test.ts`, with every optional string field populated, and added a test asserting the set equals `FORM_IDS`.
- **Commit:** `a946f03`

**3. [Note] Barrel grep returns 4 lines, not 3**
- `grep "redactAnyFormInput\|describePlacement\|whyOverlayReducer" packages/ui/src/index.ts` also matches the import path `'./why/describePlacement.js'`. All three symbols are exported. Biome formats the multi-name export across several lines, so the extra match cannot be avoided without renaming the file the plan names.

**Additional choices within the spec:** the leaf-walk also exempts `tone` (the bullet band enum) as a discriminant alongside `form`, `status` and `kind`. `unit` is masked because core's `Unit` is `string`.

## Issues Encountered

- In a fresh worktree, vitest could not resolve `@dayflow/core` until `pnpm typecheck` (`tsc -b`) had emitted the package `dist`. This is expected, and no change was made.

## Known Stubs

None.

## Threat Flags

None. No new network, auth, file or schema surface. T-05-07-01, T-05-07-02 and T-05-07-03 are mitigated as planned: an exhaustive `never` switch plus the leaf-walk test, masked twin cells, and "no effect on order" wording with sample honesty.

## Next Phase Readiness

- 05-21 and 05-22 can call `describePlacement` with an injected `Intl`-based `formatTime`, and drive the ?/W overlay with `whyOverlayReducer`.
- 05-25 `FormView` must honour `masked: true` by replacing every `<text>` content with `MASK`. That is the other half of the redaction contract.

## Self-Check: PASSED

- Files exist: `packages/ui/src/why/{describePlacement,overlay}.ts` and their tests, plus `packages/ui/src/privacy/redact{,.test}.ts`: FOUND
- Commits `29eb832`, `9563862`, `a946f03`, `62856cc`: FOUND
- `pnpm typecheck` (tsc -b): exit 0
- `pnpm exec vitest run --project ui`: 6 files, 93 tests passed
- `pnpm boundaries`: no dependency violations (478 modules, 1346 dependencies)
- `pnpm exec biome check packages/ui`: 30 files, clean. Repo `pnpm lint`: 2 errors, both the known pre-existing `apps/web/public/alpha` baseline
- Acceptance greps: `export const describePlacement`, `(no effect on order)`, `export const whyOverlayReducer`, `export const MASK = '••••'` and `never` all match. `Date.|Intl.|from 'react'` under `packages/ui/src/why` matches nothing.
