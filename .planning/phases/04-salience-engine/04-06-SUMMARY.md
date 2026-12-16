---
phase: 04-salience-engine
plan: 06
subsystem: engine
tags: [engine, tick, determinism, golden-fixture, cold-start, coverage, benchmark, op-count, qual-03, typescript]

# Dependency graph
requires:
  - phase: 04-salience-engine (04-01, Wave 1)
    provides: EngineState/TickInputs/TickResult contract, EMPTY_ENGINE_STATE, TIER_SPECS/BREAKPOINTS, buildBoard60/BOARD_60_SEED, QUAL-03 threshold declarations, the deferred engine-tick-60-widgets-r1 perf row
  - phase: 04-salience-engine (04-02, Wave 2)
    provides: scoreBoard/scoreWidget (salience-ordered WidgetScore[] with ENG-07 overrides + ENG-08 affinity floor), affinityFloorApplies
  - phase: 04-salience-engine (04-03, Wave 2)
    provides: tuning codec/ledger/resolve/sliders (the tuning/ dir backfilled to 95% here)
  - phase: 04-salience-engine (04-04, Wave 3)
    provides: damping reducer (resolveTierWithHysteresis/applyDwell/applyMoveBudget/withTier), solveLayout (C1-C6)
  - phase: 04-salience-engine (04-05, Wave 3)
    provides: rules recipe evaluator (evaluateRecipes/MAX_RECIPE_BOOST), affinity/chronotype/calibrator (rules/ + tuning/ backfilled to 95% here)
  - phase: 02-signals-store-keyless-data
    provides: computeBaselines/mad/robustZ (baseline/ backfilled to 95% here), deriveMetricSamples/DEFAULT_METRIC_DEFS, seededRng/fixedClock ports
provides:
  - "Pure engine tick orchestrator: tick(state, inputs, t0?) -> { state', layout, decompositions } composing score(pre) -> hysteresis -> dwell -> budget -> focus-lock gate -> solveLayout in fixed stage order (ENG-01)"
  - "ENG-06 determinism proof: byte-identical double-replay of the 60-widget board + a committed __golden__/layout-60.json fixture asserted every run (cross-platform contract, T-04-21)"
  - "ENG-10 cold start: coldStartWeights schedule (day0 wD/wQ=0 redistributed to wH/wA; 1-6 disabled; 7-13 wD at 0.5; 14+ full) + coldStartBoard (never a blank board, exactly one hero)"
  - "ENG-02 rolling window: selectRollingWindow (trailing 90-day cap by observedAt, per-metric configurable) preserving the SIG-03 48h-late non-anomaly guarantee"
  - "ENG-09 perf posture: seeded reproducible 60-widget p95 benchmark (reported CI artifact, honest 'not R1' note) + a hardware-independent op-count proxy gate that fails the build; the deferred R1 wall-time row preserved"
  - "QUAL-03 gate LIVE: five-directory (salience/layout/baseline/rules/tuning) 95% branch-coverage thresholds root-wired + enforced by the CI unit job (fails on breach)"
  - "Core public barrel completed: scoreBoard/scoreWidget/overrides, engine runtime (tick/coldStart*/selectRollingWindow), and the rules/ re-export (evaluateRecipes/MAX_RECIPE_BOOST)"
affects: [phase-5-ui, phase-6-instrumentation, engine-worker, replay-corpus, why-overlay, r1-perf-activation]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Pure tick reducer: every number from inputs/state, inputs.now injected (no ambient clock), inputs.rng the only entropy port (unused — scorer/solver are id-tiebreak total orders); replaying (state, inputs) is byte-identical"
    - "Committed golden-layout fixture (JSON) asserted structurally AND by canonical re-serialization; loaded via a native JSON import (NOT node:fs) so packages/core stays free of node builtins"
    - "Honest perf gate: a hardware-independent op-count proxy (placements = W*B) gates the build; wall-time stays a reported, non-gating artifact until a self-hosted R1 runner exists"
    - "Unreachable defensive guards carry documented /* v8 ignore */ pragmas with rationale rather than being faked with impossible inputs (first use of the pragma convention in this codebase)"
    - "QUAL-03 coverage is ROOT-wired: in vitest 5.1.2's projects model, --project selection reads thresholds from the root config, so the gate lives there AND is mirrored in the per-project config as co-located SSOT"

