---
phase: 04-salience-engine
plan: 04
subsystem: engine
tags: [damping, hysteresis, dwell, move-budget, focus-lock, layout-solver, bin-packing, determinism, typescript]

# Dependency graph
requires:
  - phase: 04-salience-engine (04-01, Wave 1)
    provides: EngineState/TickInputs/TickResult contract, TierSpec/Breakpoint/PlacedWidget/Layout types, TIER_SPECS, BREAKPOINTS, churn-storm fixture
  - phase: 04-salience-engine (04-02, Wave 2)
    provides: scoreBoard producing salience-ordered WidgetScore[] (score DESC, widgetId tiebreak)
provides:
  - Stage-4 damping reducer — five pure state-threaded mechanisms (hysteresis δ=0.06, 2/10-tick dwell, move budget ≤3/hr + ≤1 hero/15min, focus lock)
  - Immutable EngineState helpers (withTier/withDwell/pushMove/withHeroChange)
  - Stage-5 constraint solver — solveLayout greedy bin-packer enforcing C1–C6 across five breakpoints from one ordering
  - Tier-band + breakpoint helpers (classifyTier, tierCap, specForTier, colsForWidth, scaleSpan)
affects: [04-06, engine-tick-orchestrator, replay-corpus, why-overlay, phase-5-ui, phase-8-clustering]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "All damping counters live in immutable EngineState threaded through pure (state, inputs, now) → (state', decision) functions — no module-level let, no Date.now/Math.random (ENG-06 determinism)"
    - "Solver is a pure function of the salience ordering; every tiebreak is widgetId.localeCompare, never entropy"
    - "Composed tick order for 04-06: hysteresis → dwell → budget → focus-lock gate"

key-files:
  created:
    - packages/core/src/damping/state.ts
    - packages/core/src/damping/hysteresis.ts
    - packages/core/src/damping/dwell.ts
    - packages/core/src/damping/budget.ts
    - packages/core/src/damping/focus-lock.ts
    - packages/core/src/damping/index.ts
    - packages/core/src/damping/hysteresis.test.ts
    - packages/core/src/damping/dwell.test.ts
    - packages/core/src/damping/budget.test.ts
    - packages/core/src/damping/focus-lock.test.ts
    - packages/core/src/damping/determinism.test.ts
    - packages/core/src/layout/tiers.ts
    - packages/core/src/layout/breakpoints.ts
    - packages/core/src/layout/solve.ts
    - packages/core/src/layout/solve.test.ts
    - packages/core/src/layout/tiers.test.ts
    - packages/core/src/layout/breakpoints.test.ts
  modified:
    - packages/core/src/layout/index.ts
    - packages/core/src/index.ts

key-decisions:
  - "Broke a would-be state.ts↔budget.ts import cycle by passing the prune window into pushMove(state, now, windowMs) rather than importing MOVE_WINDOW_MS into the state helper"
  - "Hero-change 15-min clamp keys off lastHeroChangeAt with EMPTY_ENGINE_STATE's 0 as the cold-start sentinel; tests use a realistic wall-clock base (never literal 0) so a real stamp cannot collide with the sentinel"
  - "Hysteresis walks tier ranks one step at a time so a widget promotes/demotes only through bands it genuinely clears by > δ — multi-tier jumps require clearing every intermediate band"
  - "Solver forces scored[0] to hero at every breakpoint regardless of band (C1); overflow past a tier cap cascades DOWN one tier at a time (C3), never up"
  - "C5 cluster adjacency is a documented no-op (no cluster metadata on WidgetScore); C6 legibility is handed off by exposing each placement's tier for the Phase-3 ladder()"

patterns-established:
  - "RED→GREEN TDD: tests written first against the churn-storm fixture, then minimal pure implementations"
  - "fast-check property proves the C1 one-hero invariant over all-low-score and single-widget arrays"

requirements-completed: [ENG-03, ENG-04, ENG-05]

# Metrics
duration: 16min
completed: 2026-12-16
---

