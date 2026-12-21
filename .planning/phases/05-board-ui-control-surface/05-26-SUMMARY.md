---
phase: 05-board-ui-control-surface
plan: 26
subsystem: web-tuning
tags: [tune-03, board-05, d-17, d-19, chronotype, sensory-governor, history, lazy-chunks, bundle-gate, action-registry, tdd]

requires:
  - phase: 05-board-ui-control-surface
    plan: 24
    provides: lazy TuneStudio / TuneDrawer / TuneQuickPopover, TuneSections, quickTune store, tune:quick
  - phase: 05-board-ui-control-surface
    plan: 23
    provides: system reflow rows, restore-layout rows, livePort.restoreLayout, KEEP_STILL_REASON / RELEASE_STILL_REASON, tuning persistence through the port
  - phase: 05-board-ui-control-surface
    plan: 21
    provides: livePort.readBoardHistory(limit)
  - phase: 05-board-ui-control-surface
    plan: 18
    provides: coreTuningStore (update, rollback, getLedger, importCode, exportCode)
  - phase: 05-board-ui-control-surface
    plan: 17
    provides: keyboardPrefs (useKeyboardPrefs, saveKeyboardPrefs), palette chord hints
provides:
  - tune/studio/historyModel.ts: mergeHistory(tuning, board, names, redact?), maskNames, HistoryRow, HistoryUndo, HISTORY_MAX_ROWS (200)
  - tune/studio/scheduleModel.ts: validateWindow, validateSchedule, findOverlaps, hoursOf, addWindow, removeWindow, updateWindow, MAX_LABEL_CHARS (40), MAX_WINDOWS (24)
  - tune/studio/HistoryCard.tsx: the one History list in the app (D-17)
  - tune/studio/ChronotypeSchedule.tsx, tune/studio/SensoryGovernor.tsx
  - tune/studio/historyRequest.ts: a one-shot request store for tune:history-open
  - Registry and handlers: tune:sensory-standard / -still / -texture, tune:triage-toggle, tune:history-open; tune:quick keys 'Shift+T'
  - Shortcut 'quick-tune' (Shift+T) → tune:quick
  - boardActions.revert(entry) / BoardContextValue.revertBoardAction: undo a stored board-ledger row with a `revert` row
  - Core describeTuningProfile now counts paused (gated) sources even when the mindful gate is off
  - scripts/check-bundle-composition.mjs: the Phase 5 lazy-surface assertion
affects: [05-27, palette owner, tuningBridge owner, engine replay corpus (none)]

tech-stack:
  added: []
  patterns:
    - "One merged history model. Each row carries its own undo descriptor (tuning-rollback | board-revert | layout-restore | null), and the card only dispatches on the kind"
    - "A continuous dial commits once it settles: a local draft plus a 300 ms timer, flushed on unmount, so each drag writes one ledger entry"
    - "A lazy-surface CI gate keyed on per-component class-name markers. Each marker must sit in exactly the surface's own chunk and never in main or the workspace chunk"

key-files:
  created:
    - apps/web/src/workspace/tune/studio/historyModel.ts
    - apps/web/src/workspace/tune/studio/historyModel.test.ts
    - apps/web/src/workspace/tune/studio/scheduleModel.ts
    - apps/web/src/workspace/tune/studio/scheduleModel.test.ts
    - apps/web/src/workspace/tune/studio/HistoryCard.tsx
    - apps/web/src/workspace/tune/studio/ChronotypeSchedule.tsx
    - apps/web/src/workspace/tune/studio/SensoryGovernor.tsx
    - apps/web/src/workspace/tune/studio/historyRequest.ts
    - apps/web/src/workspace/tune/studio/historyRequest.test.ts
    - apps/web/e2e/workspace-studio.a11y.spec.ts
  modified:
    - apps/web/src/workspace/tune/TuneStudio.tsx
    - apps/web/src/workspace/tune/tune.css
    - packages/ui/src/actions/groups/tune.ts
    - apps/web/src/workspace/actions/handlers/tune.ts
    - apps/web/src/workspace/actions/handlers/tune.test.ts
    - apps/web/src/workspace/shell/shortcuts.ts
    - apps/web/src/workspace/shell/shortcuts.test.ts
    - packages/core/src/tuning/describe.ts
    - packages/core/src/tuning/describe.test.ts
    - scripts/check-bundle-composition.mjs
    - apps/web/src/workspace/state/boardActions.ts (outside the lists)
    - apps/web/src/workspace/state/boardActions.test.ts (outside the lists)
    - apps/web/src/workspace/state/boardStore.tsx (outside the lists)
    - apps/web/src/workspace/WorkspaceApp.tsx (outside the lists)
    - apps/web/src/workspace/palette/CommandPalette.tsx (outside the lists)
    - apps/web/e2e/workspace-regression.a11y.spec.ts (outside the lists)
    - apps/web/e2e/workspace-tune.a11y.spec.ts (outside the lists)

