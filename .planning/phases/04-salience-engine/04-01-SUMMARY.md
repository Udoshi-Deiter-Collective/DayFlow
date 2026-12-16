---
phase: 04-salience-engine
plan: 01
subsystem: engine
tags: [typescript, salience, layout, vitest, coverage, fixtures, determinism, zero-dep]

# Dependency graph
requires:
  - phase: 02-signals-store-keyless-data
    provides: "Signal/SignalValue envelope, Baseline shape (Deviation source), MetricDef/MetricSample, seededRng/fixedClock injected ports, core barrel + zero-runtime-dep purity"
provides:
  - "ENG-01 salience scoring contract: ScoreTerm + SALIENCE_TERM_ORDER (D,H,A,V,F,N,-Q, Q negative), ScoreDecomposition, WidgetScore, SalienceProfile + V1_GLOBAL_WEIGHTS (D-02), SizeTier, WidgetScoringInput, OverrideConstants + OVERRIDES"
  - "Stage-5 layout contract: TierSpec + TIER_SPECS (5 tiers), Breakpoint + BREAKPOINTS (5 bps), PlacedWidget, BreakpointLayout, Layout (salience order = a11y order, C2)"
  - "Pure tick-reducer contract: EngineState + EMPTY_ENGINE_STATE, TickInputs (injected now + Rng), TickResult (state + layout + Why-overlay decompositions)"
  - "Deterministic shared fixtures: buildBoard60(seed) -> exactly 60 WidgetScoringInputs; buildChurnStorm(seed, ticks) -> oscillating tier-boundary sequence; BOARD_60_SEED=0x5a1e, BOARD_60_SIZE=60, CHURN_STORM_SEED=0xc0ffee"
  - "QUAL-03 branch-coverage gate declared in packages/core/vitest.config.ts (five-directory 95% thresholds)"
affects: [04-02, 04-03, 04-04, 04-05, 04-06, salience-scorer, layout-solver, damping, calibrator, replay-benchmark]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Type-only contract modules: a wave-1 single-writer plan locks the exported shapes + normative const tables so downstream waves implement against contracts, never re-derive them"
    - "Seed-only fixtures: all entropy via seededRng(seed), zero Math.random()/Date.now() calls, byte-stable output per seed (ENG-06 determinism foundation)"
    - "Conditional-spread optional fields for exactOptionalPropertyTypes (snoozedUntil/pinnedTier/alertTier present-or-absent, never | undefined)"
    - "Coverage thresholds declared in the project config as the version-controlled source of truth even where the vitest-projects model defers actual enforcement to the root config"

key-files:
  created:
    - packages/core/src/salience/types.ts
    - packages/core/src/salience/index.ts
    - packages/core/src/layout/types.ts
    - packages/core/src/layout/index.ts
    - packages/core/src/engine/types.ts
    - packages/core/src/engine/index.ts
    - packages/core/src/__fixtures__/board-60.ts
    - packages/core/src/__fixtures__/churn-storm.ts
    - packages/core/src/__fixtures__/index.ts
    - .planning/phases/04-salience-engine/deferred-items.md
  modified:
    - packages/core/src/index.ts
    - packages/core/vitest.config.ts

key-decisions:
  - "Seven-term fixed summation order SALIENCE_TERM_ORDER=['D','H','A','V','F','N','Q'] with Q as the single negative term; weights V1_GLOBAL_WEIGHTS wD .30/wH .26/wA .14/wV .10/wF .12/wN .08/wQ .18 (D-02), copied verbatim from ENGINE.md"
  - "board-60 override mix fixed to exact widget ids (w00/w30 pinned, w05/w25/w45 muted, w10 snoozed, w15/w35 anomalies >2.5sigma, w20 alert T1) so downstream golden tests have a stable, documented target"
  - "Coverage is root-governed in vitest 5.1.2 projects model: a per-project coverage.thresholds block does NOT gate when run via --project (proven empirically). The core config block stands as the declared five-directory source of truth; 04-06 root-wires real enforcement"

patterns-established:
  - "Pattern: wave-1 contract-and-fixture plan is the single writer of shared config/barrel/fixtures so parallel implementation waves never collide"
  - "Pattern: fixture determinism proven empirically (same seed -> byte-identical JSON; different seed -> different board) before commit"

requirements-completed: [ENG-01, ENG-02, QUAL-03]

# Metrics
duration: 11min
completed: 2026-12-16
---

# Phase 4 Plan 1: Salience-Engine Contracts, Fixtures & Coverage Gate Summary

**Type-only salience/layout/engine contracts (seven-term order D,H,A,V,F,N,−Q + D-02 weights + 5 tiers/5 breakpoints + pure tick-reducer shape), a seeded 60-widget board + churn-storm fixture pair with proven byte-stable determinism, and the QUAL-03 five-directory 95%-branch coverage gate declared in the core vitest config.**

