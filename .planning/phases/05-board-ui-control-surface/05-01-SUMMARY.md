---
phase: 05-board-ui-control-surface
plan: 01
subsystem: engine
tags: [salience, damping, tick, determinism, wr-01, wr-02, d-33, keep-still]

requires:
  - phase: 04-salience-engine
    provides: scoreBoard/applyOverrides, damping mechanisms, tick reducer, golden layout-60
provides:
  - resolveOverride + WidgetScore.overrideApplied (WR-02 override marker for Why copy)
  - WidgetScoringInput.templateRank tiebreak (D-33) via compareSalience total order
  - board-level hero clamp against lastLayout.heroId (WR-01) + heroChangeAllowed
  - budgeted within-tier order damping (mergeHeldOrder)
  - applyMoveBudget budgetPerHour param, STILL_MOVE_BUDGET_PER_HOUR = 1, TickInputs.moveBudgetPerHour
  - TickInputs.intentIds bypass (focus lock, dwell, budget; uncharged; only the acted-on widgets move)
  - IN-04 budget-denied dwell retry
affects: [05 board UI, Why overlay, Tune/Keep-still, BoardStore intent wiring]

tech-stack:
  added: []
  patterns:
    - "Hero clamp decided before the reorder is charged, so a held hero never wastes a move"
    - "mergeHeldOrder: movable ids take proposed index, everything else keeps prior relative order"

key-files:
  created: []
  modified:
    - packages/core/src/salience/types.ts
    - packages/core/src/salience/overrides.ts
    - packages/core/src/salience/score.ts
    - packages/core/src/salience/index.ts
    - packages/core/src/damping/budget.ts
    - packages/core/src/damping/index.ts
    - packages/core/src/engine/types.ts
    - packages/core/src/engine/tick.ts
    - packages/core/src/index.ts
    - packages/core/src/salience/overrides.test.ts
    - packages/core/src/salience/score.test.ts
    - packages/core/src/damping/budget.test.ts
    - packages/core/src/engine/tick.test.ts

key-decisions:
  - "Hero clamp is evaluated on the proposal BEFORE the reorder is charged; a clamped proposal that equals the held order costs no move"
  - "T0 widgets are free-moving in order damping (uncharged), matching the existing T0 budget exemption"
  - "mergeHeldOrder treats ids absent from the prior order as movable so it is total for added/removed widgets"
  - "Golden layout-60 regenerated once; output was byte-identical (single cold tick has no prior layout, so no clamp/damping applies) so there was no golden commit"

patterns-established:
  - "Intent bypass: TickInputs.intentIds re-places only the named widgets, uncharged, even under focus lock"

requirements-completed: [BOARD-02, BOARD-03, BOARD-05, BOARD-08]

duration: ~10min
completed: 2026-12-20
---

# Phase 5 Plan 01: Engine prerequisites for the board UI Summary

**The board now reports which override fired (WR-02), breaks score ties by template rank (D-33), clamps the hero against the hero the user last saw (WR-01), charges within-tier reorders to the move budget, caps Keep-still at 1 move per hour, and lets a user intent re-place only the widget it targets, even under focus lock.**

## Performance

- **Duration:** about 10 min
- **Completed:** 2026-12-20
- **Tasks:** 3 (Task 3 needed no commit; see below)
- **Files modified:** 13

## Accomplishments

- `resolveOverride(score, input, now) → { score, applied? }` uses the same snooze > mute > pin precedence as before. `applyOverrides` is now defined as its `.score`, and a fast-check property proves the two match. `scoreBoard` sets `overrideApplied` only when an override actually changed the score.
- `compareSalience` sorts by score descending, then `templateRank` ascending (absent ranks sort last, using explicit branches), then `widgetId`. `templateRank` is read from the input and is never copied onto `WidgetScore`.
- `tick` was rewritten as five stages: budget, damp, lock, order + hero, solve. `findCommittedHero` is gone. The hero is compared with `lastLayout.heroId`, and changes are limited to one per 15 minutes. Intent-driven and T0-driven changes are exempt and uncharged.
- Within-tier reorders are charged one move. When the budget is spent the prior order is kept (`mergeHeldOrder`) and `pendingReflow` is set.
- Move budget: `inputs.moveBudgetPerHour` is used when provided. Otherwise it is 1 when `sensoryStill` is on, else 3.
- `intentIds`: the named widgets commit their tier on the same tick with no dwell and no budget charge. With focus lock on, only those widgets move; everything else keeps its prior relative order, tiers and dwell counters, and `pendingReflow` stays true.
- IN-04: when the budget blocks a dwell commit, the dwell counter is left at `dwellNeeded - 1`, so the change goes through on the next tick that has budget.

## Task Commits

1. **Task 1 RED:** `2c1398d` test(05-01): add failing tests for override marker and templateRank tiebreak
2. **Task 1 GREEN:** `3d0de57` feat(05-01): report which override fired (WR-02) and tiebreak by templateRank (D-33)
3. **Task 2 RED:** `833ff4d` test(05-01): add failing tests for hero clamp, order damping, Keep-still budget and intent bypass
4. **Task 2 GREEN:** `93ef704` feat(05-01): board-level hero clamp, budgeted order damping, Keep-still budget and intent bypass
5. **Task 3:** no commit. The golden was regenerated and came out byte-identical (see below).

