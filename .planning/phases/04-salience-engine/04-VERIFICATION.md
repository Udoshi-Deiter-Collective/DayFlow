---
phase: 04-salience-engine
verified: 2026-12-16T21:00:00Z
status: gaps_found
score: 3/6
overrides_applied: 0
gaps:
  - truth: "Under a synthetic churn storm, damping holds: hysteresis δ=0.06, 2-tick dwell, ≤3 moves/hr, ≤1 hero/15min, T0 exempt — and no reflow commits while pointer/focus/scroll<400ms/foreground<1.5s"
    status: failed
    reason: "CR-01+CR-02 (confirmed in code): solveLayout's assignTiers ignores w.tier and re-classifies every widget from w.score (solve.ts:129). tick.ts correctly builds committedScored via withCommittedTiers — but solveLayout discards the .tier field. Result: Stage-4 damping (hysteresis, dwell, budget) maintains state but produces zero effect on the rendered layout. A widget oscillating ±0.05 across a tier boundary flaps tiers every tick in the solved layout — exactly what ENG-03 forbids. CR-02: the focus-locked path (tick.ts:120-127) calls solveLayout(priorScored) where priorScored tiers are set via withCommittedTiers — but since solveLayout ignores .tier, the layout is determined purely by current-tick scores. EngineState has no lastLayout field, so there is no mechanism to freeze the prior layout. The board CAN reorder under the user's pointer."
    artifacts:
      - path: "packages/core/src/layout/solve.ts"
        issue: "assignTiers (line 129) calls classifyTier(w.score, TIER_SPECS) and never reads w.tier — committed tiers set by withCommittedTiers are silently discarded"
      - path: "packages/core/src/engine/tick.ts"
        issue: "Focus-locked path (lines 120-127) returns solveLayout(priorScored) where priorScored tiers are overridden but ignored by the solver; EngineState lacks a lastLayout field to return the genuinely prior layout"
    missing:
      - "assignTiers must seed from w.tier (the committed/damped tier) rather than re-classifying from w.score; preserve C1 hero-force for index 0 and C3 cap-cascade"
      - "EngineState must carry readonly lastLayout: Layout | null; the focus-locked path must return state.lastLayout ?? solveLayout(withCommittedTiers(inputs.scored, state.tierByWidget)); the unlocked path must set lastLayout on the returned state"
      - "Regression test: a widget's score crosses a boundary inside the hysteresis dead-band (±0.05) — assert the solved layout keeps the committed tier; regenerate __golden__/layout-60.json after the fix"
      - "Regression test: change the scored board between the priming tick and the locked tick — assert the locked layout is byte-identical to the prior one"

  - truth: "Pins, mutes, and snoozes always override the engine unconditionally"
    status: failed
    reason: "WR-01 (confirmed): applyOverrides has zero callers outside its own test file. scoreBoard (score.ts:104-111) does not accept a now parameter and never calls applyOverrides. tick.ts header comment claims 'the caller runs scoreBoard, which already applies ENG-07 overrides' — this is false. coldStartBoard and engine-bench.mjs also call scoreBoard without overrides. A snoozed widget can be the hero; a muted widget is not capped at the shelf ceiling; a pinned widget gets no floor. The committed golden fixture layout-60.json bakes this in."
    artifacts:
      - path: "packages/core/src/salience/score.ts"
        issue: "scoreBoard does not accept now and never calls applyOverrides — ENG-07 overrides are never applied in the composed scoring pipeline"
      - path: "packages/core/src/engine/tick.ts"
        issue: "tick.ts header incorrectly documents that scoreBoard applies ENG-07 overrides; applyOverrides is exported but has no composed caller"
      - path: "packages/core/src/engine/cold-start.ts"
        issue: "coldStartBoard calls scoreBoard without overrides"
      - path: "scripts/engine-bench.mjs"
        issue: "Benchmark calls scoreBoard without overrides"
    missing:
      - "scoreBoard must accept now: number and apply applyOverrides to each widget's score (re-classifying the tier from the overridden score)"
      - "OR tick.ts must apply applyOverrides after receiving the pre-scored board — a composed helper that takes now and applies overrides in the pipeline"
      - "coldStartBoard must pass through override application"
      - "The golden fixture must be regenerated after the fix"
      - "board-60 fixture snoozedUntil must be anchored to a realistic test epoch (not seed+3_600_000 which expired in 1970)"
