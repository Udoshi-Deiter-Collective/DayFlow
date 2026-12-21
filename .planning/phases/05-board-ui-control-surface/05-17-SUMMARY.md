---
phase: 05-board-ui-control-surface
plan: 17
subsystem: web-workspace
tags: [board-07, a11y-02, tune-03, d-18, d-19, command-palette, keyboard, wcag-2.1.4, adr-0014]

requires:
  - phase: 05-board-ui-control-surface
    plan: 02
    provides: ALL_ACTIONS, rankActions, ActionDescriptor, palette group file
  - phase: 05-board-ui-control-surface
    plan: 16
    provides: useDispatch, ActionSource 'palette'/'shortcut', WorkspaceUiCommands, orphaned-action gate, widget/board triage ids
  - phase: 05-board-ui-control-surface
    plan: 15
    provides: motionFreeze 'palette' reason
provides:
  - Registry ids palette:open (⌘K) and palette:toggle-single-keys; topic:mute24h now shows M
  - paletteReducer, initialPaletteState, paletteKey, rowLabel, displayKeys, PALETTE_MAX_ROWS (palette/paletteModel.ts)
  - CommandPalette (lazy, own chunk) and palette.css
  - KeyboardPrefs, loadKeyboardPrefs, saveKeyboardPrefs, parseKeyboardPrefs, useKeyboardPrefs; STORAGE_KEYS.keyboard
  - resolveWorkspaceShortcut actions open-palette / focus-next / focus-prev / snooze / shelve / mute / undo; ShortcutContext.singleKeyEnabled; isApplePlatform()
  - WorkspaceUiCommands.openPalette
  - Header hint button data-action="palette:open"
affects: [05-18 tune palette actions, 05-19 action cluster, 05-21/05-22 Why, 05-25 privacy masking of palette text, 05-26 Tune studio]

tech-stack:
  added: []
  patterns:
    - "Palette state is a pure reducer over rankActions; the dialog only renders it and maps keys"
    - "Single-character shortcuts live in one SINGLE_KEYS table behind the singleKeyEnabled gate; the ⌘K chord resolves before the modifier bail-out"
    - "Device-wide preferences are stored unscoped (workspaceStorage { scoped: false }) and read through useSyncExternalStore with a version-cached snapshot"
    - "A lazy dialog that must restore focus captures the opener in a layout effect (before the Dialog's showModal effect) and refocuses it after unmount only if focus fell to <body>"

key-files:
  created:
    - apps/web/src/workspace/palette/paletteModel.ts
    - apps/web/src/workspace/palette/paletteModel.test.ts
    - apps/web/src/workspace/palette/CommandPalette.tsx
    - apps/web/src/workspace/palette/palette.css
    - apps/web/src/workspace/state/keyboardPrefs.ts
    - apps/web/src/workspace/state/keyboardPrefs.test.ts
    - apps/web/e2e/workspace-palette.a11y.spec.ts
  modified:
    - packages/ui/src/actions/groups/palette.ts
    - packages/ui/src/actions/groups/widget.ts
    - apps/web/src/workspace/actions/handlers/palette.ts
    - apps/web/src/workspace/actions/types.ts
    - apps/web/src/workspace/actions/ActionDispatchProvider.tsx
    - apps/web/src/workspace/state/storage.ts
    - apps/web/src/workspace/shell/shortcuts.ts
    - apps/web/src/workspace/shell/shortcuts.test.ts
    - apps/web/src/workspace/shell/WorkspaceShell.tsx
    - apps/web/src/workspace/WorkspaceApp.tsx
    - scripts/check-orphaned-actions.mjs