## Golden regeneration (Task 3)

- `scripts/.regen-golden.mjs` was written to run against the built core (`pnpm --filter @dayflow/core build`). It reproduces `replay.test.ts` `canonicalInputs` exactly and writes `JSON.stringify(layout, null, 2) + '\n'`, which matches the existing trailing-newline convention. The script was run once and then deleted (`test -f scripts/.regen-golden.mjs` fails).
- **Diff: 0 changed lines. `heroId` unchanged.** The golden comes from one tick starting at `EMPTY_ENGINE_STATE`, where `lastLayout === null`. That code path solves the committed-tier board directly, and the hero clamp and order damping only run when a prior rendered layout exists. No widget in the fixture carries `templateRank`, and on a cold tick no tier commits (dwell is 1 of 2), so the solver input is byte-for-byte the same as before.
- Because nothing changed, the acceptance criterion "layout-60.json changed exactly once in this plan's commits" is met as "changed zero times". The replay golden test passes unmodified. The new behaviour is covered by the WR-01, order-damping, Keep-still, intent and IN-04 unit tests plus a churn-storm double replay that exercises the new inputs.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Correctness] Hero clamp ordered before the reorder charge**
- **Found during:** Task 2
- **Issue:** In the plan's literal stage order (4: charge the reorder, then 5: clamp the hero), a pure hero swap inside the 15-minute window would spend a move and then be reverted by the clamp. The user would see nothing change, but budget would still be consumed.
- **Fix:** `settleOrder` clamps the proposal first and only charges when the clamped proposal differs from the held order. If the budget then forces the held order, the hero stamp is applied only when the rendered hero really changed. The test "clamps a pure salience reorder… uncharged" covers this.
- **Commit:** 93ef704

**2. [Rule 2 - Correctness] T0 widgets included in the free-moving set**
- **Issue:** The plan's movable set (changed ∪ intents ∪ new ids) left T0 widgets out. A T0 widget rising in position would then have been charged or held, which contradicts the T0 rule that budget never applies.
- **Fix:** `movable` now also includes `t0`. Covered by the test "a hero change driven by a T0 widget bypasses the clamp and is uncharged".

**3. [Rule 3 - Blocking] `damping/index.ts` touched (not in files_modified)**
- The plan's action says to export `heroChangeAllowed` and the new budget member from the damping barrel when it already re-exports budget members, which it does. I added `heroChangeAllowed` and `STILL_MOVE_BUDGET_PER_HOUR` to `packages/core/src/damping/index.ts`, and the root `index.ts` re-exports them. This is a 2-line additive change.

**4. `mergeHeldOrder` treats ids absent from the prior order as movable inside the helper**
- The plan passed `idsNotIn(prev.order)` from the call site. Moving that into the helper makes it total for both callers, including the focus-lock intent path. Not re-exported from `engine/index.ts`, which is not in files_modified. It is exported from `tick.ts` for unit tests.

## Known Stubs

None.

## Deferred Issues (out of scope)

- `pnpm lint` (`biome check .`) exits 1 because of 2 error-level diagnostics that existed before this plan, in `apps/web/public/alpha/orbit.js:1300` (noUnusedVariables) and `apps/web/public/alpha/world-atlas.js` (format). Neither file was touched here. `biome check packages/core --diagnostic-level=error` is clean.

## Threat Flags

None. T-05-01-01 is mitigated: intents re-place only the named widgets, tested by "other widgets frozen". T-05-01-02 is mitigated: `mergeHeldOrder` is O(n), and the churn-storm double replay passes.

## Self-Check: PASSED

- `pnpm test:core:coverage`: exit 0. 34 files, 409 tests passed. Per-directory branch coverage for gated dirs: salience 100, layout 100, baseline 100, rules 100, tuning 98.1. `engine/tick.ts` branches 95.5, `damping/budget.ts` 100.
- `pnpm typecheck` (tsc -b): exit 0
- `pnpm boundaries:core-purity`: "core purity OK", exit 0
- `pnpm exec biome check packages/core --diagnostic-level=error`: no errors
- Plan Task 1 verify (`vitest --project core packages/core/src/salience`): 62 passed
- Plan Task 2 verify (damping + tick + determinism): 70 passed
- Acceptance greps: `OverrideKind`, `templateRank?`, `export const resolveOverride`, `overrideApplied` in score.ts, `resolveOverride` in index.ts, `export const heroChangeAllowed`, `budgetPerHour`, `intentIds?: ReadonlySet<string>`, `moveBudgetPerHour?: number`, `export const mergeHeldOrder` all match. `findCommittedHero` count 0. No `Date.now`/`Math.random` in tick.ts/budget.ts. `grep -c templateRank score.test.ts` returns 10 (≥ 3).
- Commits 2c1398d, 3d0de57, 833ff4d, 93ef704 all present in `git log`.
