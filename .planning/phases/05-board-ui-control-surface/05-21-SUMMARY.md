---
phase: 05-board-ui-control-surface
plan: 21
subsystem: web-workspace
tags: [board-03, board-05, d-04, d-13, d-14, d-20, d-31, d-32, m0, widget-spread, why, history, provenance, e2e]

requires:
  - phase: 05-board-ui-control-surface
    plan: 07
    provides: describePlacement, HoldState, TERM_LABELS (the single source of Why copy)
  - phase: 05-board-ui-control-surface
    plan: 14
    provides: board ledger rows (revert rows carry revertedByEntryId), appendBoardAction routing
  - phase: 05-board-ui-control-surface
    plan: 19
    provides: useCardDataState, bindSpreadForms, BoardTile, LiveBoardEnginePort.cardReads()
  - phase: 05-board-ui-control-surface
    plan: 20
    provides: ActionCluster (variant 'spread'), pageSlice/showMoreLabel/MINDFUL_BATCH
provides:
  - WidgetSpread (board/WidgetSpread.tsx, own lazy chunk) + spread.css
  - WhyContent (board/WhyContent.tsx), reusable by the 05-22 Why popover (headingLevel 3 | 4)
  - spreadModel.ts: historyFor, HISTORY_LIMIT, provenanceFor, holdStateFor, withPublisherNames, spreadFormsFor, termShares, whyKindFor, safeStoryUrl
  - Registry id widget:open "Open focused watch" (keys Enter) + handler → WorkspaceUiCommands.openSpread
  - LiveBoardEnginePort.readBoardHistory(limit) (leader-only scoped ledger read; null elsewhere)
  - BoardTile, Orbit node and /orbit In-orbit row activation dispatch widget:open (data-action="widget:open")
  - formParts / hubForms exported from BoardTile
  - apps/web/e2e/workspace-spread.a11y.spec.ts (6 tests)
affects: [05-22 Why popover (reuse WhyContent), 05-25 privacy masking in the spread, OverviewDeck In-orbit rows, toast reachability under a modal]

tech-stack:
  added: []
  patterns:
    - "One spread for every entry point: each opener dispatches widget:open with a targetId; WorkspaceApp owns the open id, the opener and focus restore"
    - "Engine-port reads for UI surfaces go through narrow port methods that resolve null off-leader (cardReads, readBoardHistory) so follower tabs degrade calmly"
    - "Popovers anchored inside a modal <dialog> portal into that dialog (everything outside a modal is inert)"
    - "A handled Escape (defaultPrevented) is spent; the global shortcut layer ignores it"

key-files:
  created:
    - apps/web/src/workspace/board/WidgetSpread.tsx
    - apps/web/src/workspace/board/WhyContent.tsx
    - apps/web/src/workspace/board/spread.css
    - apps/web/src/workspace/board/spreadModel.ts
    - apps/web/src/workspace/board/spreadModel.test.ts
    - apps/web/e2e/workspace-spread.a11y.spec.ts
  modified:
    - apps/web/src/workspace/board/BoardTile.tsx
    - apps/web/src/workspace/orbit/OrbitStageIsland.tsx
    - apps/web/src/workspace/orbit/OrbitFullscreenView.tsx
    - apps/web/src/workspace/WorkspaceApp.tsx
    - apps/web/src/workspace/actions/types.ts
    - packages/ui/src/actions/groups/widget.ts
    - apps/web/src/workspace/actions/handlers/widget.ts
    - apps/web/src/workspace/actions/ActionDispatchProvider.tsx (outside files_modified)
    - apps/web/src/workspace/state/boardEnginePort.ts (outside files_modified)
    - apps/web/src/workspace/engine/liveEngine.ts (outside files_modified)
    - apps/web/src/workspace/engine/liveEngine.test.ts (outside files_modified)
    - apps/web/src/workspace/ui/Popover.tsx (outside files_modified)
    - apps/web/src/workspace/shell/shortcuts.ts (outside files_modified)
    - apps/web/e2e/workspace-orbit.a11y.spec.ts (outside files_modified)