key-decisions:
  - "PALETTE_MAX_ROWS is 100, not 50. 05-18 adds 12 tune ids (37 + 2 + 12 = 51), so a 50-row cap would break the BOARD-07 parity e2e after the merge. The registry is defined in code, so the cap only bounds future growth (T-05-17-03 still holds)"
  - "Keyboard prefs are stored per device (unscoped key df_keyboard_prefs_v1). A user who turns single keys off for speech input or a switch device needs that setting on every account and before sign-in"
  - "'/' is gated with the other single keys. WCAG 2.1.4 covers every printable character key, not only letters"
  - "⌘K / Ctrl+K also works from a text field but never over another dialog. Alt+K is ignored"
  - "Targeted rows add '(focused watch)' only when the label does not already say 'focused'. That avoids 'Pin or unpin focused watch (focused watch)', and no Watch name is shown (T-05-17-02)"
  - "The palette closes before it dispatches, so running 'Open command palette' from the palette keeps it open and a dialog action opens on top cleanly. If a targeted action returns false after the palette has closed, a toast says 'Focus a watch first'"
  - "Single-key hints are hidden in the palette while single keys are off; the ⌘K chord hint stays"
  - "The palette uses its own ADR-0014 reason 'palette' and is not part of modalOpen ('dialog'). It still counts in anyDialogOpen for Escape layering and the shortcut guard"

requirements-completed: [BOARD-07, A11Y-02, TUNE-03]

duration: ~30min
completed: 2026-12-20
---

# Phase 5 Plan 17: ⌘K Command Palette and Rapid Keyboard Triage Summary

**Ctrl+K or ⌘K opens a lazy, in-house command palette over the whole registry: an accessible combobox and listbox with fuzzy matching and no cmdk. A row runs the same dispatcher handler as its button. J/K move focus in salience order; S snoozes, X shelves, M mutes for 24 h and Z undoes, on the Overview and the Orbit. Single-key shortcuts can be turned off from the palette (WCAG 2.1.4), and that choice persists on the device.**

## Performance

- **Duration:** about 30 min
- **Tasks:** 3, in 4 commits (Task 1 has a TDD RED commit and a GREEN commit)
- **Files:** 18 changed vs 32027f8 (1178 insertions, 20 deletions). 0 deleted.

## Accomplishments

### Registry (`packages/ui`)
- `palette:open` "Open command palette" (keys `⌘K`).
- `palette:toggle-single-keys` "Turn single-key shortcuts on or off".
- `topic:mute24h` now has `keys: 'M'`, so the palette shows the D-19 hint.
- The registry has 39 actions in total.

### Palette model (`palette/paletteModel.ts`, pure)
- `initialPaletteState(actions, focusedId)` and `paletteReducer(state, event)`. Events: `query`, `move` (next/prev/first/last, wrapping and skipping disabled rows), `pick` and `focused`.
- `paletteKey(state, key)` returns one of:
  - `{ event }` for arrows and Home/End;
  - `{ run: id }` for Enter on an enabled row;
  - `{ blocked: id }` when the only matches need a focused Watch;
  - `{ close: true }` for Escape.
- Rows that need a target are disabled when no Watch is focused.

### CommandPalette (`palette/CommandPalette.tsx`, own chunk `chunk-CommandPalette-*.js`, 5.9 kB / 2.7 kB gz)
- It sits inside the 5.1 `Dialog` (title "Command palette").
- The input has `role="combobox"`, `aria-expanded="true"`, `aria-controls="df-palette-list"`, `aria-activedescendant` and `aria-autocomplete="list"`.
- The listbox is `role="listbox"`. Each row is `role="option"` with `aria-selected` and `aria-disabled` and shows the label, the group and a `<kbd>` hint.
- A polite `role="status"` line gives the command count, "No matching commands", or "Focus a watch first, then run this again. Nothing was changed."
- Enter runs `dispatch(id, { source: 'palette', targetId })`.
- `motionFreeze.set('palette', open)` freezes Orbit motion while the palette is open (ADR-0014). Focus goes back to the opener when the palette closes.

### Keyboard
- `resolveWorkspaceShortcut` adds:
  - `open-palette` (Cmd/Ctrl+K, checked before the modifier bail-out);
  - `focus-next` / `focus-prev` (J/K), `snooze` (S), `shelve` (X), `mute` (M) and `undo` (Z).
- All single keys, including T/P/G and /, go through the `singleKeyEnabled` gate.
- `WorkspaceApp` maps each shortcut to `dispatch(..., { source: 'shortcut' })`. The targets are `board:focus-next/prev`, `widget:snooze`, `widget:shelve`, `topic:mute24h` and `board:undo-last`.
- `keyboardPrefs.ts` persists `{ singleKeyShortcuts }` under `df_keyboard_prefs_v1` (unscoped). Malformed or foreign values fall back to the default.