## Performance

- **Duration:** ~11 min (first task commit 13:02:11 → metadata; includes a `pnpm install` for the fresh worktree + full verification)
- **Started:** 2026-12-16T18:00Z (approx)
- **Completed:** 2026-12-16T18:11Z (approx)
- **Tasks:** 3
- **Files modified:** 12 (10 created, 2 modified)

## Accomplishments

- Locked the ENG-01 salience scoring contract as a single source of truth: `SALIENCE_TERM_ORDER` (fixed f64 order, Q negative), `V1_GLOBAL_WEIGHTS` (D-02), `WidgetScoringInput`, `SizeTier`, `OVERRIDES` (PIN_FLOOR / SHELF_CEILING 0.16 / ANOMALY_SIGMA 2.5).
- Locked the Stage-5 layout contract: `TIER_SPECS` (hero 0.82/6×2/1 … shelved <0.16/∞) and `BREAKPOINTS` (12/8/4/2/1), with `Layout.order` documented as the DOM/a11y traversal order (C2).
- Locked the pure tick-reducer contract: `EngineState` (all-readonly carry for hysteresis/dwell/move-budget/hero-clamp), `EMPTY_ENGINE_STATE`, `TickInputs` (injected `now` + `Rng`), `TickResult`.
- Shipped deterministic shared fixtures importable from `@widgethub/core`: `buildBoard60(seed)` (exactly 60 inputs w00..w59, documented override mix) and `buildChurnStorm(seed, ticks)` (oscillating ±0.05 around tier boundaries for the 04-04 hysteresis proof). Byte-stability, the exactly-60 invariant, and the override mix were verified empirically against the compiled dist.
- Declared the QUAL-03 five-directory 95%-branch coverage gate in `packages/core/vitest.config.ts` (all five threshold rows present so the gate can't be silently dropped).

## Task Commits

1. **Task 1: salience/layout/engine type contracts** — `8cd1247` (feat)
2. **Task 2: seeded board-60 + churn-storm fixtures and core barrel update** — `8cd4ab7` (feat)
3. **Task 3: wire QUAL-03 branch-coverage gate into core vitest config** — `392ff89` (chore)

## Files Created/Modified

- `packages/core/src/salience/types.ts` (+index.ts) — scoring contract + normative const tables
- `packages/core/src/layout/types.ts` (+index.ts) — tier specs + breakpoints + placement/Layout shapes
- `packages/core/src/engine/types.ts` (+index.ts) — pure tick-reducer contract + EMPTY_ENGINE_STATE
- `packages/core/src/__fixtures__/board-60.ts` — `buildBoard60`, `BOARD_60_SEED`, `BOARD_60_SIZE`
- `packages/core/src/__fixtures__/churn-storm.ts` — `buildChurnStorm`, `CHURN_STORM_SEED`
- `packages/core/src/__fixtures__/index.ts` — fixtures barrel
- `packages/core/src/index.ts` — appended salience/layout/engine/fixtures re-exports in Biome module order
- `packages/core/vitest.config.ts` — QUAL-03 coverage block
- `.planning/phases/04-salience-engine/deferred-items.md` — out-of-scope lint-state log

## Exported contract names (for downstream plans — import, don't re-read source)

- From `@widgethub/core`: `ScoreTerm`, `SALIENCE_TERM_ORDER`, `ScoreDecomposition`, `WidgetScore`, `SalienceProfile`, `V1_GLOBAL_WEIGHTS`, `SizeTier`, `WidgetScoringInput`, `OverrideConstants`, `OVERRIDES`
- `TierSpec`, `TIER_SPECS`, `Breakpoint`, `BREAKPOINTS`, `PlacedWidget`, `BreakpointLayout`, `Layout`
- `EngineState`, `EMPTY_ENGINE_STATE`, `TickInputs`, `TickResult`
- `buildBoard60`, `BOARD_60_SEED`, `BOARD_60_SIZE`, `buildChurnStorm`, `CHURN_STORM_SEED`

**Fixture seeds:** `BOARD_60_SEED = 0x5a1e`, `CHURN_STORM_SEED = 0xc0ffee`.

## Coverage gate: final threshold directory set

All five directories are declared as threshold keys at 95% branch/functions/lines/statements in `packages/core/vitest.config.ts`: `src/salience/**`, `src/layout/**`, `src/baseline/**`, `src/rules/**`, `src/tuning/**`. **None were deleted.** Real enforcement is **deferred to 04-06** for two reasons documented in the config:

1. **vitest 5.1.2 projects model (verified empirically):** coverage is a ROOT-level concern — a per-project `coverage.thresholds` block is NOT read when the suite runs via the root `projects: [...]` composition (`vitest run --project core --coverage`). A deliberate 100% threshold on the 83%-branch baseline still exited 0 via `--project core`, proving the per-project thresholds do not gate. 04-01 is scoped NOT to edit the root config, so this block is the version-controlled source of truth; 04-06 owns root-wiring the five thresholds into the root `vitest.config.ts`.
2. **Not-yet-written tests:** `salience/`/`layout/` carry 04-01 type source but no tests; `rules/`/`tuning/` do not exist until Waves 2–4; and `baseline/compute.ts` currently sits at **83% branch** (below 95%). Activating live enforcement now would fail for want of not-yet-written tests — the plan explicitly forbids that.

## Decisions Made

- See key-decisions in frontmatter. Headline: the five-term order + D-02 weights are the immutable contract; fixtures are seed-only and byte-stable; coverage enforcement is a 04-06 root-wiring job because vitest-projects ignores per-project coverage config.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Fixed literal-narrowing type error in churn-storm `nearestBoundary`**
- **Found during:** Task 2 (`tsc -b --force`)
- **Issue:** `let best = TIER_BOUNDARIES[0]` inferred the literal type `0.82` (the tuple is `as const`), so reassigning `best = b` (the `0.82 | 0.58 | 0.34 | 0.16` union) failed TS2322.
- **Fix:** Annotated `let best: number = TIER_BOUNDARIES[0]` to widen the accumulator to `number`.
- **Files modified:** `packages/core/src/__fixtures__/churn-storm.ts`
- **Verification:** `tsc -b --force` exits 0.
- **Committed in:** `8cd4ab7` (Task 2 commit)

**2. [Rule 3 - Blocking] Installed workspace dependencies in the fresh worktree**
- **Found during:** Task 1 (`tsc`/`lint`/`vitest` all unavailable — no `node_modules`)
- **Issue:** The worktree had no `node_modules`, so none of the verification tooling (tsc, biome, vitest, @vitest/coverage-v8) could run.
- **Fix:** `pnpm install --frozen-lockfile` (onlyBuiltDependencies:[] means no postinstall scripts run — supply-chain-safe per PRD 17.1 T-3).
- **Files modified:** none committed (node_modules is gitignored)
- **Verification:** `@vitest/coverage-v8` present; all verification commands run.
- **Committed in:** n/a (environment setup)

**3. [Scope boundary - deferred, not fixed] Pre-existing repo-wide `suppressions/unused` lint error**
- **Found during:** Task 2 (`pnpm lint`)
- **Issue:** `pnpm lint` fails repo-wide (2 errors) because the installed Biome 2.6.11 flags the `biome-ignore lint/style/noDefaultExport` comment in all 8 `vitest.config.ts` files as "has no effect." Confirmed present in the UNMODIFIED file at base commit a70e8ba.
- **Action:** NOT fixed (out of scope — cross-cutting config spanning Phases 1–3 files; plan requires preserving the comment in the core config). Logged to `deferred-items.md`. 04-01's own new files lint clean (biome exit 0).

---

**Total deviations:** 2 auto-fixed (1 bug, 1 blocking) + 1 pre-existing out-of-scope item logged.
**Impact on plan:** Both auto-fixes necessary to run verification; no scope creep. The pre-existing lint error is unrelated to 04-01 and tracked for a future hygiene pass.

## Issues Encountered

- **vitest-projects coverage governance.** The plan assumed a per-project `coverage.thresholds` block would gate `pnpm --filter @widgethub/core test -- --run --coverage`. In vitest 5.1.2 the projects model reads coverage only from the root config, so the per-project thresholds are declarative-only. Resolved within the plan's own fallback guidance (keep all five rows as the version-controlled source of truth, TODO-mark the non-ready ones, defer real enforcement to 04-06). The acceptance command exits 0 (no false failure) and baseline tests stay green (95 tests passing).
- **baseline/compute.ts is at 83% branch**, below the 95% gate. Not a 04-01 regression (Phase-2 code); flagged so 04-06 completes baseline's branch tests before activating live enforcement.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **Ready for Wave-2/3/4 (04-02 … 04-06).** All contract shapes, normative const tables, and shared fixtures are importable from `@widgethub/core`; downstream plans implement against them without re-reading source. The core barrel and vitest config are now owned by 04-01 so parallel implementation plans run conflict-free.
- **Blocker for 04-06:** root-wire the five-directory coverage gate into the root `vitest.config.ts` (per-project config is a no-op in vitest 5.1.2) AND complete `baseline/compute.ts` branch tests to 95% before flipping live enforcement on.

## Self-Check: PASSED

All 12 key files verified present on disk; all 3 task commits (`8cd1247`, `8cd4ab7`, `392ff89`) verified in git history.

---
*Phase: 04-salience-engine*
*Completed: 2026-12-16*
