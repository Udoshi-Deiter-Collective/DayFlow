---
phase: 05-board-ui-control-surface
plan: 12
subsystem: web-engine
tags: [engine, port, projection, leader-election, web-locks, broadcastchannel, lazy, fallback, tdd]

requires:
  - phase: 05-board-ui-control-surface
    plan: 10
    provides: EngineSnapshot/EngineTickRequest/WireWatchContext (protocol.ts), createEngineClient
  - phase: 05-board-ui-control-surface
    plan: 11
    provides: buildEngineTickRequest, EngineCandidate, createFocusLockTracker, createTickCadence, createFeedBridge
  - phase: 05-board-ui-control-surface
    plan: 08
    provides: createStoreHost, seedDefaultSources, ingestNewsGroups, syncLocaleSources, LocaleTarget
provides:
  - LiveBoardEnginePort, EngineStatus, isLivePort; RankedBoardSnapshot/RankedBoardItem live-engine fields
  - projectSnapshot (sync rank() over the last snapshot), WHY_TERM_LABELS, NEW_WATCH_WHY
  - electLeader (Web Lock 'dayflow-store' + BroadcastChannel 'dayflow-engine'), isEngineSnapshot, isForwardedMessage, createNullChannel
  - browserClock / browserRng (shared with the inspector)
  - createLiveBoardEngine, LiveEngineDeps, StoreHostModule, LiveStoreHost, faucetClosedDesks, LOCALE_SYNC_DEBOUNCE_MS
affects: [05-13 workspace mount, 05-21 Why overlay, live-region narration, layout undo]

tech-stack:
  added: []
  patterns:
    - "Live port = sync projection over the last worker snapshot + useSyncExternalStore surface (subscribe/getVersion)"
    - "One store/engine owner per origin via Web Locks; followers mirror per-board snapshots and forward work over BroadcastChannel"
    - "Route every action: follower → forward, ready leader → act, otherwise queue until the role/store is known"

key-files:
  created:
    - apps/web/src/workspace/engine/salienceBoardEngine.ts
    - apps/web/src/workspace/engine/salienceBoardEngine.test.ts
    - apps/web/src/workspace/engine/leader.ts
    - apps/web/src/workspace/engine/leader.test.ts
    - apps/web/src/workspace/engine/liveEngine.ts
    - apps/web/src/workspace/engine/liveEngine.test.ts
    - apps/web/src/workspace/engine/browserDeps.ts
  modified:
    - apps/web/src/workspace/state/boardEnginePort.ts
    - apps/web/src/workspace/state/boardEnginePort.test.ts
    - apps/web/src/inspector/useStoreHost.ts
    - apps/web/src/workspace/engine/inputs.ts
    - apps/web/src/workspace/engine/inputs.test.ts

key-decisions:
  - "getVersion() is a port revision bumped on every notify (snapshot OR status change), so useSyncExternalStore re-renders when the port fails over to the stub; the engine's own version is getSnapshot().version"
  - "RankedBoardItem.decomposition is now SalienceDecomposition (the old ScoreDecomposition was a single term and was never set by anyone)"
  - "Snapshots travel over the channel with their boardKey (EngineSnapshot has none); followers keep the last 16 per board and drop replays whose version is not newer"
  - "The leader also ticks up to 4 follower boards (forwarded candidates) and publishes them; their focusLocked is false because the pointer is in another tab"
  - "Forwarded 'restore' carries its boardKey (plan's union had none) so a follower's layout undo hits its own board"
  - "A failure of the worker, the store (any DB call, including an interaction append or feed ingest) or the election is terminal for the port: teardown, release the lock so another tab can try, stub serves; failureReason() exposes why"
  - "Leader polls due sources (scheduler.pollAllDue, single-flight) at each tick in addition to refreshOnOpen at boot; new data pulls the next tick forward"
  - "browserClock/browserRng were moved (not duplicated) into browserDeps.ts; useStoreHost imports them"

requirements-completed: [BOARD-01, BOARD-02, BOARD-08]

duration: ~15min
completed: 2026-12-20
---

# Phase 5 Plan 12: Live Board Engine Port, Projection and Leader Election Summary

**The workspace's `BoardEnginePort` now has a live, subscribable form. `rank()` stays synchronous as a pure projection of the last worker snapshot. One tab per origin owns the SQLite store and the engine through the Web Lock `dayflow-store`, and the other tabs mirror its snapshots over the BroadcastChannel `dayflow-engine`. `createLiveBoardEngine` lazily assembles the store host, worker client, cadence, focus lock, feed bridge and locale sync, and drops back to the 5.1 stub on any failure. Mounting it in the workspace is 05-13.**

## Performance