---

# Phase 4: Salience Engine — Verification Report

**Phase Goal:** A pure, deterministic engine turns signal history and user tuning profiles into a stable, explainable, one-hero board ordered by deviation from the user's own baselines — and proves it by replay
**Verified:** 2026-12-16T21:00:00Z
**Status:** gaps_found
**Re-verification:** No — initial verification

## Goal Achievement

### Observable Truths (derived from ROADMAP.md Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | Scoring any fixture board yields a seven-term decomposition that sums to the score within 1e-9; baselines as rolling median+MAD, provisional labeled | VERIFIED | scoreWidget produces fixed-order literal f64 sum; affinityFloorApplies + decomposition property tests confirm 1e-9 tolerance; baseline compute.test.ts covers provisional boundary at n<7/n>=7 |
| SC-2 | Identical signal history + profile → byte-identical layout; no ambient Date.now/Math.random | VERIFIED | replay.test.ts asserts double-replay byte-identity; golden fixture committed; pnpm lint (GritQL no-ambient-clock) enforces zero ambient globals |
| SC-3 | Damping holds under churn storm (δ=0.06, 2-tick dwell, ≤3/hr, ≤1 hero/15min, T0 exempt); no reflow while pointer/focus/scroll<400ms/foreground<1.5s | FAILED | CR-01+CR-02 (verified in code): solveLayout.assignTiers re-classifies tiers from w.score, ignoring w.tier — committed tiers from hysteresis/dwell/budget never reach the layout. Focus-lock path solves from current scores, not frozen prior state. Stage-4 damping is stateful but structurally disconnected from layout output. |
| SC-4 | Exactly one hero always; pins/mutes/snoozes override unconditionally; affinity never suppresses >2.5σ or T1+ | FAILED (partial) | C1 one-hero VERIFIED (solveLayout forces index-0 to hero; property-tested). ENG-08 anti-filter-bubble VERIFIED (affinityFloorApplies in scoreWidget, property-tested). ENG-07 pin/mute/snooze FAILED: applyOverrides has zero callers outside its own tests; scoreBoard does not accept now; no composed pipeline applies overrides. |
| SC-5 | Full tick <16ms p95 on R1; day-0 cold start → populated board; ≥95% branch coverage; golden-layout test green | VERIFIED | ENG-09: reported p95 benchmark + enforced op-count proxy gate (OP_BOUND=600, measured=300) — honest deferred R1 wall-time gate preserved. ENG-10: coldStartBoard property-tested (≥1 widget, exactly one hero at day 0). QUAL-03: five-directory 95% thresholds root-wired + CI-enforced (salience 100%, layout 100%, baseline 100%, rules 100%, tuning 98.13%). Golden fixture committed and replay-asserted. |
| SC-6 | Tuning module: ±0.08 clamped offsets, L1 sliders, TuningLedger rollback, WH-TUNE-v1 PII-strip, store migration v3, Loop 1 calibrator, recipes | VERIFIED | resolveSalienceWeights ±0.08 property-tested; three L1 sliders match D-06 formulas; codec round-trip + PII-strip fuzz-tested; migration v3 adds 6 tables with SIG-04 rollback; proposeCalibration gated at ≥14 days/≥10 verdicts, bounded ±0.08, lockedKnobs + ENG-08 immunity property-tested; evaluateRecipes ≤0.15 boost + confirmation gate |

**Score:** 3/6 truths verified (SC-3 and SC-4 partially failed)

