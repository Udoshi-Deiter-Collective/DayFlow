---
phase: 05-board-ui-control-surface
plan: 10
subsystem: engine-host
tags: [engine, worker, determinism, snapshot, scenarios, keep-still, faucet, fail-fast, tdd]

requires:
  - phase: 05-board-ui-control-surface
    plan: 01
    provides: tick intentIds/moveBudgetPerHour, STILL_MOVE_BUDGET_PER_HOUR, hero clamp, order damping
  - phase: 05-board-ui-control-surface
    plan: 06
    provides: watchScoringInput, watchEvidence, WatchInputContext/WatchScoringParams
  - phase: 05-board-ui-control-surface
    plan: 07
    provides: SalienceDecomposition (type, from @dayflow/ui)
provides:
  - EngineSnapshot / EngineRequest / EngineResponse / EngineReason / EngineTickRequest / WireWatchContext (clone-safe wire)
  - createEngineCore (pure, Node-testable, per-board EngineState, LRU 16) + MAX_BOARDS
  - engine-worker.ts module worker shell
  - createEngineClient / EngineClient / EngineClientStatus / ENGINE_REQUEST_TIMEOUT_MS (fail-fast)
affects: [05-12 LiveBoardEnginePort, 05-11 buildEngineTickRequest, Why overlay, live-region narration, layout undo]

tech-stack:
  added: []
  patterns:
    - "Engine host = pure core + thin worker shell + fail-fast client (mirrors store-host db-client)"
    - "Each scenario board owns its own EngineState; snapshot version is global and monotonic"

key-files:
  created:
    - apps/web/src/workspace/engine/protocol.ts
    - apps/web/src/workspace/engine/engine-core.ts
    - apps/web/src/workspace/engine/engine-core.test.ts
    - apps/web/src/workspace/engine/engine-worker.ts
    - apps/web/src/workspace/engine/engine-client.ts
    - apps/web/src/workspace/engine/engine-client.test.ts
  modified: []

key-decisions:
  - "WireWatchContext carries `desk: string | null`; the core closes a faucet when gatedSourceIds contains `desk:<desk>` (intentionalGate.enabled is not consulted)"
  - "Snapshot version is global across boards (monotonic); movedIds compares against the previous snapshot of the same board"
  - "Reason precedence: intent > cold-start > focus-lock > profile > tick; setProfile marks every board, restore marks its board"
  - "Muted/shelved Watches are shelved by the engine core (core caps mute at 0.16, which bands as compact); pinned Watches and the solver hero are never shelved; byBreakpoint lists visible widgets only"
  - "restore() rebuilds lastLayout via solveLayout in the given order, sets tierByWidget, clears dwell, and keeps the move window and hero stamp"
  - "Recipes are evaluated with sigmaByStream = |deviationSigma| per widget and attached to the anomaly stream / promotion targets only; no boost (R3)"

requirements-completed: [BOARD-01, BOARD-02, BOARD-08]

duration: ~15min
completed: 2026-12-20
---

# Phase 5 Plan 10: Engine worker, pure engine core and fail-fast client Summary

**The real `@dayflow/core` tick now runs behind a typed worker protocol. A pure `createEngineCore` turns Watch contexts and the tuning profile into a full `EngineSnapshot` via `watchScoringInput` → `resolveSalienceWeights` + `coldStartWeights` → `scoreBoard` → `tick`. Each scenario board keeps its own damping state and has exactly one hero. A 60-Watch tick takes a 4.1 ms median. The client rejects every pending request on a crash, an unreadable message, or a 5 s timeout, so the UI is never left hanging.**

## Performance

- **Duration:** about 15 min
- **Completed:** 2026-12-20
- **Tasks:** 2 (TDD, RED → GREEN each)
- **Files:** 6 created, 0 modified

## Accomplishments

