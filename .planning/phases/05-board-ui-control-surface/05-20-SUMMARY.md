---
phase: 05-board-ui-control-surface
plan: 20
subsystem: web-workspace
tags: [board-05, board-06, d-12, d-16, d-20, action-cluster, calm-shelf, mindful-paging, header-chip, e2e]

requires:
  - phase: 05-board-ui-control-surface
    plan: 14
    provides: snooze/shelve/private/mute actions with ledger + 30 s undo, shelfReason precedence, Hub refusal
  - phase: 05-board-ui-control-surface
    plan: 15
    provides: splitOrbitEntries, shelf ring (.df-orb--dimmed), shelfLabelFor
  - phase: 05-board-ui-control-surface
    plan: 16
    provides: useDispatch, registry, check:actions gate
  - phase: 05-board-ui-control-surface
    plan: 19
    provides: BoardGrid, BoardTile (.df-tile__head), board.css, useStageView
provides:
  - MINDFUL_BATCH, pageSlice, remaining, showMoreLabel (board/mindfulPaging.ts)
  - ActionCluster (board/ActionCluster.tsx), variant 'tile' | 'spread'
  - CalmShelf, shelfReasonText, restoreFor, untilText (board/CalmShelf.tsx)
  - shelfFocusRequest, createShelfFocusStore, SHELF_FOCUS_TTL_MS (board/shelfFocus.ts)
  - Registry ids board:shelf-show ("Show the calm shelf") and widget:resume ("Resume paused watch") + handlers
  - WorkspaceContextInfo.shelfCount / shelfDetail; one "Calm shelf · N" header chip (data-action="board:shelf-show", data-shelf-count)
  - BoardTile data-private; BoardGrid focus hand-off when a focused tile leaves
  - apps/web/e2e/workspace-shelf.a11y.spec.ts (6 tests)
affects: [05-21 spread (ActionCluster variant 'spread'), 05-22 Why button in the cluster, 05-25 masking in CalmShelf/ActionCluster, OverviewDeck In-orbit split]

tech-stack:
  added: []
  patterns:
    - "One shelf definition: splitOrbitEntries(entries, shelvedEntries).shelf feeds the grid strip, the Orbit shelf ring and the header chip"
    - "Focus requests as a tiny external store (take-once, TTL) consumed by whichever view is mounted; handlers never query the DOM"
    - "Toolbar = one tab stop with roving tabindex; menu button opens a portal Popover role=menu"

key-files:
  created:
    - apps/web/src/workspace/board/mindfulPaging.ts
    - apps/web/src/workspace/board/mindfulPaging.test.ts
    - apps/web/src/workspace/board/ActionCluster.tsx
    - apps/web/src/workspace/board/CalmShelf.tsx
    - apps/web/src/workspace/board/CalmShelf.test.ts
    - apps/web/src/workspace/board/shelfFocus.ts
    - apps/web/src/workspace/board/shelfFocus.test.ts
    - apps/web/e2e/workspace-shelf.a11y.spec.ts
  modified:
    - apps/web/src/workspace/board/BoardTile.tsx
    - apps/web/src/workspace/board/BoardGrid.tsx
    - apps/web/src/workspace/board/board.css
    - apps/web/src/workspace/shell/WorkspaceShell.tsx
    - apps/web/src/workspace/WorkspaceApp.tsx
    - packages/ui/src/actions/groups/board.ts
    - apps/web/src/workspace/actions/handlers/board.ts
    - packages/ui/src/actions/groups/widget.ts (outside files_modified)
    - apps/web/src/workspace/actions/handlers/widget.ts (outside files_modified)
    - apps/web/e2e/workspace-grid.a11y.spec.ts (outside files_modified)
    - apps/web/e2e/workspace-engine.a11y.spec.ts (outside files_modified)
    - apps/web/e2e/workspace-overrides.a11y.spec.ts (outside files_modified)
    - apps/web/e2e/workspace-palette.a11y.spec.ts (outside files_modified)
    - apps/web/e2e/workspace-reload-store.a11y.spec.ts (outside files_modified)

