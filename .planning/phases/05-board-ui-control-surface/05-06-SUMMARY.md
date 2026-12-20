---
phase: 05-board-ui-control-surface
plan: 06
subsystem: engine
tags: [salience, watch, d-28, time-horizon-lens, source-faucet, tuning, describe, tdd]

requires:
  - phase: 05-board-ui-control-surface
    plan: 01
    provides: WidgetScoringInput.templateRank, resolveOverride, scorer total order
provides:
  - watchScoringInput (D-28 Watch → WidgetScoringInput adapter)
  - watchEvidence (usual-ratio / hours-since-new / history-days for Why copy)
  - HORIZON_WINDOWS, STORY_MAD_FLOOR, DEEP_LINK_ACTIONABILITY, PROVISIONAL_MIN_DAYS
  - describeTuningProfile + TuningCard / TuningCardId / TuningDescription (Phase 4 D-11 gap closed)
affects: [05 BoardStore engine worker, Why overlay, Simple tune cards, Tuning Drawer]

tech-stack:
  added: []
  patterns:
    - "Bounded window walks: history loops are historyDays x windowHours map lookups, never a scan of the caller's map"
    - "Plain-language copy from fixed phrase tables; offsets described after clampOffset"

key-files:
  created:
    - packages/core/src/salience/watch-inputs.ts
    - packages/core/src/salience/watch-inputs.test.ts
    - packages/core/src/tuning/describe.ts
    - packages/core/src/tuning/describe.test.ts
  modified:
    - packages/core/src/salience/index.ts
    - packages/core/src/tuning/index.ts
    - packages/core/src/index.ts

key-decisions:
  - "History span ends at the oldest day-window that holds data; missing days inside the span are genuine zero-story windows (keeps a new desk from being judged against days that predate it, and keeps quiet night windows at zero instead of upward-biased)"
  - "nDays (provisional rule, historyDays evidence) counts day-windows with any hour key present, so an explicitly-zero history still counts toward the 7-day minimum"
  - "watchEvidence.usualRatio is also null for sample Watches and closed faucets (volume does not participate), not only while provisional"
  - "Quietude is kept for closed faucets (only D/V/N are zeroed, per plan); a future ingestion stamp clamps N to 1 and Q/hoursSinceNew to 0"
  - "Offsets rounded to cents before the zero test so the card never prints +0.00; schedule hours printed zero-padded (06:00–09:00)"

patterns-established:
  - "Watch adapter + describer sit inside the 95% gated dirs (salience, tuning) at 100% branch coverage"

requirements-completed: [BOARD-03, TUNE-03]

duration: ~10min
completed: 2026-12-20
---

# Phase 5 Plan 06: Watch scoring-input adapter and describeTuningProfile Summary

**A Watch now becomes an engine widget through one pure function that turns hourly story counts into the seven salience components, with a Time-Horizon Lens that really changes the comparison window and span. `describeTuningProfile` closes the Phase 4 D-11 gap with deterministic plain-language tune cards that describe clamped offsets and never print source ids.**

## Performance

- **Duration:** ~10 min
- **Completed:** 2026-12-20
- **Tasks:** 2 (TDD, RED → GREEN each)
- **Files:** 4 created, 3 modified

## Accomplishments

- `watchScoringInput(ctx, params)`: Deviation is the trailing W-hour volume vs the same window-of-day over the previous H days (median, MAD with a one-story floor, `robustZ`, `deviationFromZ`). It applies the ENG-02 provisional rule (<7 days → D = 0). V is the window-over-window jump against 3 × the median day-over-day change. N decays linearly over 3 ticks. Q = hoursSinceNew / halfLifeHours. A = 0.4 for deep-link desks and actionable weather-day Watches. H and F are clamped pass-throughs.
- Lens windows: intraday 3 h / 7 d, baseline_30d 3 h / 28 d, long_horizon 24 h / 90 d. Tests show that the same counts produce different D across lenses, including a burst earlier in the day that only the 24 h lens sees.
- Sample Watches score from H/A/N/F only (D = V = 0, sigma 0). A closed faucet zeroes D/V/N. Muted or shelved Watches output `muted: true`. `snoozedUntil` and `templateRank` are conditional-spread (exactOptionalPropertyTypes).
- `watchEvidence` returns the "N× the usual" ratio (1 decimal), hours since new, and history days for Why copy.
- `describeTuningProfile` returns a summary plus preset, visit length, horizon, motion, stories and emphasis cards. A schedule card is added when windows exist, and a privacy card when the curtain is on. Gated sources show as "N sources paused".
- All new symbols are exported from the `salience/`, `tuning/` and top-level core barrels.

## Task Commits

1. **Task 1: watch-inputs adapter**: `b153de7` (test, RED), `31259c1` (feat, GREEN)
2. **Task 2: describeTuningProfile + barrels + coverage gate**: `767ec87` (test, RED), `0862d4d` (feat, GREEN)

No REFACTOR commits were needed.

## Decisions Made

See `key-decisions` in the frontmatter. The main judgement call is the history span. The plan's literal math sums all H days with missing = 0. Applied as written, a desk with 8 days of data under the 28-day lens would be compared against 20 phantom zero days, so every normal volume would look like a spike. Dropping missing days instead would bias quiet night windows upward. Ending the span at the oldest day-window with data handles both cases and keeps loops bounded to ≤ 90 × 24 lookups (T-05-06-02). Every behaviour case in the plan holds under this rule. The constants stay marked [ASSUMED] pending the Phase 6 replay gate.

## Deviations from Plan

None. The plan was executed as written, apart from the span interpretation above, which falls within the plan's [ASSUMED] tuning latitude. Only files listed in `files_modified` were touched. `biome check --write packages/core/src` reformatted only the new `describe.ts`.

## Known Stubs

None.

## Threat Model Coverage

- T-05-06-01: every component goes through `clamp01`/`deviationFromZ`. A fast-check bounds property covers hostile counts (0..500 over 0..90+ days), arbitrary `now`, future ingestion stamps, and out-of-range horizon/affinity.
- T-05-06-02: window walks are bounded by `historyDays × windowHours`, independent of the map size.
- T-05-06-03: a test confirms that gated source ids never appear in the serialized description.

## Self-Check: PASSED

- Files exist: watch-inputs.ts, watch-inputs.test.ts, describe.ts, describe.test.ts. All four commits (b153de7, 31259c1, 767ec87, 0862d4d) are on the branch.
- `pnpm exec vitest run --project core packages/core/src/salience/watch-inputs.test.ts`: 25/25 passed
- `pnpm exec vitest run --project core packages/core/src/tuning/describe.test.ts`: 14/14 passed
- `pnpm test:core:coverage`: exit 0, 36 files / 448 tests passed. salience/watch-inputs.ts and tuning/describe.ts are both at 100% branches/functions/lines. Per-dir 95% thresholds met.
- `pnpm typecheck`: exit 0
- `pnpm boundaries:core-purity`: "core purity OK"
- `pnpm exec biome check packages/core --diagnostic-level=error`: exit 0 (95 files)
- Acceptance greps: all match. There are no `Date.now`/`Math.random` calls in either module, and the `fc.` count in watch-inputs.test.ts is 18.