key-decisions:
  - "History Undo on a board row goes through a new boardActions.revert(entry). It restores the stored `before` and appends a `revert` row whose revertedByEntryId points at the row, so the row reads '(undone)'. Dispatching the inverse action instead would have written an `unpin` row and left the pin row undoable"
  - "History Undo stays a direct call (rollback / revertBoardAction / restoreLayout), like 05-24's: it needs a row id and has no registry action. These are not in FORBIDDEN_CALL; tune:history-open is the registered entry"
  - "Only the newest reflow offers layout Undo, because restoring an older layout would undo every move since. A reflow counts as undone when a later restore-layout row put its `before` order back. Undo rows themselves are not undoable from the card"
  - "data-tune-history-count stays the tuning-ledger length (the 05-24 D-11 e2e compares it across toggles, and board rows arrive asynchronously). The merged count is data-history-count"
  - "Tuning rows come from coreTuningStore.getLedger(), the device mirror. It already holds entries made before attachDb, including the older localStorage-only ones, so the card needs no store read for tuning. Board rows come from this tab's store through livePort.readBoardHistory(200)"
  - "Shift+T opens the quick popover and T opens the board. Shift+T is still a character key, so the single-key switch governs it (WCAG 2.1.4), and the palette now hides 'Shift+…' hints while single keys are off"
  - "Rapid keyboard triage is the single-key preference: the switch reads useKeyboardPrefs, and the handler writes the preference and mirrors core attention.rapidKeyboardTriage with one reason"
  - "Plain dials: Surprises/Deadlines and Quiet/Complete read back from the profile's offsets (quarter steps), and Breaking/Evergreen is halfLifeHours. Each dial sets activePreset 'custom'. The compiled display floor from compileQuietComplete has no profile field and is not stored. The 5.1 distinct-source floor stays as a fourth dial, so Advanced has 4 sliders"
  - "Schedule windows are end-exclusive and may wrap midnight. The editor keeps a local draft, and Save validates the whole schedule and writes one 'Updated your daily schedule' entry"
  - "Core describeIntake counts gatedSourceIds whatever the mindful-gate flag says, because faucets close sources with the gate off and the engine honours the list (05-24 handoff)"

patterns-established:
  - "Studio-only UI under tune/studio/; the Studio chunk imports it, so none of it reaches the workspace chunk"

requirements-completed: [TUNE-03, BOARD-05]

duration: ~35min
completed: 2026-12-21
---

# Phase 5 Plan 26: L2 Tuning Studio and the Unified History Card Summary

**The Advanced Tune board is now the full L2 Tuning Studio:**

- **Dials:** three plain-language dials (Surprises or deadlines, Breaking or evergreen, Quiet or complete), compiled by core's slider compilers, plus the distinct-source floor. Each drag writes one ledger entry once it settles.
- **Daily schedule:** a chronotype editor with inline, `aria-describedby`-linked validation and overlap detection.
- **Sensory Governor:** Standard, Still or Texture first. Still is the same latch as "Keep my layout still".
- **Rapid keyboard triage:** a `role="switch"` that is the single-key preference.
- **Exports:** "Export saved digest" and the core `DF-TUNE-v1:{` code with import.
- **History card:** one card that merges the tuning ledger, board actions and board reorders, newest first. Each row has a reasoned Undo, and the Privacy Curtain masks every Watch name. ⌘K "Open tuning and board history" lands on it.

