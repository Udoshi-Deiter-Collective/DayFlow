---
phase: 05-board-ui-control-surface
plan: 13
subsystem: web-workspace
tags: [engine, mount, board-06, scenarios, accounting, fast-check, status-chip, d-32, sample-label, e2e]

requires:
  - phase: 05-board-ui-control-surface
    plan: 12
    provides: LiveBoardEnginePort, isLivePort, createLiveBoardEngine, EngineStatus, projectSnapshot
  - phase: 05-board-ui-control-surface
    plan: 11
    provides: EngineCandidate, buildEngineTickRequest
  - phase: 05-board-ui-control-surface
    plan: 09
    provides: bindingFor, WEATHER_DAY_NAME
  - phase: 05-board-ui-control-surface
    plan: 05
    provides: stubNetwork, installClock, expectCleanAxe, workspace-regression spec
provides:
  - buildBoardCandidates, partitionRanked, accountFor, ShelfReason, ESSENTIAL_WATCH_IDS, HUB_URGENT_HORIZON, HUB_CALM_HORIZON (state/boardCandidates.ts)
  - boardModel.ts (types, DEFAULT_WATCHES, loadPersistedBoard with the D-32 rename, buildStoriesByWatch, buildHubEntries, assembleEntries)
  - scenarioWatchIds, boardKeyFor, useOptionalScenarios; ScenariosContextValue.boardKey / watchIds
  - BoardContextValue.shelvedEntries / outsideCount / boardKey / engineStatus / engineFailure / coldStartDay / engineVersion / attachBoardRoot; RankedWatchEntry.shelfReason
  - isHubSignalId, isSampleWatch, HUB_SIGNAL_PREFIX (board/watchBindings.ts); EngineCandidate.horizon / lastNewAt
  - WORKSPACE_ENGINE_PROFILE (engine/workspaceProfile.ts); engineStatusLabel (shell/WorkspaceShell.tsx)
  - apps/web/e2e/workspace-engine.a11y.spec.ts
affects: [05-14+, 05-18 tuning bridge, 05-19 calm shelf, 05-21 Why overlay]

tech-stack:
  added: []
  patterns:
    - "Candidates are built per scenario board before ranking; nothing is post-filtered"
    - "User-shelved candidates still reach the engine (muted/shelved/snoozedUntil) and come back on the shelf with a reason"
    - "React subscribes to the live port with useSyncExternalStore; rank() re-projects on every port revision"
    - "Engine created lazily per mount and scope from its own chunk; the stub serves meanwhile and on failure"

key-files:
  created:
    - apps/web/src/workspace/state/boardCandidates.ts
    - apps/web/src/workspace/state/boardCandidates.test.ts
    - apps/web/src/workspace/state/boardModel.ts
    - apps/web/src/workspace/state/boardModel.test.ts
    - apps/web/src/workspace/engine/workspaceProfile.ts
    - apps/web/src/workspace/shell/engineStatusLabel.test.ts
    - apps/web/e2e/workspace-engine.a11y.spec.ts
  modified:
    - apps/web/src/workspace/state/boardStore.tsx
    - apps/web/src/workspace/WorkspaceApp.tsx
    - apps/web/src/workspace/scenarios/scenariosStore.tsx
    - apps/web/src/workspace/scenarios/scenariosStore.test.ts
    - apps/web/src/workspace/shell/WorkspaceShell.tsx
    - apps/web/src/workspace/shell/shell-workspace.css
    - apps/web/src/workspace/overview/OverviewDeck.tsx
    - apps/web/src/workspace/overview/WatchesView.tsx
    - apps/web/src/workspace/board/watchBindings.ts
    - apps/web/src/workspace/board/watchBindings.test.ts
    - apps/web/src/workspace/engine/inputs.ts
    - apps/web/src/workspace/engine/inputs.test.ts
    - apps/web/src/workspace/engine/leader.ts
    - apps/web/src/workspace/engine/leader.test.ts
    - apps/web/src/store-host/db-worker.ts
    - apps/web/src/workspace/orbit/orbit-stage.css