key-files:
  created:
    - packages/core/src/engine/tick.ts
    - packages/core/src/engine/cold-start.ts
    - packages/core/src/engine/window.ts
    - packages/core/src/engine/tick.test.ts
    - packages/core/src/engine/cold-start.test.ts
    - packages/core/src/engine/replay.test.ts
    - packages/core/src/engine/window.test.ts
    - packages/core/src/engine/__golden__/layout-60.json
    - scripts/engine-bench.mjs
  modified:
    - packages/core/src/engine/index.ts
    - packages/core/src/index.ts
    - packages/core/vitest.config.ts
    - vitest.config.ts
    - package.json
    - perf-budgets.json
    - .github/workflows/ci.yml
    - packages/core/tsconfig.test.json
    - packages/core/src/baseline/compute.test.ts
    - packages/core/src/baseline/mad.test.ts
    - packages/core/src/layout/solve.ts
    - packages/core/src/layout/tiers.ts
    - packages/core/src/rules/recipes.ts
    - packages/core/src/rules/recipes.test.ts
    - packages/core/src/tuning/affinity.test.ts
    - packages/core/src/tuning/calibrator.test.ts
    - packages/core/src/tuning/chronotype.test.ts
    - packages/core/src/tuning/codec.test.ts
    - packages/core/src/tuning/ledger.test.ts
    - .gitignore

key-decisions:
  - "tick SEAM: TickInputs.scored carries pre-scored WidgetScore[] (04-01 contract), so scoring (incl. ENG-07 overrides + ENG-08 affinity floor) happens UPSTREAM; tick consumes the pre-scored salience-ordered board and never re-runs scoreBoard — keeps the reducer a pure projection matching the committed engine/types.ts"
  - "Golden fixture regeneration: when an INTENTIONAL engine change alters the layout, regenerate from built dist — `node -e 'import {...} from ./dist/index.js; writeFileSync(__golden__/layout-60.json, JSON.stringify(tick(EMPTY_ENGINE_STATE, {scored: scoreBoard(buildBoard60(BOARD_60_SEED), V1_GLOBAL_WEIGHTS), focusLocked:false, now:1700000000000, rng:seededRng(BOARD_60_SEED), sensoryStill:false, essentialOnly:false}).layout, null, 2)+\"\\n\")' — then commit and justify in the PR"
  - "OP_BOUND = W*B*K = 60*5*2 = 600; the measured op proxy is the placements a real tick emits across all breakpoints (W*B = 300), so the bound has 2x headroom and fails only on a super-linear regression or an unaccounted breakpoint; the number is documented in perf-budgets.json engine-tick-op-count-60.ceiling_ops"
  - "QUAL-03 enforcement path: `pnpm test:core:coverage` (vitest run --project core --coverage) gates via the ROOT vitest.config.ts thresholds (exit 1 on breach, proven by a forced 100%-threshold negative test); the acceptance command `pnpm --filter @widgethub/core test -- --run --coverage` runs all tests with coverage and exits 0 but does NOT gate (vitest-projects CWD/config quirk, confirmed 04-01) — the CI unit job runs the gating form"
  - "Day-0 cold-start weight redistribution: the disabled wD is split evenly (+0.5*wD each) into wH and wA so the keyless board (Horizon + Actionability only) still spans a usable score range and is not uniformly dim"
  - "Unreachable solver/recipe defensive guards use /* v8 ignore */ with documented rationale (negative-col, shelf-floor break, tier ?? fallback, pin-undefined, sort id-tiebreak, recipe never-default) rather than contrived impossible inputs"

patterns-established:
  - "Pattern: the convergence plan composes every prior wave into one pure reducer with a golden fixture any future engine change must consciously update"
  - "Pattern: perf honesty — a reported wall-time artifact + a deterministic gating proxy, never a fake hosted-runner wall-time assertion"

requirements-completed: [ENG-06, ENG-09, ENG-10, ENG-02, QUAL-03]

# Metrics
duration: 35min
completed: 2026-12-16
---