key-decisions:
  - "Activating an Orbit node (click or Enter) focuses it AND opens the spread (D-04). The old 'click the focused node to open its lead story URL' path is gone; the lead story is the first link in the spread's Stories. OrbitStageIsland keeps onOpenFocused as a deprecated, unused optional prop so OrbitCard (outside this plan) compiles"
  - "History reads through a new LiveBoardEnginePort.readBoardHistory(limit): the store is leader-only (OPFS), so the read resolves null before boot, in follower tabs and after failure, and the spread says 'History shows in the tab that owns your board'. It reads the newest 500 rows of the scope (MAX_READ_ROWS) and keeps the Watch's last 10"
  - "History is the board ledger only. Tuning ledger entries are board-wide (and still localStorage-only, 05-18), so they are not merged into a per-Watch History"
  - "A desk spread leads with the card's stat tile and sparkline (volume now) before the deeper spread forms; Weather & day and samples use bindSpreadForms as is"
  - "The NASA desk's publisher (the RSS source's row ULID) is shown as 'NASA' in the spread's flow breakdown; that desk has exactly one source (RSS_SOURCE_DESKS)"
  - "Weather & day provenance also names public holidays: 'From Open-Meteo, public holidays and on-device sun and moon times, fetched by your device'"
  - "Hub signals: WhyContent describes them as measured (never 'Sample') and omits the sentence, which would claim a learned 'usual' they cannot have; provenance 'From your connected work and school accounts, via the DayFlow server'"
  - "Focus restore is owned by WorkspaceApp, not Dialog: Dialog cannot restore focus when its open prop goes false (it renders null first, so its ref is gone). The opener is remembered at open; if it is gone, the Watch's [data-widget-id]/[data-watch-id] element takes focus"
  - "Opening a spread records the core 'expand' interaction through the live port (a positive affinity signal)"

requirements-completed: [BOARD-03, BOARD-05]

duration: ~75min
completed: 2026-12-21
---

# Phase 5 Plan 21: The Shared Widget Spread and the M0 Device-Direct Proof Summary

**A grid tile, an Orbit node and an /orbit In-orbit row now all open the same widget spread through `widget:open`. The spread shows the Watch's full forms, each with its larger lossless table twin visible beneath it. It also has a "Why it's here" section built by `describePlacement` from the engine's real decomposition, with each term's share. Below that are the always-visible action cluster, the Watch's stories as mindfully paged https links, its last ten board-ledger changes, and a provenance footer: "fetched by your device" for Open-Meteo, holidays, solar/lunar and NASA, and "gathered by the DayFlow server" for desk stories. In the browser, with the connectors stubbed from their fixtures, Weather & day renders the daylight arc, a Sunrise/Sunset horizon strip and the moon phase. Space & science renders its story volume, with NASA named as the publisher.**

## Performance

- **Duration:** about 75 min (04:57 to 05:10 UTC execution, plus checks and e2e iterations)
- **Started:** 2026-12-21T04:57:05Z
- **Completed:** 2026-12-21T05:15Z
- **Tasks:** 3, in 4 commits (Task 1 TDD RED + GREEN)
- **Files:** 20 changed vs 61168b3 (about 1670 insertions, 30 deletions), 0 deleted

## Accomplishments

### Spread model (`board/spreadModel.ts`, 21 unit tests)
- `historyFor(entries, id)` keeps only this Watch's rows, newest first (unreadable timestamps go last) and capped at `HISTORY_LIMIT = 10`. Each op gets plain words: Pinned / Unpinned / Muted for 24 hours / Unmuted / Snoozed / Woken / Shelved / Restored / Marked private / Unmarked private / Layout held still / Layout released / Moved by the board / Layout restored / Undone. A row is marked `undone` when a later `revert` row points back at it. System and revert rows carry their reason as `detail`.
- `provenanceFor(id)` is device-direct only for Weather & day and the `space` desk (NASA). The other six desks always read "Stories gathered by the DayFlow server from public feeds" (D-31, T-05-21-03). Samples and custom Watches read "Sample watch: no source yet".
- `holdStateFor(snapshot, id, still)` returns `still`, then `focus-lock` (snapshot reason), then `held` (pending reflow, and this id did not move), otherwise `none`.
- `spreadFormsFor`, `withPublisherNames` (NASA), `termShares` (whole-percent share of Σ|contribution|), `whyKindFor`, and `safeStoryUrl` (https only).

