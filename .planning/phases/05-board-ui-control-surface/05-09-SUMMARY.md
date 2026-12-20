---
phase: 05-board-ui-control-surface
plan: 09
subsystem: web-board
tags: [board, watches, forms, bindings, weather-day, comparator, adr-0009]

requires:
  - phase: 05-board-ui-control-surface
    provides: "@dayflow/ui FormView/builder registry (05-02), store TopicVolumeRow/PublisherMixRow (05-03), feed.story markers + NEWS_DESKS (05-04)"
  - phase: 03-forms
    provides: "AnyFormInput, ComparatorSpec, FORM_IDS (nine forms + hero)"
provides:
  - "WATCH_BINDINGS / bindingFor / DEFAULT_WATCH_ORDER / WEATHER_DAY_NAME — engine kind, desk and templateRank per default Watch (D-28, D-32, D-33)"
  - "bindCardForms / bindHeroForm / bindSpreadForms — pure WatchCardData -> AnyFormInput bindings"
  - "WatchCardData union (DeskCardData | WeatherDayCardData | SampleCardData), CardTier, moonPhaseName"
affects: [05-19 grid rendering, 05-21 spread, engine adapter templateRank (05-06), hero selection]

tech-stack:
  added: []
  patterns:
    - "Watch -> form binding is a pure function of data carrying its own nowMs (no clock reads)"
    - "Samples bind to a comparator-free status-list labelled 'Sample' so they cannot pose as measured data"
    - "Heat-grid rows are trailing 24 h blocks a day apart: each column is one clock hour, no future cells"

key-files:
  created:
    - apps/web/src/workspace/board/watchBindings.ts
    - apps/web/src/workspace/board/watchBindings.test.ts
    - apps/web/src/workspace/board/cardBinding.ts
    - apps/web/src/workspace/board/cardBinding.test.ts
  modified: []

key-decisions:
  - "Space & science ('4') binds to desk 'space' (NASA feed.story markers); 'space' is intentionally not in NEWS_DESKS — the test asserts every bound desk is a NEWS_DESK or 'space'"
  - "Desk hero comparator: baseline (p10-p90 of the same window-of-day over prior days) once >= 7 days of history, priorPeriod (previous window) while provisional"
  - "Flow comparator is target = total desk stories ('all <desk> stories'); Other appears only when a desk has more than five publishers; publisher names re-sorted (n desc, name asc) and capped at 80 chars"
  - "Bullet: actual = trailing 24 h, target = median prior daily total, bands good <= usual, warning <= 1.25x, serious <= max(1.5x usual, actual, 1)"
  - "Weather & day hero = 'Daylight left' (h) vs today's daylight length; falls back to the status-list when sun times are missing"
  - "moonPhaseName uses floor(fraction x 8) % 8 to match the solar-lunar connector's enum, not round()"
  - "Missing sun times degrade the Weather card to a status-list and drop arc-meter and sunrise/sunset strip events rather than emitting NaN"

requirements-completed: [BOARD-01, BOARD-03]

duration: 12min
completed: 2026-12-20
---

# Phase 5 Plan 09: Watch bindings and card form bindings Summary

**Pure, typed bridge from each default Watch and its retained data to real Phase 3 form inputs: desk volume to stat-tile/sparkline/hero/baseline-band/heat-grid/flow/bullet, "Weather & day" to arc-meter/horizon-strip/status-list, samples to a comparator-free "Sample" status-list. Across the default set the bindings reach all ten FORM_IDS.**

## Performance

- **Duration:** ~12 min
- **Started:** 2026-12-20T22:17Z
- **Completed:** 2026-12-20T22:29Z
- **Tasks:** 2 (both TDD, RED then GREEN)
- **Files created:** 4

## Accomplishments

- `bindingFor(watchId)` gives each of the 13 default Watches an engine kind (`desk` | `weather-day` | `sample`), the desk it reads, and a unique `templateRank` 0..12 in catalog order. Custom Watches bind to `{ kind: 'sample', desk: null }` with no rank.
- The Weather Watch is presented as `WEATHER_DAY_NAME = 'Weather & day'` (D-32). No new default Watch is added.
- Desk bindings compute everything from `TopicVolumeRow` hourly buckets:
  - **Window:** the last `windowHours` hours.
  - **Window baseline:** the same window-of-day over up to 27 prior days, as nearest-rank p10–p90.
  - **Daily totals:** 28 trailing 24 h totals.
  - **Hourly envelope:** hourly counts before the last 24 h.
  - **Heat grid:** 7 × 24 hourly counts.
  - **Flow:** publisher mix.
- Provisional desks (< 7 days of history) drop baseline-band and bullet, and add a "Still learning your usual" status row showing "N of 7 days".
- Tests cover all of these:
  - the union of emitted forms equals `FORM_IDS`
  - no pie, donut or dual-axis shape
  - every quantitative input has a non-empty comparator label (`period` for priorPeriod)
  - no comparator anywhere in sample output
  - determinism with `Date.now` stubbed to throw
  - an empty desk emits no NaN or null
  - Weather & day degrades cleanly when sun times are missing