### Header
- A `data-action="palette:open"` button sits in the topbar right cluster, before the menu.
- It shows `⌘K` on Apple platforms and `Ctrl K` elsewhere, using `navigator.platform`.
- Its aria-label is "Open command palette (Ctrl K or Command K)", plus `aria-keyshortcuts`. It is hidden at 760 px and below.

### Gate
- `saveKeyboardPrefs` was added to `FORBIDDEN_CALL`, so only `state/` and `actions/` may write keyboard prefs.
- `pnpm check:actions` reports: 39 actions, 8 groups, 26 data-action attributes, 111 files.

## Task Commits

1. **Task 1 (RED):** `9c2b975`, test(05-17): add failing tests for palette model, keyboard prefs and triage shortcuts
2. **Task 1 (GREEN):** `a7fd176`, feat(05-17): palette model, keyboard prefs and J/K/S/X/M/Z triage shortcuts
3. **Task 2:** `cf65b14`, feat(05-17): lazy command palette, header Cmd/Ctrl K hint and dispatcher wiring
4. **Task 3:** `20c6fd4`, test(05-17): palette parity and rapid keyboard triage e2e

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Files outside `files_modified`**
- `apps/web/src/workspace/actions/ActionDispatchProvider.tsx`: one line, `usePaletteHandlers(ui)`. The palette handlers need the `openPalette` UI command.
- `packages/ui/src/actions/groups/widget.ts`: `keys: 'M'` on `topic:mute24h`. The registry is the single source for key hints (D-19, M = mute).
- `scripts/check-orphaned-actions.mjs`: `saveKeyboardPrefs` joins `FORBIDDEN_CALL`, following the 05-16 handoff to add newly registered mutators.
- Neither 05-18 (tune group, tuning state) nor the OPFS fix agent (`store-host/*`, `workspace/engine/*`) touches these files.
- **Commits:** `a7fd176`

**2. [Rule 1 - Bug] The plan's 50-row cap would break parity after the 05-18 merge**
- **Issue:** 05-18 registers 12 tune ids, bringing the registry to 51. The 05-17 e2e asserts that the empty palette lists `ALL_ACTIONS.length` options.
- **Fix:** `PALETTE_MAX_ROWS = 100`. A unit test asserts the cap and that it is at least `ALL_ACTIONS.length`.
- **Commit:** `a7fd176`

**3. [Rule 1 - lint/a11y] `<div role="listbox">` / `<div role="option" tabIndex={-1}>` instead of `<ul>`/`<li>`**
- Biome's `noNoninteractiveElementToInteractiveRole` rejects interactive roles on `ul`/`li`, and `useFocusableInteractive` requires options to be focusable.
- Focus stays in the combobox, which uses `aria-activedescendant`. A mousedown on an option calls `preventDefault`, so clicking does not move focus.
- **Commit:** `cf65b14`

**4. Interpretation: the WorkspaceApp shortcut mapping landed in Task 1, not Task 2**
- `ShortcutContext` and the hook config gained the required `singleKeyEnabled` in Task 1, and tsc needs every caller updated in the same commit. The lazy render landed in Task 2 as planned.

**5. Interpretation: J/K e2e asserts the `.current` class, not `aria-current`**
- The Overview In-orbit rows mark focus with `class="current"`. `OverviewDeck.tsx` is outside this plan, so it was not changed. See the handoff below.

**6. Interpretation: "shelf count" on the Overview**
- The Overview has no calm-shelf count yet (05-19/05-20). The Overview test asserts that the snoozed Watch leaves the In-orbit list and that Z brings it back.
- A separate Orbit test asserts the `Calm shelf · N` heading. The count is relative to the seeded board, which already shelves one Watch.

---

**Total deviations:** 3 auto-fixed (1 blocking, 2 bug/lint) and 3 interpretations. No new dependencies.

## Issues Encountered / Notes for Later Plans

- **Pre-existing bug, not fixed here because it is outside this plan's files: `ui/Dialog.tsx` focus restore never runs.** When `open` goes false, `Dialog` returns `null`. React detaches `dialogRef` before the passive effect runs, so `el` is null and `previousFocusRef.current?.focus()` is never reached. Most WorkspaceApp dialogs also unmount when they close.
  - The palette works around this itself (see the decisions above).
  - Tune, Search, Catalog and the other dialogs still drop focus to `<body>` on close.
  - Suggested fix for a later plan: keep the `<dialog>` element mounted while closed, or restore focus in the effect cleanup.
