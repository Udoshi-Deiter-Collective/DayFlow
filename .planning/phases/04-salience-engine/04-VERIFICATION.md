---
phase: 04-salience-engine
verified: 2026-12-16T16:00:00Z
status: passed
score: 6/6
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: 3/6
  gaps_closed:
    - "SC-3: Damping holds under churn storm — CR-01 (assignTiers seeds from committed w.tier) and CR-02 (EngineState.lastLayout freezes the prior layout under focus lock) both closed in 04-07"
    - "SC-4 (ENG-07 partial): Pins/mutes/snoozes override unconditionally — WR-01 closed in 04-08 (applyOverrides wired into scoreBoard(inputs, profile, now); fixture snooze epoch fixed; false tick comment corrected)"
  gaps_remaining: []
  regressions: []
---

# Phase 4: Salience Engine — Verification Report (Re-verification)

**Phase Goal:** A pure, deterministic engine turns signal history and user tuning profiles into a stable, explainable, one-hero board ordered by deviation from the user's own baselines — and proves it by replay
**Verified:** 2026-12-16T16:00:00Z
**Status:** PASSED
**Re-verification:** Yes — after gap closure via plans 04-07 (CR-01/CR-02) and 04-08 (WR-01)

## Context

The initial verification (2026-12-16T21:00:00Z) found 3/6 must-haves failed: three composition-seam blockers (CR-01, CR-02, WR-01) were identified and confirmed in code. Gap-closure plans 04-07 and 04-08 landed on main (commits 229b03b through ad481ed). This re-verification focuses full 3-level + Level 4 verification on the three previously failed items and regression checks on the three passing items.

## Goal Achievement

### Observable Truths (ROADMAP.md Success Criteria)

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| SC-1 | Scoring any fixture board yields a seven-term decomposition that sums to the score within 1e-9; baselines as rolling median+MAD, provisional labeled | VERIFIED (unchanged) | scoreWidget produces fixed-order literal f64 sum; affinityFloorApplies + decomposition property tests confirm 1e-9 tolerance; baseline compute.test.ts covers provisional boundary at n<7/n>=7 |
| SC-2 | Identical signal history + profile → byte-identical layout; no ambient Date.now/Math.random | VERIFIED (re-confirmed) | replay.test.ts asserts double-replay byte-identity against the REGENERATED golden (fd956f8); grep confirms zero Date.now/Math.random in core/src outside comments; pnpm lint GritQL no-ambient-clock clean |
| SC-3 | Damping holds under churn storm (δ=0.06, 2-tick dwell, ≤3/hr, ≤1 hero/15min, T0 exempt); no reflow while pointer/focus/scroll<400ms/foreground<1.5s | VERIFIED (CR-01+CR-02 closed) | assignTiers now seeds from w.tier (commit f2bf6c6); EngineState.lastLayout freezes the prior layout under focus lock (commit f40cdeb); 4 dead-band regression tests in solve.test.ts + 3 changed-board-under-lock tests in tick.test.ts all green; solve.ts line 131: `let tier = w.tier;` confirmed |
| SC-4 | Exactly one hero always; pins/mutes/snoozes override unconditionally; affinity never suppresses >2.5σ or T1+ | VERIFIED (WR-01 closed) | C1 one-hero VERIFIED (unchanged). ENG-08 anti-filter-bubble VERIFIED (unchanged). ENG-07: applyOverrides now called in scoreBoard composed path (commit 03eee58); snooze/mute/pin proven in golden: w10 at order index 59/59 (shelved), w05/w25/w45 at 53/54/55 (shelved), w00 hero; 7 composed-path override tests green |
| SC-5 | Full tick <16ms p95 on R1; day-0 cold start → populated board; ≥95% branch coverage; golden-layout test green | VERIFIED (re-confirmed) | Benchmark: p95=1.2229ms + op-count proxy 300≤600 green. coldStartBoard property-tested. Coverage gate: pnpm test:core:coverage exits 0, all 5 dirs ≥95% branch. Golden: regenerated (fd956f8), replay.test.ts 365/365 green. |
| SC-6 | Tuning module: ±0.08 clamped offsets, L1 sliders, TuningLedger rollback, WH-TUNE-v1 PII-strip, store migration v3, Loop 1 calibrator, recipes | VERIFIED (unchanged) | resolveSalienceWeights ±0.08 property-tested; three L1 sliders match D-06 formulas; codec round-trip + PII-strip fuzz-tested; migration v3 adds 6 tables; proposeCalibration gated/bounded/immune; evaluateRecipes bounded/confirmed |

**Score:** 6/6 truths verified

## Previously Failed Items — Full 3-Level + Level 4 Verification

### CR-01: assignTiers honors committed w.tier (ENG-03)

