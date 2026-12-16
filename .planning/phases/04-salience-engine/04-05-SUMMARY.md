---
phase: 04-salience-engine
plan: 05
subsystem: engine
tags: [tuning, calibrator, affinity, ewma, recipes, chronotype, determinism, property-testing]

# Dependency graph
requires:
  - phase: 04-01
    provides: SalienceProfile, V1_GLOBAL_WEIGHTS, WidgetScoringInput, SizeTier, SALIENCE_TERM_ORDER
  - phase: 04-02
    provides: scoreBoard, affinityFloorApplies (the real scorer the calibrator replays with)
  - phase: 04-03
    provides: TuningProfile, SalienceWeightOffsets, LockableKnobKey, CrossDomainRecipe, RecipeCondition, RecipeAction, ChronotypeWindow, TuningActor, clampOffset (±0.08)
provides:
  - "evaluateRecipes — pure, bounded (≤0.15), confirmation-gated cross-domain recipe evaluator (PRD F2, no LLM)"
  - "updateAffinity — 21-day-half-life Affinity EWMA from interaction signals (classified at the exact 1.2 s dwell threshold)"
  - "detectChronotype — morning/midday/evening open-hour detector gated at ≥4 consistent preset switches in a ≤7-day span"
  - "proposeCalibration — Loop 1 deterministic replay-gated coordinate-search calibrator with lockedKnob + anti-filter-bubble immunity"
  - "heroPrecisionOnReplay — hero-precision + T0/T1/>2.5σ anomaly-recall metric over a labeled corpus"
  - "buildVerdictCorpus — deterministic ≥14-day / ≥10-verdict labeled replay fixture"
affects: [04-06, phase-05-tuning-ui, phase-06-instrumentation]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Pure declarative projection evaluators (evaluateRecipes) — read a pre-computed context, no I/O, deterministic order"
    - "Replay-gated proposal pattern — a background learner RETURNS a proposal object; it never mutates or persists (gate/ledger is a later phase)"
    - "Immunity by reuse — the calibrator reuses affinityFloorApplies from 04-02 rather than re-deriving the anti-filter-bubble rule"
    - "Deterministic coordinate search — fixed term order + fixed step schedule; injected Rng is NOT consulted for the result"

key-files:
  created:
    - packages/core/src/rules/recipes.ts
    - packages/core/src/rules/recipes.test.ts
    - packages/core/src/rules/index.ts
    - packages/core/src/tuning/affinity.ts
    - packages/core/src/tuning/affinity.test.ts
    - packages/core/src/tuning/chronotype.ts
    - packages/core/src/tuning/chronotype.test.ts
    - packages/core/src/tuning/calibrator.ts
    - packages/core/src/tuning/calibrator.test.ts
    - packages/core/src/__fixtures__/verdicts.ts
    - packages/core/src/__fixtures__/verdicts.test.ts
  modified:
    - packages/core/src/__fixtures__/index.ts
    - packages/core/src/tuning/index.ts

key-decisions:
  - "Affinity range mapped into [0,1] (the scorer's F domain); no-history = neutral 0.5; EWMA decays TOWARD 0 at a 21-day half-life so one untouched positive signal halves in exactly 21 days"
  - "CalibrationProposal shape = { id, actor:'deterministic_calibrator', offsetDelta: Partial<SalienceWeightOffsets>, precisionBefore, precisionAfter, reason } — Phase 6 wires this into the Tuning Proposal gate + tuning_proposal table"
  - "Coordinate search is single-term, fixed order D,H,A,V,F,N,Q, step 0.01 up to ±0.03/term, cumulative clamped ±0.08 via clampOffset; accepts the FIRST qualifying candidate; rng is injected for API symmetry but never changes the result"
  - "Verdict corpus is a deterministic fixture (seed 0xbeef); live verdict feed + pnpm test:replay CI gate remain Phase 6 (resolved open question 3)"
  - "rules/ top-level @widgethub/core re-export is deferred to 04-06 (single-writer of the core index); rules/index.ts module barrel is self-contained"

patterns-established:
  - "Pattern: background learners are pure proposal-generators, never mutators — the engine stays a pure function and personalization is auditable"
  - "Pattern: property tests (fast-check) prove the two hard invariants (lockedKnob immunity, anti-filter-bubble immunity) over random inputs, not just examples"

requirements-completed: [TUNE-02]

# Metrics
duration: 14min
completed: 2026-12-16
---

# Phase 4 Plan 05: Loop-1 Calibrator & Cross-Domain Recipes Summary

**TUNE-02 shipped: a 21-day-half-life Affinity EWMA, a chronotype open-hour detector, a pure bounded cross-domain recipe evaluator, and a deterministic replay-gated Loop-1 calibrator that proposes a ≤±0.08 weight nudge ONLY on a ≥+0.03 hero-precision gain with locked-knob and >2.5σ/T1+ anomaly immunity — all pure, offline, 100% reproducible.**

