---
phase: 05-board-ui-control-surface
plan: 14
subsystem: web-workspace
tags: [board-05, tune-03, overrides, undo, toast-queue, ledger, muted-topic, affinity, d-17, e2e]

requires:
  - phase: 05-board-ui-control-surface
    plan: 13
    provides: live engine mounted, buildBoardCandidates/partitionRanked, ShelfReason, boardModel.ts
  - phase: 05-board-ui-control-surface
    plan: 12
    provides: LiveBoardEnginePort (intent, recordInteraction), leader election and forwarding
  - phase: 05-board-ui-control-surface
    plan: 08
    provides: DbClient.appendBoardAction / upsertMute / appendInteraction, board-ops guards
  - phase: 05-board-ui-control-surface
    plan: 03
    provides: BoardActionEntry, BoardActionOp, MutedTopic
provides:
  - createBoardActions, BoardActions, BoardActionDeps, SNOOZE_MS, MUTE_MS, OFFLINE_NOTICE, HUB_REFUSAL (state/boardActions.ts)
  - createToastQueue, MAX_TOASTS, UNDO_TOAST_MS, PLAIN_TOAST_MS (ui/toastQueue.ts)
  - showUndoToast; dismissToast(id?) (ui/Toast.tsx)
  - BoardContextValue.snoozeWatch / unsnoozeWatch / shelveWatch / unshelveWatch / setWatchPrivate
  - WorkspaceWatch.shelved / .private; ShelfReason 'shelved'
  - LiveBoardEnginePort.appendBoardAction / upsertMute / scope; ForwardedMessage 'board-action' | 'mute'
  - apps/web/e2e/workspace-overrides.a11y.spec.ts
affects: [05-18 tuning bridge, 05-19 action cluster + calm shelf, 05-21 History card, 05-25 privacy redaction]

tech-stack:
  added: []
  patterns:
    - "One action module owns every discrete override: commit first, then ledger, mute dual-write, interaction, undo toast"
    - "Undo restores only the field it changed, against current state, so concurrent undos never clobber each other"
    - "Store writes go through the live engine port (leader writes, follower forwards, boot queues) because only the leader tab may open the OPFS store"
    - "Toasts are a pure timer-injected queue behind useSyncExternalStore; the live region is the container only"

key-files:
  created:
    - apps/web/src/workspace/ui/toastQueue.ts
    - apps/web/src/workspace/ui/toastQueue.test.ts
    - apps/web/src/workspace/state/boardActions.ts
    - apps/web/src/workspace/state/boardActions.test.ts
    - apps/web/e2e/workspace-overrides.a11y.spec.ts
  modified:
    - apps/web/src/workspace/ui/Toast.tsx
    - apps/web/src/workspace/workspace.css
    - apps/web/src/workspace/state/boardStore.tsx
    - apps/web/src/workspace/state/boardModel.ts
    - apps/web/src/workspace/state/boardCandidates.ts
    - apps/web/src/workspace/state/boardCandidates.test.ts
    - apps/web/src/workspace/state/boardEnginePort.ts
    - apps/web/src/workspace/engine/liveEngine.ts
    - apps/web/src/workspace/engine/liveEngine.test.ts
    - apps/web/src/workspace/engine/leader.ts
    - apps/web/src/workspace/engine/leader.test.ts

key-decisions:
  - "The board ledger and muted_topic are written through LiveBoardEnginePort.appendBoardAction/upsertMute, not a second DbClient: only the elected leader tab may open the OPFS store, so a follower forwards the row and a booting leader queues it (bounded at 100)"
  - "Interactions go through engine.recordInteraction (which already persists them, scoped); db.appendInteraction is used only when there is no engine"
  - "Undo restores the exact original field (including its absence) of one Watch or one mute key against current state, so undoing toast 1 never reverts action 2"
  - "Unmute upserts muted_topic with expiresAt = now; undo of a mute does the same; undo of an unmute restores the original expiry. Nothing is deleted"
  - "The revert row carries op 'revert', before/after swapped, and revertedByEntryId = the original row's id (append-only ledger)"
  - "Queue capacity is 3 for all toasts; a plain toast is evicted before any undo toast, and an evicted undo is never run"
  - "Hub signals (hub-*) can be muted/unmuted (the candidate builder honours their mute); pin/snooze/shelve/private on them show a plain refusal toast and write nothing"
  - "Shelf-reason precedence is now muted > snoozed > shelved > paused > essential-only; user-shelved Watches reach the engine flagged shelved"
  - "Ledger ids are time-sortable (base-36 ms + randomUUID) generated in the store, so @dayflow/core's ULID factory stays out of the main chunk"

requirements-completed: [BOARD-05, TUNE-03]

duration: ~20min
completed: 2026-12-20
---