# Phase 4 Plan 6: Engine Convergence — Pure Tick, ENG-06 Golden, ENG-10 Cold Start, ENG-09 Proxy Gate & QUAL-03 Summary

**The whole Phase-4 engine composed into one pure `tick(state, inputs) → { state', layout, decompositions }` reducer with a committed byte-identical golden fixture, an ENG-10 cold start that never renders a blank board, an honest ENG-09 reported-p95-plus-op-count-proxy perf posture, and the five-directory QUAL-03 95%-branch coverage gate flipped ON and enforced in CI.**

## Performance

- **Duration:** ~35 min
- **Started:** 2026-12-16T13:55Z (approx)
- **Completed:** 2026-12-16T14:30Z (approx)
- **Tasks:** 3 (Task 1 + Task 3 TDD; Task 2 build-script)
- **Files modified:** 28 (9 created, 19 modified)

## Accomplishments

- **ENG-01 pure tick orchestrator** (`engine/tick.ts`): composes the full pipeline in fixed stage order — consume the pre-scored salience-ordered board → per-widget hysteresis → dwell → move budget → focus-lock gate → `solveLayout`. On `focusLocked` it discards this tick's tier changes, sets `pendingReflow`, and returns the PRIOR layout (rebuilt from the committed `tierByWidget`); a deferred change commits on the next unlocked/under-budget tick. T0 widgets bypass dwell and are budget-exempt. Pure: no ambient clock/entropy.
- **ENG-06 determinism** (`engine/replay.test.ts` + `__golden__/layout-60.json`): a double-replay of the 60-widget board from `EMPTY_ENGINE_STATE` is byte-identical (layout + state + decompositions), a 12-tick and 20-tick sequence replays identically, and `JSON.stringify(tick(...).layout)` matches the committed golden fixture both structurally and by canonical re-serialization. The golden is loaded via a native JSON import (no `node:fs`) so core stays free of node builtins (boundary gate).
- **ENG-10 cold start** (`engine/cold-start.ts`): `coldStartWeights` implements the ENGINE.md schedule; `coldStartBoard` applies it then scores + solves, guaranteeing a populated one-hero board at day 0 from keyless data (weather/solar/lunar/holiday) using Horizon + Actionability only — a user NEVER faces a blank board (T-04-23).
- **ENG-02 rolling window** (`engine/window.ts`): `selectRollingWindow` picks the trailing 90-day-cap window by `observedAt` (per-metric configurable) before baselining; a 48h-late signal lands on its true segment and does not raise a new anomaly (SIG-03, T-04-25).
- **ENG-09 perf posture** (`scripts/engine-bench.mjs` + `perf-budgets.json`): a seeded 2000-iteration p95 micro-bench emits `engine-bench-result.json` with an honest "not R1" note (reported, not gating); a hardware-independent op-count proxy (300 placements ≤ OP_BOUND 600) FAILS the build on breach; the deferred `engine-tick-60-widgets-r1` wall-time row is preserved and a new enforced `engine-tick-op-count-60` row added.
- **QUAL-03 gate LIVE**: the five-directory 95% branch/functions/lines/statements thresholds are root-wired (and mirrored in the core config) and enforced by the CI `unit` job via `pnpm test:core:coverage` (exit 1 on breach, proven negatively). All five dirs backfilled: salience/layout/baseline/rules at 100% branch, tuning at 98.13%.

## Task Commits

1. **Task 1: pure tick orchestrator + ENG-06 replay/golden + ENG-10 cold start + ENG-02 window** — `911c9bf` (feat)
2. **Task 2: ENG-09 benchmark + op-count proxy gate** — `95bad54` (feat)
3. **Task 3: backfill branch coverage + flip ON the QUAL-03 gate** — `cc3d354` (test)

_Note: Tasks 1 and 3 were TDD (RED golden/coverage failures authored first, then GREEN implementations/tests)._

## Files Created/Modified

