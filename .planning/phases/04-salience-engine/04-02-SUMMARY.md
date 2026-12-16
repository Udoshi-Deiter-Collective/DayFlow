---
phase: 04-salience-engine
plan: 02
subsystem: engine
tags: [salience, scoring, typescript, fast-check, determinism, pure-functions]

# Dependency graph
requires:
  - phase: 04-01
    provides: "salience/types.ts contracts (ScoreTerm, SALIENCE_TERM_ORDER, SalienceProfile, V1_GLOBAL_WEIGHTS, WidgetScoringInput, ScoreDecomposition, WidgetScore, SizeTier, OVERRIDES), __fixtures__/buildBoard60 + BOARD_60_SEED, baseline/mad.ts robustZ, layout/types.ts TIER_SPECS, time/clock.ts seededRng"
provides:
  - "scoreWidget(input, profile): WidgetScore — seven-term fixed-order f64 sum (D,H,A,V,F,N,−Q), clamp01, decomposition that sums to the pre-clamp score within 1e-9, tier band classification"
  - "scoreBoard(inputs, profile): readonly WidgetScore[] — deterministic order (score DESC, widgetId.localeCompare tiebreak, no rng)"
  - "applyOverrides(score, input, now): number — ENG-07 user-intent precedence snooze(=0) > mute-ceiling(0.16, T0-exempt) > pin-floor[tier]"
  - "affinityFloorApplies(input): boolean — ENG-08 anti-filter-bubble predicate (>2.5σ OR T0/T1), threaded into scoreWidget to floor a negative Affinity contribution at 0"
  - "clamp01 / deviationFromZ component normalizers (D = min(1, |z|/3.5))"
affects: [04-03-tuning-store, 04-04-damping-layout-solver, 04-05-calibrator, 04-06-replay-golden-benchmark, phase-05-why-overlay]

# Tech tracking
tech-stack:
  added: [fast-check@4.3.0 (property-based testing, already in root devDependencies — first consumer in core)]
  patterns:
    - "Fixed-order literal f64 summation (cD+cH+cA+cV+cF+cN+cQ) — never reduce-over-array/Map (RESEARCH Pitfall 1 / T-04-04)"
    - "Total-order comparator with explicit tiebreak (b.score - a.score || a.widgetId.localeCompare) — no rng (RESEARCH Pattern 2)"
    - "Engine invariant vs user intent kept apart: anti-filter-bubble floor acts on Affinity DURING scoring; pin/mute/snooze act on the base score AFTER (RESEARCH Pitfall 7)"
    - "fast-check property tests for correctness invariants (1e-9 sum tolerance, override precedence, anomaly non-suppression)"
    - "Injected now — applyOverrides is a pure function of (score, input, now), never reads a clock (WH-014 / ENG-06)"

key-files:
  created:
    - packages/core/src/salience/components.ts
    - packages/core/src/salience/components.test.ts
    - packages/core/src/salience/score.ts
    - packages/core/src/salience/score.test.ts
    - packages/core/src/salience/overrides.ts
    - packages/core/src/salience/overrides.test.ts
  modified:
    - packages/core/src/salience/index.ts

key-decisions:
  - "Affinity floor consumed inside scoreWidget via affinityFloorApplies (the floor acts on the F contribution during scoring, before the sum), keeping applyOverrides purely user-intent"
  - "tierForScore classifies from layout/types.ts#TIER_SPECS (the single source of truth for score bands); the C1 one-hero constraint is left to the 04-04 solver — here tier is only the band label"
  - "clamp01 collapses NaN to 0 (Number.isNaN guard) so a bad upstream derivation cannot poison the fixed-order sum"
  - "overrides.ts seeded with affinityFloorApplies in the Task 1 commit (blocking dependency of score.ts), then extended with applyOverrides in Task 2 — both tasks own the file, no cross-plan conflict"

patterns-established:
  - "Pattern: engine correctness invariants are property-proven with fast-check, not just example-tested"
  - "Pattern: anomaly visibility (ENG-08) is a security-relevant integrity boundary, floored at the contribution level"

requirements-completed: [ENG-01, ENG-07, ENG-08]

# Metrics
duration: 8 min
completed: 2026-12-16
---

# Phase 4 Plan 02: Salience Scorer & Override Layer Summary

**Stage-3 salience engine: a pure seven-term fixed-order f64 scorer whose decomposition sums to the pre-clamp score within 1e-9, plus the user-intent (pin/mute/snooze) + anti-filter-bubble override layer — all property-proven with fast-check.**

## Performance

- **Duration:** 8 min
- **Started:** 2026-12-16T18:11:xx Z (plan load) / scoring work began ~18:14Z
- **Completed:** 2026-12-16T18:19:52Z
- **Tasks:** 2 (both TDD)
- **Files modified:** 7 (6 created, 1 modified)