### Why section (`board/WhyContent.tsx`)
- Renders `describePlacement(...)`: a headline (h3, or h4 inside the spread), the sentence, a `<dl>` of the top terms with "N% of its score", and the rule, hold and tuning notes. `formatTime` is injected via `Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })`.
- On the stub engine (no decomposition) it shows `whySummary` and says the order is simple for now.
- The spread's tuning note reads "You closed this source: its new stories are not counted" when the desk faucet is closed.

### The spread (`board/WidgetSpread.tsx`, `spread.css`)
- Lazy chunk `chunk-WidgetSpread-*.js`. It uses the 5.1 `Dialog`, titled with the Watch name and widened to 920 px, and its body scrolls.
- Sections in order:
  - **Now:** forms plus visible twins, or the Hub headline row.
  - **Why it's here.**
  - **Actions:** `ActionCluster variant="spread"`.
  - **Stories:** `rel="noopener noreferrer" target="_blank"`, https only, 5 at a time with "Show N more".
  - **History.**
  - **Provenance footer.**
- Follower tab, booting store or stub: the forms say "Details show in the tab that owns your board", and History says "History shows in the tab that owns your board".
- While open: `motionFreeze.set('spread', true)`, `engine.setExpanded(true)` (the focus lock holds reflow), and the shortcut layer treats it as a dialog (no J/K/S/X under it).
- `data-spread-id` and `data-private` sit on the body for tests and 05-25.

### Entry points
- **BoardTile:** Enter on the tile itself, or a click anywhere on it except its controls or the portaled ⋯ menu, dispatches `widget:open` (`data-action="widget:open"`).
- **OrbitStageIsland:** click or Enter on any node runs `onSelectWatch(id)` and then dispatches `widget:open` (D-04).
- **OrbitFullscreenView:** In-orbit rows focus the Watch and dispatch `widget:open`.
- **WorkspaceApp:** `openSpread` remembers the opener, closes the nav menu, records `expand` and mounts `<WidgetSpread key={id}>`. `closeSpread` restores focus after the dialog has left the DOM. The `close-dialog` shortcut closes it too.

## Task Commits

1. **Task 1 RED:** `a798580` test(05-21): add failing tests for the widget spread model
2. **Task 1 GREEN:** `f38c928` feat(05-21): spread model (history, provenance, hold state) and the Why section
3. **Task 2:** `af92dfe` feat(05-21): shared widget spread opened by widget:open from tiles, Orbit nodes and In-orbit rows
4. **Task 3:** `26a33c5` test(05-21): spread and M0 device-direct e2e; Orbit spec closes the spread a node opens

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The port had no ledger read; added `LiveBoardEnginePort.readBoardHistory(limit)` (files outside files_modified)**
- **Issue:** History needs `readBoardActions`. Only the leader's store host can serve it, and the port exposed only `cardReads()` (three card queries).
- **Fix:**
  - One read-only port method that resolves null off-leader.
  - `readBoardActions` added to `LiveStoreHost.dbClient`'s Pick (the real host already provides it).
  - A unit test in `liveEngine.test.ts` covering leader, before boot, after dispose and follower.
- **Files:** `state/boardEnginePort.ts`, `engine/liveEngine.ts`, `engine/liveEngine.test.ts`
- **Commit:** `af92dfe`

**2. [Rule 3 - Blocking] `useWidgetHandlers(ui)` needs the UI commands (outside files_modified)**
- `ActionDispatchProvider.tsx` now passes `ui` to the widget handler hook (a one-line change), so `widget:open` can call `ui.openSpread`.
- **Commit:** `af92dfe`