## Performance

- **Duration:** 14 min
- **Started:** 2026-12-16T18:36:42Z
- **Completed:** 2026-12-16T18:50:28Z
- **Tasks:** 3
- **Files created/modified:** 13 (11 created, 2 modified)

## Accomplishments

- **Cross-domain recipe evaluator (`evaluateRecipes`)** — PRD F2 cross-domain synthesis WITHOUT an LLM: a pure declarative IF/THEN projection over `CrossDomainRecipe[]` reading a pre-computed `RecipeContext`. Every emitted boost is hard-clamped to `MAX_RECIPE_BOOST` (0.15); `requiresConfirmation` actions are returned pending and never auto-applied; results are deterministically ordered by recipeId; each fired recipe carries its plain-language name for the Why overlay. Exhaustive condition switch with a `never` guard.
- **Affinity 21-day EWMA (`updateAffinity`)** — classifies positive signals (dwell > 1.2 s, expand, deeplink, save, hero 👍) and negative signals (dismiss, snooze, hero 👎) at the exact 1200 ms threshold; decays stored affinity toward 0 by `exp(−ln2/21d · Δt)` so a single untouched positive signal halves in exactly 21 days; clamps into the scorer's [0,1] F domain; a short dwell is neutral.
- **Chronotype detector (`detectChronotype`)** — buckets preset switches into morning/midday/evening and emits a `ChronotypeWindow` proposal only when the same (preset, window) recurs ≥4 times inside a ≤7-day span, in a deterministic (preset, window) scan order.
- **Loop-1 calibrator (`proposeCalibration` + `heroPrecisionOnReplay`)** — gated at ≥14 days + ≥10 hero verdicts; deterministic single-term coordinate search (step 0.01, ≤±0.03/term, cumulative clamped ±0.08 via `clampOffset`); replays with the REAL scorer (`scoreBoard`/`affinityFloorApplies`); accepts the first candidate with a ≥+0.03 hero-precision gain and zero T0/T1/>2.5σ recall regression; immune to locked knobs and to suppressing anomalies (both property-proven over random inputs); never mutates the profile.
- **Deterministic verdict corpus (`buildVerdictCorpus`)** — a seeded ≥14-day / 18-verdict labeled replay history (up/down, correlated with the deviation-hero plus a 25% seeded flip) that the calibrator scores against; the Phase-4 stand-in for the Phase-6 live verdict feed.

## Task Commits

Each task was committed atomically (TDD: tests written first, then implementation, committed as one feat per task):

1. **Task 1: Cross-domain recipe evaluator** — `b9c382c` (feat) — 17 tests
2. **Task 2: Affinity EWMA + chronotype detector + verdict fixtures** — `6eb619d` (feat) — 25 tests
3. **Task 3: Loop-1 replay-gated calibrator** — `191eda7` (feat) — 14 tests

**Plan metadata:** committed with SUMMARY (docs).

## Files Created/Modified