key-decisions:
  - "`entries` stays the on-board list (engine order, engine calm-shelf items included as tier 'shelved' with reason 'engine', D-16 orbit outer ring); user-shelved Watches move to the new `shelvedEntries`. Existing consumers keep working and the In-orbit list never shows a muted Watch"
  - "Shelf-reason precedence: muted > snoozed > paused > essential-only. Outside-scenario takes precedence over all of them (an outside Watch is not a candidate)"
  - "Hub signals (`hub-*`) are on every scenario board, bind as live desk-less samples (origin 'hub', never labelled Sample), and carry Horizon (urgent 1.0, otherwise 0.5) plus their latestAt as Novelty, so the engine does not shelve an imminent meeting for lack of desk history"
  - "ScenariosProvider now wraps BoardProvider; BoardProvider reads scenarios through useOptionalScenarios so it still renders alone (ALL board)"
  - "Engine scope: `account:<email>` (lowercased, ≤128 chars) when signed in, else `guest`; a scope change disposes the engine and creates a new one (T-05-13-04)"
  - "Desk payloads and locale reach the engine from effects on `liveFeeds` / `state.locale`, not from inside refreshFeeds/setLocale, so a payload fetched before the lazy engine finished loading is still pushed (ingest is idempotent)"
  - "The initial engine profile is a constant Orient profile (dropCap 5, the core step nearest the workspace's 4) until 05-18 bridges Tune"

requirements-completed: [BOARD-01, BOARD-02, BOARD-06]

duration: ~22min
completed: 2026-12-20
---

# Phase 5 Plan 13: Live Engine Mounted in the Workspace Summary

**The shipped workspace now runs the real salience engine. It is created lazily for each mount and scope, and the 5.1 stub serves while it starts, under `?engine=stub`, or when it fails. Muted, snoozed, paused and essential-only Watches go to the engine and come back on the shelf with a reason, so ranked + shelved + outside = total (fast-check). Each scenario is its own board with one hero and an "N outside this scenario" chip. A header chip shows the engine's true status, and the Weather Watch reads "Weather & day". `boardStore.tsx` went from 1028 lines to 722.**

## Performance

- **Duration:** about 22 min (20:30 to 20:52 EST)
- **Tasks:** 3, plus one fix commit and one refactor commit
- **Files:** 7 created, 16 modified, 0 deleted

## Accomplishments

### Candidates (`state/boardCandidates.ts`)

- `buildBoardCandidates` returns `{ boardKey, engine, rank, shelfReasons, outsideIds, total }`. The engine candidates set:
  - `muted` for muted Watches;
  - `shelved` for paused and essential-only Watches;
  - `snoozedUntil` when there is one;
  - `pinned`, which is kept even when the Watch is also muted;
  - `hasDeepLink` for desk Watches whose lead story has a URL.
- Rank candidates mark every user-shelved Watch `shelved`, so the stub drops them.
- `partitionRanked` puts user-shelved and unranked candidates back on the shelf with a reason. A candidate the snapshot omitted becomes `engine`, so nothing vanishes.
- `accountFor` checks the invariant. A fast-check property (300 runs) covers random Watch sets, random mute/pause/pin/snooze flags, essential-only, scenario subsets and 0 to 3 Hub signals. It asserts the balance, exactly one hero whenever the board is non-empty, and a reason on every shelved item.

### Scenarios (`scenariosStore.tsx`)

- New: `scenarioWatchIds` (null on ALL), `boardKeyFor` (sorted and stable, e.g. `school+work`), and `boardKey` / `watchIds` on the context.
- `filterEntriesByScenario` no longer falls back to every entry. It preserves order, is idempotent, and lets Hub ids through.

### Store and model

- **`boardStore.tsx`** (722 lines):
  - Builds the candidate set, then `submit`s it to the live port in an effect.
  - `useSyncExternalStore(engine.subscribe, engine.getVersion)` puts the version in the ranking memo, so every snapshot re-projects.
  - Adds `shelvedEntries`. `mutedCount` and `essentialHiddenCount` are now derived from shelf reasons.
  - Adds `outsideCount`, `boardKey`, `engineStatus`, `engineFailure`, `coldStartDay`, `engineVersion` and `attachBoardRoot`.
  - The Hub signals from 1366c9a/a517ea9 are kept: they reach the engine, are masked under the Privacy Curtain, and count toward the muted and essential-only totals.
- **`boardModel.ts`** holds what moved out of the store, with no React:
  - the types (re-exported from `boardStore`, so callers are unchanged);
  - `DEFAULT_WATCHES`, now with `WEATHER_DAY_NAME`;
  - `loadPersistedBoard`, which applies the one-way D-32 rename only to the untouched name `'Weather'`;
  - `buildStoriesByWatch`, `buildHubEntries` and `assembleEntries`.

### App shell

- **`WorkspaceApp.tsx`:**
  - `useWorkspaceEngine` calls `createLiveBoardEngine(...)` inside a dynamic `import()` of `liveEngine` and `workspaceProfile`, and disposes the engine on unmount or scope change. An injected `engine` prop still wins (for tests).
  - `?engine=stub` selects the stub.
  - If the chunk fails to load, status becomes `failed`.
  - The Slack/GitHub OAuth handling and `syncHubSalienceSignals` from 5.2 are untouched.