**CI now fails if the Tune drawer, studio, quick popover, palette, spread, grid or the Why overlay/popover leaks into the main bundle or the workspace chunk.**

## Performance

- **Duration:** about 35 min, 01:00 to 01:22 EST for the commits, plus reading time.
- **Tasks:** 3, in 4 commits (TDD RED, Task 1 GREEN, Task 2, Task 3).
- **Files:** 10 created, 17 modified, 0 deleted.

## Accomplishments

### Task 1: History and schedule models (TDD)

- **`mergeHistory(tuning, board, names, redact?)`:**
  - Returns newest-first rows with unreadable timestamps last and ties broken by id. It caps the list at 200 rows (T-05-26-03).
  - Each row is `{ id, at, source: 'tuning' | 'board' | 'layout', text, detail, undone, undo }`.
  - A system `reflow` row reads "The board moved {name}", and the engine's reason becomes `detail`.
  - A row that a later revert or rollback points at gets " (undone)" and `undo: null`.
  - Stored layouts are narrowed before they can become an undo: the order must be strings and the tiers must be real `SizeTier`s.
  - `maskNames` replaces names longest first.
- **`scheduleModel`:**
  - `validateWindow` checks for a missing name, a name over 40 characters, hours outside 0..23 or fractional hours, start equal to end, and an unknown preset (T-05-26-01).
  - `hoursOf` treats a window as end-exclusive and lets it wrap midnight.
  - `findOverlaps` and `validateSchedule` report each overlap on both windows of the pair, naming the other window.
  - `addWindow`, `removeWindow` and `updateWindow` return new arrays, and ids come from an injected generator.

### Task 2: Studio sections and the History card

- **`TuneStudio.tsx`:** this is the "Tuning Studio" region. "Recent tuning history" is gone, and `HistoryCard` is the only history list in the app.
- **`HistoryCard`:**
  - It re-reads the board ledger when the engine version, the Watch overrides, the mutes or the tuning ledger change, plus once 250 ms later because a reflow row lands just after its snapshot.
  - Rows use mindful paging in batches of 5.
  - Undo runs `coreTuningStore.rollback`, `revertBoardAction` or `livePort.restoreLayout`. Each undo is itself ledgered (T-05-26-02).
  - Under the curtain it passes `names = redactText(name)` and a redactor that masks every Watch and Hub signal name in stored reasons (T-05-26-04).
- **Actions:**
  - `tune:sensory-*` write core `attention.sensory` with `KEEP_STILL_REASON` / `RELEASE_STILL_REASON` (imported from 05-23) and set `motionFreeze('keep-still')`. Each shows an undo toast that also reverses the freeze.
  - `tune:triage-toggle` writes the keyboard preference and mirrors core `rapidKeyboardTriage`.
  - `tune:history-open` switches to Advanced, opens the board, and asks the card to focus its heading.
- **Shortcut:** Shift+T → `tune:quick`, and the registry now advertises `keys: 'Shift+T'`.
- **Core:** `describeTuningProfile` now reports "1 source paused" after a faucet closes (05-24 handoff). Core coverage still passes.

### Task 3: CI gate and e2e

- **`check-bundle-composition.mjs`:** checks 8 lazy surfaces (TuneDrawer, TuneStudio, TuneQuickPopover, CommandPalette, WidgetSpread, BoardGrid, WhyOverlay, WhyPopover).
  - Each must be exactly one chunk, and its marker must be in that chunk.
  - The marker must not be in `main-*.js` or the WorkspaceApp chunk.
  - Main must not contain "Tuning Studio", "Command palette" or "Chronotype".
  - A negative test (a marker injected into main, the WhyPopover chunk removed) failed with all 3 expected messages, and the gate passed again after restoring both.