key-decisions:
  - "The shelf is splitOrbitEntries(...).shelf everywhere (grid strip, Orbit ring, header chip), so the three counts cannot drift; BoardGrid only makes tiles of the board half"
  - "Paused had no registry action, so widget:resume was registered (widget group) with a 30 s undo that pauses again; togglePauseWatch is NOT added to FORBIDDEN_CALL because WatchesView/CatalogDialog still pause directly"
  - "An engine-shelved Watch's one-step way back is Pin (core never shelves a pin); an engine-shelved Hub signal has none and reads 'Returns when it needs you'"
  - "Essential-only rows restore through tune:essential-toggle (turns the mode off), replacing the old 'Essential (N) · Restore' chip, which applied the Orient preset"
  - "board:shelf-show raises a take-once request (5 s TTL) in board/shelfFocus.ts, not in CalmShelf.tsx: CalmShelf imports useDispatch, so housing the store there would make a handler → CalmShelf → ActionDispatchProvider → handler cycle and pull the lazy grid chunk into the workspace chunk"
  - "Orbit view: WorkspaceApp focuses the first .df-orb--dimmed node (retrying for up to 60 frames for the lazy /orbit view); from Watches/Saved/Hub it navigates to the Overview first. Grid view: CalmShelf expands and focuses its heading, including a request raised just before it mounted"
  - "The cluster is a natural tab stop after its tile (WAI-ARIA toolbar), not hidden from Tab; it is always visible under (hover: none) so an invisible button is never tapped by accident"
  - "Hub tiles get a cluster with only ⋯ → Mute (the actions refuse pin/snooze/shelve/private anyway)"
  - "The per-card source faucet (05-18 handoff) is in the ⋯ menu as 'Close this source' / 'Open this source' for Watches with a desk binding only"

requirements-completed: [BOARD-05, BOARD-06]

duration: ~15min
completed: 2026-12-20
---

# Phase 5 Plan 20: Card Action Cluster and the Grid's Calm Shelf Summary

**Every grid tile now carries a calm-at-rest action cluster (pin · snooze · ⋯ with mute 24 h, shelve, private and the source faucet), revealed on hover or keyboard focus and fully reachable as one roving-tabindex toolbar. Under the grid, a collapsible "Calm shelf · N" strip lists every shelved, muted, snoozed, paused, essential-only and engine-shelved Watch in engine order with its reason in plain words and one dispatched restore, paged five at a time. One "Calm shelf · N" header chip replaces the "N muted" and "Essential (N) · Restore" chips in both views; it expands the strip in Grid view and focuses the Orbit's shelf ring in Orbit view. Its number is the same list the strip and the ring show.**

## Performance

- **Duration:** about 15 min of execution (23:29 to 23:44 EST), plus checks
- **Tasks:** 3, in 4 commits (Task 1 TDD RED + GREEN)
- **Files:** 22 changed vs ac432b4 (1569 insertions, 77 deletions), 0 deleted

## Accomplishments

### Mindful paging (`board/mindfulPaging.ts`)
- `MINDFUL_BATCH = 5`; `pageSlice(items, pages)` returns the first `pages × 5`; `remaining(total, pages)` is never negative; `showMoreLabel(n)` gives "Show 5 more" / "Show 3 more", or null.
- Fractional, NaN and < 1 page counts read as one page. 9 unit tests.

### Action cluster (`board/ActionCluster.tsx`)
- `<div role="toolbar" aria-label="Actions for {name}">` with Pin/Unpin (`widget:pin`), Snooze/Wake (`widget:snooze` / `widget:unsnooze`) and a ⋯ menu button (`aria-haspopup="menu"`, `aria-expanded`).
- The ⋯ `Popover` (`role="menu"`) offers Mute for 24 hours (`topic:mute24h`), Shelve (`widget:shelve`), Mark/Unmark private (`widget:private` / `widget:unprivate`) and, for desk Watches, Close/Open this source (`tune:faucet-toggle`). The first item takes focus on open; Escape returns focus to ⋯.
- Every control dispatches with `{ targetId, source: 'button' }` and carries a literal `data-action` (8 in the file).
- Roving tabindex: one tab stop; Arrow keys, Home and End move inside it.
- `board.css`: opacity 0 at rest on tiles, 1 on `.df-tile:hover`, `:focus-within` or while the menu is open, with a `--df-layout-press` (120 ms) transition, none under reduced motion, and always visible under `(hover: none)`.
- `BoardTile` mounts it at the end of `.df-tile__head` and sets `data-private="true"` on private Watches.

### Calm shelf (`board/CalmShelf.tsx`, `board/BoardGrid.tsx`)
- `<section class="df-calm-shelf" aria-labelledby>` with `<h2><button aria-expanded aria-controls>Calm shelf · N</button></h2>`, collapsed by default, rendered at the bottom of both grid variants, and absent when the shelf is empty.
- Each row: name, reason ("Muted until 14:00", "Snoozed until …", "Paused", "Shelved by you", "Essential only", "Shelved by the board"; another day adds the weekday) and one restore: Unmute, Wake, Return, Resume, Show all (Essential only off) or Pin.
- After a restore, focus moves to the row now in its place (or the heading). "Show N more" focuses the first newly shown row.
- `BoardGrid` reads `shelvedEntries` (scenario-filtered like the Orbit) and builds tiles only from the board half of `splitOrbitEntries`. When an action takes the focused tile away, focus moves to the tile now at that position instead of falling to `<body>`.