- **`WorkspaceShell.tsx`:**
  - Engine chip with `data-engine-status`. Its text is "Starting…", "Simple ordering", "Learning your usual · day N of 7" or "Live"; there is no chip on the stub. The failure reason goes in its title.
  - An "N outside this scenario" button that opens the scenario editor.
  - The `<main>` board root carries the focus-lock ref, `data-engine-status` and `data-engine-version`.
- **`OverviewDeck` / `WatchesView`:**
  - An R3 "Sample" badge (the existing `df-ws-badge`, no new colours) on Watches where `isSampleWatch(id)` is true.
  - `data-hero="true"` on the In-orbit hero row.

### Handoffs from earlier plans

| Handoff | Status |
|---|---|
| Lazy creation once per mount unless injected | Done |
| `failureReason()` drives the chip | Done |
| `requestSoon` on visibilitychange | Already inside `liveEngine` (05-12) |
| `tracker.locked()` read at tick time | Already inside `liveEngine` (05-12) |
| Locale passed as `countryCode`, not `country` | Done |
| Desk payload bridged via `pushFeeds`, no second fetch | Done |
| Worker chunk | `dist/assets/engine-worker-z_pwYghx.js`, 16.81 kB minified, 0 React references and no imports. `chunk-liveEngine` is 21.33 kB and `chunk-workspaceProfile` 1.07 kB. The main chunk is 287.60 kB (91.80 kB gzip), up 0.36 kB from 287.24 kB |

## Task Commits