# Phase 5 Plan 14: Board Overrides with Reasoned 30 s Undo Summary

**Pin, 24 h mute, 4 h snooze, shelve and private (and their inverses) now live in one tested action module. Each action commits immediately, appends a board-ledger row, dual-writes mutes to the v3 `muted_topic` table, feeds affinity (`hero_up`, `dismiss`, `snooze`) and shows a reasoned undo toast. Up to three undo toasts stack, each on its own 30 s timer, and undoing one never touches another. Undo appends a `revert` row that points at the original; nothing is deleted.**

## Performance

- **Duration:** about 20 min (20:59 to 21:19 EST)
- **Tasks:** 3 (Task 1 TDD RED + GREEN; Task 2 test and implementation in one commit; Task 3 e2e)
- **Files:** 5 created, 11 modified, 0 deleted

## Accomplishments

### Toast queue (`ui/toastQueue.ts`, `ui/Toast.tsx`)

- `createToastQueue(timers)` is a pure queue with `push`, `undo`, `dismiss`, `dismissAll`, `subscribe` and `getSnapshot`:
  - `MAX_TOASTS = 3`; at capacity the oldest plain toast goes first, then the oldest undo toast. An evicted toast's timer is cleared and its undo is never run.
  - Undo toasts live `UNDO_TOAST_MS` (30 s) from their own push, plain toasts `PLAIN_TOAST_MS` (4 s); `durationMs` overrides it (0 = sticky).
  - `undo(id)` runs the action once and removes only that toast.
  - Each snapshot is a new frozen array, and the same reference while nothing changes.
- `Toast.tsx`:
  - `showToast(text, options)` keeps its signature, so all 20+ existing callers work unchanged. It no longer replaces the toast on screen.
  - New `showUndoToast(text, reason, onUndo)`.
  - `dismissToast(id?)` dismisses one toast, or all of them.
  - `ToastViewport` renders a polite live region (`.df-ws-toast-region`) holding an `<ol aria-label="Notifications">`. Each toast is an `<li class="df-ws-toast">` with its text, a secondary reason span and a button labelled `` `${label}: ${text}` `` (e.g. "Undo: Pinned Culture").
- `workspace.css`: the region takes the old fixed positioning and the stack has an 8 px gap. Toasts keep their existing tokens and gain `pointer-events: auto`. Two small rules were added: a reason colour (`--df-ink-secondary`) and a 24 px minimum height on the action button (WCAG 2.5.8).

### Board actions (`state/boardActions.ts`)

- `createBoardActions(deps)` provides `pin`, `unpin`, `togglePin`, `mute24h`, `unmute`, `snooze`, `unsnooze`, `shelve`, `unshelve` and `setPrivate`. It exports `SNOOZE_MS = 4 * 3_600_000` and `MUTE_MS = 24 * 3_600_000`.
- Every action follows the same sequence:
  1. Compute before/after of one field immutably and commit it.
  2. Append a ledger row (`actor: 'user'`, reason ≤ 140 chars, scoped).
  3. For mutes, upsert `muted_topic`.
  4. Record the interaction; a pin also sends `engine.intent([id])`.
  5. Show an undo toast with a plain-language reason. Examples: "Pinned World news" / "Stays at the top of your board until you unpin it", and "Unmuted Social" / "Muted 3 h ago · back on your board" (the D-17 pattern).
- No-ops write nothing: pinning a pinned Watch, unmuting something not muted, unsnoozing something not snoozed.
- Storage failures, whether a rejected promise or a synchronous throw, never block the change. The state is already committed, and the plain toast "Saved on this device only for now" appears once per action module.
- With the stub engine there is no store, so nothing is written or announced.

### Store (`state/boardStore.tsx`, 727 lines)

- `togglePinWatch`, `muteTopic24h` and `unmuteTopic` now delegate to `createBoardActions(...)`. New context members: `snoozeWatch`, `unsnoozeWatch`, `shelveWatch`, `unshelveWatch` and `setWatchPrivate`.
- A `stateRef` is updated during render and eagerly by the action commits, so two actions in one event see each other.
- `commitMuted` goes through `updateTuning`, so the existing Tune ledger still records the reason.
- `WorkspaceWatch` gains `shelved?` and `private?`. A user-shelved Watch reaches the engine flagged `shelved` and comes back in `shelvedEntries` with `shelfReason: 'shelved'`. Engine-shelved items keep `'engine'`. The accounting invariant (ranked + shelved + outside = total) still holds: the 300-run fast-check property now also randomises `shelved`.

### Live engine store writes (`engine/liveEngine.ts`, `engine/leader.ts`, `state/boardEnginePort.ts`)

