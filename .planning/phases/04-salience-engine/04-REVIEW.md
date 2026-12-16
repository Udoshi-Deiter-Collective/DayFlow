---
phase: 04-salience-engine
reviewed: 2026-12-16T19:32:57Z
depth: standard
files_reviewed: 76
files_reviewed_list:
  - .github/workflows/ci.yml
  - .gitignore
  - package.json
  - packages/core/src/baseline/compute.test.ts
  - packages/core/src/baseline/mad.test.ts
  - packages/core/src/damping/budget.test.ts
  - packages/core/src/damping/budget.ts
  - packages/core/src/damping/determinism.test.ts
  - packages/core/src/damping/dwell.test.ts
  - packages/core/src/damping/dwell.ts
  - packages/core/src/damping/focus-lock.test.ts
  - packages/core/src/damping/focus-lock.ts
  - packages/core/src/damping/hysteresis.test.ts
  - packages/core/src/damping/hysteresis.ts
  - packages/core/src/damping/index.ts
  - packages/core/src/damping/state.ts
  - packages/core/src/engine/cold-start.test.ts
  - packages/core/src/engine/cold-start.ts
  - packages/core/src/engine/__golden__/layout-60.json
  - packages/core/src/engine/index.ts
  - packages/core/src/engine/replay.test.ts
  - packages/core/src/engine/tick.test.ts
  - packages/core/src/engine/tick.ts
  - packages/core/src/engine/types.ts
  - packages/core/src/engine/window.test.ts
  - packages/core/src/engine/window.ts
  - packages/core/src/__fixtures__/board-60.ts
  - packages/core/src/__fixtures__/churn-storm.ts
  - packages/core/src/__fixtures__/index.ts
  - packages/core/src/__fixtures__/verdicts.test.ts
  - packages/core/src/__fixtures__/verdicts.ts
  - packages/core/src/index.ts
  - packages/core/src/layout/breakpoints.test.ts
  - packages/core/src/layout/breakpoints.ts
  - packages/core/src/layout/index.ts
  - packages/core/src/layout/solve.test.ts
  - packages/core/src/layout/solve.ts
  - packages/core/src/layout/tiers.test.ts
  - packages/core/src/layout/tiers.ts
  - packages/core/src/layout/types.ts
  - packages/core/src/rules/index.ts
  - packages/core/src/rules/recipes.test.ts
  - packages/core/src/rules/recipes.ts
  - packages/core/src/salience/components.test.ts
  - packages/core/src/salience/components.ts
  - packages/core/src/salience/index.ts
  - packages/core/src/salience/overrides.test.ts
  - packages/core/src/salience/overrides.ts
  - packages/core/src/salience/score.test.ts
  - packages/core/src/salience/score.ts
  - packages/core/src/salience/types.ts
  - packages/core/src/tuning/affinity.test.ts
  - packages/core/src/tuning/affinity.ts
  - packages/core/src/tuning/calibrator.test.ts
  - packages/core/src/tuning/calibrator.ts
  - packages/core/src/tuning/chronotype.test.ts
  - packages/core/src/tuning/chronotype.ts
  - packages/core/src/tuning/codec.test.ts
  - packages/core/src/tuning/codec.ts
  - packages/core/src/tuning/index.ts
  - packages/core/src/tuning/ledger.test.ts
  - packages/core/src/tuning/ledger.ts
  - packages/core/src/tuning/resolve.ts
  - packages/core/src/tuning/sliders.ts
  - packages/core/src/tuning/types.ts
  - packages/core/tsconfig.test.json
  - packages/core/vitest.config.ts
  - packages/store/src/index.ts
  - packages/store/src/migrations/list.ts
  - packages/store/src/repo/tuning.ts
  - packages/store/src/schema/index.ts
  - packages/store/src/schema/v3.ts
  - packages/store/src/__tests__/migration.test.ts
  - perf-budgets.json
  - scripts/engine-bench.mjs
  - vitest.config.ts
findings:
  critical: 2
  warning: 7
  info: 8
  total: 17
status: issues_found
---

