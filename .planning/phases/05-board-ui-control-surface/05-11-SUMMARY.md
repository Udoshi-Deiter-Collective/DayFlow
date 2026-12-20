---
phase: 05-board-ui-control-surface
plan: 11
subsystem: web-engine
tags: [engine, tick, focus-lock, cadence, affinity, horizon, feed-bridge, determinism]

requires:
  - phase: 05-board-ui-control-surface
    provides: "watchScoringInput / HORIZON_WINDOWS / WatchInputContext (05-06), DbClient topicVolume/readInteractions/firstLaunchAt + ingestNewsGroups (05-08), bindingFor (05-09)"
  - phase: 04-engine
    provides: "isFocusLocked / FocusLockFlags (damping), updateAffinity (tuning)"
provides:
  - "buildEngineTickRequest(deps, candidates, opts) — one EngineTickRequest per tick from retained store data"
  - "weatherDayHorizon(now, sky, holidays) — pure Weather & day Horizon + actionability"
  - "EngineCandidate, InputsDeps, TickRequestOptions types (consumed by 05-12/05-13)"
  - "createFocusLockTracker({ root, doc, now }) — live focus lock via core isFocusLocked"
  - "createTickCadence(deps) + TICK_VISIBLE_MS / TICK_IDLE_MS / TICK_HIDDEN_MS / INGEST_DEBOUNCE_MS / IDLE_AFTER_MS"
  - "createFeedBridge({ ingest, setTimer, clearTimer }) — debounced, single-in-flight desk ingest, no network"
  - "@dayflow/core barrel now exports updateAffinity, AFFINITY_HALF_LIFE_DAYS, InteractionEvent, InteractionKind"
affects: [05-12 engine port wiring, 05-13 workspace wiring, 05-10 protocol reconciliation]

tech-stack:
  added: []
  patterns:
    - "Engine-rhythm modules are factories with injected clock/timers/EventTargets; DOM duck-typed so they run under Node vitest"
    - "One topicVolume read per tick (whole Horizon Lens span), split by desk in memory — never one query per Watch"
    - "Fixed-window debounce (first push opens the window, later pushes replace the payload) so a steady stream cannot starve ingest"

key-files:
  created:
    - apps/web/src/workspace/engine/inputs.ts
    - apps/web/src/workspace/engine/inputs.test.ts
    - apps/web/src/workspace/engine/focus-lock.ts
    - apps/web/src/workspace/engine/focus-lock.test.ts
    - apps/web/src/workspace/engine/cadence.ts
    - apps/web/src/workspace/engine/cadence.test.ts
    - apps/web/src/workspace/engine/feedBridge.ts
    - apps/web/src/workspace/engine/feedBridge.test.ts
  modified:
    - packages/core/src/index.ts

key-decisions:
  - "Sky parsing: sky.daylight is one interval signal per day (startsAt = sunrise, endsAt = sunset); the builder takes the earliest sunrise and earliest sunset at or after now across the queried days"
  - "Holiday horizon: 1.0 while a holiday is in progress (start within the past 24 h) or starts within 6 h; linear to 0 at 48 h; 'tomorrow' compares UTC day indices because nager.date holidays are anchored at 00:00 UTC"
  - "Sky edge only counts when upcoming (0 <= edge - now <= 60 min); a just-passed sunset does not lift the Watch"
  - "Sky/holiday reads are skipped entirely when no Weather & day Watch is on the board"
  - "faucetClosed is set per desk from opts.faucetClosedDesks in the request builder (05-10's core may also derive it from the profile; both agree on 'desk:<id>' semantics)"
  - "Cadence picks the next interval at tick completion; a failed run counts as an overrun; start() runs the first tick immediately; requestSoon() pulls the single timer forward to max(now, lastEnd + 2 s) and queues one follow-up when called mid-tick"
  - "Focus tracker: onChange fires on event-driven transitions only; locked() is time-aware, so the 400 ms scroll / 1.5 s foreground windows expire without timers and the tick reads locked() fresh"
  - "Text entry = textarea, contenteditable, or <input> other than button/checkbox/color/file/hidden/image/radio/range/reset/submit, checked on document.activeElement (a palette input outside the board still locks)"