- **`workspace-studio.a11y.spec.ts`:** 5 tests, 20/20 with `--repeat-each=4`.
  1. A Morning 07:00–09:00 window with the Focus preset persists across a reload. An 08:00–10:00 window gets `aria-invalid` and the description "Overlaps Morning (07:00–09:00)", Save refuses it, and the stored schedule still has 1 window. Axe is clean, including in the error state.
  2. Still: the core mirror reads `sensory: still`, the Still chip is pressed, History shows "Keep my layout still", and the stage is `data-motion="frozen"`. Standard returns it to "ambient" with "Let my layout move again". This test runs with motion allowed, so the reduced-motion freeze is not what freezes the stage.
  3. The history test:
     - A real engine reorder (05-23 desk burst), then ⌘K "Reading depth: 10 minutes", then ⌘K Pin.
     - ⌘K "Open tuning and board history" focuses the History heading.
     - The rows read pin, then tuning, then the layout row, newest first, with the correct `data-history-source`.
     - Undo on the pin gives "Pinned X (undone)" with no button, adds an "Undid: Pinned X" row at the top, and the rail star is gone.
  4. Shift+T opens Quick tune. With the switch off, J does nothing. ⌘K turns it back on, J moves focus, the switch shows `aria-checked="true"`, and History and core both say on.
  5. The code starts with "DF-TUNE-v1:{". After a change, re-importing the original restores it byte for byte, History shows "Imported a tuning code", and axe is clean.

## Task Commits

1. **Task 1 RED:** `5edad3f` test(05-26): add failing tests for merged history and chronotype schedule models
2. **Task 1 GREEN:** `79e2423` feat(05-26): merged tuning/board/layout history model and chronotype schedule rules
3. **Task 2:** `320b34d` feat(05-26): L2 Tuning Studio: plain dials, Sensory Governor, chronotype schedule, triage switch, digest export and unified History card
4. **Task 3:** `8c94e4d` test(05-26): lazy-surface bundle assertion and Tuning Studio e2e

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] There was no way to revert a stored board-ledger row**
- **Found during:** Task 2
- **Issue:** Board undo existed only as the 30 s toast closure. "Undo on the pin unpins and the row shows (undone)" needs a revert of an arbitrary stored row.
- **Fix:** Added `revert(entry)` to `createBoardActions`. It narrows the stored `before`, restores the field or mute, and appends a `revert` row with `revertedByEntryId`. If the value was already back, it writes only the ledger row. It is exposed as `revertBoardAction` on the board context. There are 4 new unit tests.
- **Files:** `state/boardActions.ts`, `state/boardActions.test.ts`, `state/boardStore.tsx`
- **Commit:** 320b34d

**2. [Rule 1 - Bug] The palette showed "Shift+T" while single keys were off**
- **Issue:** `isChord` treated any multi-character `keys` as a chord. Shift+T is still a character-key shortcut, so it is governed by the single-key switch.
- **Fix:** `isChord` excludes `Shift+…`.
- **Files:** `palette/CommandPalette.tsx`
- **Commit:** 320b34d

**3. [Rule 1 - Bug, 05-24 handoff] The Stories card never counted paused sources**
- **Fix:** In core `describe.ts`, `describeIntake` counts `gatedSourceIds` whatever the gate flag says. The test that expected nothing with the gate off was updated.
- **Commit:** 320b34d

### Interpretations

- **Plain dials:** the plan's "replace the Ranking & freshness sliders' compile step" became 3 compiled dials plus the existing source-floor dial, so Advanced has 4 sliders. The regression spec and the 05-24 tune spec now expect 4, not 2.
- **`data-tune-history-count`** keeps its 05-24 meaning (tuning-ledger length). The merged count is `data-history-count`.
- **Triage default mismatch:** core `rapidKeyboardTriage` defaults to false while single keys default to on, so the first "off" from the default writes no tuning row. The e2e asserts the toast for "off" and the History row for "on". This is logged in `deferred-items.md`.
- **Studio bundle text:** the plan's marker strings "Tuning Studio", "Command palette" and "Chronotype" are kept for main. "Command palette" legitimately appears in the workspace chunk (the header hint's label), so the workspace-chunk check uses class-name markers instead.

## Files touched outside files_modified

