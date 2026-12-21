---
phase: 05-board-ui-control-surface
plan: 22
subsystem: web-workspace
tags: [board-03, board-04, d-12, d-14, d-15, df-042, why-popover, why-overlay, focus-lock, adr-0014, e2e]

requires:
  - phase: 05-board-ui-control-surface
    plan: 07
    provides: whyOverlayReducer, INITIAL_WHY_OVERLAY, TERM_LABELS, SalienceDecomposition
  - phase: 05-board-ui-control-surface
    plan: 15
    provides: motionFreeze reasons 'why-popover' / 'why-overlay', splitOrbitEntries
  - phase: 05-board-ui-control-surface
    plan: 17
    provides: SINGLE_KEYS + singleKeyEnabled gate, palette over ALL_ACTIONS
  - phase: 05-board-ui-control-surface
    plan: 20
    provides: ActionCluster (roving toolbar, data-cluster-item)
  - phase: 05-board-ui-control-surface
    plan: 21
    provides: WhyContent, holdStateFor, spread-modal Popover portal, defaultPrevented-Escape rule
provides:
  - whyOverlayStore (hold / release / latch / close / next / prev / setRows / setPrivacy / bindEngine), useWhyOverlay
  - whyPopoverStore, useWhyPopoverTarget; whyExpandHold (the shared engine focus-lock hold)
  - whyRowsFor, whyRowText, dominantTermOf, WhyRow (rank, score, dominant term, reason, badge)
  - WhyPopover (lazy chunk), findWhyAnchor; WhyOverlay (lazy chunk); why/why.css
  - Registry ids why:explain "Why is this here?", why:overlay-latch "Show why for the whole board" (W), why:overlay-close "Hide the why overlay" + handlers
  - ShortcutContext.phase ('down' | 'up') and whyOpen; actions why-hold / why-release / why-latch / why-close; one keyup + blur listener
  - ActionCluster order pin · snooze · why · ⋯ (why · ⋯ on Hub tiles)
  - ".df-why-badge" rank · term badges on grid tiles and Orbit nodes
  - apps/web/e2e/workspace-why.a11y.spec.ts (6 tests)
affects: [05-25 privacy masking in WhyOverlay/WhyPopover, 05-24 Popover.tsx Escape race, OverviewDeck In-orbit rows, any future surface that sets setExpanded]

tech-stack:
  added: []
  patterns:
    - "React-free module stores for cross-surface UI state (overlay, popover), read with useSyncExternalStore; handlers move the stores, lazy components render them"
    - "One engine hold shared by every surface that sets the single setExpanded flag: release re-sends true while an outside hold (the spread) is on; reassert() after the spread closes"
    - "Keyup-driven gestures resolve through the same pure resolver with a phase field; the release always resolves, so a held overlay can never stick"
    - "A popover that can sit inside a modal catches Escape on the window in the capture phase while open"

key-files:
  created:
    - apps/web/src/workspace/why/whyOverlayStore.ts
    - apps/web/src/workspace/why/whyOverlayStore.test.ts
    - apps/web/src/workspace/why/WhyOverlay.tsx
    - apps/web/src/workspace/why/WhyPopover.tsx
    - apps/web/src/workspace/why/why.css
    - apps/web/e2e/workspace-why.a11y.spec.ts
  modified:
    - apps/web/src/workspace/shell/shortcuts.ts
    - apps/web/src/workspace/shell/shortcuts.test.ts
    - apps/web/src/workspace/board/ActionCluster.tsx
    - apps/web/src/workspace/board/BoardTile.tsx
    - apps/web/src/workspace/orbit/OrbitStageIsland.tsx
    - apps/web/src/workspace/WorkspaceApp.tsx
    - packages/ui/src/actions/groups/why.ts
    - apps/web/src/workspace/actions/handlers/why.ts
    - .planning/phases/05-board-ui-control-surface/deferred-items.md (created; planning log)