- **Duration:** about 15 min (17:48 to 18:03)
- **Tasks:** 3 TDD tasks (RED → GREEN each), plus one handoff commit
- **Files:** 7 created, 5 modified

## Accomplishments

- **Port (`boardEnginePort.ts`):**
  - Adds `LiveBoardEnginePort`, which has every method the plan lists plus `failureReason()`, and `EngineStatus` (`stub | starting | live | follower | failed`) and `isLivePort`.
  - `RankedBoardSnapshot` gains optional `version`, `order`, `shelvedIds`, `byBreakpoint`, `reason`, `movedIds`, `pendingReflow` and `coldStartDay`; `RankedBoardItem` gains `evidence`.
  - `alphaStubBoardEngine` and all its tests are byte-for-byte unchanged.
- **Projection (`salienceBoardEngine.ts`):**
  - `projectSnapshot` follows the snapshot order with `rank` = index and marks one hero.
  - Tiers come from the snapshot, and shelved ids stay as `shelved` items (BOARD-06).
  - The decomposition, firedRecipes and evidence pass through unchanged.
  - New candidates are appended in candidate order as `compact`, with the Why text "New: ranking on the next update".
  - Ids that are no longer candidates are removed from items, order, shelf, moves and placements.
  - The Why summary names the strongest term. The function is pure and never reads `Date.now`.
- **Leadership (`leader.ts`):**
  - An `ifAvailable` lock request decides leader or follower. The leader holds the lock on a promise that only `release()` resolves.
  - A follower queues an abortable blocking request and is promoted through `onPromote` when the lock frees.
  - When a follower subscribes, it sends a hello, and the leader replays the latest snapshot for each board.
  - Every inbound envelope, snapshot and forwarded message is type-checked, and unknown or malformed messages are dropped (T-05-12-01).
  - Without `navigator.locks`, the tab runs as a degraded leader.
- **Orchestrator (`liveEngine.ts`):** see "How `createLiveBoardEngine` works" below.

### How `createLiveBoardEngine` works

- **Election:** the first step is `elect()`.
- **Leader boot:**
  1. Dynamic `import('../../store-host/index.js')`.
  2. `createStoreHost`, then `seedDefaultSources`.
  3. Create the engine client and call `init(clock.now() >>> 0, profile)`.
  4. Create the feed bridge.
  5. Create the cadence, with `run` = one `buildEngineTickRequest` + `client.tick` per board, then publish.
  6. Start `refreshOnOpen`, then `cadence.start()`.
- **Followers:** they mirror snapshots for their own board and forward everything else to the leader.
- **Before the role is known or the store is ready:** work is queued, then flushed to the store or forwarded to the leader.
- **Profile faucets:** `faucetClosedDesks` reads the `desk:<desk>` entries in the profile's faucet list, the same way 05-10 does.
- **Document listeners:** visibility changes and user input feed the cadence's hidden and idle detection, and the app coming back into view requests a tick soon.
- **No logging:** there are no `console.*` calls.
- **Handoffs applied:**
  - (a) `inputs.ts` drops its local wire types and re-exports them from `./protocol`.
  - (b) Each `WireWatchContext` gets `desk` from `bindingFor(id).desk`, with a test covering desk, weather-day, sample and custom Watches.
  - (c) `SalienceDecomposition` is imported from `@dayflow/ui`.
  - (d) Worker chunk: see Self-Check.

## Task Commits

0. **Handoff (a)/(b):** `347a838` fix(05-12): inputs imports wire types from protocol and fills Watch desk
1. **Task 1:** `d0ced94` (test, RED), `f3ac261` (feat, GREEN): port extension and synchronous projection
2. **Task 2:** `9780f86` (test, RED), `e35367f` (feat, GREEN): leader election and browserDeps
3. **Task 3:** `450091f` (test, RED; also adds `boardKey` to the forwarded restore and `failureReason()`), `3a60220` (feat, GREEN): createLiveBoardEngine

No REFACTOR commits were needed.

## Deviations from Plan

### Auto-fixed / interpretation

**1. [Orchestrator handoff] Two files outside `files_modified`: `inputs.ts` and `inputs.test.ts`**
- Applied handoffs (a) and (b) as instructed. Also exported `isInteractionKind` from `inputs.ts` so the leader's message guard and the Affinity fold share one list of interaction kinds instead of duplicating it.

**2. [Rule 1 - Correctness] `getVersion()` is a port revision, not `snapshot.version`**
- The plan says `getVersion()` returns `snapshot.version` or 0. With that rule, a switch to `failed` that keeps the same snapshot would not change the version, so `useSyncExternalStore` would never re-render onto the stub. The revision increases with every notification; `getSnapshot().version` still carries the engine version.

**3. [Rule 2 - Missing critical] `failureReason()` was added to the port**
- Without it, a failure would be invisible to the user ("never silently swallow"), and the plan forbids `console.*`. 05-13 can show the reason next to the stub.