- `packages/core/src/engine/tick.ts` — pure tick reducer (score-pre → damp → focus-lock gate → solve)
- `packages/core/src/engine/cold-start.ts` — ENG-10 weight schedule + never-blank board builder
- `packages/core/src/engine/window.ts` — ENG-02 trailing-window selection by observedAt
- `packages/core/src/engine/__golden__/layout-60.json` — committed cross-platform determinism fixture
- `packages/core/src/engine/{tick,cold-start,replay,window}.test.ts` — 30 engine tests
- `scripts/engine-bench.mjs` — seeded p95 bench + op-count proxy gate
- `perf-budgets.json` — enforced op-count row added; R1 row preserved
- `vitest.config.ts` (root) + `packages/core/vitest.config.ts` — QUAL-03 five-dir thresholds (root-wired + mirrored)
- `package.json` — `test:core:coverage` gating script
- `.github/workflows/ci.yml` — unit job runs the gating coverage command; perf job runs the op-count proxy
- `packages/core/tsconfig.test.json` — `resolveJsonModule` + `__golden__` glob for the JSON import
- baseline/layout/rules/tuning test + source files — coverage backfill + documented v8-ignore pragmas
- `packages/core/src/index.ts` — barrel completes scorer + engine runtime + rules re-export

## Final Branch Coverage (QUAL-03)

| Directory | Branch % |
|-----------|----------|
| salience  | 100.00% (25/25) |
| layout    | 100.00% (36/36) |
| baseline  | 100.00% (16/16) |
| rules     | 100.00% (21/21) |
| tuning    | 98.13% (157/160) |

All ≥ 95%. The 3 uncovered tuning branches are the `codec` decoder's `typeof code !== 'string'` untrusted-input guard and two staged-field guards, left as honest defensive code; tuning still clears the 95% gate.

## Decisions Made

See `key-decisions` in frontmatter. Load-bearing: (1) the tick seam consumes pre-scored input; (2) QUAL-03 gates via `pnpm test:core:coverage` (root-config thresholds) — the plan's literal acceptance command exits 0 but does not gate, a documented vitest-projects quirk, so CI runs the gating form; (3) OP_BOUND = 600 (W·B·K) with the measured proxy at 300.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Core barrel did not export `scoreBoard`/scorer runtime**
- **Found during:** Task 1 (generating the golden from the built dist)
- **Issue:** The top-level `@widgethub/core` barrel re-exported only the salience TYPE contract ("scorer lands in Wave 2" stale comment), so `scoreBoard` was not on the public surface — the benchmark and golden generator (which import from `@widgethub/core`) could not resolve it.
- **Fix:** Added `scoreBoard/scoreWidget/applyOverrides/affinityFloorApplies/clamp01/deviationFromZ` to the core barrel's salience block (Task 3 later confirmed the full Phase-4 surface, including the rules re-export it owns).
- **Files modified:** packages/core/src/index.ts
- **Verification:** golden generates; `pnpm typecheck` + `pnpm boundaries` clean.
- **Committed in:** 911c9bf (Task 1)

**2. [Rule 3 - Blocking] `replay.test.ts` node-builtin imports violated `core-no-node-builtins`**
- **Found during:** Task 3 (`pnpm boundaries`)
- **Issue:** Reading the golden via `node:fs`/`node:path`/`node:url` tripped the `core-no-node-builtins` dependency-cruiser rule (packages/core must have no filesystem access, even in tests).
- **Fix:** Load the golden via a native JSON import (`import golden from './__golden__/layout-60.json' with { type: 'json' }`); prove byte-identity by re-serializing the parsed golden through the same canonical formatter. Added `resolveJsonModule` + the `__golden__` glob to `tsconfig.test.json`.
- **Files modified:** packages/core/src/engine/replay.test.ts, packages/core/tsconfig.test.json
- **Verification:** `pnpm boundaries` → no violations; `pnpm run typecheck:clean` → exit 0; replay tests pass.
- **Committed in:** cc3d354 (Task 3)