## Accomplishments

- `scoreWidget` computes `S = clamp01(wD·D + wH·H + wA·A + wV·V + wF·F + wN·N − wQ·Q)` as a FIXED-order literal sum (never `reduce`), with a seven-term `ScoreDecomposition[]` in `SALIENCE_TERM_ORDER` whose signed contributions sum to the pre-clamp raw within 1e-9 (WH-002) — proven over random `fc.float({min:0,max:1})` components.
- `scoreBoard` returns widgets in a totally-ordered, rng-free order: score DESC, ties broken by `widgetId.localeCompare` (RESEARCH Pattern 2) — the determinism precondition for the 04-06 golden-layout gate (ENG-06).
- `applyOverrides` enforces the documented ENG-07 precedence — **snooze(=0) > mute-ceiling(0.16, T0-exempt) > pin-floor[tier]** — property-tested over random score sequences; `now` is injected, never read from a clock.
- `affinityFloorApplies` (ENG-08 / D-03) floors a negative Affinity contribution at 0 whenever `deviationSigma > 2.5σ` OR `alertTier ∈ {T0,T1}`, threaded into `scoreWidget`; a property test proves the anomaly's score is never suppressed below its no-affinity score.
- `salience/index.ts` barrel now exports the full scorer surface: `scoreWidget`, `scoreBoard`, `applyOverrides`, `affinityFloorApplies`, `clamp01`, `deviationFromZ`.
- **salience/ branch coverage: 100%, functions 100%** (full-suite v8 run); the whole core suite is 131/131 green.

## Task Commits

Each task committed atomically (TDD: tests written RED-first, then implementation to GREEN, in a single per-task commit):

1. **Task 1: Seven-term scorer (components + fixed-order f64 sum + decomposition)** — `5f8f7ae` (feat)
2. **Task 2: Override layer — pin/mute/snooze (ENG-07) + anti-filter-bubble floor (ENG-08)** — `f9f928a` (feat)

**Deferred-items log:** `bd22820` (docs)

## Files Created/Modified

- `packages/core/src/salience/components.ts` — `clamp01` (NaN→0 guard) + `deviationFromZ` (D = min(1, |z|/3.5), saturates at 3.5σ)
- `packages/core/src/salience/components.test.ts` — unit + fast-check tests for clamp bounds/idempotence and the deviation mapping
- `packages/core/src/salience/score.ts` — `scoreWidget`/`scoreBoard`; fixed-order literal sum, decomposition, tier band classification via `TIER_SPECS`, deterministic sort
- `packages/core/src/salience/score.test.ts` — 1e-9 sum-tolerance property, [0,1] clamp over `buildBoard60`, purity, deterministic ordering, tier bands
- `packages/core/src/salience/overrides.ts` — `affinityFloorApplies` (ENG-08 predicate) + `applyOverrides` (ENG-07 precedence)
- `packages/core/src/salience/overrides.test.ts` — property tests for pin floor / mute ceiling (T0 carve-out) / snooze-to-zero precedence and the anti-filter-bubble floor, tested together (RESEARCH Pitfall 7)
- `packages/core/src/salience/index.ts` — barrel extended from type-only contracts to export the Wave-2 implementation surface

## Integration contract for downstream plans (04-06 replay/golden)

- **`scoreWidget(input: WidgetScoringInput, profile: SalienceProfile): WidgetScore`** — pure; identical input → deep-equal output.
- **`scoreBoard(inputs: readonly WidgetScoringInput[], profile: SalienceProfile): readonly WidgetScore[]`** — order is `score DESC, widgetId.localeCompare` (stable, rng-free). Golden/replay tests may assert on this exact order.
- **`applyOverrides(score: number, input: WidgetScoringInput, now: number): number`** — precedence order (document + assert if depended on): (1) snooze → 0 when `snoozedUntil !== undefined && now < snoozedUntil`; (2) muted → `min(score, 0.16)` unless `alertTier === 'T0'`; (3) pinned → `max(result, PIN_FLOOR[pinnedTier ?? 'compact'])`.
- **`affinityFloorApplies(input): boolean`** — `deviationSigma > 2.5 || alertTier === 'T0' || alertTier === 'T1'`. **How it is threaded:** inside `scoreWidget`, `const cF = affinityFloorApplies(input) ? Math.max(0, wF*F) : wF*F;` — the floor is applied to the F contribution BEFORE the fixed-order sum, so the protected value is already baked into both `score` and the `F` decomposition entry. `applyOverrides` does NOT re-apply the floor; by the time it runs the anomaly is already protected in the base score.

## Decisions Made