1. **Task 1:** `eb9fc4f`, feat: board candidates account for every Watch; scenarios are boards.
2. **Task 2:** `b380782`, feat: mount the live salience engine in the workspace.
3. **Deviation fixes found by the Task 3 e2e:** `2ca6af1`, fix: parameterless SQL in the OPFS worker; orbit node hit box is its disc.
4. **Task 3:** `27d6d59`, test: engine-mounted workspace e2e.
5. **Refactor:** `2d1c5d9`, refactor: the engine chip words moved into WorkspaceShell (to meet the plan's acceptance grep), with a unit test.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] sqlite-wasm rejected any bind on a statement with no parameters**
- **Found during:** Task 3. The first e2e run showed the chip "Simple ordering" with the title "This statement has no bindable parameters."
- **Issue:** `db-worker.ts` passed `bind: []` to every statement. sqlite-wasm throws on any bind, even an empty one, when the SQL has no `?`. The live engine therefore failed at boot in every real browser. Unit tests run on the Node DB and never caught it.
- **Fix:** a statement with no parameters now gets no `bind`.
- **Files modified:** `apps/web/src/store-host/db-worker.ts`
- **Commit:** `2ca6af1`

**2. [Rule 1 - Bug] Orbit node buttons broke WCAG 2.5.8 target-size once "Weather & day" widened a label**
- **Found during:** Task 3. Axe flagged `.df-orb--cat-7` in the stub-order, after-mute and fallback states: a target squeezed to 15.9 px.
- **Issue:** the label sat in flow, so each orbit button was as wide as its name. The 13-node ellipse overlaps, and a longer name squeezed a neighbour below 24 px. Any long custom Watch name could cause the same failure.
- **Fix:** the label and meta are now absolutely positioned under the disc, so the hit box is the 30 or 44 px disc. Clicking the label still activates the button.
- **Files modified:** `apps/web/src/workspace/orbit/orbit-stage.css`
- **Commit:** `2ca6af1`

**3. [Orchestrator handoff] Hub signals through the live engine**
- Added `origin: 'hub'` to `WatchBinding`, plus `isHubSignalId` and `isSampleWatch`.
- Added optional `EngineCandidate.horizon` and `lastNewAt`. `inputs.ts` clamps `horizon` to [0, 1] and uses it for non-Weather Watches. `lastNewAt` stands in when there is no desk volume. The `leader.ts` guard validates both fields.
- Files outside `files_modified`: `watchBindings.ts`, `inputs.ts`, `leader.ts` and their tests.
- Hub ids are actually `hub-…` (the brief said `hub:*`).

**4. Interpretation: entries vs shelf**
- The plan says to build entries for shelved ids too. Putting them in `entries` would have shown muted Watches again in every existing consumer (In-orbit list, orbit, brief, Glance, ticker). They went into a separate `shelvedEntries` instead, with `shelfReason` on every entry.

**5. Interpretation: where feeds and locale are pushed**
- The plan says to push from `refreshFeeds` and `setLocale`. Effects on `liveFeeds` and `state.locale` are used instead, because the first fetch completes before the lazy engine exists.

**6. Interpretation: lazy creation**
- The plan's `useState(() => createLiveBoardEngine(...))` was replaced with an effect plus a dynamic import, which is StrictMode-safe and keeps the engine and core out of the main chunk. The acceptance grep still matches.

**7. Interpretation: provider order**
- `ScenariosProvider` was moved outside `BoardProvider`, because the board needs the scenario membership to build candidates.

**8. Interpretation: chip class**
- The plan's `ws-chip ws-chip--engine` class does not exist. The engine chip uses the existing `df-ws-context-chip`, with a `--engine` modifier that only sets `cursor: default`.

## Issues Encountered / Notes for Later Plans

- **Possible flake in the 05-05 regression spec:** "In-orbit list order equals the Orbit node DOM order" failed once in about 330 runs of that spec, then passed 6/6 alone and in two full a11y runs (134/134 each).
  - The probable cause is that the test reads the ranked list and the orbit nodes in two separate `allInnerTexts()` calls. The engine can now land a snapshot between them (stub order, then engine order, or after a scenario switch).
  - Both lists come from the same `entries` in one React commit, so the product invariant holds.
  - The spec was not modified, as instructed. If it recurs, read both lists in one `page.evaluate`, or wait for `data-engine-version` to settle.
- **Duplicated OAuth toasts in `WorkspaceApp.tsx` (from 5.2):** the Slack and GitHub blocks still run twice per callback (two `navigate('hub')` calls and two toasts). Those lines were not touched, as instructed.
- **For 05-19 (calm shelf):**
  - Render `shelvedEntries`, whose `shelfReason` is `muted`, `snoozed`, `paused`, `essential-only` or `engine`.
  - Engine calm-shelf items stay in `entries` with `rankItem.tier === 'shelved'` and `shelfReason: 'engine'`.
  - `mutedCount` and `essentialHiddenCount` count only Watches on the current board. Muted Watches outside the scenario are counted in `outsideCount`.
- **For 05-18 (Tune bridge):** replace `WORKSPACE_ENGINE_PROFILE` with a profile derived from tuning, and call `setProfile`.
- **Hub signals are on every scenario board.** Revisit if Personal should hide work signals.
- **Board switches:** right after a switch, the projection uses the previous board's snapshot. The hero can be missing for one tick, until the new board's first snapshot arrives. The e2e waits for it.
- **Day-0 shelving:** most sample Watches score near 0 on day 0 (H and A only), so the engine may place them on its calm shelf (tier `shelved`). They stay visible in the In-orbit list and the orbit.

## Known Stubs

None that block the goal.

- `WORKSPACE_ENGINE_PROFILE` is a deliberate constant until 05-18.
- `filteredCount` still uses the 5.1 sample numbers. This is unchanged and out of scope.

## Threat Model Coverage

- **T-05-13-01 (accept):** `?engine=stub` only selects the stub. The e2e asserts there is no chip and the 5.1 order.
- **T-05-13-02 (mitigate):** fast-check accounting invariant, a shelf reason on every shelved entry, and the "every Watch is accounted for" e2e (visible + muted + outside = 13).
- **T-05-13-03 (mitigate):** the e2e serves `**/engine-worker*.js` as 500. The board renders 13 rows with one hero and the chip reads "Simple ordering". An import failure also sets `failed`.
- **T-05-13-04 (mitigate):** the scope is `account:<email>` or `guest`, and a scope change disposes the engine.

## Self-Check: PASSED

- **Files:** the 7 created files exist (`boardCandidates.ts/.test.ts`, `boardModel.ts/.test.ts`, `workspaceProfile.ts`, `engineStatusLabel.test.ts`, `workspace-engine.a11y.spec.ts`).
- **Commits:** eb9fc4f, b380782, 2ca6af1, 27d6d59 and 2d1c5d9 are on the branch. `git log a517ea9..HEAD --diff-filter=D`: no deleted files.
- **Commands:**

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 132 files, 1318 passed, 1 skipped (baseline 1294 + 24 new) |
| `pnpm test:core:coverage` | 36 files, 457 passed (thresholds met) |
| `pnpm boundaries` | no violations (530 modules) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` | exit 0 |
| `pnpm test:perf` | all budgets pass |
| `pnpm test:bundle` | clean, 32 assets |
| `pnpm validate:palette` | 0 blocking |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines: `public/alpha/orbit.js`, `world-atlas.js`) |

- **Playwright,** with a scratch config on port 4391 (deleted afterwards):
  - workspace-engine plus regression plus cutover: 16/16 passed, then 48/48 with `--repeat-each=3`.
  - workspace-engine alone: 20/20 with `--repeat-each=4`.
  - Full a11y project: 67/67, then 134/134 twice with `--repeat-each=2`.
- **Acceptance greps:** all match, including `createLiveBoardEngine(`, `useSyncExternalStore(`, "outside this scenario", "Learning your usual", `>Sample<` and 5 `^test(` (171 lines). The old pre-filter and the old fallback strings are gone. `wc -l boardStore.tsx` is 722.