# Phase 4: Code Review Report

**Reviewed:** 2026-12-16T19:32:57Z
**Depth:** standard
**Files Reviewed:** 76
**Status:** issues_found

## Summary

Phase 4 (salience engine) delivers an unusually well-documented, well-tested pure-TS engine: fixed f64 summation order, injected clock/entropy throughout, immutable state threading, property tests on every invariant, parameterized SQL in the store, append-only ledger enforced at both the repo and schema level, and a hardened CI workflow (SHA-pinned actions, checksum-verified gitleaks, no warn-only gates). The unit-level modules are individually correct and their tests are genuinely strong.

The problems are at the **composition seams**. Two findings are classified Critical because they silently defeat the phase's threat-registered safety mechanisms (ENG-03/ENG-04, T-04-13 anti-nausea) while every existing test passes: the layout solver re-derives tiers from raw scores and ignores the committed tiers `tick` hands it, so Stage-4 damping never reaches the rendered layout; and a focus-locked tick rebuilds its "prior" layout from the CURRENT scored inputs, so the board can still reorder under the user's pointer. Both bugs are invisible to the current suite because every tick test feeds identical scored inputs across ticks. A third seam gap (ENG-07 pin/mute/snooze overrides never applied in any composed scoring path, despite `tick.ts` documenting that they are) is classified Warning but should be treated as release-gating for this phase.

The store (v3 schema, tuning repo) and CI/config files are clean. No security vulnerabilities were found beyond the untrusted-codec numeric-range gap (WR-06). No hardcoded secrets, no injection paths, no ambient clock/entropy in core.

## Critical Issues

> Classification note: neither finding is a security vulnerability or crash. They are classified Critical because each silently disables a threat-registered **safety** mechanism (T-04-13, "furniture does not move while someone is sitting on it" — explicitly an anti-nausea safety property) and the current test suite cannot detect either one.

### CR-01: `solveLayout` ignores committed tiers — Stage-4 damping never affects the rendered layout

**File:** `packages/core/src/layout/solve.ts:129`, `packages/core/src/engine/tick.ts:121,131-132`
**Issue:** `tick` carefully threads hysteresis → dwell → budget, commits tiers into `EngineState.tierByWidget`, and builds `committedScored` via `withCommittedTiers` — overriding each `WidgetScore.tier` with the committed tier — before calling `solveLayout(committedScored)`. But `solveLayout`'s `assignTiers` never reads `w.tier`; it re-classifies every widget from `w.score`:

```ts
// solve.ts:129 — ignores the committed tier the caller just installed
let tier = classifyTier(w.score, TIER_SPECS);
```

The result: the layout is always the pure band classification of the current scores. Hysteresis (δ=0.06), the 2/10-tick dwell, and the ≤3/hr move budget maintain state but have **zero effect on output**. A widget oscillating ±0.05 across the 0.58 boundary will flap tiers in the rendered layout every tick — exactly what ENG-03 exists to prevent. No test catches this because every tick/replay test feeds identical scored inputs on every tick (committed tier always equals band tier), and the churn-storm determinism test drives the damping chain manually without asserting on solved layouts.
**Fix:** Make `assignTiers` seed from the caller-resolved tier instead of re-deriving it, preserving the C1 index-0 hero force and the C3 cap cascade:

```ts
const assignTiers = (scored: readonly WidgetScore[]): readonly SizeTier[] => {
  const counts = new Map<SizeTier, number>();
  return scored.map((w, i) => {
    if (i === 0) {
      counts.set('hero', 1);
      return 'hero';
    }
    let tier = w.tier; // honor the committed/band tier resolved upstream
    if (tier === 'hero') {
      tier = 'primary';
    }
    // ...existing cap-cascade loop unchanged...
  });
};
```

Then add a regression test in which a widget's score crosses a boundary inside the hysteresis dead-band and assert the solved layout keeps the committed tier. Regenerate `__golden__/layout-60.json` consciously if the fix changes it.

### CR-02: A focus-locked tick rebuilds the layout from CURRENT scores — the board can still move under the user

