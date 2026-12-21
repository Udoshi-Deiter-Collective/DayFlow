---
phase: 05-board-ui-control-surface
plan: 24
subsystem: web-tuning
tags: [tune-03, d-10, phase4-d-11, progressive-disclosure, lazy-chunks, popover, dialog-focus, action-registry, tdd]

requires:
  - phase: 05-board-ui-control-surface
    plan: 06
    provides: describeTuningProfile (plain-language cards)
  - phase: 05-board-ui-control-surface
    plan: 18
    provides: coreTuningStore, coreTuning on the board context, the 12 TUNE-03 actions
  - phase: 05-board-ui-control-surface
    plan: 16
    provides: typed dispatcher, check:actions gate
provides:
  - tune/tuneDisclosure.ts — TUNE_DISCLOSURE_KEY ('df_tune_disclosure_v1'), TuneDisclosure, parse/load/save/migrateTuneDisclosure, useTuneDisclosure
  - tune/quickTuneStore.ts — quickTune (open/close/toggle), useQuickTuneOpen, QUICK_TUNE_PANEL_ID
  - tune/TuneQuickPopover.tsx — L0 popover (lazy chunk)
  - tune/TuneDrawer.tsx — L1 Simple drawer (lazy chunk)
  - tune/TuneStudio.tsx — L2 Advanced studio (lazy chunk)
  - tune/TuneSections.tsx — shared controls (PresetControls, DepthControls, CapControls, LensControls, FaucetControls, EssentialToggle, ProtectionControls, TickerSection, LocationSection, MutedTopicsSection)
  - tune/deskFaucets.ts — deskFaucets(watches)
  - registry action tune:quick
  - Dialog focus restore that actually runs
affects: [05-25+, 05-26 studio extension, 05-22 shortcuts, WidgetSpread owner]

tech-stack:
  added: []
  patterns:
    - "UI-only preferences live under their own unscoped key with a useSyncExternalStore hook (like viewPrefs); they never pass through updateTuning"
    - "Per-level React.lazy split: the board frame picks the panel chunk; shared controls form one common chunk"
    - "A shell-anchored popover opened from an action handler goes through a tiny module store (quickTune), not WorkspaceUiCommands"

key-files:
  created:
    - apps/web/src/workspace/tune/tuneDisclosure.ts
    - apps/web/src/workspace/tune/tuneDisclosure.test.ts
    - apps/web/src/workspace/tune/quickTuneStore.ts
    - apps/web/src/workspace/tune/quickTuneStore.test.ts
    - apps/web/src/workspace/tune/TuneQuickPopover.tsx
    - apps/web/src/workspace/tune/TuneDrawer.tsx
    - apps/web/src/workspace/tune/TuneStudio.tsx
    - apps/web/src/workspace/tune/TuneSections.tsx
    - apps/web/src/workspace/tune/deskFaucets.ts
    - apps/web/src/workspace/tune/tune.css
    - apps/web/e2e/workspace-tune.a11y.spec.ts
  modified:
    - apps/web/src/workspace/overview/TuneBoardDialog.tsx
    - apps/web/src/workspace/shell/WorkspaceShell.tsx
    - apps/web/src/workspace/ui/Dialog.tsx
    - apps/web/src/workspace/ui/Popover.tsx
    - packages/ui/src/actions/groups/tune.ts
    - apps/web/src/workspace/actions/handlers/tune.ts

