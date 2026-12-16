---
phase: 04-salience-engine
reviewed: 2026-12-16T20:41:45Z
depth: standard
files_reviewed: 14
files_reviewed_list:
  - packages/core/src/engine/cold-start.test.ts
  - packages/core/src/engine/cold-start.ts
  - packages/core/src/engine/__golden__/layout-60.json
  - packages/core/src/engine/replay.test.ts
  - packages/core/src/engine/tick.test.ts
  - packages/core/src/engine/tick.ts
  - packages/core/src/engine/types.ts
  - packages/core/src/__fixtures__/board-60.ts
  - packages/core/src/layout/solve.test.ts
  - packages/core/src/layout/solve.ts
  - packages/core/src/salience/score.test.ts
  - packages/core/src/salience/score.ts
  - packages/core/src/tuning/calibrator.ts
  - scripts/engine-bench.mjs
findings:
  critical: 0
  warning: 3
  info: 6
  total: 9
status: issues_found
---

# Phase 4: Code Review Report (re-review after gap closure)

**Reviewed:** 2026-12-16T20:41:45Z
**Depth:** standard
**Files Reviewed:** 14
**Status:** issues_found

## Summary

Re-review of the 14 files changed by gap-closure plans 04-07 (CR-01, CR-02) and 04-08 (WR-01). Verification went beyond presence of the fixes: the diff against `cda1083` was inspected line-by-line, the damping/override/tier-spec modules the changed code calls into were cross-read, and the full core suite (365 tests, 34 files), `tsc --noEmit`, and determinism greps (`Date.now`/`Math.random`/`any`) were run — all clean.

**All three prior findings are soundly fixed:**

- **CR-01 (damping disconnected from layout)** — `assignTiers` (solve.ts:131) now seeds from `w.tier` as installed by `withCommittedTiers`, never re-classifying from score. C1 is preserved (index 0 forced hero, non-top committed heroes demoted to primary) and the C3 cap-cascade still fires from the committed tier. Four targeted regression tests cover dead-band retention, C1 forcing, hero demotion, and cap cascade (solve.test.ts:186-238).
- **CR-02 (focus lock re-solved instead of freezing)** — `EngineState.lastLayout` (types.ts:31) records the most recent unlocked solve; a locked tick returns it verbatim (tick.ts:125-133), with a committed-tier solve as the documented cold-lock fallback. The changed-board-under-lock regression (tick.test.ts:96-106) proves the board cannot reorder under the pointer, and the locked branch correctly spreads from `state` (not `working`), so the locked tick's damping/budget spends are genuinely discarded.
- **WR-01 (applyOverrides never called)** — `scoreBoard(inputs, profile, now)` (score.ts:115-129) now applies the ENG-07 overrides after scoring with a *required* `now` (a dropped `now` is a type error at every call site — cold-start, calibrator, bench, and all tests were updated). Tier is re-derived from the overridden score; precedence (snooze > mute > pin, T0 mute carve-out) is verified by seven composed tests, and the golden fixture was consciously regenerated over the override-wired pipeline (muted widgets cap at the compact band then cascade to shelved under caps; snoozed w10 sorts last at score 0 — the golden is internally consistent with the tier caps).

No critical issues. Three warnings: a hero-budget detection gap that CR-01 made load-bearing, a Why-overlay contract gap the WR-01 fix opens, and a perf gate that cannot detect what its comments claim. The rest is documentation drift and minor hardening.

## Warnings

### WR-01: Hero-change budget detection is disconnected from the rendered hero

**File:** `packages/core/src/engine/tick.ts:83-84, 109, 151-158`
**Issue:** The ≤1-hero-change/15-min clamp (ENG-03) detects a hero change via `priorHeroId = findCommittedHero(state)` and charges it only when the salience-top widget commits a tier change that tick. This diverges from the actually rendered hero in two ways:

