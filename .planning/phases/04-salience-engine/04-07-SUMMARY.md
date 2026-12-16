---
phase: 04-salience-engine
plan: 07
subsystem: engine
tags: [layout-solver, tick-reducer, damping, focus-lock, determinism, tdd]

# Dependency graph
requires:
  - phase: 04-salience-engine
    provides: "04-04 damping reducer (hysteresis/dwell/move-budget) + 04-06 pure tick orchestrator & replay golden"
provides:
  - "assignTiers seeds each non-index-0 tier from the committed w.tier instead of re-classifying from w.score — Stage-4 damping now reaches the rendered layout (CR-01 / ENG-03)"
  - "EngineState.lastLayout: the most recent unlocked solved layout, returned verbatim under focus lock so the board cannot reorder under the user's pointer (CR-02 / ENG-04)"
  - "Two new regression suites: layout dead-band (committed tier survives the solve) + tick changed-board-under-lock (frozen prior layout despite changed scores)"
affects: [04-08, salience-engine, layout, engine]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Committed-tier seed: the solver is a pure projection of w.tier (data installed by the reducer), never re-deriving tier from score — keeps Stage-4 damping observable at the layout output"
    - "Frozen-prior-layout under lock: lastLayout is a pure projection of prior state (no new entropy), preserving ENG-06 determinism/replay byte-identity"

key-files:
  created: []
  modified:
    - packages/core/src/layout/solve.ts
    - packages/core/src/layout/solve.test.ts
    - packages/core/src/engine/types.ts
    - packages/core/src/engine/tick.ts
    - packages/core/src/engine/tick.test.ts

key-decisions:
  - "[04-07] assignTiers seeds from w.tier (the committed/band tier installed by withCommittedTiers), not classifyTier(w.score) — this single line reconnects the whole Stage-4 damping chain (hysteresis/dwell/move-budget) to the rendered output; classifyTier is now unused in solve.ts and its import was removed to satisfy Biome noUnusedImports"
  - "[04-07] EngineState gains lastLayout: Layout | null (null until the first unlocked tick); the unlocked return writes lastLayout: layout, the focus-locked return reads state.lastLayout ?? committed-tier-solve so a cold lock never throws"
  - "[04-07] Golden fixture (engine/__golden__/layout-60.json) deliberately NOT regenerated — deferred to 04-08's terminal task so it is regenerated exactly once after all three blockers (CR-01, CR-02, WR-01) land; the canonical replay board feeds identical scored boards across ticks (prior == current), so lastLayout coincides and the committed-tier seed equals the band tier — byte-identity holds unchanged"
  - "[04-07] The WR-01 header comment in tick.ts (the false 'caller runs scoreBoard, which already applies the ENG-07 overrides' claim) was left UNTOUCHED — 04-08 owns the ENG-07 wiring and the comment correction so they land together"

patterns-established:
  - "Pattern: a pure solver seeds from reducer-installed data (w.tier), never re-classifies — damping decisions survive to the output"
  - "Pattern: focus-lock returns a frozen prior-state projection (lastLayout), proving the anti-nausea safety property without new entropy"

requirements-completed: [ENG-03, ENG-04]

# Metrics
duration: 6 min
completed: 2026-12-16
---

# Phase 4 Plan 7: Reconnect Damping & Freeze Focus-Lock Layout Summary

**assignTiers now seeds from the committed tier so Stage-4 damping reaches the layout (CR-01/ENG-03), and EngineState.lastLayout freezes the genuinely prior layout under focus lock so the board cannot reorder under the user's pointer (CR-02/ENG-04).**

## Performance

- **Duration:** ~6 min
- **Started:** 2026-12-16T20:14:00Z
- **Completed:** 2026-12-16T20:20:11Z
- **Tasks:** 2 (both TDD)
- **Files modified:** 5

## Accomplishments

- **CR-01 (ENG-03):** Changed `assignTiers` in `solve.ts` so non-index-0 widgets seed their tier from `w.tier` (the committed/band tier the reducer installed via `withCommittedTiers`) instead of re-classifying from `w.score`. Before this, the carefully-threaded hysteresis → dwell → move-budget chain committed tiers into `EngineState` that the solver then silently discarded — Stage-4 damping had ZERO effect on output. Removed the now-unused `classifyTier` import. Preserved the C1 index-0 hero force, the one-hero-only guard, and the full C3 cap-cascade loop.
- **CR-02 (ENG-04):** Added `lastLayout: Layout | null` to `EngineState` (+ `EMPTY_ENGINE_STATE` initializer). The unlocked tick now records `lastLayout: layout` on the returned state; the focus-locked tick returns `state.lastLayout ?? solveLayout(withCommittedTiers(...))`, so a focus-locked tick returns the byte-identical PRIOR layout even when this tick's scored board changed — and a cold lock (no prior layout yet) still falls back to a committed-tier solve without throwing.
- **Seven new regression tests** (4 in `solve.test.ts`, 3 in `tick.test.ts`); full core suite 358 green (was 351), `tsc -b` clean, Biome clean on all five modified files, 95% per-directory branch-coverage gate holds, and the replay golden byte-identity is preserved with no regeneration.