key-decisions:
  - "The Simple/Advanced switch is a device-wide UI preference (unscoped df_tune_disclosure_v1). Legacy tuning.uiMode is read once and copied on first board open; the switch never calls updateTuning, so neither ledger nor either tuning mirror changes (Phase 4 D-11, T-05-24-01)"
  - "Advanced (L2 Studio) keeps everything the 5.1 Advanced view had (presets, protection, ticker, location, depth and cap, sliders, code, history) and adds Time lens and Source faucet chips; Simple (L1 Drawer) is describeTuningProfile cards with their everyday controls plus ticker and location. Simple shows no sliders and no DF-TUNE-v1 string"
  - "Studio depth/cap chips now dispatch tune:depth-*/tune:dropcap-* instead of calling updateTuning, so their ledger reasons are the registry ones ('Reading depth: 10 minutes', 'Show up to 10 items') rather than 'Depth: 10m Deep' / 'Cap: 10'"
  - "The L0 popover is lazy (its own chunk, loaded on first open) to keep the workspace chunk flat; only the header button, quickTuneStore and tune.css are static"
  - "ADR-0014: the L0 popover freezes Orbit motion under the 'dialog' reason (it can cover the Orbit card). It never stays open under a modal (outside pointer-down, focus leaving it, and 'Open Tune board' close it first), so a modal's own 'dialog' raise always lands after the popover's release"
  - "tune:quick is registered without keys: 'Shift+T' would be advertised in ⌘K but shortcuts.ts (05-22) does not bind it, and today Shift+T resolves to 't' and opens the board. Handoff to 05-22"
  - "Dialog focus restore moved into the open layout effect's cleanup, deferred one task, and only when focus was lost (body, null or a detached node), so it composes with the palette's and spread's own restores"

patterns-established:
  - "Dialog-role Popover: keys stay inside (stopPropagation) so single-key shortcuts never fire behind it; Tab moves within; focus leaving to an outside element closes it. Menu-role behaviour unchanged"

requirements-completed: [TUNE-03]

duration: ~20min
completed: 2026-12-21
---

# Phase 5 Plan 24: Progressive-disclosure Tune (L0 popover, lazy L1 Drawer / L2 Studio) Summary

**The header now has a Tune entry that opens a compact L0 popover. It holds presets (Orient / Focus / Essential only), reading depth 30 s / 2 m / 10 m, the Time lens (Today / Month / Season), Drop cap 3 / 5 / 10 / All, and one Source faucet per desk Watch. Every chip dispatches its registered action, so each one is also a ⌘K command. The Tune board is now a 106-line frame: Simple loads the lazy L1 Drawer (cards from `describeTuningProfile`) and Advanced loads the lazy L2 Studio. Switching between them writes only `df_tune_disclosure_v1`, which fixes the Phase 4 D-11 violation where the switch called `updateTuning`. Dialog focus restore, broken since 5.1, now works.**

## Performance

- **Duration:** about 20 min (00:16 to 00:36 EST)
- **Tasks:** 3, as 5 commits (TDD RED, Task 1, the Dialog fix, Task 2, Task 3)
- **Files:** 11 created, 6 modified, 0 deleted

## Accomplishments

### Task 1: UI-only disclosure pref and the L0 popover

- **`tuneDisclosure.ts`:**
  - `'simple' | 'advanced'`, defaulting to Simple. It is stored unscoped, like `viewPrefs`.
  - `parseTuneDisclosure` accepts only the two literals (T-05-24-02).
  - `loadTuneDisclosure(legacyUiMode)` returns the stored choice, then the legacy `uiMode`, then Simple. `migrateTuneDisclosure` copies the legacy value once.
  - A spy-storage test proves the module only ever writes its own key, never `df_alpha_tuning_v1` or `df_tuning_core_v1`.
- **`tune:quick` ("Quick tune")** is registered in the tune group. Its handler toggles `quickTune`. `tune:open` now closes the popover before opening the board.
- **Header button:** "Tune" (`data-action="tune:quick"`, `aria-haspopup="dialog"`, `aria-expanded`, `aria-controls`) sits just before the ⌘K hint in `WorkspaceShell`.
- **`TuneQuickPopover`:**
  - It is a `role="dialog"` Popover labelled "Quick tune". It has five labelled fieldsets: Presets, Reading depth, Time lens, Drop cap and Source faucets (the faucets come from `deskFaucets(state.w)`, one per desk).
  - It also has an "Open Tune board" button.
  - Current values come from `coreTuning`.
  - On open, focus lands on the pressed preset. Escape returns focus to the header button.
- **`Popover.tsx` (dialog role only):**
  - Keys no longer bubble to the workspace shortcuts.
  - Tab no longer closes the popover.
  - Focus moving to an element outside the panel and its anchor closes it.

### Task 2: Lazy L1 / L2 split and the D-11 fix