patterns-established:
  - "Local wire-type mirror: inputs.ts declares EngineTickRequest/WireWatchContext structurally identical to 05-10's protocol.ts until 05-12 swaps in `import type` from './protocol'"

requirements-completed: [BOARD-02, BOARD-08, TUNE-03]

duration: 9min
completed: 2026-12-20
---

# Phase 5 Plan 11: Engine Inputs, Focus Lock, Tick Cadence and Feed Bridge Summary

**Store-backed EngineTickRequest builder (one history read per tick, affinity via core updateAffinity, Weather & day horizon from sky/holiday signals), a DOM-free focus-lock tracker on core isFocusLocked, a 30/60/300 s cadence with overrun backoff and coalesced requestSoon, and a 2 s fixed-window feed bridge that ingests already-fetched desk payloads with no network I/O.**

## Performance

- **Duration:** ~9 min
- **Started:** 2026-12-20T22:35:30Z
- **Completed:** 2026-12-20T22:44:30Z
- **Tasks:** 3 (TDD: RED + GREEN commit each)
- **Files modified:** 9 (8 created, 1 modified)

## Accomplishments

- `buildEngineTickRequest` assembles every Watch's `WireWatchContext` from retained data only: per-desk hourly `feed.story` counts and newest ingest time from a single `topicVolume(feed.story, now − (historyDays + 1) d)` call, affinity from the last 30 days of scoped interaction events (unknown kinds dropped, neutral 0.5 otherwise), cold-start `day` from `firstLaunchAt`, and the Weather & day horizon/actionability. `snoozedUntil`/`templateRank` appear only when defined.
- `createFocusLockTracker` listens to pointerenter/pointerleave/focusin/focusout/scroll (capture, passive) on the board root and visibilitychange/focusin/focusout on the document; `dispose()` removes all eight listeners (test counts them).
- `createTickCadence` runs ticks at 30 s visible, 60 s after 120 s idle, 300 s hidden; > 50 % overrun doubles the interval (cap 300 s) until a fast tick; ticks never overlap; `stop()` clears the timer and suppresses rescheduling.
- `createFeedBridge` coalesces pushes into one ingest of the latest groups per 2 s window, keeps one ingest in flight, fires `onIngested` only when `inserted > 0`, and routes ingest/listener failures to `onError`.

## Task Commits

1. **Task 1: Tick request builder** — `458fe5c` (test, RED), `37eb3b3` (feat, GREEN)
2. **Task 2: Focus-lock tracker and tick cadence** — `0893717` (test, RED), `60c45eb` (feat, GREEN)
3. **Task 3: Feed bridge** — `cca8876` (test, RED), `2c01e06` (feat, GREEN)

## Files Created/Modified

- `apps/web/src/workspace/engine/inputs.ts` — EngineCandidate, buildEngineTickRequest, weatherDayHorizon, local wire-type mirror
- `apps/web/src/workspace/engine/focus-lock.ts` — createFocusLockTracker (FocusRoot/FocusDocument duck types)
- `apps/web/src/workspace/engine/cadence.ts` — createTickCadence + cadence constants
- `apps/web/src/workspace/engine/feedBridge.ts` — createFeedBridge
- `apps/web/src/workspace/engine/*.test.ts` — 61 node tests across the four modules
- `packages/core/src/index.ts` — barrel export of updateAffinity, AFFINITY_HALF_LIFE_DAYS, InteractionEvent, InteractionKind

## Decisions Made