- `packages/core/src/rules/recipes.ts` — pure `evaluateRecipes`, `MAX_RECIPE_BOOST = 0.15`, `RecipeContext`, `FiredRecipe`
- `packages/core/src/rules/recipes.test.ts` — 17 unit tests (bounds, confirmation gate, determinism, disabled)
- `packages/core/src/rules/index.ts` — rules barrel (self-contained; core-index re-export is 04-06's job)
- `packages/core/src/tuning/affinity.ts` — `updateAffinity`, `isPositive`, `AFFINITY_HALF_LIFE_DAYS = 21`, `InteractionEvent`/`InteractionKind`
- `packages/core/src/tuning/affinity.test.ts` — 11 EWMA/classification/determinism tests
- `packages/core/src/tuning/chronotype.ts` — `detectChronotype`, `PresetSwitch`
- `packages/core/src/tuning/chronotype.test.ts` — 8 bucketing/gate/determinism tests
- `packages/core/src/tuning/calibrator.ts` — `proposeCalibration`, `heroPrecisionOnReplay`, gate/search constants, `CalibrationInput`/`CalibrationProposal`/`ReplayMetrics`
- `packages/core/src/tuning/calibrator.test.ts` — 14 gate/accept/bounds + two fast-check immunity property tests + determinism
- `packages/core/src/__fixtures__/verdicts.ts` — `buildVerdictCorpus`, `VERDICT_CORPUS_SEED = 0xbeef`, `HeroVerdict`, `VerdictCorpus`
- `packages/core/src/__fixtures__/verdicts.test.ts` — 6 corpus-shape/determinism tests
- `packages/core/src/__fixtures__/index.ts` — barrel: added verdict-corpus exports
- `packages/core/src/tuning/index.ts` — barrel: appended affinity/chronotype/calibrator exports (single writer)

## Decisions Made

- **Affinity range [0,1], decay toward 0:** the scorer's F component is [0,1], so affinity is mapped there; no-history reads as the neutral midpoint 0.5; the EWMA decays each stored value toward 0 at a 21-day half-life (one untouched positive signal halves in exactly 21 days). The half-life test was refined to express "21 days elapsed" through the event/asOf anchors rather than a value-only cross-call decay (a value-only `ReadonlyMap<string,number>` cannot carry the decay reference across calls with an empty event list — this is the realistic one-fold usage the calibrator uses).
- **CalibrationProposal shape** (for Phase 6): `{ id, actor:'deterministic_calibrator', offsetDelta: Partial<SalienceWeightOffsets>, precisionBefore, precisionAfter, reason }` — Phase 6 wires it into the Tuning Proposal gate + `tuning_proposal` table.
- **Verdict corpus is a fixture** (seed `0xbeef`); the live verdict feed and the `pnpm test:replay` CI gate remain Phase 6 (resolved open question 3).
- **Single-term coordinate search** in fixed order D,H,A,V,F,N,Q: each term maxes at ±0.03 (the per-step nudge bound) with cumulative clamp ±0.08; the injected `rng` is accepted for API symmetry but never changes the result.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Installed workspace dependencies in the fresh worktree**
- **Found during:** Task 1 (first test run)
- **Issue:** The worktree had no `node_modules` (`vitest: not found`), so no test could run.
- **Fix:** `pnpm install --frozen-lockfile` (lockfile unchanged; no tracked-file change — `node_modules` is gitignored).
- **Files modified:** none committed
- **Verification:** `pnpm --filter @widgethub/core test` ran green against the existing suite.
- **Committed in:** n/a (no file change)

---

**Total deviations:** 1 auto-fixed (1 blocking).
**Impact on plan:** Necessary to run the TDD suite at all. No scope creep; no source change.

## Deferred Issues

Logged to `.planning/phases/04-salience-engine/deferred-items-04-05.md` (per the parallel-executor protocol, a plan-specific file to avoid merge conflicts with 04-04):

- **Pre-existing repo-wide `pnpm lint` failures** — `biome check .` exits non-zero on the base commit `c5bd42c`, before any 04-05 change, due to lint debt in `apps/web/*`, `packages/store`, `scripts/*`, and stale `suppressions/unused` on several `vitest.config.ts` files. All 04-05 files are biome-clean (`biome check packages/core/src` → 0 errors). Task 3's `pnpm lint passes` acceptance criterion holds for the 04-05 files but not repo-wide; the out-of-scope files were left untouched.
- **`pnpm boundaries` `no-unresolvable-import` (17)** — all in `apps/web/*` and `packages/forms` importing sibling packages (`@widgethub/tokens`/`connectors`/`store`/`forms`) whose `dist/` isn't built in this fresh worktree. A build-artifact artifact, not a real boundary violation; none involve 04-05 files. The plan's required gate `boundaries:core-purity` passes (core declares zero runtime deps).

## Issues Encountered

- **Affinity half-life semantics** (Task 2): a value-only affinity map can't carry a per-widget decay reference across a no-event call, so the initial half-life test's cross-call decay returned the prior unchanged. Resolved by folding the decay through the event/asOf anchors in a single call (the production one-fold usage), which is both correct and faithful to the plan behavior. See Decisions.
- **Improvable-corpus tuning** (Task 3): the first hand-built corpus's base-weight hero gap was far larger than a bounded ±0.03 wD nudge could close, so no proposal fired. Re-tuned the two decisive widgets (`hi-dev` D=1.0 / `hi-other` D=0.0 with a ~0.008 base lead) so the very first +0.01 wD step flips the hero — keeping the accepted offset inside the per-term ≤0.03 and cumulative ≤0.08 bounds.

## User Setup Required

None — no external service configuration required.

## Next Phase Readiness

- **Ready for 04-06** (coverage activation + the final single-writer core-index barrel reconciliation): `rules/index.ts` and the appended `tuning/index.ts` are in place; 04-06 publishes the top-level `@widgethub/core` re-export of `evaluateRecipes` and wires the five per-directory 95% branch-coverage thresholds.
- **Ready for Phase 5** (Tuning UI) and **Phase 6** (instrumentation): the `CalibrationProposal` shape is stable for the Tuning Proposal gate + `tuning_proposal` table; the live verdict feed + `pnpm test:replay` CI gate are Phase 6 (resolved open question 3).
- **Note for the orchestrator:** this plan did NOT touch `packages/core/src/index.ts` or any 04-04 file (`damping/`, `layout/`) — the wave stays conflict-free. STATE.md/ROADMAP.md are intentionally NOT updated here (orchestrator owns those after the wave).

## Self-Check: PASSED

- All 11 created source/test files verified present on disk.
- SUMMARY.md present.
- All three task commits verified in git log: `b9c382c`, `6eb619d`, `191eda7`.

---
*Phase: 04-salience-engine*
*Completed: 2026-12-16*