## Task Commits

1. **Task 1: Watch bindings**
   - RED `df10dbb` test(05-09): add failing test for Watch engine bindings
   - GREEN `6ae588a` feat(05-09): bind every default Watch to an engine kind, desk and template rank
2. **Task 2: Card, hero and spread form bindings**
   - RED `403f68a` test(05-09): add failing test for card, hero and spread form bindings
   - GREEN `75c5802` feat(05-09): bind desk, Weather & day and sample Watches to Phase 3 forms

No refactor commits. Size trimming was done before the GREEN commit.

## Files Created/Modified

- `apps/web/src/workspace/board/watchBindings.ts`: WATCH_BINDINGS, bindingFor, DEFAULT_WATCH_ORDER, WEATHER_DAY_NAME, WatchBinding, WatchEngineKind.
- `apps/web/src/workspace/board/watchBindings.test.ts`: 8 tests covering ranks, kinds, the custom fallback, NEWS_DESKS coverage, and D-32 (no new Watch).
- `apps/web/src/workspace/board/cardBinding.ts`: WatchCardData union, CardTier, bindCardForms, bindHeroForm, bindSpreadForms, moonPhaseName. Exactly 400 lines.
- `apps/web/src/workspace/board/cardBinding.test.ts`: 18 tests covering desk, Weather & day, sample, coverage and purity.

## Decisions Made

See `key-decisions` in the frontmatter. The plan said "comparator: priorPeriod or baseline" for the hero and left the choice open. It is resolved by provisional status, which matches the ENG-02 rule (D only after ≥ 7 days).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] cardBinding.ts was over the 400-line acceptance cap after Biome formatting (443 lines)**
- **Found during:** Task 2 GREEN
- **Fix:** Removed the section banner comments and added small helpers (`sunTimes`, `hourCount`, `byText`, `isForm`, `point`). Exhaustive switch dispatch became narrowing ternaries/ifs. Behaviour is unchanged and all 26 tests still pass. Final size is exactly 400 lines.
- **Files modified:** apps/web/src/workspace/board/cardBinding.ts
- **Commit:** 75c5802

**2. [Rule 1 - Bug] A non-finite `historyDays` would have rendered "NaN of 7 days"**
- **Found during:** Task 2 review
- **Fix:** Added `DeskStats.observedDays`, a finite, floored and clamped value that the learning row uses.
- **Commit:** 75c5802

**Environment note:** The worktree was reset to `0354bdb` per the orchestrator's branch check before any commits. `pnpm typecheck` (tsc -b) had to run once before vitest could resolve `@dayflow/*` dist entries in the fresh worktree. That is not a code change.

No files outside `files_modified` were touched.

## Known Stubs

None. Sample bindings are intentional and labelled "Sample" by design (T-05-09-02, research Open Question 3). They are not placeholders awaiting data in this plan.

## Threat Flags

None. These are pure in-memory transforms with no new network, storage or auth surface. T-05-09-01 is handled: publisher names are re-capped at 80 chars and the flow keeps the top 5 plus Other. T-05-09-03 is handled with fixed bounds: 7 × 24 cells, ≤ 28 days, window ≤ 168 h.

## Next Phase Readiness

- 05-19 (grid) and 05-21 (spread) can call `bindCardForms(data, tier)` and `bindSpreadForms(data)` and pass each `AnyFormInput` to FormView.
- The callers must assemble `WatchCardData`: `topicVolume`/`publisherMix` rows, sky/holiday/weather values, and an injected `nowMs`.
- `bindingFor(id).templateRank` is ready for the core `templateRank` tiebreak (D-33, 05-06).

## Self-Check: PASSED

- Files exist: watchBindings.ts, watchBindings.test.ts, cardBinding.ts and cardBinding.test.ts are all FOUND.
- Commits exist: df10dbb, 6ae588a, 403f68a and 75c5802 are all FOUND in git log.
- `pnpm exec vitest run --project web apps/web/src/workspace/board`: 2 files, 26 tests passed.
- `pnpm exec vitest run --project web` (full web project): 27 files, 145 tests passed.
- `pnpm typecheck` (tsc -b): exit 0.
- `pnpm exec biome check apps/web/src/workspace/board --diagnostic-level=error`: exit 0, clean.
- `pnpm boundaries`: exit 0, no dependency violations (476 modules, 1341 dependencies).
- `pnpm --filter @dayflow/web build`: exit 0 (built in 712 ms).
- Acceptance greps:
  - `WEATHER_DAY_NAME = 'Weather & day'` matches.
  - `'4': { kind: 'desk', desk: 'space'` matches.
  - `export const bindSpreadForms` matches.
  - `FORM_IDS` appears in cardBinding.test.ts.
  - `Date.now|new Date(` in cardBinding.ts returns nothing.
  - `wc -l` of cardBinding.ts is 400 (cap is 400).