**3. [Rule 1 - Bug] The ⋯ menu was inert inside the modal spread (`ui/Popover.tsx`, outside files_modified)**
- **Issue:** `Popover` portals to `document.body`. Under a modal `<dialog>`, everything outside the dialog is inert, so the menu could not take focus or clicks. Escape in the menu also bubbled (through the React tree) to the Dialog and closed the whole spread.
- **Fix:**
  - The panel portals into the anchor's closest `dialog`, falling back to `body`. It is `position: fixed` and the dialog sets no transform, so placement is unchanged.
  - Escape on the panel now calls `preventDefault`, `stopPropagation` and `onClose(true)`, so only the menu closes and focus returns to ⋯.
- The grid tile ⋯ menu behaves as before (the shelf spec passes).
- **Commit:** `af92dfe`

**4. [Rule 1 - Bug] Escape that closed a dialog on /orbit also left the fullscreen Orbit (`shell/shortcuts.ts`, outside files_modified)**
- **Issue:** React flushes the discrete update and its effects before the native event reaches `document`. The shortcut listener is re-subscribed with `dialogOpen: false`, so the same Escape resolved to `exit-orbit`.
- **Fix:** the document listener ignores an Escape that is already `defaultPrevented`, because Dialog and Popover handle Escape that way. This also fixes the same latent bug for Tune and the other dialogs on /orbit. `SINGLE_KEYS` is unchanged (this plan adds no `?`/`W`).
- **Commit:** `af92dfe`

**5. [Rule 3 - Blocking] `workspace-orbit.a11y.spec.ts` clicked a node and an In-orbit row and then used the stage or Inspector (outside files_modified)**
- Those activations now open the spread (D-04/D-13) by design, and the modal makes the stage inert. Each test now asserts that the spread opened, presses Escape and asserts it closed before continuing.
- **Commit:** `26a33c5`

