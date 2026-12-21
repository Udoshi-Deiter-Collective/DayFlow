---
phase: 05-board-ui-control-surface
plan: 23
subsystem: web-workspace
tags: [board-05, board-08, board-09, d-17, d-27, df-047, adr-0014, reflow-narration, layout-undo, keep-still, calm, e2e]

requires:
  - phase: 05-board-ui-control-surface
    plan: 14
    provides: board ledger ('reflow', 'restore-layout' ops, actor 'system'), appendBoardAction routing through the port
  - phase: 05-board-ui-control-surface
    plan: 18
    provides: coreTuningStore (localStorage mirror + attachDb), legacy stillMotion mirror of core sensory 'still'
  - phase: 05-board-ui-control-surface
    plan: 21
    provides: WidgetSpread History (historyFor labels 'Moved by the board' / 'Layout restored'), readBoardHistory, widget:open
provides:
  - engine/reorder.ts: isSystemReorder, biggestMove, movePhrase (change-based reasons), othersClause, reflowReason (<=140 chars)
  - engine/calmState.ts: CalmState (firstReflowSeen / markFirstReflowSeen), registerCalmState, getCalmState (null for the stub)
  - liveEngine: system 'reflow' ledger rows on every engine tick reorder; user 'restore-layout' rows on Undo; first-reflow flag in app_kv ('first-reflow-narrated'); FIRST_REFLOW_KV_KEY
  - LiveBoardEnginePort.writeTuningProfile / appendTuningLedger (leader writes, follower forwards, queued while booting); portTuningDb(port) adapter; coreTuningStore attached in boardStore
  - board/reflowNarration.ts: narrationFor, createReflowTracker, CHIP_TEXT, CHIP_TTL_MS
  - board/ReflowNarration.tsx (+ narration.css): first-reflow note and "Board updated · Undo" chip, mounted in the stage head row on both faces (OrbitCard, OrbitFullscreenView)
  - Registry id board:undo-reflow "Undo the last board reorder" + handler; board:keep-still now writes core sensory 'still' and the motion freeze together
  - engine-core: a restored layout holds (holdRestored) instead of being re-moved on the next tick
  - BoardContextValue.livePort
  - apps/web/e2e/workspace-calm.a11y.spec.ts (4 tests)
affects: [05-22 (OrbitStageIsland onOpenFocused removal), 05-24 (Tune Still chip copy), 05-25 (curtain masking of narration names), engine replay corpus (restore hold)]

tech-stack:
  added: []
  patterns:
    - "UI calm state rides on the port via a WeakMap registry (getCalmState(port)), so UI code never imports the lazy liveEngine module"
    - "Reorder reasons compare the mover's decomposition with the previous snapshot's and name the term that changed most in the move direction; static-term fallback only without a previous snapshot"
    - "A per-port reflow tracker (WeakMap) is shared by the narration component and the board:undo-reflow handler, so the palette and the chip undo the same layout"
    - "Narration surfaces render in flow in the stage head row, never over the stage, so they cannot cover nodes, satellites or the Satellites pill"