## Task Commits

Each task was committed atomically (TDD: test → feat):

1. **Task 1 (CR-01) RED:** `229b03b` test — failing dead-band regression (committed tier must survive the solve)
2. **Task 1 (CR-01) GREEN:** `f2bf6c6` feat — assignTiers seeds from committed tier; classifyTier import removed
3. **Task 2 (CR-02) RED:** `52466cb` test — failing changed-board-under-lock regression
4. **Task 2 (CR-02) GREEN:** `f40cdeb` feat — EngineState.lastLayout freezes the prior layout under focus lock

## Files Created/Modified

- `packages/core/src/layout/solve.ts` — `assignTiers` line `let tier = classifyTier(w.score, TIER_SPECS);` → `let tier = w.tier;` with a CR-01 rationale comment; `classifyTier` dropped from the `./tiers.js` import (`specForTier` retained for the cascade). C1 hero force + one-hero guard + C3 cap-cascade all preserved verbatim.
- `packages/core/src/layout/solve.test.ts` — new `CR-01` describe with 4 tests: dead-band primary survives (score 0.34, tier primary); index-0 forced hero under a shelved committed tier; non-top committed hero demoted to primary; C3 cap-cascade fires from the committed tier (5th primary → standard).
- `packages/core/src/engine/types.ts` — `EngineState.lastLayout: Layout | null` field (with ENG-04 doc comment) + `lastLayout: null` in `EMPTY_ENGINE_STATE`. `Layout` import already present.
- `packages/core/src/engine/tick.ts` — focus-lock return now `const frozen = state.lastLayout ?? solveLayout(withCommittedTiers(inputs.scored, state.tierByWidget));` (inlined the former standalone `priorScored`); unlocked return now carries `lastLayout: layout`. WR-01 header comment left untouched (04-08 owns it).
- `packages/core/src/engine/tick.test.ts` — new `CR-02` tests inside the existing focus-lock describe: changed (reversed) board under lock returns byte-identical prior layout; unlocked path records `state.lastLayout` deep-equal to the returned layout; cold lock falls back without throwing and commits nothing.

## Decisions Made

- **Golden fixture NOT regenerated (deliberate).** `replay.test.ts` still asserts against the current `__golden__/layout-60.json` and passes unchanged, because the canonical replay feeds identical scored boards across ticks (prior == current), so `lastLayout` coincides with the fresh solve and the committed-tier seed equals the band tier. Regeneration is 04-08's terminal task, run exactly once after CR-01, CR-02, and WR-01 all land.
- **WR-01 header comment left wrong-but-untouched.** The false "caller runs scoreBoard, which already applies the ENG-07 overrides" claim in `tick.ts` lines 7-9 is 04-08's to correct alongside the actual ENG-07 wiring, so the comment is never transiently wrong in a different way.
- **`classifyTier` import removal is mandatory, not cosmetic** — Biome `noUnusedImports` is an error-level rule, so leaving it would fail the lint gate.

## Deviations from Plan

None - plan executed exactly as written. Both tasks followed the specified RED → GREEN TDD flow with the exact file edits, grep acceptance criteria, and verification commands in the plan.

## Issues Encountered

- **node_modules absent in the fresh worktree.** `pnpm --filter @widgethub/core test` failed with `vitest: not found`; resolved with `pnpm install --frozen-lockfile` (planned environment bootstrap, not a code issue).
- **`pnpm --filter @widgethub/core lint` does not exist** — the core package has no `lint` script; lint is the root `biome check`. Ran `pnpm exec biome check <files>` on the modified files directly; all clean (exit 0). This is a plan-command-name mismatch, not a code deviation.

## User Setup Required

None - no external service configuration required. All work is pure in-memory engine logic in `packages/core`; no IO, network, DOM, or env vars touched.

## Known Stubs

None. No hardcoded empty values, placeholder text, or unwired data sources were introduced — both changes are concrete logic fixes with real assertions.

## Threat Surface

No new trust boundaries or attack surface (per the plan's threat register T-04-30/31/13). The changes introduce no ambient clock/entropy: `assignTiers` reads only `w.tier` (reducer data), and the focus-lock path is a pure projection of prior state. Determinism/purity is re-proven by the replay byte-identity assertion (still green) and the Biome no-ambient-clock lint gate. CR-02 is the direct fix for the registered anti-nausea safety property ("furniture does not move while someone is sitting on it"), proven by the changed-board regression test.

## Next Phase Readiness

- CR-01 (ENG-03) and CR-02 (ENG-04) are closed and observable at the layout output.
- **04-08 is unblocked and owns the terminal tasks:** WR-01 (ENG-07 override wiring + the tick.ts header-comment correction) and the single golden-fixture regeneration after all three blockers land.
- Core suite green (358), tsc clean, lint clean, 95% per-directory branch gate intact, replay byte-identity preserved.

## Self-Check: PASSED

All 5 modified source files and the SUMMARY exist on disk. All 4 task commits (`229b03b`, `f2bf6c6`, `52466cb`, `f40cdeb`) present in git history.

---
*Phase: 04-salience-engine*
*Completed: 2026-12-16*