- **`protocol.ts`:** all wire shapes are clone-safe: plain records and arrays, with `hourlyCounts` sent as `[epochHour, count]` pairs. A test checks that `structuredClone(snapshot)` round-trips. `grep "Map<" protocol.ts` returns nothing.
- **`engine-core.ts`:**
  - **Per-tick pipeline:**
    - Rebuild the hourly-count maps and apply faucets from the profile.
    - Build `WatchScoringParams` from the profile's half-life and horizon lens.
    - Score with cold-start weights applied over the resolved profile weights.
    - Call `tick` with `sensoryStill`, `essentialOnly`, `moveBudgetPerHour` (1 under Keep-still), any pending `intentIds` (cleared once used), and `rng = seededRng(seed + version)`.
  - **Snapshot contents:**
    - version, computedAt, reason
    - order, heroId, tiers, shelvedIds, byBreakpoint (visible widgets only)
    - per-widget `SalienceDecomposition`, with `firedRecipes` included
    - `WatchEvidence`, movedIds, pendingReflow, coldStartDay
  - No `Date.now` or `Math.random` calls.
- **Boards:** a `Map<boardKey, BoardRecord>` holds at most 16 boards, evicting the least recently used. Tests cover four cases:
  - Ticking an interleaved `work` board leaves `all` identical to a reference core that only ever ticked `all`.
  - fast-check over random subsets, mutes, pins, spikes and boards always yields exactly one hero, never shelved.
  - A pinned Watch is never shelved.
  - The board evicted after 16 cold-starts again.
- **`engine-worker.ts`:** a module worker with an exhaustive `type` switch. Requests that arrive before init, unknown types, and errors thrown inside the core all come back as `{ id, error }`; the worker never throws an unhandled error (T-05-10-02). The worker shell is tested in Node against a stubbed `self`.
- **`engine-client.ts`:** this mirrors db-client: a pending map with a 5 s timeout per request (timers injected). On `onerror`, `onmessageerror` or a timeout, it calls `failAllPending`, sets status to `failed` and terminates the worker. After a failure, every call rejects immediately without posting. A failed init also marks the client failed. A `tick` reply with no snapshot rejects instead of resolving to `undefined`. `dispose()` terminates the worker, rejects pending requests and detaches listeners.

## Task Commits

1. **Task 1 RED:** `6bc9824` test(05-10): add failing engine-core tests and wire protocol
2. **Task 1 GREEN:** `9924dd6` feat(05-10): pure engine core over the real @dayflow/core tick
3. **Task 2 RED:** `ad9c538` test(05-10): add failing engine-client tests (never hangs)
4. **Task 2 GREEN:** `c6b3695` feat(05-10): engine module worker and fail-fast client

No REFACTOR commits were needed.

## Deviations from Plan

### Auto-fixed / interpretation

**1. [Rule 3 - Blocking] `WireWatchContext` adds `desk: string | null`**
- Core's `WatchInputContext` has no desk, so the plan's faucet mapping (`desk:<desk>` in `gatedSourceIds`) had nothing to key on. The wire context now carries the desk from `bindingFor(watchId).desk`. The core ORs the profile faucet with any `faucetClosed` the caller already set. 05-11's `buildEngineTickRequest` must fill `desk`.

**2. Cold-start weights: the plan says "D/F off", but core switches D and Q off**
- `coldStartWeights` (Phase 4, ENGINE.md) sets `wD = 0, wQ = 0` for days 1–6; Affinity is never switched off. The test asserts that the D and Q weights are 0 on day 3 and that the base weights apply on day 30. Core was not changed.

**3. [Rule 1 - Correctness] Shelf semantics**
- Core caps a muted widget at the shelf ceiling of 0.16, and `tierForScore(0.16)` is `compact`, so with core alone a muted Watch would never reach the shelf. The engine core marks muted or shelved Watches, and anything the solver placed in `shelved`, as `shelved`. Two exceptions apply:
  - Pinned Watches are never shelved; if the solver placed one in `shelved`, it is reported as `compact`, which has the same 2×1 footprint.
  - The solver's hero is never shelved, which keeps C1's one hero.
- Shelved ids stay in `order` for a11y traversal but are removed from `byBreakpoint`.

**4. Keep-still test shape**
- The planned check, "three spikes in an hour, movedIds non-empty at most once", is implemented as written. I first tried a contrasting "standard moves more than once" check and dropped it. Under the standard budget the first spike moves several widgets at once and uses all 3 moves, so the standard run also moves on only one tick. The test now also asserts that `pendingReflow` is still owed and that the tech and culture scores really rose, which shows that only the budget held the board still.