### Shared header chip and `board:shelf-show`
- Registry: `board:shelf-show` "Show the calm shelf" (board group) and `widget:resume` "Resume paused watch" (widget group). Both are handled; the palette lists them automatically (now 56 actions).
- `WorkspaceShell`: one chip `Calm shelf · {shelfCount}` with `data-action="board:shelf-show"`, `data-shelf-count`, and a tooltip breakdown ("Calm shelf: 1 muted · 7 shelved by the board"). It shows in both views whenever the shelf is non-empty. The "outside this scenario" chip is unchanged.
- `WorkspaceApp`: `shelfCount` from the same split; `useShelfFocusOutsideGrid` handles the Orbit view and navigation from other routes.
- The handler toasts "Nothing is on the calm shelf" when it is empty (palette path).

## Task Commits

1. **Task 1 RED:** `266aac8` test(05-20): add failing tests for mindful paging
2. **Task 1 GREEN:** `9857d3f` feat(05-20): mindful paging and the card action cluster on grid tiles
3. **Task 2:** `a268ce7` feat(05-20): calm shelf strip under the grid and one shared header count chip
4. **Task 3:** `db48e94` test(05-20): calm shelf and action cluster e2e; specs follow the one shelf chip

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] `widget:resume` registered in the widget group (files outside files_modified)**
- **Issue:** the plan says to add `widget:resume` only if no pause action is registered. None is (`togglePauseWatch` is outside the registry), so a paused row had no dispatchable way back.
- **Fix:** `widget:resume` in `packages/ui/src/actions/groups/widget.ts` and its handler in `actions/handlers/widget.ts`. It resumes only a paused Watch, refuses Hub ids with a toast, and offers a 30 s undo that pauses again. There is no ledger row (pause has no 05-14 action module yet).
- **Not done:** `togglePauseWatch` is not in `FORBIDDEN_CALL`, because `WatchesView` and `CatalogDialog` still pause directly; adding it would fail the gate.
- **Commit:** `a268ce7`

**2. [Rule 3 - Blocking] The focus-request store lives in a new `board/shelfFocus.ts`, not in `CalmShelf.tsx`**
- **Issue:** `CalmShelf` imports `useDispatch`. Housing the store there would make `handlers/board.ts → CalmShelf → ActionDispatchProvider → handlers/board.ts` circular and pull the lazy grid code into the workspace chunk.
- **Fix:** a React-free store (take-once, 5 s TTL) with 5 unit tests. The sourcemaps confirm `CalmShelf`, `ActionCluster` and `mindfulPaging` are in `chunk-BoardGrid`, and only `shelfFocus` is in `chunk-WorkspaceApp`.
- **Commit:** `a268ce7`

**3. [Rule 3 - Blocking] Five existing e2e specs asserted the removed "N muted" chip or the old Tab order (files outside files_modified)**
- `workspace-overrides`, `workspace-palette`, `workspace-reload-store`: `'N muted'` → a count of Orbit shelf-ring nodes labelled "shelved: Muted". The one click on the muted chip (to reach Unmute in Tune) now opens Tune with `T`.
- `workspace-engine` "every Watch is accounted for": now reads the ring, the chip and the outside count in one `evaluate` and asserts chip = ring size, chip text, and on-board nodes + chip + outside = 13. The unused `chipCount` helper was removed.
- `workspace-grid` Tab walk: each tile is now followed by its cluster's single tab stop and the grid by the shelf toggle. The test records the tiles visited in order and still requires reaching the "Board view" toggle on Orbit.
- **Commit:** `db48e94`

**4. [Rule 2 - a11y] Focus is kept when a tile or a shelf row disappears**
- Snoozing, shelving or muting the focused tile (or restoring a shelf row) would drop focus to `<body>` (WCAG 2.4.3). BoardGrid and CalmShelf move it to the item now in that place. The e2e asserts it after a snooze.
- **Commit:** `a268ce7`

**5. [Rule 1 - a11y] The strip's Show/Hide hint is `aria-hidden`**
- Without that, the toggle's accessible name read "Calm shelf · 1Show". `aria-expanded` carries the state.
- **Commit:** `db48e94`