1. `findCommittedHero`'s claim that "there is at most one hero in committed state (the solver enforces C1)" is incorrect. Committed tiers come from `resolveTierWithHysteresis`, which is pure band classification — any number of widgets scoring above 0.82+δ commit `'hero'` into `tierByWidget`. The solver demotes the extras in the *layout* but never writes back to state, so `findCommittedHero` returns an insertion-order-first widget that may not be the rendered hero.
2. The rendered hero is always `scored[0]` (C1-forced regardless of committed tier). A hero swap caused purely by a salience reorder — with no tier-change commit on the new hero that tick — never passes through `applyMoveBudget` at all, so the 15-minute hero clamp is silently bypassed. Conversely, the top widget committing an unrelated tier change (its committed tier catching up to its band) is charged as a hero change when the rendered hero never moved.

This logic predates the gap closure, but CR-01 made it load-bearing: budget deferrals now actually reach the rendered layout, so miscounted hero charges now defer real tier changes.
**Fix:** Use the artifact CR-02 just introduced — the true prior rendered hero is `state.lastLayout?.heroId`. Detect the hero change at board level, not per-commit:

```ts
const nextHeroId = inputs.scored[0]?.widgetId;
const priorHeroId = state.lastLayout?.heroId; // the genuinely rendered prior hero
const heroChanged =
  nextHeroId !== undefined && priorHeroId !== undefined && nextHeroId !== priorHeroId;
```

and charge/gate `heroChanged` once per tick against `lastHeroChangeAt` (deferring the reorder, e.g. by holding the prior layout, when the window is hot) rather than only inside a widget's tier-commit path. `findCommittedHero` and its incorrect at-most-one-hero comment can then be deleted.

### WR-02: Overridden widgets carry a decomposition that no longer explains their score, with no override marker

**File:** `packages/core/src/salience/score.ts:120-127` (and `engine/tick.ts:143`, which forwards it)
**Issue:** The WR-01 fix replaces `score` (and re-derives `tier`) when an override fires, but `decomposition` still sums to the pre-override raw and `WidgetScore` carries no indication an override was applied. A snoozed would-be hero now reports `score: 0, tier: 'shelved'` with a seven-term decomposition summing to ~1.0. tick.ts documents that "decompositions are carried through verbatim so the Why overlay reads the real numbers (WH-009)" — for snoozed/muted/pinned widgets the real number the board shows is the overridden score, and the overlay has no way to explain the gap or even detect it. Not a current crash (the overlay is Phase 5), but a contract gap created by this fix that will surface as a bug the moment the overlay renders.
**Fix:** Mark the override on the output so the overlay can explain it, e.g.:

```ts
export interface WidgetScore {
  // ...
  readonly overrideApplied?: 'snooze' | 'mute' | 'pin';
}
```

populated in `scoreBoard` when `overridden !== base.score` (have `applyOverrides` return which rule won). At minimum, document on `WidgetScore.decomposition` that it is pre-override and that overlay consumers must re-check the input override flags.

### WR-03: The op-count "gate" cannot detect the algorithmic regressions its comments claim

**File:** `scripts/engine-bench.mjs:59-70, 82-90`
**Issue:** The gate's derivation comment states "an O(W²) packer would blow past 600 immediately." It would not: `measureOpCount` counts *emitted placements*, and the solver emits exactly one placement per widget per breakpoint (W·B = 300) no matter how much work it performs to place them. An accidentally quadratic `firstFreeOrigin`/`fits` scan still emits 300 placements and passes the gate. As written, the gate only catches an added breakpoint, a widget-count change, or duplicate placements — it is an output-cardinality invariant, not an op-count proxy. Pre-existing (only the `scoreBoard` call changed in this diff), but the file advertises it as the honest hardware-independent regression gate, which gives CI a false sense of safety — the very thing T-04-22 warns against.
**Fix:** Either instrument real work — e.g., a debug hook or build flag that counts `fits()` cell probes inside `firstFreeOrigin` and bound *that* (probes scale super-linearly under an O(W²) regression) — or re-document the gate honestly as a structural-output invariant (placements == W·B exactly, breakpoints == 5) and drop the O(W²) claim here and in `perf-budgets.json`'s description.

## Info

### IN-01: Stage-4 damping loop runs and is fully discarded on focus-locked ticks