- **`TuneBoardDialog.tsx`** (433 → 106 lines):
  - It renders the frame, the "Tuning disclosure mode" fieldset (whose buttons call `saveTuneDisclosure` only) and the appearance toggle.
  - It wraps `lazy(() => import('../tune/TuneDrawer'))` and `lazy(() => import('../tune/TuneStudio'))` in `<Suspense>`.
  - Both `updateTuning({ uiMode … })` calls are gone.
- **`TuneDrawer`** (Simple):
  - It shows `describeTuningProfile(coreTuning).summary` and the wide cards (`data-tune-card=<id>`), 2-up, collapsing to 1 column.
  - The controls on each card:
    - **Preset:** preset chips and the 5.1 summary line.
    - **Visit length:** depth chips labelled 30 s / 2 min / 10 min.
    - **Time horizon:** the lens chips.
    - **Motion:** Privacy curtain and Still motion.
    - **Stories:** Drop cap, Essential only and the faucets.
  - Below the cards are Muted topics, Live ticker and Location.
- **`TuneStudio`** (Advanced):
  - It has a preset section with a plain-language summary list (`data-tune-summary="studio"`).
  - Cards, 3-up at 1280 px or wider:
    - Reading depth & cap, with the 5.1 labels and mindful paging.
    - Ranking & freshness: two sliders, still on `updateTuning`.
    - Time lens & sources (new).
    - Protection & stillness.
    - Live ticker.
    - Location.
  - Then Muted topics, the Portable profile code and Recent tuning history. History is always rendered, with `data-tune-history-count`, and shows "No tuning changes yet." when empty.
- **`TuneSections.tsx`** holds the controls both panels share. Vite emits it as a common chunk.
- **`tune.css`:**
  - Popover sizing and the header button.
  - The Tune dialog widened to `min(1360px, 100vw - 32px)` (D-11 wide panel). 05-18's scroll rule in `overview.css` is kept, so the Studio still scrolls.
  - The 2-up and 3-up card grids.
- **Dialog focus fix (05-17 handoff):**
  - The opener is captured in a layout effect when the dialog opens, and `showModal` moved into that effect.
  - The effect's cleanup closes the `<dialog>` and, one task later, focuses the opener if focus was lost.
  - The e2e proves it: after "Open Tune board" and then Escape, focus is back on the header Tune button.

### Task 3: e2e (`workspace-tune.a11y.spec.ts`, 5 tests)

1. **L0 popover:**
   - Clicking the header Tune button opens it. Focus lands on Orient, and axe is clean.
   - Focus → 30 s becomes pressed. Escape returns focus to the header button.
   - Open Tune board → Advanced: the history shows "Switched preset to Focus".
   - Escape on the board returns focus to the header button.
   - A fresh browser context that runs ⌘K "Preset: Focus" exports a byte-identical DF-TUNE-v1 code.
2. **Time lens "Season":**
   - The persisted core profile has `horizonLens: long_horizon`.
   - The drawer's Time horizon card and the studio summary both read "Looks across the last three months".
   - History shows "Time lens: last three months".
   - Axe is clean on the drawer and the studio.
3. **World news faucet closed from the popover:**
   - The spread's Why note reads "You closed this source: its new stories are not counted".
   - The studio's faucet chip is unpressed and history shows "Closed the World news source".
   - The exported code contains no `desk:`.
4. **D-11:**
   - After one real change, the test toggles Advanced → Simple → Advanced → Simple → Advanced.
   - The code, the history count, the raw `df_tuning_core_v1` mirror and the raw `df_alpha_tuning_v1` are all unchanged. `df_tune_disclosure_v1` is `"advanced"` and survives a reload.
5. **Lazy chunks:**
   - No Tune chunk is requested at boot.
   - Opening the popover requests TuneQuickPopover only. Simple requests TuneDrawer but not TuneStudio. Advanced requests TuneStudio.
   - Simple has 0 sliders and no code; Advanced has 2 sliders.

## Task Commits