- **For 05-18:** new `tune:*` ids show up in the palette automatically. The parity e2e reads `packages/ui/dist/actions/registry.js`, so `pnpm typecheck` must run first; it already does in CI. A `needsTarget` id such as `tune:faucet-toggle` gets the "(focused watch)" suffix unless its label says "focused".
- **For 05-19:** add `aria-current="true"` to the focused In-orbit row in `OverviewDeck` and `OrbitFullscreenView`, so J/K focus is announced and not only shown by the `.current` class. The palette e2e can then switch to `aria-current`.
- **For 05-21/05-22 (Why):** `?`/`W` should be added to `SINGLE_KEYS` in `shortcuts.ts` so they inherit the WCAG 2.1.4 gate.
- **For 05-25 (privacy):** palette rows show registry labels only (no Watch names or values), so the curtain needs no palette masking today. If later rows interpolate Watch data, mask them.
- **Engine after reload:** the single-key reload test does not wait for the engine to go live after `page.reload()`, so it does not depend on the OPFS access-handle fix. No product workaround was added.
- **Load-related e2e flakes:** the first two full a11y runs hit load average 25–37 from parallel agents:
  - 3 different 30 s timeouts in `orbit-a11y` Glance tests and `workspace-cutover`;
  - 1 run of `workspace-orbit` "drifting satellites never cover an interest node".

  Each passed in isolation (the satellites test 8/8 with `--repeat-each=8`), and the third full run with 3 workers was 86/86.

## Known Stubs

None.

## Threat Model Coverage

- **T-05-17-01 (mitigate):** S/X/M are ignored in editable targets, in dialogs (including the palette) and with modifiers (unit-tested). Every one of them has a 30 s undo, and Z runs it. Single keys can be turned off, and the e2e shows the setting persists across a reload.
- **T-05-17-02 (mitigate):** rows show registry labels with a generic "(focused watch)". No Watch name is ever shown.
- **T-05-17-03 (mitigate):** rendering is capped at `PALETTE_MAX_ROWS` (100). Ranking is pure and runs over a code-defined list.

## Self-Check: PASSED

- **Files:** all created files exist: `palette/{paletteModel,paletteModel.test,CommandPalette}.ts(x)`, `palette/palette.css`, `state/keyboardPrefs{,.test}.ts`, `e2e/workspace-palette.a11y.spec.ts` (259 lines, 6 `test(` blocks).
- **Commits:** 9c2b975, a7fd176, cf65b14 and 20c6fd4 are on the branch. `git log 32027f8..HEAD --diff-filter=D --name-only`: no deletions.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 139 files, 1405 passed, 1 skipped (baseline 1388 + 17 new) |
| `pnpm check:actions` | clean (39 actions, 8 groups, 26 data-actions, 111 files) |
| `pnpm test:check-actions` | 9/9 |
| `pnpm test:core:coverage` | 36 files, 457 passed (thresholds met) |
| `pnpm boundaries` | no violations (561 modules) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` (clean dist) | exit 0. `chunk-CommandPalette-*.js` is its own chunk. Main 287,642 B (unchanged vs 05-16's 287.64 kB). `chunk-WorkspaceApp` 136.8 kB (+2.5 kB raw: shortcut map, keyboard prefs, hint). Palette strings are only in the palette chunk |
| `pnpm test:perf` | all budgets pass |
| `pnpm test:bundle` | clean, 34 assets |
| `pnpm validate:palette` | 0 blocking |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines: `public/alpha/orbit.js`, `world-atlas.js`) |
| `grep cmdk apps/web/package.json packages/ui/package.json` | nothing |

- **Playwright,** with a scratch config on port 4396 (deleted before committing):
  - `workspace-palette.a11y.spec.ts`: 6/6, and 12/12 with `--repeat-each=2`.
  - Full a11y project: 86/86 on the third run, with 3 workers. That is the 80 from 05-16 plus the 6 new tests. The load-related flakes in the first two runs are described above.