key-decisions:
  - "whyPopoverStore lives in why/whyOverlayStore.ts, not in WhyPopover.tsx: the handlers and ActionCluster import it, so housing it in the component would pull the popover (and WhyContent, spreadModel, describePlacement) into the eager workspace chunk. WhyPopover and WhyOverlay are lazy chunks"
  - "The engine's setExpanded is one boolean that the spread also sets, so Why holds go through whyExpandHold: closing a Why surface re-sends true while the 'spread' freeze reason is on, and WorkspaceApp calls reassert() after a spread closes under a latched overlay"
  - "Keyup of '?' or '/' resolves to why-release whatever the gates say (single keys off, dialog, editing), and a window blur releases too: release is a no-op unless the overlay is held, and a stuck overlay would be worse than an ungated no-op. Keydown '?' and 'w' sit in SINGLE_KEYS, so the WCAG 2.1.4 off switch covers them"
  - "? hold has no registry row (a held key cannot be a button or palette row); W runs why:overlay-latch through dispatch (source 'shortcut' toggles; palette/button only ever shows). Escape runs why:overlay-close"
  - "Overlay rows are WorkspaceApp's splitOrbitEntries(...).board (scenario-filtered), the same list the grid tiles, the Orbit's on-board nodes and the /orbit In-orbit list show. Shelved nodes get no badge"
  - "Row copy: 'N. Name — score 0.73 — mostly Surprise'. An override reads 'pinned/muted/snoozed by you'; a sample reads 'sample: placed by its template' (never Surprise, R3); the stub engine reads 'simple order'. Dominant = largest |contribution| ≥ 0.02 with core's summation-order tie-break (restated locally so the eager chunk carries no @dayflow/core runtime; a unit test pins it to SALIENCE_TERM_ORDER)"
  - "Orbit nodes are buttons, so they cannot hold a nested Why button. A node's Why is reached through the spread its activation opens (whose cluster has Why) or the palette's 'Why is this here?' on the focused node (the popover anchors to the node). Grid tiles have the Why button in their cluster"
  - "The Why popover counts as a dialog for the shortcut layer (no single keys act under it). The overlay closes when a dialog, the palette, Glance or the spread opens. why:explain closes a latched overlay, so only one Why surface shows"
  - "When the target Watch is nowhere on screen (another route, collapsed shelf), why:explain opens the spread, which has the same Why section"

requirements-completed: [BOARD-03, BOARD-04]

duration: ~30min
completed: 2026-12-21
---

# Phase 5 Plan 22: Why Popover and the Board-Wide ?/W Overlay Summary

**Every grid tile's action cluster now reads pin · snooze · why · ⋯. "Why is this here?" opens an anchored popover that shows exactly the spread's Why content, built from the same inputs. It works inside the spread too. Holding `?` shows a board-wide "Why this order" panel listing every on-board widget in salience order as "rank. name — score — mostly {term}", and each grid tile and Orbit node wears a "rank · term" badge. Letting go of `?` hides it. `W` (or ⌘K "Show why for the whole board") latches it until `W`, Escape or Hide. Grid and Orbit, on the Overview and on /orbit, share the same overlay. While the overlay or a popover is open the Orbit is frozen (ADR-0014) and the engine's focus lock holds reflow. A one-minute story spike under a latched overlay moves nothing.**

## Performance

- **Duration:** about 30 min (05:17 to 05:47 UTC), including e2e iterations and a base-commit comparison build
- **Tasks:** 3, in 6 commits (Task 1 TDD RED + GREEN; one fix and one spec hardening after the e2e)
- **Files:** 14 changed vs 258ec48 (about 1750 insertions, 30 deletions), 0 deleted

## Accomplishments

### Stores (`why/whyOverlayStore.ts`, 21 unit tests)
- **Overlay modes:**
  - `hold()` opens in mode 'hold'; it is a no-op while open, so key repeat changes nothing.
  - `release()` closes only in mode 'hold'.
  - `latch()` opens latched, turns a held overlay into a latched one, and closes a latched one.
  - `close()` (Escape) closes in any mode.