1. **Task 1:** `4326fbb` (test, RED), `e952986` (feat, GREEN)
2. **Dialog focus fix (handoff):** `acca186` (fix)
3. **Task 2:** `716b173` (feat)
4. **Task 3:** `d3d5b99` (test; it also makes the studio history always render)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Dialog focus restore never ran (05-17 handoff)**
- **Issue:** `Dialog` returned `null` when closed, so the `!open` branch found no ref. Most callers also unmount the Dialog, so focus fell to `<body>`.
- **Fix:** capture the opener when the dialog opens and restore it from the cleanup, deferred one task and only when focus was lost. This composes with the palette's and the spread's own restores.
- **Files:** `ui/Dialog.tsx`
- **Commit:** `acca186`
- **Test:** e2e test 1.

**2. [Rule 2 - Missing critical] Keyboard access inside a dialog-role Popover**
- **Issue:** `Popover` closed on Tab, so the 15+ L0 chips were unreachable by keyboard past the first. Keys also bubbled to the single-key shortcuts behind it, so T, P and / fired over the popover.
- **Fix:** for `role="dialog"`, Tab is not intercepted, keys stop at the panel, and focus leaving it closes it. Menu-role behaviour is unchanged (NavMenu and ActionCluster).
- **Files:** `ui/Popover.tsx`
- **Commit:** `e952986`

**3. [Rule 3 - Blocking] Opening the popover from a handler**
- **Issue:** the plan keeps the popover's open state "local to the shell", but `tune:quick` must open it from ⌘K. `WorkspaceUiCommands` and `WorkspaceApp.tsx` belong to 05-22.
- **Fix:** a small module store, `tune/quickTuneStore.ts`. The shell reads it and the handler toggles it.

**4. [Rule 2 - Budget] L0 popover lazy-loaded**
- **Issue:** a static popover pushed the workspace chunk from about 81.5% to 83.5% of its budget.
- **Fix:** made the popover its own lazy chunk (loaded on first open), which brought the chunk to 82.2%.
- **Side effect:** `deskFaucets` moved to `tune/deskFaucets.ts` and `QUICK_TUNE_PANEL_ID` moved to `quickTuneStore`.

**5. [Interpretation] Extra files inside `tune/`, which this plan owns:** `TuneSections.tsx` (the shared drawer/studio controls), `deskFaucets.ts`, `quickTuneStore.ts` and its test.

**6. [Interpretation] `tune:quick` has no `keys: 'Shift+T'`**
- The palette would show a chord that nothing binds. Today Shift+T resolves to `t` (the board).
- `shell/shortcuts.ts` belongs to 05-22, so this is a handoff.

**7. [Interpretation] Plan test (2), "a spread's Why tuning note reads 'Looks across the last three months'"**
- No such note exists: `WidgetSpread` only passes a tuning note when the source is closed.
- The test proves the lens through the persisted engine profile, the drawer card and the studio summary instead. The spread note is a handoff.

**8. [Interpretation] Plan test (3), "World's Why says nothing unusual and stories hidden from its spread"**
- The spread still lists stories for a closed source; `WidgetSpread` belongs to 05-21's surface and is not in this plan.
- The test asserts what ships: the Why note "You closed this source…", the ledger entry and the faucet state in both surfaces. Story hiding is a handoff.

**9. [Note] Studio depth and cap chips now dispatch the registered actions.** Their ledger reasons change from "Depth: 10m Deep" / "Cap: 10" to "Reading depth: 10 minutes" / "Show up to 10 items". The labels the regression spec uses ("10m Deep", "Cap …") are unchanged.

**10. [Note] Key-link regex.** Biome wraps `lazy(() =>` onto two lines, so the plan's single-line regex `lazy\(\(\) => import\('../tune/TuneDrawer'\)` does not match. The acceptance greps `import('../tune/TuneDrawer')` and `import('../tune/TuneStudio')` do match.

## Files touched outside files_modified

All of these are inside the ownership given for this wave:

- `apps/web/src/workspace/ui/Dialog.tsx` and `ui/Popover.tsx`: owned this wave.
- `tune/TuneSections.tsx`, `tune/deskFaucets.ts`, `tune/quickTuneStore.ts` and `tune/quickTuneStore.test.ts`: `tune/*` is owned.

No 05-22 or 05-23 files were touched. Nothing routes tuning writes through the engine port.

## Handoffs for 05-25+