- The anti-filter-bubble floor is applied to the **Affinity contribution during scoring** (inside `scoreWidget`), not post-hoc in `applyOverrides`. This cleanly separates the engine invariant (ENG-08) from user intent (ENG-07) exactly as RESEARCH Pitfall 7 prescribes, and means the `F` decomposition entry the Why overlay renders is already the floored value.
- `tier` here is only the score-band classification from `TIER_SPECS`; the hard "exactly one hero" constraint (C1) is deferred to the 04-04 layout solver per the plan.
- `overrides.ts` was seeded with `affinityFloorApplies` in the Task 1 commit because `score.ts` imports it (a blocking build dependency, Rule 3); `applyOverrides` and the full override test suite landed in the Task 2 commit. Both tasks own `overrides.ts` and `score.ts`, so there is no cross-plan conflict with the parallel 04-03 executor (tuning/ + store/).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Installed workspace dependencies in the worktree**
- **Found during:** Task 1 (pre-work baseline test run)
- **Issue:** The worktree had no `node_modules` (only the main repo did), so `pnpm --filter @widgethub/core test` failed with `vitest: not found` — the TDD harness could not run.
- **Fix:** `pnpm install --frozen-lockfile` (122 packages, all reused from store, lockfile unchanged).
- **Files modified:** none committed (node_modules is gitignored; lockfile unchanged).
- **Verification:** baseline suite ran green (95 tests) before any new code.
- **Committed in:** n/a (no tracked files changed).

**2. [Rule 3 - Blocking] Worktree branch base corrected to the 04-01 completion commit**
- **Found during:** worktree_branch_check (first action)
- **Issue:** The worktree branch was created from `286aa57` (a GitHub-init merge commit) which is an ANCESTOR of the expected base `15c5ed2` (04-01's completion) — so plan 04-01's `salience/types.ts` contracts, fixtures, and `TIER_SPECS` were absent from the working tree.
- **Fix:** `git reset --hard 15c5ed22…` to land on the correct base with a clean tree (no local work existed yet).
- **Verification:** `git merge-base HEAD 15c5ed2 == 15c5ed2`; the 04-01 contract files present; clean `git status`.
- **Committed in:** n/a (branch pointer move only).

---

**Total deviations:** 2 auto-fixed (both Rule 3 - Blocking; both environment/setup, no source changes).
**Impact on plan:** Both were prerequisites to running the TDD harness at all. No scope creep — all source matches the plan's task specs exactly.

## Issues Encountered

- A direct `vitest run --project core --coverage` exits 1 because `baseline/compute.ts` sits at 83.33% branch (< the 95% threshold declared, but NOT yet root-wired, in `packages/core/vitest.config.ts`). This is **pre-existing from 04-01** (documented in that plan's config comment and tracked for 04-06), out of this plan's scope. Logged to `deferred-items.md`. This plan's own directory, `src/salience/**`, is at 100% branch / 100% functions. The project test command `pnpm --filter @widgethub/core test` passes (131/131, exit 0) because the per-directory thresholds are intentionally not root-wired yet.

## Known Stubs

None — all deliverables are complete pure functions; no placeholders, TODOs, or empty data sources (verified by stub scan).

## Threat Flags

None — all changes are pure in-core math over typed `WidgetScoringInput`. No new network endpoints, auth paths, file access, DOM, or schema surface. The plan's `<threat_model>` mitigations (T-04-04 fixed-order sum, T-04-05 anti-filter-bubble floor, T-04-06 override precedence) are all implemented and property-tested.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Ready for **04-04** (damping + layout solver): `scoreBoard`'s deterministic order and `WidgetScore.tier` band classification are the solver's inputs; `applyOverrides` is ready to run per-widget after scoring / before the solver's tier assignment.
- Ready for **04-05** (calibrator): `SalienceProfile` is the tunable weight surface `scoreWidget` consumes.
- Ready for **04-06** (replay/golden/benchmark): the exported scorer/override signatures and the documented affinity-floor threading are recorded above; `scoreBoard` output order is stable and golden-assertable.
- No blockers introduced. One pre-existing concern (baseline/compute.ts coverage) is tracked for 04-06 in deferred-items.md.

---
*Phase: 04-salience-engine*
*Completed: 2026-12-16*

## Self-Check: PASSED

- All 7 created/modified source files present on disk (components.ts/.test.ts, score.ts/.test.ts, overrides.ts/.test.ts, index.ts) + 04-02-SUMMARY.md.
- All task commits reachable: `5f8f7ae` (Task 1), `f9f928a` (Task 2), `bd22820` (deferred-items).
- All acceptance criteria greps pass for both tasks; plan verification commands exit 0; salience/ branch coverage 100%.