- `LiveBoardEnginePort` gains `appendBoardAction(entry)`, `upsertMute(mute)` (both `Promise<void>`) and `scope()`.
- Routing matches interactions:
  - the leader writes through `host.dbClient`;
  - a follower forwards the new `board-action` / `mute` messages;
  - writes that arrive before the role is known, or while the store boots, are queued (at most 100, beyond that they reject) and settled on flush;
  - a failed or disposed engine rejects, including writes still in the queue.
- A row the store refuses rejects the caller's promise but does **not** fail the engine, unlike interactions.
- On the leader, a refused forwarded write is dropped. The follower has already applied the change, and the error cannot be reported back to that tab.
- `isForwardedMessage` checks the shape of both new messages. The DB worker's board-ops guard still re-validates every field.

## Task Commits

1. **Task 1 RED:** `f11d7b2`, test: failing undo toast queue tests.
2. **Task 1 GREEN:** `46f0d05`, feat: undo toast queue with three independent 30 s undos.
3. **Task 2:** `eaea26f`, feat: board actions with ledger, dual-write mute, affinity and undo.
4. **Task 3:** `d683eba`, test: overrides e2e (pin/mute undo toasts, stacking, expiry, reload, axe).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] No DbClient is reachable from `BoardProvider`**
- **Found during:** Task 2.
- **Issue:** the plan's `BoardActionDeps.db` assumes the board can call `DbClient`. The only `DbClient` belongs to the live engine's store host, and only the elected leader tab has one: the OPFS SAH-pool VFS is exclusive, so a second client would fail to open.
- **Fix:** `LiveBoardEnginePort.appendBoardAction` / `upsertMute` / `scope`, routed leader / follower / boot-queue like interactions, plus two guarded forwarded message types. The store passes `live` as both `db` and `engine`.
- **Files modified (outside files_modified):** `state/boardEnginePort.ts`, `engine/liveEngine.ts`, `engine/liveEngine.test.ts` (+5 tests), `engine/leader.ts`, `engine/leader.test.ts` (+1 test). None of these are in 05-15's file list.
- **Commit:** `eaea26f`

**2. [Rule 1 - Bug] The plan's toast markup fails axe**
- **Found during:** Task 1 design.
- **Issue:** the plan specifies `<li role="status">` inside an `<ol>`. axe's `list` rule rejects list children whose role is not `listitem`, so the plan's own test (5), "axe clean with three toasts", could not pass.
- **Fix:** the polite live region is the container `<div>` (as the plan asks: "aria-live polite on the container only"), and the toasts are plain `<li>`s.
- **Commit:** `46f0d05`