- **Inside this wave's ownership:**
  - `tune/studio/historyRequest.ts` and its test (tune/*)
  - `actions/handlers/tune.test.ts`
  - `shell/shortcuts.ts` and `shortcuts.test.ts`
  - `packages/core/src/tuning/describe.ts` and its test
- **Outside both lists (none is a 05-25 file):**
  - `state/boardActions.ts` and its test, `state/boardStore.tsx`: the board revert. The boardStore change is 4 lines: the import, the interface field, the context value and its doc comment.
  - `WorkspaceApp.tsx`: one `case 'quick-tune'` in the shortcut switch.
  - `palette/CommandPalette.tsx`: the `isChord` fix.
  - `e2e/workspace-regression.a11y.spec.ts`, `e2e/workspace-tune.a11y.spec.ts`: slider count 2 → 4.
- **Planning:** `.planning/phases/05-board-ui-control-surface/deferred-items.md` (two entries appended).

## Known Stubs

None. Every Studio control writes the core profile, a registered action or the keyboard preference, and every History Undo performs a real, ledgered undo. The card shows "Board actions show in the tab that owns your board" in a follower tab and on the stub engine. This is intentional: only the leader may read the store.

## Threat Model Coverage

- **T-05-26-01 (mitigate):** `validateWindow` and `validateSchedule` check hours 0..23 (whole), a name of 1..40 characters and a known preset, and refuse overlaps. Save refuses while any issue remains. The stored mirror is re-validated on boot by `readDeviceFields`.
- **T-05-26-02 (mitigate):** every undo is ledgered: a rollback entry, a `revert` row or a `restore-layout` row.
- **T-05-26-03 (mitigate):** the board read is limited to 200 rows, the merge is capped at 200, and rows render 5 at a time.
- **T-05-26-04 (mitigate):** under the curtain, Watch names go through `redactText`, and every stored reason is masked against all Watch and Hub signal names.

## Checks

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 157 files, 1633 passed, 1 skipped (main baseline 1604 + 29 new) |
| `pnpm check:actions` | clean: 67 actions, 8 groups, 55 data-actions, 146 files |
| `pnpm test:core:coverage` | 457 passed, thresholds met (statements 98.32%, branches 93.26% overall), exit 0 |
| `pnpm boundaries` / `boundaries:core-purity` | no violations (628 modules) / OK |
| `pnpm build` (dist deleted first) | exit 0 |
| `pnpm test:perf` | pass. Main 90,765 B (49.2%); workspace chunk 55,435 B (90.2%), against 54,520 B (88.7%) on main |
| `pnpm test:bundle` | clean, 48 assets, 8 lazy surfaces asserted |
| `pnpm validate:palette` | 0 blocking failures |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines) |
| Playwright a11y (scratch config on port 4407, deleted) | **129/129** with `--workers=6`, which is main's 124 plus 5 new. The studio spec also passed 20/20 with `--repeat-each=4` |

## Handoffs for 05-27

- **Triage default:** align core `rapidKeyboardTriage` with the single-key default, or make `palette:toggle-single-keys` delegate to `tune:triage-toggle`. See deferred-items.
- **Workspace chunk:** it is at 90.2% (about 6 KB left). Keep new UI in lazy chunks. `check-bundle-composition.mjs` now guards the 8 lazy surfaces; add any new lazy surface to `LAZY_SURFACES` with a class-name marker only it renders.
- **Schedule runtime:** nothing applies `profile.schedule` yet; no core or web code switches the preset at a window's start. A future plan needs an injected-clock scheduler that writes with actor `chronotype_schedule`. Windows are end-exclusive (`hoursOf`).
- **History:** the card's board read is leader-only (`readBoardHistory` resolves null in followers). A follower tab shows tuning rows only, with a note.
- **05-25 (curtain owner):** `HistoryCard` masks names under `state.tuning.privacy` only. If 05-25 adds per-Watch private masking outside the curtain, `HistoryCard`'s `names` could adopt that policy.
- **05-20 open item (unchanged):** `togglePauseWatch` is still called directly and is not in FORBIDDEN_CALL.

## Self-Check: PASSED

- All 10 created files are present.
- Commits 5edad3f, 79e2423, 320b34d and 8c94e4d are in `git log`.
- `git log 21b95b1..HEAD --diff-filter=D --name-only` is empty.