### Interpretations
- **Pin icon:** `Icon.tsx` has no pin glyph and is outside this plan, so Pin uses `arrow-up-right` (`check` when pinned) with an explicit `aria-label` and tooltip.
- **The faucet item** (05-18 handoff) joined the ⋯ menu. It is shown only for Watches with a desk binding, so the "no source to close" toast cannot be reached from the cluster.
- **Restore for engine-shelved Watches is Pin.** The plan lists no restore for the engine's own shelf; pinning is the one-step override core honours.
- **Test 6 also covers** the chip from another route (Watches → back to the Overview's ring) and axe with the ⋯ menu open.
- **Tests 1-4 use `?engine=stub`**, whose board shelves nothing by itself, so "Calm shelf · 1" and "Show 2 more" are exact. Tests 5-6 use the live engine (day-0 board already shelves 7).

**Total deviations:** 5 auto-fixed (3 blocking with out-of-scope files, 2 a11y) and 5 interpretations. No new dependencies.

## Issues Encountered

None blocking. The full a11y project passed in one run (103/103) at load average ~5.

## Handoffs for later plans

- **05-21 (spread):** render `<ActionCluster variant="spread" …>` in the spread; it is visible at rest there. Set `motionFreeze.set('spread', open)` as before. If the spread opens from the Orbit, the ⋯ menu will sit over the Orbit; set a freeze reason while it is open (it does not today because it only exists on grid tiles, where no ambient motion runs).
- **05-22 (Why):** add the Why button inside `.df-cluster` between snooze and ⋯. Add it to the roving set: `count` in `ActionCluster` (3, or 1 on Hub tiles) and `data-cluster-item`.
- **05-25 (privacy, T-05-20-02):** mask Watch names in `CalmShelf` rows and restore labels, in the cluster's `aria-label`s ("Actions for {name}", "Pin {name}", menu label), and in the chip tooltip (it has counts only, no names). The tile already exposes `data-private`.
- **OverviewDeck (05-15 handoff, still open):** the Overview In-orbit list still renders raw `entries`, so engine-shelved Watches are rows there while user-shelved ones are not. Render `splitOrbitEntries(entries, shelvedEntries)` so the list matches the ring, the strip and the chip. Also add `aria-current` on the focused row (05-17/05-19 handoff).
- **Pause/Resume ledger:** give pause/resume a 05-14 style action (ledger row + undo), register `widget:pause`, move `WatchesView`/`CatalogDialog` to dispatch, then add `togglePauseWatch` to `FORBIDDEN_CALL`.
- **Removed chip semantics:** "Essential (N) · Restore" used to apply the Orient preset. The shelf's "Show all" turns Essential only off through `tune:essential-toggle`; the Orient preset is still in Tune and ⌘K.

## Known Stubs

None. `data-private` has no visual masking by design until 05-25 (the plan's own test 3 says so).

## Threat Model Coverage

- **T-05-20-01 (mitigate):** every restore is a dispatched inverse action (`topic:unmute`, `widget:unsnooze`, `widget:unshelve`, `tune:essential-toggle`, `widget:pin`), each ledgered with a 30 s undo by the 05-14 module or the Tune ledger. `widget:resume` has a 30 s undo but no board-ledger row (see the deviations above).
- **T-05-20-02 (deferred to 05-25, as planned):** names are unmasked in the strip and the cluster labels today; see the handoffs.
- **T-05-20-03 (mitigate):** the strip renders at most 5 rows per batch (`pageSlice`, unit-tested; e2e shows 5 then "Show 2 more").

## Self-Check: PASSED

- **Files:** all 8 created files exist. `git log ac432b4..HEAD --diff-filter=D --name-only` lists nothing.
- **Commits:** 266aac8, 9857d3f, a268ce7 and db48e94 are on the branch.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 149 files, 1511 passed, 1 skipped (baseline 1489 + 22 new) |
| `pnpm check:actions` | clean: 56 actions, 8 groups, 39 data-actions, 123 files |
| `pnpm test:check-actions` | pass |
| `pnpm test:core:coverage` | 457 passed, thresholds met |
| `pnpm boundaries` | no violations (588 modules, 1736 dependencies) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` (fresh dist) | exit 0; `chunk-BoardGrid` 17.49 kB / 6.35 kB gzip |
| `pnpm test:perf` | all pass. Main 90,766 B gzip (49.2%). Workspace 49,520 B gzip (80.6%) |
| `pnpm test:bundle` | clean, 36 assets |
| `pnpm validate:palette` | 0 blocking, 0 raw-color hits |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines: `public/alpha/orbit.js`, `world-atlas.js`) |

- **Playwright,** with a scratch config on port 4401 (deleted before committing):
  - `workspace-shelf.a11y.spec.ts`: 6/6, then 18/18 with `--repeat-each=3`.
  - Full a11y project: 103/103 (main 97 + 6 new).
- **Acceptance greps:** all match.
  - `export const MINDFUL_BATCH = 5`; `role="toolbar"` in ActionCluster; `grep -c "data-action="` on ActionCluster is 8; `ActionCluster` in BoardTile.
  - "Calm shelf · " in both CalmShelf.tsx and WorkspaceShell.tsx; `aria-expanded`, `pageSlice` and `showMoreLabel` in CalmShelf; `'board:shelf-show'` in the board group; `board:shelf-show` in WorkspaceShell; `dispatch('widget:snooze'` pattern: ActionCluster dispatches through `run('widget:snooze')` → `dispatch(id, { targetId, source })`.
  - `grep -c "^test("` on the new spec is 6.