- **Reducer events:** `next`, `prev`, `setCount`, `setRows` (also sets the count) and `setPrivacy` all run through `whyOverlayReducer`. The snapshot keeps its identity across no-ops.
- **Open/close side effects:** opening raises `motionFreeze 'why-overlay'` and the shared engine hold, and closing reverses both. `whyPopoverStore` does the same with 'why-popover'.
- **`createExpandHold`:** the overlay and the popover hold together. Release re-sends `true` while the spread holds, `bind()` re-asserts on a new port and releases the old one, and `reassert()` is called after the spread closes.
- **`whyRowsFor` / `whyRowText` / `dominantTermOf`:** build the rows, badges and copy described in the decisions above.

### Shortcuts (`shell/shortcuts.ts`)
- **New actions:** `why-hold`, `why-release`, `why-latch` and `why-close`.
- **New context fields:** `ShortcutContext.phase` (default 'down') and `whyOpen`.
- **`SINGLE_KEYS`** gains `'?'` and `w`.
- **Escape order:** Menu → Dialog → Why overlay → Kiosk → Orbit. On /orbit, the first Escape closes the overlay and the second leaves.
- **`useWorkspaceShortcuts` listeners:** it adds one `keyup` listener and one window `blur` listener next to the existing keydown, all removed on unmount (T-05-22-03). It still ignores an Escape that was already handled (05-21).
- **No regression:** `/` still opens Search.

### Surfaces
- **ActionCluster:**
  - The Why button carries `data-action="why:explain"`, `data-why-for`, `aria-haspopup="dialog"` and `aria-expanded`. A second press closes the popover.
  - The roving count is 4 (2 on Hub tiles), and the toolbar is revealed while its popover is open.
- **WhyPopover (lazy):**
  - Renders the shared 5.1 `Popover` (role="dialog", "Why {name} is here") around `WhyContent headingLevel={3}`, with `holdStateFor`, evidence, snooze time, the faucet note and `hub`, exactly as the spread passes them.
  - The anchor is, in order: the Why button that opened it, then the Why button in an open dialog, then the one on the board, then the tile, node or row.
  - The Close button takes focus. Escape returns focus to the opener, and focus that falls to `<body>` is restored.
  - `data-private` is on the body.
- **WhyOverlay (lazy):**
  - A fixed `<section aria-labelledby>` with the heading "Why this order", a hint ("Let go of ? to hide this." / "Press W or Escape to hide this."), and a Hide button (`why:overlay-close`) when latched.
  - Rows are buttons (`data-action="why:explain"`) with a roving tabindex. Arrow keys move `focusedIndex` (`aria-current`).
  - It sets `data-why-mode` and `data-redacted` for tests and 05-25.
- **Badges:** `BoardTile` and `OrbitStageIsland` render `<span class="df-why-badge" aria-hidden="true">{rank} · {badge}</span>` from the store snapshot. On a node the badge is absolute above the disc, so the node box the satellites measure is unchanged.
- **WorkspaceApp:**
  - Mounts both lazily.
  - `useWhyWiring` handles the rows, `bindEngine(live port)`, `reassert` after the spread, the privacy mirror, closing the overlay under dialogs, and cleanup on unmount.
  - The shortcut switch maps the four why actions, and `whyOpen` is passed for Escape layering.

## Task Commits