# Phase 4 Plan 4: Damping Reducer & Constraint Solver Summary

**Stage-4 damping (hysteresis δ=0.06, 2/10-tick dwell, ≤3-moves/hr + ≤1-hero/15min budget with T0 exemption, focus lock) and the Stage-5 greedy bin-packing solver (C1–C6, exactly one hero per breakpoint) — all pure, state-threaded TS proven byte-identical on a churn-storm double-replay.**

## Performance

- **Duration:** 16 min
- **Started:** 2026-12-16T18:35:00Z (approx)
- **Completed:** 2026-12-16T18:50:49Z
- **Tasks:** 2 (both TDD)
- **Files modified:** 19 (17 created, 2 modified)

## Accomplishments

- **Damping reducer (ENG-03/ENG-04):** five pure, state-threaded mechanisms — `resolveTierWithHysteresis` (δ=0.06 sticky band), `applyDwell` (2-tick, 10 when calm, T0 bypass), `applyMoveBudget` (≤3/hr trailing window + ≤1 hero/15min, T0 exempt and uncharged), `isFocusLocked` (<400 ms scroll / <1500 ms foreground / pointer / focus / expand / input), plus immutable `EngineState` helpers. No module-level state, no ambient clock/entropy.
- **Determinism proof (ENG-06 precondition):** a composed damping chain replayed over `buildChurnStorm(CHURN_STORM_SEED, 50)` twice from `EMPTY_ENGINE_STATE` yields deep-equal final state AND an identical commit log — demonstrating zero hidden state. The chain also asserts ≤3 commits in any trailing hour.
- **Constraint solver (ENG-05):** `solveLayout` greedily bin-packs the salience ordering into five size tiers across all five breakpoints from ONE ordering, enforcing C1 (exactly one hero, even at max S=0.4 — fast-check property over all-low-score and single-widget arrays), C2 (order == salience order == DOM/a11y order), C3 (one-step downsize cascade on cap overflow, never upsize), C4 (pinned coordinates reserved first and clamped on-grid), C5 (documented cluster no-op), C6 (tier exposed for the Phase-3 ladder).
- **Barrels wired:** `damping/index.ts`, `layout/index.ts`, and the core public surface `index.ts` now export the damping mechanisms and the solver runtime (`solveLayout`, `classifyTier`, `colsForWidth`, `scaleSpan`).

## Task Commits

1. **Task 1: Damping reducer (hysteresis, dwell, budget, focus lock)** — `d636f7f` (feat)
2. **Task 2: Constraint solver (greedy bin-packer, C1–C6)** — `4e36feb` (feat)

_Note: both tasks were TDD (RED tests authored first, then GREEN implementations); committed as cohesive per-task feat commits._

## Composed Damping Call Order (for 04-06's tick orchestrator)

The `tick` reducer in 04-06 MUST wire the mechanisms in this exact order per widget:

1. **hysteresis** — `resolveTierWithHysteresis(score, currentTier, TIER_SPECS)` → the sticky proposed tier.
2. **dwell** — `applyDwell(state, widgetId, proposedTier, currentTier, isT0, requiredDwell({sensoryStill, essentialOnly}))` → `{ state', commit }`; only a committed dwell proceeds.
3. **budget** — `applyMoveBudget(state, now, isHeroChange, isT0)` → `{ state', allowed }`; a disallowed move DEFERS (caller sets `pendingReflow`, never drops it).
4. **focus-lock gate** — if the precomputed `focusLocked` boolean (from the Phase-5 UI via `isFocusLocked`) is true, do NOT commit; set `EngineState.pendingReflow = true` and apply on the next unlocked tick.

Only after all four pass is the tier change committed via `withTier` (+ `withHeroChange` on a hero change). T0 bypasses dwell and is budget-exempt/uncharged.

## solveLayout Signature

```typescript
solveLayout(scored: readonly WidgetScore[], pins?: readonly PinnedCoord[]): Layout
// PinnedCoord = { widgetId: string; col: number; row: number }
// Empty board → { order: [], heroId: '', byBreakpoint: [...empty grids] } (degenerate; engine guarantees ≥1 widget via cold start)
```