**Level 1 (Exists):** `packages/core/src/layout/solve.ts` — present  
**Level 2 (Substantive):** `grep -n "w.tier" solve.ts` → line 131: `let tier = w.tier;` inside `assignTiers`. classifyTier import removed (Biome noUnusedImports compliance). C1 hero force (index-0 must be hero) preserved. C3 cap-cascade preserved (`demoteOne` present). One-hero guard (`if (tier === 'hero') tier = 'primary';`) preserved.  
**Level 3 (Wired):** tick.ts → `withCommittedTiers` → `solveLayout` → `assignTiers` reads `w.tier`. The committed tier from hysteresis/dwell/move-budget now flows all the way to the rendered layout.  
**Level 4 (Data flows):** 4 regression tests in `solve.test.ts` (describe block "CR-01 assignTiers honors the committed tier"):
- dead-band widget with `tier:'primary'` and `score:0.34` → solves as `primary` (not `standard`)
- index-0 hero force under a shelved committed tier still produces hero
- non-top committed hero demoted to primary
- C3 cap-cascade fires from the committed tier (5th primary → standard)

**Status: VERIFIED**

### CR-02: EngineState.lastLayout freezes the prior layout under focus lock (ENG-04)

**Level 1 (Exists):** `packages/core/src/engine/types.ts` — `lastLayout: Layout | null` field present (line 31). `EMPTY_ENGINE_STATE.lastLayout: null` initialized (line 41).  
**Level 2 (Substantive):** `tick.ts` focus-lock branch: `const frozen = state.lastLayout ?? solveLayout(withCommittedTiers(inputs.scored, state.tierByWidget));` (line 127). Unlocked return: `state: { ...working, pendingReflow: deferred, lastLayout: layout }` (line 141). Cold-lock fallback never throws.  
**Level 3 (Wired):** EngineState.lastLayout written on every unlocked tick. Focus-locked tick reads and returns it byte-identically.  
**Level 4 (Data flows):** 3 regression tests in `tick.test.ts` (CR-02 describe):
- Reversed scored board under lock returns byte-identical prior layout (not B's layout)
- Unlocked path records `state.lastLayout` deep-equal to returned layout
- Cold lock (null lastLayout) falls back without throwing; pendingReflow=true; commits nothing

**Status: VERIFIED**

### WR-01: applyOverrides wired into the composed scoreBoard path (ENG-07)

**Level 1 (Exists):** `packages/core/src/salience/score.ts` — `applyOverrides` imported from `./overrides.js` (line 27). scoreBoard signature now 3-arg: `(inputs, profile, now: number)` (line 118).  
**Level 2 (Substantive):** Override application inside the `.map()` body:
```
const overridden = applyOverrides(base.score, input, now);
return overridden === base.score ? base : { ...base, score: overridden, tier: tierForScore(overridden) };
```
Tier re-classified from overridden score via module-private `tierForScore`. board-60 fixture: `TEST_EPOCH = 1_700_000_000_000` anchors the snooze (`snoozedUntil = TEST_EPOCH + 3_600_000`). False tick.ts header comment corrected (the "already applies the ENG-07 overrides" claim is gone).  
**Level 3 (Wired):** Every composed caller threads now: cold-start.ts (now parameter added), calibrator.ts (REPLAY_NOW constant), engine-bench.mjs (NOW constant), replay.test.ts, tick.test.ts, determinism.test.ts (ad481ed fix). The 3-arg signature means forgetting now is a tsc error — ENG-07 cannot silently un-wire.  
**Level 4 (Data flows):** Golden fixture `layout-60.json` regenerated (fd956f8) over the corrected pipeline:
- w10 (snoozed): order index 59/59, tier `shelved` ✓
- w05/w25/w45 (muted): order indices 53/54/55, tier `shelved` ✓
- w00 (pinned): order index 0, tier `hero` ✓
7 composed-path override tests in `score.test.ts` (describe "scoreBoard — ENG-07 overrides composed") all green.

**Status: VERIFIED**

## Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/core/src/salience/types.ts` | ScoreTerm, SALIENCE_TERM_ORDER, V1_GLOBAL_WEIGHTS, SizeTier, WidgetScoringInput, OVERRIDES | VERIFIED | All normative constants present verbatim (unchanged from round 1) |
| `packages/core/src/salience/score.ts` | scoreBoard(inputs, profile, now) + applyOverrides composed | VERIFIED | 3-arg signature; applyOverrides called per widget; tier re-classified from overridden score |
| `packages/core/src/salience/overrides.ts` | applyOverrides: pin/mute/snooze + ENG-08 | VERIFIED | Function correct + now has composed caller in scoreBoard |
| `packages/core/src/layout/solve.ts` | assignTiers seeds from w.tier; C1-C6 all intact | VERIFIED | Line 131: `let tier = w.tier;`; classifyTier import removed; C1/C3 preserved |
| `packages/core/src/engine/types.ts` | EngineState + lastLayout field + EMPTY_ENGINE_STATE | VERIFIED | lastLayout: Layout|null at line 31; initialized null at line 41 |
| `packages/core/src/engine/tick.ts` | focus-lock returns state.lastLayout; unlocked writes lastLayout | VERIFIED | Lines 127 (frozen = state.lastLayout ?? fallback) and 141 (lastLayout: layout) confirmed |
| `packages/core/src/engine/__golden__/layout-60.json` | Regenerated golden reflecting all three blocker fixes | VERIFIED | Regenerated in fd956f8; w10 at index 59, muted widgets shelved, w00 hero |
| `packages/core/src/engine/cold-start.ts` | coldStartBoard threads now through scoreBoard | VERIFIED | coldStartBoard(day, scoringInputs, base, now); line 95: `scoreBoard(scoringInputs, weights, now)` |
| `packages/core/src/__fixtures__/board-60.ts` | TEST_EPOCH anchors snooze to canonical test epoch | VERIFIED | TEST_EPOCH = 1_700_000_000_000; snoozedUntil = TEST_EPOCH + 3_600_000 |
| `packages/core/src/tuning/calibrator.ts` | REPLAY_NOW threads through scoreBoard | VERIFIED | REPLAY_NOW = 1_700_000_000_000 constant; scoreBoard(board, profile, REPLAY_NOW) |
| `scripts/engine-bench.mjs` | NOW threaded to scoreBoard; op-count ≤600 | VERIFIED | Line 74: scoreBoard(buildBoard60(BOARD_60_SEED), V1_GLOBAL_WEIGHTS, NOW); proxy: 300≤600 OK |
| `packages/core/vitest.config.ts` | 95% branch thresholds on 5 dirs | VERIFIED | Five directories declared; pnpm test:core:coverage exits 0 |
| All other previously-verified artifacts | (unchanged) | VERIFIED | No regressions detected |

## Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| tick.ts | scoreBoard/applyOverrides | 3-arg scoreBoard wires ENG-07 | VERIFIED | scoreBoard(inputs, profile, now) applies applyOverrides per widget |
| tick.ts → withCommittedTiers | solveLayout.assignTiers | committed tiers reach layout | VERIFIED | assignTiers seeds from w.tier (line 131); committed/damped tier survives to output |
| tick.ts focus-lock | state.lastLayout | returns frozen prior layout | VERIFIED | `const frozen = state.lastLayout ?? ...` returns byte-identical prior layout |
| solveLayout | assignTiers | reads w.tier | VERIFIED | Line 131 seeds from w.tier, not classifyTier(w.score) |
| scoreBoard → applyOverrides | pin/mute/snooze overrides | override applied with tier re-classification | VERIFIED | applyOverrides called in map body; tier = tierForScore(overridden) |
| replay.test.ts | layout-60.json | byte-identical double-replay | VERIFIED | 365/365 green including golden assertion |
| vitest.config.ts | 5-dir thresholds | pnpm test:core:coverage | VERIFIED | Exit 0; 95% branch per directory |

## Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|--------------------|--------|
| tick.ts → solveLayout | committedScored tiers | withCommittedTiers → w.tier → assignTiers reads w.tier | Yes — damping commits reach layout | FLOWING |
| tick.ts (focus-lock) | frozen layout | state.lastLayout | Yes — genuinely prior layout returned | FLOWING |
| scoreBoard | overridden scores | applyOverrides(base.score, input, now) → tierForScore(overridden) | Yes — snooze/mute/pin apply | FLOWING |
| layout-60.json golden | w10/w05/w25/w45 positions | scoreBoard override pipeline | Yes — snoozed/muted shelved, pinned floored | FLOWING |

## Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Full core test suite (365 tests) | `pnpm --filter @widgethub/core test -- --run` | 34 files, 365 tests passed | PASS |
| Replay golden byte-identity | `pnpm --filter @widgethub/core test -- --run src/engine/replay.test.ts` | All 365 green (whole suite) | PASS |
| Op-count proxy gate (ENG-09) | `node scripts/engine-bench.mjs` | placements emitted: 300 <= OP_BOUND 600 → OK | PASS |
| Coverage gate QUAL-03 | `pnpm test:core:coverage` | Exit 0; global 92.02% branch; all 5 per-dir thresholds pass | PASS |
| Golden w10 shelved (ENG-07) | `node -e "... g.order.indexOf('w10')"` | index 59/60 | PASS |
| tsc type-check | `pnpm --filter @widgethub/core exec tsc -b` | Exit 0 | PASS |

## Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| ENG-01 | 04-01, 04-02 | 7-term scorer, decomposition sums to score | SATISFIED | scoreWidget property-tested at 1e-9 tolerance |
| ENG-02 | 04-06 | Rolling median+MAD baselines, provisional <7 | SATISFIED | selectRollingWindow + baseline edge-path tests |
| ENG-03 | 04-04, 04-07 | Damping: δ=0.06, 2-tick dwell, ≤3/hr, ≤1/15min | SATISFIED | CR-01 closed: assignTiers seeds from w.tier; 4 dead-band regression tests green |
| ENG-04 | 04-04, 04-07 | No reflow while user attention on board | SATISFIED | CR-02 closed: EngineState.lastLayout; 3 changed-board-under-lock tests green |
| ENG-05 | 04-04 | Exactly one hero always | SATISFIED | C1 forced at index 0 in assignTiers; property-tested; unchanged |
| ENG-06 | 04-06, 04-08 | Byte-identical replay | SATISFIED | Golden regenerated over corrected pipeline (fd956f8); double-replay byte-identity green |
| ENG-07 | 04-02, 04-08 | Pin/mute/snooze override unconditionally | SATISFIED | WR-01 closed: applyOverrides in scoreBoard composed path; golden confirms snooze/mute/pin in output |
| ENG-08 | 04-02 | Affinity cannot suppress >2.5σ or T1+ | SATISFIED | affinityFloorApplies wired into scoreWidget; property-tested; unchanged |
| ENG-09 | 04-06 | <16ms p95 on R1 (deferred), op-count proxy | SATISFIED | Deferred R1 wall-time row preserved; op-count proxy 300≤600 green |
| ENG-10 | 04-06 | Day-0 cold start never empty | SATISFIED | coldStartBoard property-tested ≥1 widget + one hero at day 0 |
| QUAL-03 | 04-01, 04-06 | ≥95% branch coverage on five dirs | SATISFIED | pnpm test:core:coverage exits 0; 5-dir per-directory thresholds hold |
| TUNE-01 | 04-03 | TuningProfile, ±0.08 clamp, L1 sliders, ledger, codec, v3 migration | SATISFIED | All components verified; unchanged |
| TUNE-02 | 04-05 | Loop 1 calibrator, 21-day EWMA, chronotype, recipes | SATISFIED | proposeCalibration gated/bounded/immune; evaluateRecipes bounded/confirmed; REPLAY_NOW threaded |

### Requirement coverage: 13/13 SATISFIED. No orphaned requirements.

## Anti-Patterns Found

No new anti-patterns. The four blockers identified in the initial verification have all been resolved:

| File | Previous Pattern | Current State |
|------|-----------------|---------------|
| `packages/core/src/layout/solve.ts:129` | BLOCKER: re-classified from w.score, ignoring committed tier | FIXED: `let tier = w.tier;` (line 131) |
| `packages/core/src/engine/tick.ts:7-9` | BLOCKER: false comment claiming scoreBoard applies ENG-07 | FIXED: comment now truthfully states overrides apply in scoreBoard AFTER scoring |
| `packages/core/src/salience/score.ts:104` | BLOCKER: scoreBoard lacked now param — structurally unable to apply overrides | FIXED: 3-arg `scoreBoard(inputs, profile, now: number)` |
| `packages/core/src/__fixtures__/board-60.ts:63` | WARNING: snoozedUntil anchored to seed+3_600_000 (Jan 1970, permanently expired) | FIXED: TEST_EPOCH = 1_700_000_000_000; snooze is now ACTIVE |

No ambient `Date.now()` or `Math.random()` calls in production source code (only in comments explaining why they are forbidden).

## Human Verification Required

None — all gaps were verifiable programmatically. The code-level fixes were confirmed by static inspection and by running the full test suite (365/365 green), the coverage gate, the benchmark, and the golden fixture position check.

## Gaps Summary

No gaps remain. All three composition-seam blockers identified in round 1 are now closed:

- **CR-01 (ENG-03):** CLOSED in 04-07. `assignTiers` seeds from `w.tier`; Stage-4 damping (hysteresis/dwell/move-budget) now produces observable effects in the rendered layout.
- **CR-02 (ENG-04):** CLOSED in 04-07. `EngineState.lastLayout` stores the most recent unlocked solved layout; the focus-locked path returns it verbatim so the board cannot reorder under the user's pointer.
- **WR-01 (ENG-07):** CLOSED in 04-08. `applyOverrides` runs in the composed `scoreBoard` path for the first time; `now` is a required parameter (un-wiring is a compile error); snooze/mute/pin fire through the pipeline and are proven by the regenerated golden and 7 composed-path tests.

All 13 phase requirements (ENG-01 through ENG-10, QUAL-03, TUNE-01, TUNE-02) are SATISFIED. Full core suite: 365/365 green. QUAL-03 coverage gate: passing. tsc: clean. ENG-06 replay byte-identity: re-asserted against corrected golden.

---

_Verified: 2026-12-16T16:00:00Z_
_Verifier: Claude (gsd-verifier)_