1. **Task 1 RED:** `23e908c` test(05-22): add failing tests for the Why overlay store and ?/W shortcuts
2. **Task 1 GREEN:** `ddbc047` feat(05-22): Why overlay store with ? hold / W latch and the shortcut layer's keyup
3. **Task 2:** `1615e6d` feat(05-22): Why popover and board-wide Why overlay in Grid and Orbit through the dispatcher
4. **Task 3:** `e0dac36` test(05-22): Why popover and ?/W overlay e2e in Grid and Orbit
5. **Fix (found by Task 3):** `0f308df` fix(05-22): Escape in a Why popover inside the spread closes only the popover
6. **Spec hardening:** `d867ffd` test(05-22): spike test serves the fixture directly and jumps the clock in 15 s steps

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Escape in a Why popover inside the spread could close the whole spread**
- **Found during:** Task 3, the full a11y run under load.
- **Issue:** The Close button takes focus one frame after the popover opens. An Escape in that frame landed on the Why button inside the spread's `<dialog>`, and the Dialog's React `onKeyDown` closed the spread before Popover's document listener ran.
- **Fix:** While the popover is open, WhyPopover catches Escape on the window in the capture phase (`preventDefault` + `stopPropagation`) and closes only itself, with focus returned. The spread never sees it, and the shortcut layer treats it as spent.
- **Files:** `why/WhyPopover.tsx`
- **Commit:** `0f308df`

**2. [Rule 3 - Blocking/bundle] `whyPopoverStore` lives in `whyOverlayStore.ts`, not in `WhyPopover.tsx`**
- Housing it in the component would make the popover, WhyContent and describePlacement eager.
- **Commit:** `ddbc047`

**3. [Rule 2 - Correctness] Shared engine hold instead of direct `setExpanded(true/false)`**
- **Issue:** The spread sets the same single flag. A Why popover closing inside the spread, or the spread closing under a latched overlay, would have released the focus lock while a surface still needed it.
- **Fix:** `createExpandHold` plus `reassert()`, with unit tests.
- **Commits:** `ddbc047`, `1615e6d`

**4. [Rule 2 - Robustness] `?` release on keyup of `/` and on window blur, ungated**
- Releasing Shift first reports '/'; letting go in another window sends no keyup. Either would leave a held overlay stuck.

**5. [Rule 1 - Test flake] The spike test called `route.fetch()` against the preview server and ran 60 s of RAF frames**
- Under parallel load it timed out at 30 s.
- **Fix:** It now serves `news-groups.json` plus the spike directly, asserts the spiked route was hit, and advances the clock in 4 × 15 s `fastForward` jumps (each fires every due timer once).
- **Commit:** `d867ffd`