**4. [Rule 1 - Correctness] Snapshots on the channel carry their board key, and the leader ticks follower boards**
- `EngineSnapshot` has no `boardKey`, so a follower on a scenario board could not tell which snapshots were its own. As a result, `publish` and `onSnapshot` take a `boardKey`, and forwarded `restore` carries one.
- The leader ticks up to 4 boards forwarded by followers.
- A follower that switches boards immediately uses the snapshot it already holds for the new board.
- Replays are de-duplicated by version.

**5. [Rule 1 - Correctness] `RankedBoardItem.decomposition` type**
- The plan says "alias if ScoreDecomposition is the same type". It is not: `ScoreDecomposition` is one term. No code read or set the field, so its type is now `SalienceDecomposition`.

**6. Scheduler start method**
- The scheduler has no `start()` and no timers (D-10). The leader calls `refreshOnOpen()` at boot and `pollAllDue()` once per tick (single-flight). Both respect cadence and the circuit breaker.

**7. Test seams**
- `LiveEngineDeps` adds optional `createCadence` and `createTracker` factories so tests can observe `requestSoon` and the focus lock. Both default to the real 05-11 factories.

## Known limitations for 05-13

- A follower's focus lock is not sent to the leader. A follower board ticks with `focusLocked: false`, while intents still apply at once.
- Nothing in the app imports `createLiveBoardEngine` yet. That is planned: 05-13 mounts it. Mounting it through a dynamic import keeps `liveEngine` and `@dayflow/core`'s engine out of the main chunk. The store host is already a dynamic import.

## Known Stubs

None. The 05-13 mount is the planned consumer.

## Threat Model Coverage

- **T-05-12-01:** `parseEnvelope`, `isEngineSnapshot` and `isForwardedMessage` guard every inbound message, with bounded arrays (at most 1000 items). The test posts 15 malformed or unknown messages from a rogue channel; none reach a listener, and valid messages still do.
- **T-05-12-02:** failures of the election, the loader, client init, tick, a worker crash, the store or ingest all lead to `failed` and the stub. There are tests for each, and no unhandled rejections.
- **T-05-12-03:** only the lock holder loads the store host; the follower test asserts that `createStoreHost` and `createClient` are never called.
- **T-05-12-04:** accepted. The channel is same-origin, and snapshots carry ids and scores only.

## Self-Check: PASSED

- Files exist: salienceBoardEngine.ts/.test.ts, leader.ts/.test.ts, liveEngine.ts/.test.ts, browserDeps.ts.
- Commits are on the branch: 347a838, d0ced94, f3ac261, 9780f86, e35367f, 450091f, 3a60220.
- `pnpm exec vitest run --project web apps/web/src/workspace/engine apps/web/src/workspace/state apps/web/src/inspector`: 14 files, 162 passed. This includes projection 8, leader 8 and liveEngine 22.
- `pnpm test`: 126 files, 1276 passed, 1 skipped (that skip existed before this plan), exit 0.
- `pnpm typecheck` (tsc -b): exit 0.
- Biome: `biome check apps/web/src/workspace apps/web/src/inspector/useStoreHost.ts --diagnostic-level=error` reports no errors. `pnpm lint` exits 1 on only the 2 errors that existed before this plan (`public/alpha/orbit.js`, `world-atlas.js`).
- `pnpm boundaries`: no violations (514 modules). `pnpm boundaries:core-purity`: OK.
- `pnpm --filter @dayflow/web build`: exit 0. The main chunk is unchanged at 287.24 kB (91.60 kB gzip).
- **Handoff (d), worker chunk:** the real app build does not emit an engine-worker chunk yet, because nothing in the app imports `liveEngine` until 05-13. I confirmed the worker chunk with a scratch probe build (not committed) that used `liveEngine.ts` as its entry:
  - It emits `engine-worker-*.js` (66.5 kB unminified, 23.1 kB gzip) with zero React references.
  - The store host is a separate dynamic chunk, `store-host-*.js`, loaded through `import("./store-host-….js")`, so it is not in the entry.
- `pnpm test:perf`: all budgets pass. `pnpm test:bundle`: clean, 23 assets.
- Acceptance greps:
  - `export interface LiveBoardEnginePort`, `export const alphaStubBoardEngine` and `export const projectSnapshot` all match.
  - `Date.now` in salienceBoardEngine.ts and `console.` in liveEngine.ts both return nothing.
  - `'dayflow-store'`, `'dayflow-engine'`, `export const electLeader` and `export const browserClock` all match.
  - `export const createLiveBoardEngine`, `import('../../store-host/index.js')` and `alphaStubBoardEngine` (in liveEngine.ts) all match.