**File:** `packages/core/src/engine/tick.ts:120-127`
**Issue:** The focus-lock gate claims to "return the PRIOR layout (rebuilt from the committed `tierByWidget`)". The implementation is:

```ts
if (inputs.focusLocked) {
  const priorScored = withCommittedTiers(inputs.scored, state.tierByWidget);
  return { state: { ...state, pendingReflow: true }, layout: solveLayout(priorScored), ... };
}
```

`priorScored` is this tick's **new** scored board (new scores, new salience order) with only the `tier` field overridden — and per CR-01 even that override is ignored. `solveLayout` derives `order`, `heroId`, and all placements from the current inputs, so under focus lock the hero can change, the DOM/a11y order can change, and every grid can repack. Nothing is frozen except the state commits. The test `tick.test.ts:63-73` passes only because it replays byte-identical inputs, making "prior" and "current" layouts coincide.
**Fix:** To return the genuinely prior layout, the reducer needs the prior visual state. Either (a) carry the last unlocked tick's `scored` snapshot (or the solved `Layout` itself) in `EngineState` and return it verbatim on a locked tick, or (b) carry the prior order + tiers and resolve from those. Minimal version of (a):

```ts
// EngineState gains: readonly lastLayout: Layout | null
if (inputs.focusLocked) {
  return {
    state: { ...state, pendingReflow: true },
    layout: state.lastLayout ?? solveLayout(withCommittedTiers(inputs.scored, state.tierByWidget)),
    decompositions: inputs.scored,
  };
}
// unlocked path: return { state: { ...working, pendingReflow: deferred, lastLayout: layout }, layout, ... }
```

Add a test that changes the scored board between the priming tick and the locked tick and asserts the locked layout is byte-identical to the prior one.

## Warnings

### WR-01: ENG-07 user-intent overrides (pin/mute/snooze) are never applied in any composed scoring path

**File:** `packages/core/src/salience/score.ts:104-111`, `packages/core/src/engine/tick.ts:7-12`, `packages/core/src/engine/cold-start.ts:92-93`, `packages/core/src/salience/overrides.ts:52`
**Issue:** `tick.ts`'s header states: "the caller runs `scoreBoard`, which already applies the ENG-07 overrides." This is false. `scoreBoard` maps `scoreWidget` (which applies only the ENG-08 affinity floor) and sorts — `applyOverrides` is exported but has **no callers** outside its own tests (verified by grep across packages/apps/scripts). `coldStartBoard` and `scripts/engine-bench.mjs` also call `scoreBoard` raw. Consequently a snoozed widget can be the hero, a muted widget is not capped at the shelf ceiling, and a pinned widget gets no floor. The committed golden fixture bakes this in: muted `w05` sits at salience rank 6 and snoozed `w10` sits mid-board in `__golden__/layout-60.json`. There is also no composed helper a Phase-5 caller could use — `scoreBoard` does not take `now`, which snooze requires.
**Fix:** Apply overrides inside the board scorer (re-classifying the tier from the overridden score), e.g.:

```ts
export const scoreBoard = (
  inputs: readonly WidgetScoringInput[],
  profile: SalienceProfile,
  now: number,
): readonly WidgetScore[] =>
  inputs
    .map((input) => {
      const base = scoreWidget(input, profile);
      const score = applyOverrides(base.score, input, now);
      return score === base.score ? base : { ...base, score, tier: tierForScore(score) };
    })
    .sort((a, b) => b.score - a.score || a.widgetId.localeCompare(b.widgetId));
```

Update `coldStartBoard`, the benchmark, and the golden fixture accordingly — or, if override application is deliberately deferred to Phase 5, correct the `tick.ts` documentation and add an explicit composed helper plus a tracking item so ENG-07 cannot ship silently unwired.

### WR-02: `EngineState` can hold multiple committed `hero` tiers; `findCommittedHero` is then arbitrary