- **05-22 (`shell/shortcuts.ts`):** bind Shift+T to `tune:quick`. It currently falls through to `t` and opens the board. Then add `keys: 'Shift+T'` to `tune:quick` in `packages/ui/src/actions/groups/tune.ts`.
- **WidgetSpread / Why owner:**
  - When the lens is not the default, add a tuning note from `describeTuningProfile(coreTuning)`'s horizon card (e.g. "Looks across the last three months").
  - Decide whether a closed faucet hides the spread's stories. Today it only stops counting them.
- **05-26 (Studio extension):**
  - Chronotype, Sensory Governor, digest export and the unified History card go into `TuneStudio.tsx`. Shared controls are in `TuneSections.tsx`.
  - The history list keeps `data-tune-history-count`, which the e2e uses.
  - The Tune import form and history Undo still call `importTuningCode` and `coreTuningStore.rollback` directly. If they become actions, add both to `FORBIDDEN_CALL`.
- **05-20 open item (not in scope):** `togglePauseWatch` is still called directly from WatchesView and CatalogDialog, and it is not in `FORBIDDEN_CALL`.
- **`describeTuningProfile` quirk (core):** `describeIntake` counts paused sources only when `intentionalGate.enabled` is true. Faucets use `gatedSourceIds` with the gate disabled (mindful paging off), so the Stories card never says "1 source paused". A core follow-up could count `desk:` faucets regardless of the gate flag.
- **`tuning.uiMode`:** it is now dead weight in `TuningConfig` and is no longer written by the UI. It can be dropped once the migration has had time to run.

## Known Stubs

None. Every L0, L1 and L2 control is wired to a registered action or to the existing 5.1 setter.

## Threat Model Coverage

- **T-05-24-01 (mitigate):** the switch writes only `df_tune_disclosure_v1`. A unit spy test shows only that key is written. The e2e shows the code, the history count and both raw tuning mirrors are unchanged across four toggles.
- **T-05-24-02 (mitigate):** `parseTuneDisclosure` accepts only `'simple'` and `'advanced'`. A unit test covers garbage, non-JSON and wrong-case values.
- **T-05-24-03 (mitigate):** L0, L1 and L2 are separate lazy chunks (e2e plus `dist/assets`), and the perf budgets pass:
  - Main bundle: 90,769 B gzip, 49.2% of its budget.
  - Workspace chunk: 50,493 B gzip, 82.2% of its budget, against about 81.5% at base.

## Self-Check: PASSED

- **Files exist:** all 11 created files are present.
- **Commits:** 4326fbb, e952986, acca186, 716b173 and d3d5b99 are on the branch.
- **Deletions:** `git log 258ec48..HEAD --diff-filter=D --name-only` lists none.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 152 files, 1541 passed, 1 skipped (baseline 1533 + 8 new) |
| `pnpm check:actions` | clean: 58 actions, 8 groups, 47 data-actions, 133 files |
| `pnpm test:core:coverage` | 36 files, 457 passed, thresholds met |
| `pnpm boundaries` | no violations (605 modules) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm validate:palette` | 0 blocking failures |
| `pnpm build` (fresh dist) | exit 0. Chunks: TuneBoardDialog, TuneQuickPopover, TuneDrawer, TuneStudio, TuneSections, deskFaucets |
| `pnpm test:perf` | pass. Main 49.2%, workspace chunk 82.2% |
| `pnpm test:bundle` | clean, 43 assets |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines) |
| Playwright a11y (scratch config on port 4405, deleted) | **114/114** with `--workers=6`, at a load average of about 29 |

- **Earlier Playwright run:** a run with default workers at a load average of 67 had 3 timeouts (`orbit-a11y:1708` Glance, `workspace-cutover`, and the regression Tune test's `reload` with `networkidle`). All 3 passed on rerun (3/3), and the full rerun was clean.
- **Acceptance greps:**
  - `TUNE_DISCLOSURE_KEY = 'df_tune_disclosure_v1'` matches, and `TuneQuickPopover` is in `WorkspaceShell`.
  - `dispatch(` appears 6 times in `TuneQuickPopover`, and `updateTuning` does not appear there.
  - There are no `uiMode: 'simple' | 'advanced'` writes in the dialog, and both lazy imports are present.
  - `TuneBoardDialog.tsx` is 106 lines (≤ 150).
  - `^test(` appears 5 times in the tune spec.