**3. [Rule 3 - Blocking] Pre-existing calibrator.test.ts readonly-push typecheck error**
- **Found during:** Task 3 (`pnpm run typecheck:clean`)
- **Issue:** `buildImprovableCorpus`/`buildAnomalyCorpus` (committed by 04-05) declared `const verdicts: VerdictCorpus['verdicts'] = []` (readonly) then `.push`, which fails a full `tsc -b --clean --force` (the error was masked by the incremental cache; confirmed present at base commit bc02dd6, so pre-existing, not caused by this plan).
- **Fix:** Typed the two local accumulators as mutable `HeroVerdict[]` (the pattern the fixture's own `buildVerdictCorpus` already uses), imported `HeroVerdict`.
- **Files modified:** packages/core/src/tuning/calibrator.test.ts
- **Verification:** `pnpm run typecheck:clean` → exit 0.
- **Committed in:** cc3d354 (Task 3)

**4. [Rule 2 - Missing Critical] Coverage backfill extended beyond baseline/ to layout/rules/tuning**
- **Found during:** Task 3 (first `--coverage` run)
- **Issue:** The plan scoped Task 3's backfill to `baseline/` (per the prior-wave hand-off), but a direct coverage run showed layout (87.71%), rules (81.81%), AND tuning (81.87%) were ALSO below the 95% gate. The QUAL-03 gate — the entire point of this plan — cannot activate unless ALL five directories pass.
- **Fix:** Added targeted edge-path tests across rules (negative-boost clamp, missing-window defaults), tuning (codec decoder hardening, ledger intake diff/rollback, chronotype window order, affinity carry-forward/clamp, calibrator empty/no-verdict/shelved paths), and layout; v8-ignored the genuinely unreachable defensive guards with documented rationale.
- **Files modified:** rules/recipes.{ts,test.ts}, layout/{solve,tiers}.ts, tuning/{affinity,calibrator,chronotype,codec,ledger}.test.ts
- **Verification:** `pnpm test:core:coverage` → exit 0, all five dirs ≥95%.
- **Committed in:** cc3d354 (Task 3)

---

**Total deviations:** 4 auto-fixed (3 blocking, 1 missing-critical).
**Impact on plan:** All necessary to activate the gate and keep core node-builtin-free. No scope creep beyond making the QUAL-03 gate real. One pre-existing out-of-scope item (the 2 `suppressions/unused` lint errors) re-encountered and logged.

## Threat Flags

None — no new network/auth/file/schema surface introduced. All threats in the plan register (T-04-21/22/23/24/25) are mitigated as planned.

## Issues Encountered

- **vitest-projects coverage governance (continued from 04-01).** The gate only fires when vitest resolves `--project core --coverage` against the ROOT config (`pnpm test:core:coverage`), not via the `pnpm --filter` form that runs with the package CWD. Resolved by root-wiring the thresholds (mirrored in the core config as co-located SSOT) and pointing the CI unit job at the gating command; negative-tested by forcing a 100% threshold and confirming exit 1.
- **Pre-existing `pnpm lint` failure (out of scope).** `pnpm lint` exits 1 with 2 `suppressions/unused` errors on the `biome-ignore noDefaultExport` comments in the vitest config files — present at base commit, documented in deferred-items.md, owned by a dedicated lint-hygiene pass. This plan's own new files + the core barrel export-sorter are biome-clean; the error count is unchanged.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- **Ready for Phase 5 (UI engine worker).** `tick` is the pure reducer the worker will drive; the worker is where wall-time enters (as `inputs.now`), preserving core purity. The focus-lock boolean is computed by the Phase-5 UI and passed in.
- **Phase-6 hand-offs:**
  - **Live verdict feed:** the hero-precision telemetry + replay corpus (calendar-gated, already collecting) feed `heroPrecisionOnReplay`; the engine is ready to be gated by the replay corpus once seeded.
  - **`pnpm test:replay` replay-corpus gate:** the CI `replay` job is still the deferred comment block in ci.yml (Phase 6 / QUAL-02 owns it); the golden fixture here is the per-change determinism anchor until the corpus runner lands.
  - **R1 wall-time activation:** the `engine-tick-60-widgets-r1` budget (ceiling 6 ms) stays `deferred` until a self-hosted R1 runner exists; the benchmark already emits the reported p95 to activate it mechanically then.
- **No blockers introduced.** The only non-passing gate is the pre-existing `pnpm lint` suppressions error (deferred-items.md).

## Self-Check: PASSED

---
*Phase: 04-salience-engine*
*Completed: 2026-12-16*