See `key-decisions` in frontmatter. Notable: holiday "tomorrow" uses UTC day indices (matching nager.date's 00:00 UTC anchoring); horizon/backoff thresholds are named constants marked [ASSUMED] for the Phase 6 replay gate.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `updateAffinity` was not exported from the `@dayflow/core` barrel**
- **Found during:** Task 1
- **Issue:** `packages/core/package.json` exposes only `.`; `updateAffinity`/`InteractionEvent`/`InteractionKind` lived in `tuning/index.ts` but were not re-exported from `src/index.ts`, so the web app could not import them (the plan's key link requires `updateAffinity(` in inputs.ts).
- **Fix:** Added `updateAffinity`, `AFFINITY_HALF_LIFE_DAYS` (value) and `InteractionEvent`, `InteractionKind` (types) to the existing tuning export blocks in `packages/core/src/index.ts`. Additive only; core purity check still passes.
- **Files modified:** packages/core/src/index.ts (outside files_modified)
- **Commit:** 37eb3b3

**2. [Rule 3 - Blocking] `protocol.ts` (05-10) not on this base — local wire-type mirror**
- **Found during:** Task 1
- **Issue:** 05-10 runs in a parallel worktree; `EngineTickRequest` / `WireWatchContext` do not exist on the base commit.
- **Fix:** `inputs.ts` exports structurally identical `EngineTickRequest` and `WireWatchContext` copied from the 05-10 plan's interface block (`WireWatchContext = Omit<WatchInputContext, 'hourlyCounts'> & { hourlyCounts: readonly (readonly [number, number])[] }`; request carries `boardKey`, `now`, `day`, `tickIntervalMs`, `focusLocked`, `watches`).
- **Reconcile in 05-12:** delete the two declarations in `inputs.ts` and replace with `import type { EngineTickRequest, WireWatchContext } from './protocol'` (re-export if consumers import them from inputs). Structural typing means no call-site changes.
- **Commit:** 37eb3b3

**3. [Rule 2 - Critical] Additional hardening beyond the plan's behavior list**
- Feed bridge: listener exceptions are caught and reported through `onError` (one bad listener cannot break ingest notification); dispose during an in-flight ingest suppresses its callbacks.
- Cadence: a rejected `run()` is treated as an overrun (backs off rather than hammering a failing engine) and never throws.
- Focus lock: also listens for document-level focusin/focusout so a text entry outside the board (command palette) triggers `onChange`.
- Additions to the API: `IDLE_AFTER_MS` (120 s) constant, `FocusRoot`/`FocusDocument`/`TickCadenceDeps`/`TickCadence`/`FeedBridgeDeps`/`TickRequestOptions`/`SkyEdges`/`DayHorizon` named types.

## Issues Encountered

- Worktree was created from a stale commit (59de3cf); reset to d2a9fb9 before any work, as instructed.

## Wiring Notes for 05-12 / 05-13

- Feed bridge `ingest` = `(g) => ingestNewsGroups({ db, clock, rng }, g)`; call `bridge.push(payload)` wherever the workspace already receives the `/alpha/news` desk payload; `bridge.onIngested(() => cadence.requestSoon())`.
- Call `cadence.requestSoon()` on `visibilitychange → visible` so a pending 300 s hidden timer does not delay a returning user.
- Cadence `run` should read `tracker.locked()` at tick time (not a cached onChange value) since the scroll/foreground windows expire without events.
- `tracker.setExpanded(true/false)` from spread/popover/palette open state.
- Tick request `opts.faucetClosedDesks` — pass the closed desk ids (bare desk ids, e.g. `world`).

## Known Stubs

None. All four modules are complete factories; wiring into the workspace is planned for 05-12/05-13.

## Threat Flags

None — no new network endpoints, auth paths, or schema changes. Interaction events are read with the injected user scope only (T-05-11-03).

## Self-Check: PASSED

- Files: inputs.ts, inputs.test.ts, focus-lock.ts, focus-lock.test.ts, cadence.ts, cadence.test.ts, feedBridge.ts, feedBridge.test.ts — all FOUND
- Commits: 458fe5c, 37eb3b3, 0893717, 60c45eb, cca8876, 2c01e06 — all FOUND
- `pnpm exec vitest run --project web apps/web/src/workspace/engine` — 4 files, 61 tests passed
- `pnpm typecheck` — exit 0
- `pnpm exec biome check apps/web/src/workspace/engine packages/core/src/index.ts` — 9 files, no diagnostics
- `pnpm boundaries` — exit 0 (no dependency violations, 501 modules); `pnpm boundaries:core-purity` — OK
- `pnpm test` — 121 files passed; 1200 passed, 1 skipped
- `pnpm --filter @dayflow/web build` — built OK
- `pnpm lint` — exit 1 on the 2 known pre-existing errors only (apps/web/public/alpha/orbit.js, world-atlas.js)
- Acceptance greps: `export const buildEngineTickRequest` ✓, `updateAffinity(` ✓, `topicVolume(` count = 1 ✓, no `Date.now` in inputs.ts ✓, `isFocusLocked(` ✓, cadence constants ✓, `export const createFeedBridge` ✓, no `fetch(` in feedBridge.ts ✓