### Interpretations
- **Test 1 (Weather & day from a grid tile):** on day 0 the engine shelves Weather & day, so it has no tile. The test pins it from the calm shelf ("Pin Weather & day to the board", the engine shelf's one-step way back), then presses Enter on its tile.
- **Test 2's "stat-tile/sparkline":** desk spreads lead with the card's stat tile and sparkline (see the decisions above), so the M0 story-volume assertion has a numeric figure.
- **Test 5:** pin, then unpin, from the spread's cluster. History lists "Unpinned" then "Pinned". The undo toast is outside the modal and inert while the spread is open (see the handoffs), so the undo path is not driven from inside the spread. While the spread is open the engine's focus lock holds the snapshot, so the Why headline keeps describing the held placement rather than switching to "Pinned by you" right away.
- **Section headings:** Now / Why it's here / Actions / Stories / History are h3 under the dialog's h2, so the Why headline is an h4 in the spread (`headingLevel`, default 3 for the 05-22 popover).

**Total deviations:** 5 auto-fixed (2 bugs, 3 blocking, with 7 files outside files_modified) and 4 interpretations. No new dependencies.

## Issues Encountered

None blocking. On the first e2e run the Weather tile was missing (engine-shelved on day 0) and one menu assertion named the wrong first item; both were fixed in the spec.

## Handoffs for later plans

- **05-22 (Why popover):** reuse `WhyContent` (`headingLevel={3}`) with the same inputs the spread passes: `bindingFor(id).kind`, `rankItem.evidence`, `holdStateFor(ranked, id, sensory === 'still')`, `watch.snoozedUntil`, the faucet tuning note and `hub`. The popover belongs between snooze and ⋯ in `ActionCluster`. In the spread the menu now portals into the dialog, so a Why popover anchored in the spread will too.
- **05-25 (privacy):** the spread shows names, story headlines, form text and History unmasked. `.df-spread__body[data-private]` is set for private Watches. Mask the dialog title, stories, twins (`redactAnyFormInput`) and cluster labels there.
- **Toasts under a modal:** the 30 s undo toast lives outside the spread's `<dialog>`, so it is inert while the spread is open, and `Z` is suppressed because a dialog is open. Undo still works after closing within 30 s. If that matters, render the toast viewport in the top layer (a popover/dialog host), or portal it into the open dialog.
- **OverviewDeck In-orbit rows (Overview, not /orbit):** they still only focus. The plan scoped `widget:open` to the fullscreen list. Add the same dispatch there (and `aria-current`, the 05-17/05-19 handoff) for full D-13 parity.
- **Tuning history:** still localStorage-only (05-18 `coreTuningStore.attachDb` is never called). It is board-wide, so it is not part of a per-Watch History. A board-level History card (D-17) should route `writeTuningProfile`/`appendTuningLedger` through the port like `appendBoardAction`.
- **History depth:** a Watch whose last change is older than the scope's newest 500 ledger rows shows "No changes yet." A per-widget ledger query (`WHERE widget_id = ?`) in the store would lift that limit.
- **`OrbitCard`** still passes the deprecated `onOpenFocused` prop; drop it (and the prop) when OrbitCard is next touched.
- **Bundle:** `chunk-WorkspaceApp` is 50,062 B gzip (81.5% of 60 KB), up from 49,520. The spread itself is in its own chunk.

## Known Stubs

None. The spread's "Reading your data" / "Details show in the tab that owns your board" / "History shows in the tab that owns your board" lines are real loading and unavailable states with explicit copy.

## Threat Model Coverage

- **T-05-21-01 (mitigate):** story anchors carry `target="_blank" rel="noopener noreferrer"`, and only `https:` URLs become anchors (`safeStoryUrl`, unit-tested against http, `javascript:` and garbage). Anything else renders as plain text. The e2e checks the attributes and the `https://` href.
- **T-05-21-02 (mitigate):** every store, feed and ledger string is a React text node. `grep -rn dangerouslySetInnerHTML apps/web/src/workspace/board` is empty.
- **T-05-21-03 (mitigate):** provenance comes from the Watch binding plus a one-entry device-direct desk map (`space` → NASA), mirroring `RSS_SOURCE_DESKS`. A unit test asserts no server desk ever contains "your device", and the e2e asserts that World news reads "gathered by the DayFlow server" and not "your device".

## Self-Check: PASSED

- **Files:** all 6 created files exist. `git log 61168b3..HEAD --diff-filter=D --name-only` lists nothing.
- **Commits:** a798580, f38c928, af92dfe and 26a33c5 are on the branch.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 150 files, 1533 passed, 1 skipped (baseline 1511 + 22 new: 21 spreadModel, 1 liveEngine) |
| `pnpm check:actions` | clean: 57 actions, 8 groups, 42 data-actions, 126 files |
| `pnpm test:check-actions` | pass |
| `pnpm test:core:coverage` | 457 passed, thresholds met (exit 0) |
| `pnpm boundaries` | no violations (594 modules, 1767 dependencies) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` (fresh dist) | exit 0; `chunk-WidgetSpread-*.js` is its own chunk |
| `pnpm test:perf` | all pass. Main 90,767 B gzip (49.2%). Workspace 50,062 B gzip (81.5%) |
| `pnpm test:bundle` | clean, 38 assets |
| `pnpm validate:palette` | 0 blocking, 0 raw-color hits |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines: `public/alpha/orbit.js`, `world-atlas.js`) |

- **Playwright,** with a scratch config on port 4402 (deleted before committing):
  - `workspace-spread.a11y.spec.ts`: 6/6, then 18/18 with `--repeat-each=3`.
  - Full a11y project: 109/109 (main 103 + 6 new; `workspace-orbit` updated as described above).
- **Acceptance greps:** all match.
  - `export const provenanceFor` and "fetched by your device" in spreadModel.ts; `describePlacement(` in WhyContent.tsx.
  - `export function WidgetSpread`; `import('./board/WidgetSpread')` in WorkspaceApp.tsx; `widget:open` in BoardTile, OrbitStageIsland and OrbitFullscreenView; `rel="noopener noreferrer"` in WidgetSpread.tsx. No `dangerouslySetInnerHTML` in board/.
  - `grep -c "^test("` on the new spec is 6 (314 lines), and "fetched by your device" is in the spec.