### Interpretations
- **Orbit nodes have no Why button of their own.** A node is a `<button>` and cannot nest one. Its Why is reached through the spread (the node's activation, D-04) or the palette on the focused node, and the popover anchors to the node.
- **Test 1** also opens the Why popover from the spread's own cluster and checks that Escape closes only the popover.
- **Test 2** compares overlay rows with the Orbit's on-board node order (= the /orbit In-orbit list). The Overview rail still lists raw entries (05-20 handoff).
- **Test 4** also switches to Grid with the overlay latched: same row text, one badge per tile, tile order = row order.
- **Test 6** checks that the W hint is hidden in the palette while single keys are off (05-17 behaviour).

**Total deviations:** 5 auto-fixed (2 bugs, 2 correctness/robustness, 1 bundle placement) and 5 interpretations. No new dependencies. **Files outside files_modified:** only `.planning/.../deferred-items.md` (created). Nothing in 05-23's or 05-24's files was touched.

## Issues Encountered

- **Load average 30-50 from parallel worktrees.** The first full a11y run timed out 5 Glance/cutover/inspector tests. They all pass on a 2-worker rerun.
- **Pre-existing flake, logged in `deferred-items.md`.** `workspace-orbit` "ambient yaw … pointer within the stage" fails 3 of 5 under `--repeat-each=5` on base `258ec48` too, built in a scratch worktree for the comparison. The final full a11y run passed 115/115.

## Handoffs for later plans

- **05-25 (privacy, T-05-22-01):**
  - The overlay rows use Watch names. `WhyOverlay` sets `data-redacted` from `whyOverlayStore.setPrivacy` (mirrored from `state.tuning.privacy`), and the snapshot's `state.redacted` is available.
  - The popover body carries `data-private`. Mask names in `whyRowText` output, in the popover `aria-label` ("Why {name} is here"), and in the cluster's "Why is {name} here?" label.
- **05-24 (`ui/Popover.tsx`):** the ⋯ menu inside the spread has the same one-frame Escape race (see `deferred-items.md`). Catching Escape on the window in the capture phase while open, as WhyPopover does, would fix every popover.
- **Anyone who calls `LiveBoardEnginePort.setExpanded`:** the flag is one boolean shared by the spread and the Why surfaces. Use `whyExpandHold` semantics: never send `false` while another surface holds. Better still, move the spread onto a ref-counted hold in the port (05-23 owns `engine/*`).
- **OverviewDeck In-orbit rail (still open from 05-20/05-21):** it lists raw entries, not `splitOrbitEntries(...).board`. The overlay follows the board split, so the Overview rail can list engine-shelved Watches the overlay does not.
- **Bundle:** `chunk-WorkspaceApp` is 52,023 B gzip (84.7% of 60 KB), up from 50,062. The store, reducer, handlers and wiring account for most of that. If headroom gets tight, `whyRowsFor` and the rows wiring can move into the lazy WhyOverlay chunk (the badges only render while it is mounted).

## Known Stubs

None. "Nothing is on your board yet." and "simple order" (stub engine) are real empty and degraded states with explicit copy.

## Threat Model Coverage

- **T-05-22-01 (mitigate, deferred to 05-25 as planned):** names are unmasked. `data-private`, `data-redacted` and `state.redacted` are wired for 05-25.
- **T-05-22-02 (mitigate):**
  - The popover copy comes only from `describePlacement` over the real decomposition (WhyContent, unchanged).
  - Overlay rows come only from the engine's score, the fixed `TERM_LABELS` and fixed override/sample phrases. Samples never claim Surprise (unit-tested), and recipes stay "no effect on order" in the popover.
  - All text is React text nodes. `grep dangerouslySetInnerHTML apps/web/src/workspace/why` is empty.
- **T-05-22-03 (accept):** there is one keydown/keyup/blur listener set, removed on unmount, plus one capture listener while a popover is open.

## Self-Check: PASSED

- **Files:** all 6 created files exist. `git log 258ec48..HEAD --diff-filter=D --name-only` lists nothing.
- **Commits:** 23e908c, ddbc047, 1615e6d, e0dac36, 0f308df and d867ffd are on the branch.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 151 files, 1560 passed, 1 skipped (baseline 1533 + 27 new: 21 whyOverlayStore, 6 shortcuts) |
| `pnpm check:actions` | clean: 60 actions, 8 groups, 45 data-actions, 129 files |
| `pnpm test:check-actions` | 9 pass, 0 fail |
| `pnpm test:core:coverage` | 457 passed, thresholds met (exit 0) |
| `pnpm boundaries` | no violations (600 modules, 1800 dependencies) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` (fresh dist) | exit 0. `chunk-WhyOverlay` 0.91 kB gzip, `chunk-WhyPopover` 1.32 kB gzip, shared `chunk-WhyContent` |
| `pnpm test:perf` | all pass. Main 90,764 B gzip (49.2%). Workspace 52,023 B gzip (84.7%) |
| `pnpm test:bundle` | clean, 42 assets |
| `pnpm validate:palette` | 0 blocking, 0 raw-color hits |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines: `public/alpha/orbit.js`, `world-atlas.js`) |

- **Playwright,** with a scratch config on port 4403 (deleted before committing):
  - `workspace-why.a11y.spec.ts`: 6/6. It passed 30/30 with `--repeat-each=5`, and 48/48 with `--repeat-each=4` alongside `workspace-spread`.
  - Full a11y project: 115/115 (main 109 + 6 new).
- **Acceptance greps:** all match.
  - `'why-hold'` and `keyup` in shortcuts.ts; `export const whyOverlayStore`; `export function WhyOverlay`; `data-action="why:explain"` in ActionCluster.
  - `df-why-badge` in both BoardTile.tsx and OrbitStageIsland.tsx; `'why:overlay-latch'` in why.ts.
  - `grep -c "^test("` on the new spec is 6.