**File:** `packages/core/src/engine/tick.ts:89-133`
**Issue:** The per-widget hysteresis → dwell → budget loop executes before the focus-lock gate, but the locked branch spreads from `state` and ignores `working`/`deferred` entirely — ~180 damping calls of dead computation per locked tick, plus a latent trap if a future edit reaches for `working` inside the locked branch.
**Fix:** Hoist the `if (inputs.focusLocked)` gate above the damping loop. Behavior-identical (verified: nothing from the loop is consumed under lock), and the stage comment already describes the gate as a bypass.

### IN-02: engine/types.ts header invariant is now false

**File:** `packages/core/src/engine/types.ts:9-10`
**Issue:** "nothing derivable from `scored` is stored, so the reducer stays a pure projection" — contradicted by the CR-02 addition of `lastLayout`, which is exactly a cached derived layout (justified, but the header should say so).
**Fix:** Amend the header: state carries the damping counters *plus* the memoized `lastLayout` required by the ENG-04 freeze semantics.

### IN-03: The canonical epoch 1_700_000_000_000 is declared independently in seven places

**File:** `packages/core/src/__fixtures__/board-60.ts:34` (private `TEST_EPOCH`), `packages/core/src/tuning/calibrator.ts:103` (`REPLAY_NOW`), plus local `NOW` consts in replay.test.ts:24, tick.test.ts:11, cold-start.test.ts:8, score.test.ts:34, engine-bench.mjs:57
**Issue:** board-60's snoozed widget is anchored to this epoch, and its own header warns that an epoch mismatch "silently masks the override." Each consumer re-declares the constant; a single drifted copy desynchronizes snooze-active semantics between fixture and consumer.
**Fix:** Export `TEST_EPOCH` from board-60.ts (it already lives next to the snooze anchor) and import it everywhere, including as the calibrator's `REPLAY_NOW` until Phase 6 supplies a real per-day `now`.

### IN-04: A budget-denied commit loses its dwell progress

**File:** `packages/core/src/engine/tick.ts:98-115` with `packages/core/src/damping/dwell.ts:44-46`
**Issue:** When dwell reaches its threshold, `applyDwell` resets the counter to 0 *and* signals commit; if `applyMoveBudget` then denies the move, the change must re-dwell a full window (and face the budget again) rather than staying pending. D-04 says exhaustion "DEFERS the move... the caller keeps it pending for the next window" — the move is never dropped and the system converges deterministically (this is in fact what makes the CR-02 primed-tick tests stable), but "pending" is actually "restarted," doubling commit latency under budget pressure. No user-visible breakage today (uncommitted widgets render at their band tier on cold start).
**Fix:** Confirm intent against ENGINE.md Stage 4; if restart is unintended, preserve the counter at `dwellNeeded` on budget denial (e.g., `applyDwell` takes a `commitAllowed` hint, or the tick re-stamps `withDwell(working, id, dwellNeeded)` when `!budgetResult.allowed`).

### IN-05: Type assertion bypasses the indexed-access guard in the calibrator replay loop

**File:** `packages/core/src/tuning/calibrator.ts:143`
**Issue:** `corpus.boardByDay[day] as readonly WidgetScoringInput[]` silences `noUncheckedIndexedAccess` instead of guarding. Safe today (the loop is bounded by `length` over a dense array), but the assertion would surface a sparse-array regression as a runtime `undefined.map` throw.
**Fix:** `const board = corpus.boardByDay[day]; if (board === undefined) continue;` — the same guard shape used in solve.ts.

### IN-06: CR-02 freeze test asserts against a hypothetical third tick rather than the recorded lastLayout

**File:** `packages/core/src/engine/tick.test.ts:96-106` (same pattern at 63-73)
**Issue:** `priorLayout` is taken from `tick(primed, inputs).layout` — a third unlocked tick whose state is discarded — while the locked tick returns `primed.lastLayout` (the second tick's layout). The assertion passes only because a third identical tick happens to commit nothing new (dwell counters reset on tick 2's commits), making the two layouts coincide. A legitimate future change to dwell/budget constants could break this test for reasons unrelated to the freeze behavior it guards.
**Fix:** Assert directly against the recorded artifact: `expect(JSON.stringify(locked.layout)).toBe(JSON.stringify(primed.lastLayout))` (with a non-null guard), which states the CR-02 contract exactly.

---

_Reviewed: 2026-12-16T20:41:45Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