### Code Review Finding Verification

| Finding | Claimed | Verified | Conclusion |
|---------|---------|----------|------------|
| CR-01: assignTiers ignores committed tiers | solve.ts:129 re-classifies from w.score | CONFIRMED — line 129: `let tier = classifyTier(w.score, TIER_SPECS);` — w.tier never read | Real blocker: Stage-4 damping has zero effect on rendered output |
| CR-02: focus-lock rebuilds from current scores | tick.ts:120-127 returns solveLayout(priorScored) where priorScored uses current inputs | CONFIRMED — priorScored overrides .tier but assignTiers ignores it; EngineState has no lastLayout field | Real blocker: board can reorder under user's pointer |
| WR-01: applyOverrides has zero callers | applyOverrides exported but never called in composed path | CONFIRMED — grep shows only test file + barrel exports call it; scoreBoard signature lacks now parameter | Treat as release-gating: ENG-07 (pins/mutes/snoozes) never applies in composed engine |

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/core/src/salience/types.ts` | ScoreTerm, SALIENCE_TERM_ORDER, V1_GLOBAL_WEIGHTS, SizeTier, WidgetScoringInput, OVERRIDES | VERIFIED | All normative constants present verbatim |
| `packages/core/src/salience/score.ts` | scoreWidget + scoreBoard, 7-term f64 sum | VERIFIED | Fixed literal sum, affinityFloorApplies wired, localeCompare tiebreak |
| `packages/core/src/salience/overrides.ts` | applyOverrides: pin/mute/snooze + ENG-08 | VERIFIED (unit) | Function correct and unit-tested; gap is wiring, not implementation |
| `packages/core/src/damping/budget.ts` | applyMoveBudget with T0 exemption | VERIFIED | MOVE_BUDGET_PER_HOUR=3, HERO_CHANGE_WINDOW_MS=900_000, T0 exempt |
| `packages/core/src/damping/focus-lock.ts` | isFocusLocked, exact thresholds | VERIFIED | 400ms scroll, 1500ms foreground thresholds present and unit-tested |
| `packages/core/src/layout/solve.ts` | solveLayout C1-C6 | PARTIAL — C1 VERIFIED, C3-C4 VERIFIED; damping disconnected via CR-01 | assignTiers ignores input .tier, defeating Stage-4 integration |
| `packages/core/src/engine/tick.ts` | Pure tick orchestrator composing all stages | PARTIAL — pipeline structure correct; two composition seam defects (CR-01, CR-02) | Damping runs but output ignored; focus-lock does not freeze prior layout |
| `packages/core/src/engine/__golden__/layout-60.json` | Committed golden fixture | VERIFIED | File exists; replay.test.ts asserts against it |
| `packages/core/src/engine/cold-start.ts` | coldStartWeights day-schedule + coldStartBoard | VERIFIED | Day-0/1-6/7-13/14+ schedule; never empty board; property-tested |
| `packages/core/src/tuning/calibrator.ts` | proposeCalibration: gated, bounded, immune | VERIFIED | MIN_DAYS=14, MIN_HERO_VERDICTS=10, clampOffset, lockedKnobs guard, affinityFloorApplies |
| `packages/core/src/tuning/affinity.ts` | 21-day EWMA, 1.2s threshold | VERIFIED | AFFINITY_HALF_LIFE_DAYS=21, Math.LN2 decay, dwell 1200ms |
| `packages/core/src/rules/recipes.ts` | evaluateRecipes, MAX_RECIPE_BOOST=0.15 | VERIFIED | Boost clamped, requiresConfirmation, exhaustive switch, no IO |
| `packages/store/src/schema/v3.ts` | 6 tuning tables | VERIFIED | All six tables present, append-only ledger, SIG-04 rollback tested |
| `packages/core/vitest.config.ts` | 95% branch thresholds | VERIFIED (declared) | Five directories declared; root-wired enforcement confirmed in vitest.config.ts and CI |
| `scripts/engine-bench.mjs` | p95 benchmark + op-count gate | VERIFIED | 2000-iteration bench, honest "not R1" note, OP_BOUND=600 proxy gates |
| `perf-budgets.json` | R1 row kept + enforced proxy row | VERIFIED | engine-tick-60-widgets-r1 (deferred) + engine-tick-op-count-60 (enforced, ceiling_ops=600) |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| tick.ts | scoreBoard/overrides | "caller applies ENG-07" | BROKEN | scoreBoard lacks now param; applyOverrides never called in pipeline (WR-01) |
| tick.ts | withCommittedTiers → solveLayout | committed tiers reach layout | BROKEN | withCommittedTiers correctly sets w.tier; solveLayout.assignTiers ignores it (CR-01) |
| tick.ts focus-lock | prior layout frozen | state.lastLayout or committed tiers | BROKEN | EngineState has no lastLayout; priorScored .tier ignored by solver (CR-02) |
| solveLayout | assignTiers | reads w.tier (committed) | NOT WIRED | assignTiers reads w.score, never w.tier (solve.ts:129) |
| packages/core barrel | applyOverrides | exported for Phase-5 callers | PARTIAL | Exported from barrel but no composed helper pairs it with now for callers |
| vitest.config.ts (root) | five-dir coverage thresholds | pnpm test:core:coverage | VERIFIED | Root-wired; CI unit job enforces |
| .github/workflows/ci.yml | engine-bench.mjs op-count | perf job | VERIFIED | CI runs node scripts/engine-bench.mjs |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|--------------------|--------|
| tick.ts → solveLayout | committedScored tiers | withCommittedTiers → w.tier | No — assignTiers ignores w.tier | HOLLOW — tiers set but discarded |
| tick.ts (focus-lock) | priorScored tiers | withCommittedTiers(state.tierByWidget) | No — assignTiers ignores w.tier | HOLLOW — prior tiers set but discarded |
| scoreBoard | final scores | scoreWidget (ENG-08 wired) | Yes for ENG-08; No for ENG-07 | PARTIAL — ENG-08 flows; ENG-07 (overrides) does not |

### Behavioral Spot-Checks

Step 7b: SKIPPED for the Phase-5 worker integration (no server to run). The key composition seam defects (CR-01, CR-02, WR-01) are verified by static code reading — `assignTiers` literally does not read `w.tier`, and `applyOverrides` grep shows no composed callers.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| ENG-01 | 04-01, 04-02 | 7-term scorer, decomposition sums to score | SATISFIED | scoreWidget property-tested at 1e-9 tolerance |
| ENG-02 | 04-06 | Rolling median+MAD baselines, provisional <7 | SATISFIED | selectRollingWindow + baseline edge-path tests |
| ENG-03 | 04-04 | Damping: δ=0.06, 2-tick dwell, ≤3/hr, ≤1/15min | BLOCKED | Damping logic implemented and unit-tested; CR-01 prevents committed tiers from reaching solved layout — damping has zero effect on output |
| ENG-04 | 04-04 | No reflow while user attention on board | BLOCKED | isFocusLocked implemented; CR-01+CR-02 mean the focus-locked path still re-classifies layout from current scores |
| ENG-05 | 04-04 | Exactly one hero always | SATISFIED | C1 forced at index 0 in assignTiers; property-tested over all-low-score arrays |
| ENG-06 | 04-06 | Byte-identical replay | SATISFIED* | Double-replay + golden fixture asserted; *note: the golden bakes the broken behavior — will need regeneration after CR-01/WR-01 fixes |
| ENG-07 | 04-02 | Pin/mute/snooze override unconditionally | BLOCKED | applyOverrides unit-correct but zero composed callers; ENG-07 never fires in the engine pipeline |
| ENG-08 | 04-02 | Affinity cannot suppress >2.5σ or T1+ | SATISFIED | affinityFloorApplies wired into scoreWidget; property-tested |
| ENG-09 | 04-06 | <16ms p95 on R1 (deferred), op-count proxy | SATISFIED | Deferred R1 row preserved; op-count proxy enforced; honest posture |
| ENG-10 | 04-06 | Day-0 cold start never empty | SATISFIED | coldStartBoard property-tested ≥1 widget + one hero at day 0 |
| QUAL-03 | 04-01, 04-06 | ≥95% branch coverage on five dirs | SATISFIED | Root-wired thresholds; CI enforced; all five dirs ≥95% |
| TUNE-01 | 04-03 | TuningProfile, ±0.08 clamp, L1 sliders, ledger, codec, v3 migration | SATISFIED | All components verified |
| TUNE-02 | 04-05 | Loop 1 calibrator, 21-day EWMA, chronotype, recipes | SATISFIED | proposeCalibration gated/bounded/immune; evaluateRecipes bounded/confirmed |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| packages/core/src/layout/solve.ts | 129 | Silently ignores w.tier — classifies from w.score despite caller having installed committed tiers | BLOCKER | Defeats ENG-03 and ENG-04; Stage-4 damping has zero effect on rendered layout |
| packages/core/src/engine/tick.ts | 1-13 (comment) | Comment falsely claims "caller runs scoreBoard which already applies ENG-07 overrides" | BLOCKER | Misstates the composition contract; ENG-07 is never applied |
| packages/core/src/salience/score.ts | 104-111 | scoreBoard lacks now parameter — structurally cannot apply applyOverrides | BLOCKER | ENG-07 (pin/mute/snooze) is impossible to wire without changing scoreBoard's signature or the tick seam |
| packages/core/src/__fixtures__/board-60.ts | ~63 | snoozedUntil anchored to seed+3_600_000 (epoch ~1970) — snooze always expired in tests | WARNING | Will mask ENG-07 fix verification; snooze fixture is permanently inactive |

### Human Verification Required

None — all gaps are verified programmatically by static code inspection.

## Gaps Summary

Three composition-seam defects prevent goal achievement despite individually correct unit modules:

**CR-01 (Blocker — ENG-03/ENG-04):** `solveLayout`'s `assignTiers` ignores `w.tier` and re-classifies every widget from `w.score` (solve.ts:129). `tick.ts` correctly threads committed tiers through `withCommittedTiers` before calling `solveLayout`, but the solver discards them. Stage-4 damping (hysteresis δ=0.06, 2-tick dwell, move budget ≤3/hr + ≤1 hero/15min) maintains state correctly but produces zero effect on the rendered layout. The fix is surgical: seed `assignTiers` from `w.tier` for non-index-0 widgets.

**CR-02 (Blocker — ENG-04):** The focus-locked path in `tick.ts:120-127` calls `solveLayout(priorScored)` where `priorScored` overrides `.tier` via `withCommittedTiers` — but per CR-01, `assignTiers` ignores those tiers. `EngineState` has no `lastLayout` field, so there is no mechanism to return the genuinely prior layout. The board can reorder under the user's pointer while `focusLocked` is true.

**WR-01 (Blocker — ENG-07):** `applyOverrides` (pin/mute/snooze) has zero callers in any composed path. `scoreBoard` does not accept `now` and cannot call `applyOverrides`. `tick.ts`'s header comment falsely claims overrides are applied upstream. A snoozed widget can be the hero; a muted widget is not capped. The golden fixture `layout-60.json` bakes this broken behavior and must be regenerated after any fix.

The three blockers are root-caused in two files (`solve.ts:129` for CR-01, `tick.ts` + `score.ts` for CR-02 + WR-01). All other phase deliverables — the scorer, damping unit logic, calibrator, tuning system, cold start, coverage gate, benchmark — are individually correct and verified.

---

_Verified: 2026-12-16T21:00:00Z_
_Verifier: Claude (gsd-verifier)_