key-files:
  created:
    - apps/web/src/workspace/engine/reorder.ts
    - apps/web/src/workspace/engine/calmState.ts
    - apps/web/src/workspace/board/reflowNarration.ts
    - apps/web/src/workspace/board/reflowNarration.test.ts
    - apps/web/src/workspace/board/ReflowNarration.tsx
    - apps/web/src/workspace/board/narration.css
    - apps/web/e2e/workspace-calm.a11y.spec.ts
  modified:
    - apps/web/src/workspace/engine/liveEngine.ts
    - apps/web/src/workspace/engine/liveEngine.test.ts
    - apps/web/src/workspace/engine/leader.ts (engine-side protocol, owned this wave)
    - apps/web/src/workspace/engine/leader.test.ts
    - apps/web/src/workspace/engine/engine-core.ts (Rule 1 fix, engine/* owned this wave)
    - apps/web/src/workspace/engine/engine-core.test.ts
    - apps/web/src/workspace/state/boardEnginePort.ts (owned this wave)
    - apps/web/src/workspace/state/boardStore.tsx (outside files_modified: attachDb call + livePort context field)
    - apps/web/src/workspace/orbit/OrbitCard.tsx
    - apps/web/src/workspace/orbit/OrbitFullscreenView.tsx
    - apps/web/src/workspace/actions/handlers/board.ts
    - packages/ui/src/actions/groups/board.ts

key-decisions:
  - "Narrate only engine 'tick' reorders. 'intent' (the user's own action), 'profile' (a tuning change the user just made), 'focus-lock' and 'cold-start' never narrate and never write a reflow row"
  - "Silent cases: no previous snapshot, a version that is not newer, no moved ids, no hero (the empty tick right after a scenario switch), or a different Watch set (board switch)"
  - "First-reflow flag lives in the store's app_kv ('first-reflow-narrated', scoped). An unreadable flag counts as seen (never nag). Followers treat it as seen and never write it; a mark made before boot is written at boot"
  - "Reason copy is change-based: 'Moved up 3 places because it's busier than usual', '... because something new arrived', '... because it has calmed down'; with no term delta, 'as other Watches settled' / 'because other Watches need you more right now'. Own phrase map, not TERM_LABELS (those name static factors)"
  - "The chip ('Board updated · Undo') lasts 30 s through quiet ticks, is replaced by the next reorder, and leaves on a board switch. The first narration stays until Why? / Keep it still / Got it"
  - "Undo = restoreLayout(prior order, tiers) + a user 'restore-layout' ledger row on the biggest mover. The engine now holds a restored layout for the trailing hour's budget (it spends the budget at the restore time and resets the hero clamp)"
  - "board:keep-still keeps the core write: it sets core attention.sensory 'still' (10-tick dwell, 1 move/h) with reason 'Keep my layout still' / 'Let my layout move again', AND motionFreeze 'keep-still', with one undo toast that reverses both. It no longer forces the preset to 'custom'"
  - "Tuning profile and tuning ledger writes go through the engine port (leader writes, follower forwards, queued while booting); appends are de-duplicated against the newest 500 stored ids"
  - "No aria-live on the narration (ticks must not be announced); it precedes the stage in DOM and Tab order"

requirements-completed: [BOARD-08, BOARD-09, BOARD-05]

duration: ~160min
completed: 2026-12-21
---

# Phase 5 Plan 23: Calm Guarantees (Reflow Narration, Layout Undo, Keep My Layout Still) Summary

**The first time the engine reorders a profile's board, the board says so in place, for example: "Your board reordered itself: Space & science moved up because something new arrived, and 5 others shifted to make room." The note offers [Why?], which opens that Watch's spread, plus [Keep it still] and [Got it], and it shows once per profile because the flag lives in the store's app_kv. After that, every reorder shows only a quiet "Board updated · Undo" chip. Undo restores the prior In-orbit order, and the engine now holds that order. Every tick reorder is written to the board ledger as a system `reflow` row with the before/after layout and a reason of 140 characters or fewer, and every Undo is written as a `restore-layout` row, so both show in the Watch's History. "Keep my layout still" is now real: one action sets core sensory `still` (10-tick dwell, at most one move an hour) and freezes ambient motion together.**

## Performance

- **Duration:** about 160 min, including e2e exploration and iterations
- **Started:** 2026-12-21T05:00Z (first commit 05:20Z)
- **Completed:** 2026-12-21T06:00Z
- **Tasks:** 3, in 7 commits (Task 1 TDD RED + GREEN, Task 2, a Rule 1 engine fix, a reason/placement refinement, Task 3 e2e, a format fix)
- **Files:** 19 changed vs 258ec48, 0 deleted

## Accomplishments

### Engine side (`engine/reorder.ts`, `engine/calmState.ts`, `engine/liveEngine.ts`, `engine/leader.ts`)
- **Reflow ledger rows.** After each tick, `ledgerReflow` compares the snapshot with the last ledgered snapshot of the same board. It writes one system `reflow` row on the biggest mover (`biggestMove`; ties go to the lower destination index). The row carries `before`/`after` `{order, tiers}`, `createdAt` = the snapshot's `computedAt`, and the reason from `reflowReason`. A refused write never takes the engine down. With no previous snapshot, the reason is "Moved by the board" and `before` is null.
- **First-reflow flag.** `loadCalm` reads `app_kv` at leader boot. `markFirstReflowSeen` writes `'1'`, or queues the write until boot. Followers are inert.
- **Tuning persistence through the port.** New `tuning-profile` and `tuning-ledger` writes go through the same leader/follower/queue path as board actions, with guards in `leader.ts` (`isTuningLedgerEntry`). `portTuningDb(port)` lets `coreTuningStore.attachDb` persist through the port, and `boardStore.tsx` attaches it when the port is live.
- **Undo.** `restoreLayout` writes a user `restore-layout` row (forwarded by followers) before the restore message.

### Engine core (`engine/engine-core.ts`)
- `restore()` marks the board `holdRestored`. On the next tick, `holdRestoredLayout` fills the trailing hour's move window and resets the hero clamp at that moment. Without this, Undo was re-moved on the next tick whenever budget remained.

### UI (`board/reflowNarration.ts`, `board/ReflowNarration.tsx`, `narration.css`)
- `narrationFor(prev, next, flags, names)` is a pure model. `createReflowTracker` subscribes to the port, keeps the model and the undo layout, and clears the chip after 30 s or on a board switch.
- The component renders in the stage's head row on both faces (in flow and before the stage), so it never covers an Orbit node, a satellite or the "Satellites · all" pill.
- The narration is `role="note"`, labelled "Your board reordered itself", and is not a live region. It uses token-only styles and has no transitions or animations.

### Actions (`packages/ui/src/actions/groups/board.ts`, `actions/handlers/board.ts`)
- `board:undo-reflow` is registered and handled. It goes through the shared tracker, or shows the toast "Nothing to undo".
- `board:keep-still` writes core sensory and `motionFreeze('keep-still')` together, with an undo toast that reverses both ("Layout held still" / "Layout can move again").

### E2E (`apps/web/e2e/workspace-calm.a11y.spec.ts`, 4 tests, 32/32 over 8 repeats)
1. The first engine reorder shows the narration with Why?, Keep it still and Got it. It comes before the stage, has no aria-live and is axe-clean. Why? opens the named Watch's spread.
2. Got it, then reload: no narration again. A Social-desk burst gives the chip, not a narration (axe-clean). Undo restores the prior In-orbit order, which holds over 4 more ticks. The moved Watch's History lists "Layout restored" and "Moved by the board".
3. Keep it still: the toast appears, the stage goes `data-motion="frozen"` and stays frozen after reload, and three desk bursts inside one hour give at most one reorder (MutationObserver on `data-engine-version`).
4. Reduced motion, Grid view: every `.df-tile` has a computed `transition-duration` of 0s, the narration has no animations, and the page is axe-clean.

## Task Commits

1. **Task 1 RED:** `8a54410` test(05-23): add failing tests for reflow ledger rows, first-reflow flag and tuning writes via the port
2. **Task 1 GREEN:** `dd7cdaf` feat(05-23): narration model, system reflow ledger rows and first-reflow flag
3. **Task 2:** `e4a72aa` feat(05-23): first-reflow narration in both views and a real Keep my layout still
4. **Rule 1 fix:** `ee24573` fix(05-23): hold a restored layout instead of re-applying the reorder
5. **Refinement:** `74909ac` feat(05-23): change-based reorder reasons and in-flow narration placement
6. **Task 3:** `4122016` test(05-23): calm guarantees e2e: narration, undo chip, keep-still, reduced motion
7. **Format:** `55ebd80` chore(05-23): biome format engine-core restore hold

## Checks

- `pnpm install --frozen-lockfile`: OK. `pnpm typecheck`: exit 0.
- `pnpm test`: 151 files, **1569 passed, 1 skipped**, against a main baseline of 1533 passed, 1 skipped.
- `pnpm check:actions`: clean (58 actions, 45 data-action attributes, 130 files).
- `pnpm test:core:coverage`: passed (lines 98.2%, functions 96.6%).
- `pnpm boundaries`: no violations (601 modules). `pnpm boundaries:core-purity`: OK.
- `pnpm build` (after deleting `dist`): 8/8. `pnpm test:perf`: passed (main bundle 90765 B gzip, 49.2%; workspace chunk 52172 B, 84.9%). `pnpm test:bundle`: clean (38 assets). `pnpm validate:palette`: 0 failures.
- `biome check . --diagnostic-level=error`: only the 2 pre-existing errors (3 "×" lines).
- Playwright on a scratch config (port 4404, since deleted): full a11y project **113/113**, which is main's 109 plus these 4. The calm spec also passed 32/32 with `--repeat-each=8`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Undo on the reflow chip was re-applied by the engine**
- **Found during:** Task 3 e2e exploration
- **Issue:** `restore()` put the prior layout back, but the next tick re-ranked and moved the Watch again whenever move budget remained.
- **Fix:** `holdRestored` on the board record. The first tick after a restore spends the trailing hour's budget and resets the hero clamp, and the board moves again after the hour. Tested RED, then GREEN, in engine-core.test.ts.
- **Files:** engine/engine-core.ts, engine/engine-core.test.ts
- **Commits:** ee24573, 55ebd80

**2. [Rule 1 - Bug] Reason copy named a static factor all Watches share**
- **Issue:** The first copy said "because you often open it" for every move, because affinity was the strongest static term.
- **Fix:** `movePhrase` compares against the previous snapshot's decomposition and names the term that changed most in the move direction. It uses its own lift/ease phrase maps, with neutral fallbacks.
- **Commit:** 74909ac

**3. [Rule 1 - Bug] Narration covered by, and chip overlapping, stage chrome**
- **Issue:** As an absolute overlay on the stage, the chip overlapped a satellite link and the narration's buttons sat under the "Satellites · all" pill. Both failed axe target-size.
- **Fix:** Render both in flow in the stage head row. While the narration shows, the row keeps a 32 px bottom band free.
- **Commit:** 74909ac

**4. [Rule 2] Chip persisted through quiet ticks**
- **Issue:** The chip cleared on the very next snapshot, so a tick one second after a reorder took the Undo away.
- **Fix:** The chip now stays its full 30 s (D-17's undo window) and leaves on a board switch or the next reorder.
- **Commit:** 74909ac

### Scope notes
- New engine files `engine/reorder.ts` and `engine/calmState.ts`. engine/* is owned this wave.
- **Outside files_modified:**
  - `state/boardStore.tsx`: the allowed one-line `attachDb(portTuningDb(engine))` effect, plus a `livePort` field on the board context that the narration and handler need.
  - `engine/leader.ts`, `state/boardEnginePort.ts`: interface additions for tuning writes. Both owned this wave.
- 'profile' reorders are also not narrated or ledgered. They follow the user's own tuning change.
- Followers treat the first reflow as seen and never write the flag.

## Known Stubs

None. Narration, chip, undo, ledger rows and Keep-still are wired to the live engine. On the stub engine (no live port), `getCalmState` returns null, so the board never narrates there. That is intentional.

## Threat Flags

| Flag | File | Description |
|------|------|-------------|
| threat_flag: privacy-surface | apps/web/src/workspace/board/ReflowNarration.tsx | The narration names a Watch in plain text over the board. Curtain or private masking (T-05-23-03) is left to 05-25. |
| threat_flag: scope | apps/web/src/workspace/engine/liveEngine.ts | Tuning profile and tuning ledger tables are not user-scoped (pre-existing in the store schema). Routing writes through the port does not change that. |
| threat_flag: forwarded-input | apps/web/src/workspace/engine/leader.ts | New forwarded message types (tuning-profile, tuning-ledger) from other tabs. Guarded by `isTuningLedgerEntry`, with diffs capped at MAX_FORWARDED_ITEMS. |

## Handoffs for 05-25+

- **05-22:** remove the deprecated optional `onOpenFocused` prop from `OrbitStageIsland.tsx`. OrbitCard no longer passes it.
- **05-24:** Tune's Still chip should record "Keep my layout still" / "Let my layout move again" (the reasons exported from `actions/handlers/board.ts`) and read the same core `attention.sensory`. The handler already keeps `motionFreeze('keep-still')` in step.
- **05-25:** mask Watch names in the narration and chip under the curtain or private mode.
- Older localStorage-only tuning ledger entries from earlier sessions are not backfilled to the store. `attachDb` flushes only entries made this session before attach.
- Engine replay corpus: `holdRestored` changes post-restore behaviour (no move for the trailing hour's budget). Re-baseline when the corpus is seeded.

## Self-Check: PASSED

- Files: reorder.ts, calmState.ts, reflowNarration.ts, reflowNarration.test.ts, ReflowNarration.tsx, narration.css and workspace-calm.a11y.spec.ts are all present.
- Commits: 8a54410, dd7cdaf, e4a72aa, ee24573, 74909ac, 4122016 and 55ebd80 are all in `git log`.
- `git log 258ec48..HEAD --diff-filter=D --name-only`: empty.