**3. [Rule 3 - Blocking] Stack CSS needed more than a gap rule**
- **Issue:** each `.df-ws-toast` was `position: fixed`, so stacked toasts would overlap exactly.
- **Fix:** the fixed positioning moved to `.df-ws-toast-region`, plus a flex column with an 8 px gap. Only existing tokens are used. `workspace.css` is not in files_modified (the plan's read_first lists it), and 05-15 does not touch it.
- **Commit:** `46f0d05`

**4. [Rule 3 - Blocking] Type and shelf-reason edits live in the 05-13 split files**
- `WorkspaceWatch` now lives in `boardModel.ts` and `ShelfReason` in `boardCandidates.ts` (the 05-13 split), so the `shelved?` / `private?` fields and the `'shelved'` reason were added there, with a new candidates test and the fast-check property extended.
- **Commit:** `eaea26f`

**5. Interpretation: interactions are not double-written**
- The plan lists both `db.appendInteraction` and `engine.recordInteraction`. The live engine already persists `recordInteraction` events, so the action module calls the engine when there is one and falls back to `db.appendInteraction` only without one.

**6. Interpretation: Task 2 TDD**
- The unit tests and the implementation of Task 2 landed in one commit; there was no separate RED commit.

**7. Behaviour change: plain toasts now stack (up to 3) instead of replacing each other**
- This follows directly from the plan's queue design.
- Existing callers are unchanged. The bookmark and remove-Watch undos keep their 30 s action toasts, now inside the queue.

## Issues Encountered / Notes for Later Plans

- **Machine load and e2e:** the load average was 18 to 26 on 20 cores while 05-15 ran in parallel.
  - The known regression flake "In-orbit list order equals the Orbit node DOM order" failed 3/20 with `--repeat-each=20` on this branch **and 3/20 on base `1dfc5aa`** (built and run identically), so this change did not cause it.
  - `workspace-cutover.a11y.spec.ts` hit its 30 s test timeout under load. It also times out on base `1dfc5aa` (30.0 s), and it passed alone on this branch in 28.6 s. The spec runs very close to its timeout; consider `test.slow()` in a later plan.
  - Neither spec was modified.
- **For 05-19 (action cluster + calm shelf):**
  - `snoozeWatch`, `unsnoozeWatch`, `shelveWatch`, `unshelveWatch` and `setWatchPrivate` are on the context and tested.
  - Render `shelvedEntries`; reason `'shelved'` is the user's own Shelve.
  - Use the toast list's `Undo: <text>` accessible names.
- **For 05-21 (History card):**
  - Read the history with `DbClient.readBoardActions(scope, limit)`. A `revert` row's `revertedByEntryId` names the row it undid.
  - Mutes also land in the localStorage Tune ledger via `updateTuning`, as before.
- **For 05-25 (privacy redaction, T-05-14-04):**
  - Toast text names the Watch, e.g. "Pinned World news".
  - `WorkspaceWatch.private` is now set and persisted, but nothing masks private Watches yet. The private toast's reason says it will be masked under the Privacy Curtain. 05-25 must mask both the Watch and the toast text.
- **For 05-18:** nothing here depends on `WORKSPACE_ENGINE_PROFILE`.
- **Ledger window during engine load:** while the live-engine chunk is still loading (the stub is the port, status `starting`), `db` is `null`. An action in that window commits to state but writes no ledger row. It is not announced, because nothing failed. Once the port is live, writes queue until the store boots.
- **Hub signals:** muting a `hub-*` id works and is ledgered. The Watch-field actions on Hub ids show "Hub signals can be muted, not pinned, snoozed or shelved" and write nothing.
- **Duplicated OAuth toasts (5.2, WorkspaceApp):** they now stack as two toasts instead of replacing each other. The lines were not touched.

## Known Stubs

- `WorkspaceWatch.private` has no visual effect yet. This is by design, until 05-25; see above.
- Snooze, shelve and private have no UI entry points until 05-19, as the plan states. Their logic is unit-tested.

## Threat Model Coverage

- **T-05-14-01 (mitigate):** every action and every undo appends a ledger row, reverts reference the original id, and nothing is deleted. Unit-tested.
- **T-05-14-02 (mitigate):** unmute, and undo of a mute, upsert an expired `muted_topic` row; there is no delete path. Unit-tested.
- **T-05-14-03 (mitigate):** the queue is capped at 3, and the oldest toast is evicted without running its undo. Unit-tested, plus e2e (a fourth mute evicts the Culture toast and all 3 mutes stand).
- **T-05-14-04 (deferred to 05-25, as planned):** see the notes above.
- **New surface:** two forwarded BroadcastChannel message types (`board-action`, `mute`). Same-origin but untrusted: they are shape-guarded in `isForwardedMessage` and fully re-validated by the DB worker's board-ops guard. No new network endpoints.

## Self-Check: PASSED

- **Files:** the 5 created files exist (`toastQueue.ts/.test.ts`, `boardActions.ts/.test.ts`, `workspace-overrides.a11y.spec.ts`).
- **Commits:** f11d7b2, 46f0d05, eaea26f and d683eba are on the branch. `git log 1dfc5aa..HEAD --diff-filter=D --name-only`: no deleted files.
- **Commands:**

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 134 files, 1351 passed, 1 skipped (baseline 1318 + 33 new) |
| `pnpm test:core:coverage` | 36 files, 457 passed (thresholds met) |
| `pnpm boundaries` | no violations (536 modules) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` (clean `dist`) | exit 0; main chunk 287.60 kB / 91.81 kB gzip (05-13: 287.60 / 91.80) |
| `pnpm test:perf` | all budgets pass (after a clean `dist`; base-commit builds had left duplicate chunks) |
| `pnpm test:bundle` | clean, 32 assets |
| `pnpm validate:palette` | 0 blocking |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines: `public/alpha/orbit.js`, `world-atlas.js`) |

- **Playwright,** with a scratch config on port 4392 (deleted afterwards):
  - workspace-overrides: 5/5, then 25/25 with `--repeat-each=5`.
  - overrides + regression + engine: 20/20 at `--workers=4`.
  - Full a11y project: 71/72. The one failure is the load-bound cutover timeout, which is reproduced on base.
  - Visual project: 361/361.
- **Acceptance greps:**
  - `export const MAX_TOASTS = 3`, `export function showUndoToast` and `export function showToast` match; `let currentToast` does not.
  - `export const createBoardActions`, `SNOOZE_MS = 4 * 3_600_000`, `appendBoardAction(` and `upsertMute(` match in `boardActions.ts`.
  - `createBoardActions(` matches in `boardStore.tsx`, and `grep -cE "snoozeWatch|shelveWatch|setWatchPrivate"` counts 10 lines there.
  - `wc -l boardStore.tsx` is 727.
  - `grep -c "^test(" workspace-overrides.a11y.spec.ts` is 5.