**File:** `packages/core/src/engine/tick.ts:81,106,145-152`
**Issue:** The comment on `findCommittedHero` claims "there is at most one hero in committed state (the solver enforces C1)" — but the solver's C1 applies only inside `assignTiers` (layout) and is never written back to `EngineState`. The damping loop commits whatever `resolveTierWithHysteresis` proposes, and every widget whose score classifies into the hero band (≥ 0.82) gets `tier: 'hero'` committed. With several committed heroes, `findCommittedHero` returns the first in Map insertion order, so `priorHeroId` is unreliable and the ≤1-hero-change/15-min clamp can both misfire and fail to fire.
**Fix:** Never commit `hero` for a widget that is not the salience top. In the damping loop:

```ts
let proposed = resolveTierWithHysteresis(w.score, currentTier, TIER_SPECS);
if (proposed === 'hero' && w.widgetId !== nextHeroId) {
  proposed = 'primary'; // hero band, but not the salience top — C1 cap mirrored into state
}
```

Then `findCommittedHero` has a true at-most-one invariant.

### WR-03: Dwell counter counts "any consecutive pending change", not "the same proposed tier held N ticks"

**File:** `packages/core/src/damping/dwell.ts:43-47`, `packages/core/src/engine/tick.ts:95`
**Issue:** ENG-03 says a tier change must **hold** for N consecutive ticks. `applyDwell` increments a single per-widget counter whenever `proposedTier !== currentTier`, without checking that the proposal is the *same* proposal as the previous tick. Example with dwell = 2: tick 1 proposes `primary` (counter → 1); tick 2 the score collapses and hysteresis proposes `compact` (counter → 2 → **commits `compact` after holding for only one tick**). A score swing larger than the two dead-bands (> ~0.12) between consecutive ticks triggers this — plausible under real alert/anomaly spikes.
**Fix:** Track the proposal alongside the count and reset on a different proposal:

```ts
// dwellByWidget: ReadonlyMap<string, { tier: SizeTier; held: number }>
const prev = state.dwellByWidget.get(widgetId);
const held = prev !== undefined && prev.tier === proposedTier ? prev.held + 1 : 1;
```

### WR-04: Cold-start initial tier commits burn the ≤3/hr move budget with no visual change

**File:** `packages/core/src/engine/tick.ts:104-116`
**Issue:** On the first ticks, every widget with no committed tier (`currentTier === undefined`) proposes its band tier, passes dwell, and then `applyMoveBudget` charges it against the shared ≤3/hr window — even though committing the band tier changes nothing visually (`withCommittedTiers` already falls back to the band tier for uncommitted widgets). A 60-widget board therefore takes ~20 simulated hours to finish committing initial tiers, `pendingReflow` stays pinned `true` the whole time, and any genuine move during those hours competes with invisible bookkeeping commits for the 3-move budget.
**Fix:** A first assignment is not a move — skip the budget for it:

```ts
const isInitialAssignment = currentTier === undefined;
if (!isInitialAssignment) {
  const budgetResult = applyMoveBudget(working, inputs.now, isHeroChange, t0Flag);
  working = budgetResult.state;
  if (!budgetResult.allowed) { deferred = true; continue; }
}
working = withTier(working, w.widgetId, proposed);
```

### WR-05: `ResolvedWeights.dwellTicks` / `moveBudgetPerHour` are dead outputs — the "still → 1 move/hr" contract cannot be enforced