**5. Worker chunk acceptance (`ls dist/assets | grep engine-worker`)**
- Nothing in the app imports `createEngineClient` yet; 05-12's `liveEngine.ts` is the first caller. Vite only bundles reachable modules, so the real `pnpm --filter @dayflow/web build` emits no engine-worker chunk yet. To confirm the worker bundles, I ran a one-off probe build (a scratch script, not committed) with `engine-client.ts` as the entry. It emitted `engine-worker-CD-e8Fiu.js`: 16.7 kB, 6.6 kB gzip, an ES module with no React; the `@dayflow/ui` import is type-only. The chunk will appear in the real build once 05-12 wires the client.

**6. Worker shell tests live in `engine-client.test.ts`**
- These are not in the plan's behavior list; they were added to cover T-05-10-02 (pre-init, unknown type, and core throw all return error replies). No extra files.

Only files listed in `files_modified`, plus this SUMMARY, were touched.

## Deferred Issues (out of scope: `packages/core`)

- **Initial tier commits use up the move budget.** In `tick`'s `dampTiers`, a widget's first commit (`currentTier === undefined` → its band tier) is charged to the move budget, yet nothing visibly moves because the cold layout already used band tiers. On a fresh 13-Watch board this uses up the budget for about 4–5 h under the standard 3 moves/h, and about 13 h under Keep-still at 1 move/h. During that time a real spike cannot move the board. The engine-core tests work around it by warming the board for 5–8 h before testing movement. **Recommended fix in core:** treat a commit from `undefined` as uncharged, like T0 and intents, then regenerate or confirm the layout-60 golden. This was not fixed here because `packages/core` is outside this plan's files.
- `pnpm lint` still exits 1 on the 2 known errors in `apps/web/public/alpha/orbit.js` and `world-atlas.js`, which existed before this plan. All six files here are biome-clean.

## Known Stubs

None. The 05-12 adapter is the planned consumer.

## Threat Model Coverage

- T-05-10-01: covered by the 5 s timeout, `onerror`/`onmessageerror` → `failAllPending`, status `failed` and worker termination. Tests cover each path, plus late replies after a timeout and fail-fast after failure.
- T-05-10-02: the worker switch is exhaustive. Unknown types, requests before init, and errors thrown inside the core all produce error replies; tested.
- T-05-10-03: the seed and clock are injected, and a test runs two cores in lockstep over ticks, intents, a profile change, a second board and a focus lock, getting deep-equal snapshots.
- T-05-10-04: a recipe with a declared 0.5 boost fires into `firedRecipes`, while every score and the order match the run with no recipes.

## Self-Check: PASSED

- Files exist: protocol.ts, engine-core.ts, engine-core.test.ts, engine-worker.ts, engine-client.ts, engine-client.test.ts.
- Commits are on the branch: 6bc9824, 9924dd6, ad9c538, c6b3695.
- `pnpm exec vitest run --project web apps/web/src/workspace/engine`: 36 passed (core 19, client and worker 17). The 60-Watch tick has a median of 4.14 ms over 20 runs; the target is < 6 ms and the test asserts < 25 ms.
- `pnpm test`: 119 files, 1175 passed, 1 skipped (pre-existing), exit 0.
- `pnpm typecheck` (tsc -b): exit 0.
- `pnpm exec biome check apps/web/src/workspace/engine`: 6 files, no diagnostics.
- `pnpm boundaries`: no dependency violations (499 modules). `pnpm boundaries:core-purity`: OK.
- `pnpm --filter @dayflow/web build` (vite build): exit 0. The engine-worker chunk was confirmed with the probe build (deviation 5).
- `pnpm test:perf`: all performance-budget checks passed. `pnpm test:bundle`: composition clean, 23 assets.
- Acceptance greps all match: `export interface EngineSnapshot`, `export const createEngineCore`, `watchScoringInput(`, `coldStartWeights(`, `export const createEngineClient`, `ENGINE_REQUEST_TIMEOUT_MS = 5000`, `failAllPending`. `Date.now|Math.random` in engine-core.ts returns nothing, and `Map<` in protocol.ts returns nothing.