The ordering `scored` must already be salience-sorted (04-02's `scoreBoard`). The result's `order` IS that ordering (C2); `heroId` is always `scored[0].widgetId` (C1). All five breakpoints share one `order` and one `heroId` — only `placements` differ.

## C5 / C6 Hand-offs

- **C5 (cluster adjacency) — Phase 8:** `WidgetScore` carries no cluster metadata, so adjacency is a deliberate no-op. The solver packs each widget independently and documents this at the call site. It does NOT invent cluster data. When widgets declare clusters (Phase 8), the packer must keep clustered widgets adjacent and promote/demote them as a unit.
- **C6 (legibility floor) — Phase 3:** the solver does not render; it exposes each `PlacedWidget.tier` so the Phase-3 `@widgethub/forms` `ladder()` can degrade a form that cannot render legibly at its assigned tier.

## Files Created/Modified

- `packages/core/src/damping/state.ts` — immutable EngineState update helpers (withTier/withDwell/pushMove/withHeroChange)
- `packages/core/src/damping/hysteresis.ts` — HYSTERESIS_DELTA=0.06 + rank-walking sticky-tier resolver
- `packages/core/src/damping/dwell.ts` — requiredDwell (2 / 10) + applyDwell consecutive-hold with T0 bypass
- `packages/core/src/damping/budget.ts` — MOVE_BUDGET_PER_HOUR=3, HERO_CHANGE_WINDOW_MS=900_000, MOVE_WINDOW_MS=3_600_000 + applyMoveBudget
- `packages/core/src/damping/focus-lock.ts` — isFocusLocked with exact 400/1500 ms thresholds + FocusLockFlags
- `packages/core/src/damping/index.ts` — damping barrel
- `packages/core/src/damping/*.test.ts` — hysteresis, dwell, budget, focus-lock, determinism (churn-storm double-replay)
- `packages/core/src/layout/tiers.ts` — classifyTier / tierCap / specForTier
- `packages/core/src/layout/breakpoints.ts` — colsForWidth / scaleSpan + BREAKPOINTS re-export
- `packages/core/src/layout/solve.ts` — solveLayout greedy bin-packer (C1–C6), PinnedCoord
- `packages/core/src/layout/*.test.ts` — solve (C1 fast-check property + C2/C3/C4 + determinism), tiers, breakpoints
- `packages/core/src/layout/index.ts` — layout barrel: append solver + tier/breakpoint runtime exports
- `packages/core/src/index.ts` — core public surface: new damping block + layout runtime exports

## Decisions Made

See `key-decisions` frontmatter. The load-bearing one: the import-cycle break (pushMove takes the window as a parameter) keeps `state.ts` dependency-free of `budget.ts`, so the modules stay acyclic and the boundary gate passes cleanly.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Hero-change cold-start sentinel collision**
- **Found during:** Task 1 (budget mechanism)
- **Issue:** `EMPTY_ENGINE_STATE.lastHeroChangeAt` is `0`; a hero change committed at `now = 0` stamps `lastHeroChangeAt = 0`, which is indistinguishable from the "no hero change yet" sentinel, so the 15-min clamp could not tell a real first-stamp from cold start.
- **Fix:** Kept the simple `now - lastHeroChangeAt < HERO_CHANGE_WINDOW_MS` clamp (correct for production, where `now` is wall-clock epoch-ms and the first change always clears the window) and changed the budget/determinism TESTS to use a realistic epoch base (`1_700_000_000_000`) instead of literal `0`, so a real stamp never collides with the sentinel. No engine-contract change (the EngineState type is owned by 04-01).
- **Files modified:** packages/core/src/damping/budget.ts (comment), packages/core/src/damping/budget.test.ts, packages/core/src/damping/determinism.test.ts
- **Verification:** budget + determinism tests green
- **Committed in:** d636f7f

**2. [Rule 3 - Blocking] Broke a state.ts ↔ budget.ts import cycle**
- **Found during:** Task 1 (state helpers)
- **Issue:** `pushMove` in state.ts needed the 1-hour prune window, whose constant lives in budget.ts, while budget.ts imports pushMove from state.ts — a circular import.
- **Fix:** Parameterized `pushMove(state, now, windowMs)`; budget.ts passes `MOVE_WINDOW_MS`. state.ts no longer imports budget.ts.
- **Files modified:** packages/core/src/damping/state.ts, packages/core/src/damping/budget.ts
- **Verification:** `pnpm boundaries` reports no violations (no circular dep); typecheck clean
- **Committed in:** d636f7f

**3. [Rule 2 - Missing Critical] Added branch-coverage tests for tiers/breakpoints and solver cap/pin paths**
- **Found during:** Task 2 (coverage pass toward the QUAL-03 95% branch gate)
- **Issue:** `tiers.ts`, `breakpoints.ts`, and several solver cap-cascade / pin-clamp branches were exported but untested, leaving layout branch coverage ~75%.
- **Fix:** Added `tiers.test.ts`, `breakpoints.test.ts`, and solver cases for the tier-cap cascade to the shelf and the pin-column clamp. Layout now 97% stmts / 100% funcs / 88% branches.
- **Files modified:** packages/core/src/layout/tiers.test.ts, breakpoints.test.ts, solve.test.ts
- **Verification:** coverage run; 240 core tests green
- **Committed in:** 4e36feb

---

**Total deviations:** 3 auto-fixed (1 bug, 1 blocking, 1 missing critical).
**Impact on plan:** All three necessary for correctness, acyclic module structure, and the coverage gate. No scope creep — no engine contract or out-of-scope file touched.

## Known Stubs

- **C5 cluster adjacency (solve.ts) — INTENTIONAL, plan-directed.** `WidgetScore` carries no cluster metadata; the solver treats each widget independently and documents the no-op at the call site (`// C5: cluster metadata not modeled day-1 ... (Phase 8)`). The plan explicitly directs "if no cluster metadata, treat each widget independently — document" and "Do NOT invent cluster data." Resolved in Phase 8 when widgets declare clusters. Not a blocker: C1–C4 and C6 are fully enforced and C5 does not affect the one-hero/order guarantees.

## Issues Encountered

- **Layout branch coverage at ~88%, not 95%.** The remaining uncovered branches (`solve.ts` lines ~75/129/160, `tiers.ts` line ~21) are defensive guards for unreachable states (negative-col in `fits`, the shelf-floor `next === tier` break that the unbounded-shelf cap short-circuits before, dense-array `undefined` guards, the empty-specs ternary true-side). The per-project threshold in `packages/core/vitest.config.ts` is NOT enforced on `--project core` runs (vitest reads coverage from the root config, which has no thresholds) — the ENFORCEMENT NOTE there states **04-06 owns wiring the five per-directory thresholds into the root config**. This plan's own `<verification>` says layout coverage is "trending to 95% (enforced in 04-06)." Flagged for 04-06: either cover these defensive branches with contrived inputs or add `/* v8 ignore */` pragmas (no such pragma convention exists in the codebase yet — a 04-06 decision).

## Next Phase Readiness

- Damping and the solver are ready for 04-06's `tick` orchestrator, which composes them in the documented order (hysteresis → dwell → budget → focus-lock gate → solveLayout) and will seed the replay corpus + flip on the coverage gate.
- Disjoint from 04-05 (rules/tuning/fixtures), which ran in parallel — no file overlap.
- No blockers introduced for downstream engine work.

## Self-Check: PASSED

- All 17 created files verified present on disk (5 damping modules + damping barrel + 5 damping tests + 3 layout modules + 3 layout tests).
- Both task commits present in history: `d636f7f` (damping reducer), `4e36feb` (constraint solver).
- 240 core tests green; typecheck clean; core-purity OK (zero runtime deps); dependency-cruiser reports no boundary/circular violations.

---
*Phase: 04-salience-engine*
*Completed: 2026-12-16*