**File:** `packages/core/src/tuning/resolve.ts:43-46,73-74`, `packages/core/src/damping/budget.ts:17,48`, `packages/core/src/engine/tick.ts:73-76`
**Issue:** `resolveSalienceWeights` documents and returns `moveBudgetPerHour` (3 default, **1** when `sensory === 'still'`) and `dwellTicks`, but nothing consumes them (verified by grep). `applyMoveBudget` hardcodes `MOVE_BUDGET_PER_HOUR = 3` and takes no budget parameter; `tick` derives dwell itself from `sensoryStill`/`essentialOnly` (which happens to match the resolver's dwell values) but has no path at all for the reduced still-mode budget. In still mode the board still gets 3 moves/hour, violating the resolver's documented §5.2 contract.
**Fix:** Parameterize the budget and thread it from the resolver: add `movesPerHour` to `applyMoveBudget`'s signature (defaulting to 3) and either add `moveBudgetPerHour` to `TickInputs` or derive it inside `tick` from `sensoryStill` the same way `requiredDwell` is derived.

### WR-06: Codec decode accepts unbounded numerics from untrusted pasted codes

**File:** `packages/core/src/tuning/codec.ts:176-178`, `packages/core/src/tuning/types.ts:55-57`
**Issue:** `decodeTuningCode` is explicitly the tamper boundary (T-04-07) and clamps salience offsets to ±0.08 — but `decodeIntake` accepts **any finite number** for `halfLifeHours` (declared 24..168; it feeds the Quietude decay denominator — 0 or a negative value produces degenerate/negative decay downstream), `diversityFloorPct` (declared 0..50), and `indieBias` (declared 0..100). A hostile code like `{"intake":{"halfLifeHours":-1e308}}` passes validation and lands in the profile.
**Fix:** Clamp on decode, mirroring the offset treatment:

```ts
const clampRange = (x: unknown, lo: number, hi: number, dflt: number): number =>
  isFiniteNumber(x) ? Math.min(hi, Math.max(lo, x)) : dflt;
// halfLifeHours: clampRange(x['halfLifeHours'], 24, 168, 72)
// diversityFloorPct: clampRange(x['diversityFloorPct'], 0, 50, 0)
// indieBias: clampRange(x['indieBias'], 0, 100, 50)
```

### WR-07: Affinity EWMA decay is lost across fold calls — the 21-day half-life only holds within a single `updateAffinity` invocation

**File:** `packages/core/src/tuning/affinity.ts:103-140`
**Issue:** The persisted `prior` map carries values but no timestamps. Two consequences: (1) a widget present in `prior` with no event this round is carried forward **unchanged** — across repeated calls (the realistic per-session/per-day usage) an untouched widget *never* decays toward 0, contradicting "a single positive signal left untouched for exactly one half-life has its value halved"; (2) a widget's first event in a round uses `last = e.atMs` (Δt = 0), so the elapsed time between the previous call's `asOfMs` and this event is silently skipped — systematic under-decay at every call boundary. The module doc acknowledges the no-event case but the proposed resolution ("the caller supplies the anchor on the next event") is not expressible through the current API.
**Fix:** Persist the anchor with the value — change the map entry to `{ value: number; asOfMs: number }` (or add a `priorAsOfMs` argument) and decay from the stored anchor before applying each widget's first event and during the final relax-to-`asOfMs` pass. This changes the persisted shape, so do it before Phase 6 wires live storage.

## Info

### IN-01: Calibrator reason text says "Raising" for negative nudges

**File:** `packages/core/src/tuning/calibrator.ts:233`
**Issue:** The accepted candidate may be a negative nudge (`-0.01..-0.03`), but the user-facing reason always reads "Raising ${term}…". The reason string is the Why-overlay/ledger explanation, so it should not misstate direction.
**Fix:** `const verb = bounded >= 0 ? 'Raising' : 'Lowering';`

### IN-02: Thumbs-down verdicts contribute no signal to replay precision

**File:** `packages/core/src/tuning/calibrator.ts:153-159`
**Issue:** A verdict counts as correct only when the candidate's hero matches AND `thumb === 'up'`. A `down` day is a constant 0 for every candidate — a candidate that reproduces a hero the user explicitly rejected is scored identically to one that avoids it. Down verdicts only dilute the denominator.
**Fix:** Consider counting a down-verdict day as correct when the candidate's hero *differs* from the rejected hero, or document the one-sided metric choice where `MIN_PRECISION_GAIN` is defined.

### IN-03: Chronotype "≤ 7-day span" admits 8 calendar days; `localHour` unvalidated

**File:** `packages/core/src/tuning/chronotype.ts:23,43-51,109`
**Issue:** `last - first <= MAX_SPAN_DAYS` with `MAX_SPAN_DAYS = 7` accepts switches on days 0 and 7 — an 8-day window — while the doc says "inside a ≤ 7-day span". Tests only exercise spans of 5 and 9, so the boundary interpretation is unpinned. Also `bucketForHour` silently buckets out-of-range hours (negative → morning, > 23 → evening).
**Fix:** Decide difference-vs-count semantics, pin it with a boundary test (days 0..6 vs 0..7), and clamp/reject hours outside 0..23.

### IN-04: Ledger equality is `JSON.stringify` (key-order-sensitive), and `createdAt` defaults to `''`

**File:** `packages/core/src/tuning/ledger.ts:61,129`
**Issue:** `sameValue` claims "canonical JSON" but `JSON.stringify` is insertion-order-sensitive — two structurally equal `intentionalGate`/`schedule` objects built by different code paths (e.g. the codec decoder vs. direct construction) can yield spurious diffs. Separately, `makeLedgerEntry` defaults `createdAt` to the empty string, silently minting entries with an invalid timestamp if a caller forgets (the project convention is fail-loudly-in-dev).
**Fix:** Reuse `canonicalJson` from `signals/hash.ts` for `sameValue`; make `createdAt` a required parameter (or throw when absent).

### IN-05: Board-60 fixture's `snoozedUntil` is anchored to the seed, so the snooze is always expired

**File:** `packages/core/src/__fixtures__/board-60.ts:63`
**Issue:** `snoozedUntil = seed + 3_600_000` ≈ epoch 3.6e6 ms (January 1970). Against the realistic `now = 1.7e12` used by every engine test, w10's snooze expired decades ago — the fixture's "1 snoozed widget" never exercises an active snooze. Harmless today only because overrides are unwired (WR-01); it will mask that fix's tests.
**Fix:** Anchor to the test epoch: `snoozedUntil = 1_700_000_000_000 + 3_600_000` (or accept a `now` anchor parameter).

### IN-06: Pinned coordinates clamp `col` but not `row`

**File:** `packages/core/src/layout/solve.ts:190-199`
**Issue:** `pin.col` is clamped to `[0, cols - colSpan]` but `pin.row` is used verbatim — a negative row (pins ultimately originate from persisted user state) produces an off-grid placement that `fits`/`occupy` never collide with.
**Fix:** `const clampedRow = Math.max(0, pin.row);` alongside the column clamp.

### IN-07: `compileBreakingEvergreen` passes the half-life through unvalidated

**File:** `packages/core/src/tuning/sliders.ts:27-30`
**Issue:** `h` is documented as `[24, 168]` but returned verbatim; the Novelty offset is clamped but `halfLifeHours` is not, so an out-of-range slider value propagates into the Quietude denominator (same blast radius as WR-06).
**Fix:** `halfLifeHours: Math.min(168, Math.max(24, h))`.

### IN-08: `tick`'s T0 set is an out-of-band third parameter, outside `TickInputs`

**File:** `packages/core/src/engine/tick.ts:68-72`
**Issue:** The determinism contract says "every number comes from `inputs`/`state`", and the replay/golden/benchmark harnesses all construct `TickInputs` only — none can express a T0 set, so T0 flows are invisible to the replay corpus and golden fixture by construction.
**Fix:** Move `t0: ReadonlySet<string>` (or `readonly t0Ids: readonly string[]`) into `TickInputs` so replay captures it.

---

**Clean areas worth noting:** `packages/store/src/repo/tuning.ts` is fully parameterized (no injection surface) and genuinely append-only on `tuning_ledger`; `schema/v3.ts` is additive-only with sensible indexes; `migrations/list.ts` and the SIG-04 byte-identical rollback test are solid; `.github/workflows/ci.yml` is exemplary supply-chain hygiene (SHA-pinned actions, checksum-verified gitleaks, no warn-only steps, skipped-counts-as-failed aggregator); `scripts/engine-bench.mjs` honestly separates the reported wall-time benchmark from the hardware-independent op-count gate; the hysteresis, baseline, recipes, codec-allowlist, and layout-solver unit suites are thorough, including property tests at the exact thresholds.

---

_Reviewed: 2026-12-16T19:32:57Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
