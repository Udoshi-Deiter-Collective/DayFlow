---
phase: 05-board-ui-control-surface
plan: 16
subsystem: web-workspace
tags: [board-07, board-05, d-18, action-registry, dispatcher, orphan-gate, ci, adr-0014]

requires:
  - phase: 05-board-ui-control-surface
    plan: 02
    provides: ALL_ACTIONS, ActionId, ACTION_GROUP_FILES, isActionId, actionById, eight group files
  - phase: 05-board-ui-control-surface
    plan: 14
    provides: snoozeWatch / unsnoozeWatch / shelveWatch / unshelveWatch / setWatchPrivate, toast queue, Hub refusal
  - phase: 05-board-ui-control-surface
    plan: 15
    provides: motionFreeze store, OrbitCard shelvedEntries
provides:
  - Registry ids widget:snooze / unsnooze / shelve / unshelve / private / unprivate, board:undo-last; keys S, X, Z, J, K
  - createDispatcher, missingHandlers, Dispatcher, DispatcherDeps (actions/dispatch.ts)
  - ActionContext, ActionHandler, ActionSource, DispatchContext, NavView, WorkspaceUiCommands (actions/types.ts)
  - useActionPipeline, ActionDispatchProvider, useDispatch, useDispatchUnknown, DispatchFn, ActionPipeline (actions/ActionDispatchProvider.tsx)
  - use<Group>Handlers for nav, widget, board, stage, palette, why, tune, privacy (actions/handlers/*.ts)
  - undoLatest() (ui/Toast.tsx)
  - savedDigestMarkdown, exportSavedDigest (overview/savedDigest.ts)
  - scripts/check-orphaned-actions.mjs + test; pnpm check:actions / test:check-actions; boundaries-job steps
affects: [05-17 palette + J/K/S/X/M/Z shortcuts, 05-19 action cluster, 05-21/05-22 Why, 05-23 keep-still latch, 05-25 privacy, 05-26 Tune studio]

tech-stack:
  added: []
  patterns:
    - "One dispatcher per WorkspaceApp mount: group hooks return Record<GroupActionId, ActionHandler>, merged with `satisfies Record<ActionId, ActionHandler>`"
    - "dispatch keeps one identity: a static delegate map reads the latest handlers through a ref"
    - "Untrusted action names (Glance routine targets) go through dispatchUnknown → isActionId"
    - "Every control that runs a registry action carries data-action=<id> (gate-checked literal)"
    - "Shell-owned commands (dialogs, views, kiosk, auth) reach handlers through WorkspaceUiCommands; board state changes come from useBoard() inside the handlers"

key-files:
  created:
    - apps/web/src/workspace/actions/types.ts
    - apps/web/src/workspace/actions/dispatch.ts
    - apps/web/src/workspace/actions/dispatch.test.ts
    - apps/web/src/workspace/actions/ActionDispatchProvider.tsx
    - apps/web/src/workspace/actions/handlers/{nav,widget,board,stage,palette,why,tune,privacy}.ts
    - apps/web/src/workspace/overview/savedDigest.ts
    - scripts/check-orphaned-actions.mjs
    - scripts/check-orphaned-actions.test.mjs
  modified:
    - packages/ui/src/actions/groups/widget.ts
    - packages/ui/src/actions/groups/board.ts
    - packages/ui/src/actions/registry.test.ts
    - apps/web/src/workspace/ui/Toast.tsx
    - apps/web/src/workspace/WorkspaceApp.tsx
    - apps/web/src/workspace/shell/NavMenu.tsx
    - apps/web/src/workspace/shell/WorkspaceShell.tsx
    - apps/web/src/workspace/overview/OverviewDeck.tsx
    - apps/web/src/workspace/overview/WatchesView.tsx
    - apps/web/src/workspace/overview/TuneBoardDialog.tsx
    - apps/web/src/workspace/overview/SavedView.tsx
    - apps/web/src/workspace/orbit/OrbitCard.tsx
    - apps/web/src/workspace/orbit/OrbitFullscreenView.tsx
    - apps/web/src/workspace/glance/GlanceDrawer.tsx
    - package.json
    - .github/workflows/ci.yml
    - scripts/ci-local.mjs
    - docs/TESTING.md

key-decisions:
  - "The pipeline is a hook (useActionPipeline) owned by WorkspaceInner, shared through <ActionDispatchProvider pipeline>. WorkspaceInner renders the provider and also needs dispatch for its own shortcut switch and shell props, so a provider that builds the pipeline internally could not serve it"
  - "WorkspaceUiCommands holds only shell-owned state (dialogs, views, kiosk, appearance, auth). Digest export and tune-code copy are board-derived, so their handlers read useBoard() rather than going through ui commands. tune:import-code opens Tune, because the dispatcher carries no payload and the import field lives there"
  - "Needs-target handlers are wrapped by onTarget(): the dispatcher resolves targetId (explicit, else the focused Watch, else a no-op returning false)"
  - "Handler errors become a toast naming only the action label; internal error text never reaches the UI (T-05-16-03)"
  - "The gate reads packages/ui/dist/actions/registry.js, not dist/index.js: the barrel also loads FormView (React, @dayflow/forms), which Node does not need. CI builds it with `pnpm typecheck` (tsc -b); `pnpm --filter @dayflow/ui build` alone fails on a clean tree because @dayflow/tokens has not been built yet"
  - "Mutator-call check (c) skips *.test.* files; data-action check (b) checks literal values only. Dynamic values such as data-action={PRESET_ACTIONS[id]} are typed TuneActionId, so tsc covers them"
  - "ADR-0014: modal dialogs set 'dialog' and the Privacy Curtain sets 'privacy' through effects on state. The Glance drawer is a side panel, so it does not freeze"
  - "Tune's Still motion chip now dispatches board:keep-still. Ledger reason text changed from 'Toggled still motion' to 'Keep my layout still' / 'Let my layout move again'"

requirements-completed: [BOARD-07]

duration: ~35min
completed: 2026-12-20
---

# Phase 5 Plan 16: One Action Pipeline and the Orphaned-Action Gate Summary

**Every discrete action in the workspace now runs through one typed dispatcher keyed by the `@dayflow/ui` registry, whatever triggers it: NavMenu items, Inspector Pin/Mute, Watches pin, Orbit Previous/Next, Tune presets, curtain and still motion, unmute, copy code, Saved digest export, Glance steps, the T/P/G// shortcuts and the header chips. tsc fails if a registry id has no handler. `pnpm check:actions` fails CI on an unregistered `data-action`, a group without a handler file, an id no handler names, or a component that calls a board mutator directly. The gate runs in the required `boundaries` job.**

## Performance

- **Duration:** about 35 min
- **Tasks:** 3 (3 commits)
- **Files:** 33 changed vs e57f489 (1129 insertions, 219 deletions), 0 deleted

## Accomplishments

### Registry (`packages/ui`)
- `widget:snooze` "Snooze focused watch for 4 hours" (S), `widget:unsnooze` "Wake focused watch", `widget:shelve` "Shelve focused watch" (X), `widget:unshelve` "Return watch from the shelf", `widget:private` "Mark focused watch private" and `widget:unprivate` "Unmark private". All of them need a target.
- `board:undo-last` "Undo last action" (Z). `board:focus-next/prev` now show J/K.
- 37 actions in total. A new registry test covers the targets and keys.

### Dispatcher (`apps/web/src/workspace/actions/`)
- `createDispatcher(handlers, { focusedId, onError })` is pure. It:
  - guards with `isActionId`;
  - resolves the target: explicit, else the focused Watch, else a no-op;
  - catches handler errors and returns `false` for them.
- `dispatchUnknown` runs untrusted strings through the same guard.
- `missingHandlers` is the runtime mirror of the compile-time check.
- There are eight handler files, one per registry group. stage, palette and why are empty `Record<never, …>` maps today. When 05-17/19/22 add an id to their group, tsc forces a handler for it.
- `useActionPipeline(ui)` merges the eight maps with `satisfies Record<ActionId, ActionHandler>` and returns a `dispatch` / `dispatchUnknown` that keep one identity.
- `ActionDispatchProvider` shares the pipeline; components call `useDispatch()`.
- `undoLatest()` in `Toast.tsx` runs the newest toast that has an Undo action. When there is none, `board:undo-last` shows "Nothing to undo".

### Rewired call sites
| Surface | Now dispatches |
|---|---|
| NavMenu (11 items, each with `data-action`) | catalog:open, view:saved, search:open, glance:toggle, privacy:curtain, kiosk:toggle, tune:open, account:open, appearance:toggle, auth:sign-out, auth:sign-in |
| WorkspaceApp shortcuts | T → tune:open, P → privacy:curtain, G → glance:toggle, / → search:open |
| Header chips | Essential restore → tune:preset-orient, muted → tune:open, refresh → feeds:refresh, city → location:open, outside → scenarios:open |
| Overview/Orbit/Hub props | tune:open, brief:open, location:open, glance:toggle, view:overview, scenarios:open, auth:sign-in |
| OverviewDeck Inspector, OrbitFullscreenView rail | widget:pin, topic:mute24h (targetId = focused Watch) |
| WatchesView | widget:pin per row |
| OrbitCard, OrbitFullscreenView transport | board:focus-prev / board:focus-next |
| TuneBoardDialog | tune:preset-*, privacy:curtain, board:keep-still, topic:unmute (targetId), tune:export-code |
| SavedView | digest:export |
| GlanceDrawer | routines: `dispatchUnknown(\`tune:preset-${target}\`)` and privacy:curtain; `/focus` → tune:preset-focus; `/privacy` → privacy:curtain (source 'glance') |

- No direct `togglePinWatch(`, `muteTopic24h(`, `unmuteTopic(`, `togglePrivacy(` or `applyPreset(` call remains outside `workspace/state/` and `workspace/actions/`.
- Hub signals keep 05-14's behaviour: dispatch reaches the same `boardActions` module, so pin/snooze/shelve/private on `hub-*` still show the refusal toast.

### Gate (`scripts/check-orphaned-actions.mjs`)
- On the repo: "clean: 37 actions handled across 8 groups, 25 data-action attribute(s) registered, 108 file(s) scanned, no direct mutator calls."
- A planted `data-action="widget:explode"` plus `applyPreset(` fails with file:line for both. The planted file was removed.
- `node --test` self-test has 9 fixture cases. Each uses its own registry module, so it does not need a build.
- CI `boundaries` job: `pnpm typecheck` (builds `packages/ui/dist`), then `pnpm check:actions`, then `pnpm test:check-actions`. `ci-local.mjs` mirrors these steps and workflow hygiene stays clean. `ci-ok` already `needs: boundaries` (T-05-16-02).

## Task Commits

1. **Task 1:** `a7577d8`, feat(05-16): typed action dispatcher with one handler file per registry group
2. **Task 2:** `73ff80e`, feat(05-16): route every discrete workspace action through the dispatcher
3. **Task 3:** `820ff5e`, feat(05-16): orphaned-action CI gate (BOARD-07)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] The pipeline is a hook plus a provider, not a provider that takes `ui`**
- **Issue:** `WorkspaceInner` owns the dialog state and renders the provider, but it also has to dispatch from its own shortcut switch and shell props. A component cannot read a context it renders itself.
- **Fix:** `useActionPipeline(ui)` is called in `WorkspaceInner`, and `<ActionDispatchProvider pipeline={actions}>` wraps its whole return, including the dialogs and Glance outside the shell. `satisfies Record<ActionId, ActionHandler>` stays in `ActionDispatchProvider.tsx`.
- **Commit:** `73ff80e`

**2. [Rule 3 - Blocking] Files outside `files_modified`**
- `OrbitFullscreenView.tsx` had direct `togglePinWatch` / `muteTopic24h` calls the gate would fail on, so it now dispatches.
- `SavedView.tsx` owned the digest-export logic. That logic moved to the new `overview/savedDigest.ts` so `digest:export` works from any surface, and the button dispatches.
- `WorkspaceShell.tsx` dropped the nine callback props it only forwarded to NavMenu. It keeps `onTune` for the ticker's Customize link.
- `scripts/ci-local.mjs` mirrors the new boundaries steps.
- **Commits:** `73ff80e`, `820ff5e`

**3. [Handoff - Bug] Duplicated Slack/GitHub OAuth callback block removed**
- Since a517ea9, `WorkspaceApp.tsx` handled each Slack and GitHub callback twice: two `navigate('hub')` calls and two stacked toasts. One copy of each remains.
- **Commit:** `73ff80e`

**4. [Rule 2] ADR-0014 freeze reasons wired for dialogs and the curtain**
- `motionFreeze.set('dialog', modalOpen)` and `motionFreeze.set('privacy', state.tuning.privacy)` run as effects in `WorkspaceApp` and are cleared on unmount.
- Glance is excluded; see the decisions above.
- The orbit spec's Keep-still test still passes, because it closes Tune before it samples motion.

**5. Interpretation: `WorkspaceUiCommands` is narrower than the plan's sketch**
- `exportDigest` and `exportTuneCode` are handler logic that reads `useBoard()`, not shell commands. `importTuneCode` opens Tune.
- **Commit:** `a7577d8`

**6. Interpretation: the gate imports `dist/actions/registry.js`, and CI builds it with `pnpm typecheck`**
- See the decisions above. `pnpm --filter @dayflow/ui build` fails on a clean tree.

**7. Interpretation: TDD**
- Task 1 was written implementation-first: the dispatcher tests and the implementation landed in one commit, with no RED commit. Task 3's script and its self-test also landed together. The gate's failure paths are covered by its fixture cases and by the planted-violation run above.

**8. Behaviour change (small): Tune's Still motion chip writes a different ledger reason**
- The reason is now "Keep my layout still" / "Let my layout move again" (via `board:keep-still`) instead of "Toggled still motion". No test asserted the old text.

---

**Total deviations:** 4 auto-fixed (3 blocking or handoff, 1 critical) and 4 interpretations. No visual or label changes.

## Issues Encountered / Notes for Later Plans

- **For 05-17 (palette + triage keys):**
  - The registry entries already carry keys S, X, Z, J and K, but `shortcuts.ts` does not handle them yet (the plan assigns that file to 05-17). Map 'focus-next' / 'focus-prev' / 'snooze' / 'shelve' / 'mute' / 'undo' to `dispatch(id, { source: 'shortcut' })` inside `handleShortcutAction` in `WorkspaceApp`.
  - Add `openPalette` to `WorkspaceUiCommands` and the `uiCommands` memo.
  - When the palette opens, call `motionFreeze.set('palette', open)`. Not wired yet.
  - Execute palette rows with `dispatch(id, { source: 'palette' })`. A needs-target row with nothing focused returns `false`, and the palette should say so.
  - Adding a `palette:*` id makes tsc demand a handler in `handlers/palette.ts`.
- **For 05-19 (action cluster):**
  - Dispatch `widget:snooze` / `widget:shelve` / `widget:private` / `widget:unshelve` / `widget:unsnooze` / `widget:unprivate` with `targetId` and `data-action`.
  - Use `dispatch('widget:pin' …)`, never the store mutators. The gate fails on direct calls.
- **For 05-21/05-22 (Why):** set the `why-popover` / `why-overlay` freeze reasons. Not wired yet.
- **For 05-23:** `board:keep-still` toggles `tuning.stillMotion` with preset `custom`. Replace that handler body with the layout latch.
- **For 05-25 (privacy):** `privacy:curtain` already sets the `privacy` freeze through the effect on `state.tuning.privacy`.
- **Still outside the registry (not discrete overrides under this plan):**
  - Pause/Resume Watch (`togglePauseWatch`), add/remove Watch, quiet hours, alert limit, bookmarks, locale/units;
  - the Tune import form and ledger "Restore", which need a payload the dispatcher does not carry;
  - the scenario switcher.
  - None of these is in the gate's forbidden list. A later plan that registers them should add them to `FORBIDDEN_CALL` in the gate.
- **`spread` freeze (05-15 handoff):** this plan built no spread, so 05-19/05-20 owns it.
- **Bundle:** main chunk 287.64 kB / 91.81 kB gzip, against 287.60 / 91.81 for 05-14. `chunk-WorkspaceApp` is 134.33 kB / 39.85 kB gzip. No FormView code reached either chunk.

## Known Stubs

- `handlers/stage.ts`, `palette.ts` and `why.ts` return `{}` by design: their registry groups are empty until 05-19, 05-17 and 05-22, and tsc forces handlers as soon as ids land.

## Threat Model Coverage

- **T-05-16-01 (mitigate):** `dispatch` and `dispatchUnknown` both guard with `isActionId`. Glance routine presets go through `dispatchUnknown`. Unit tests cover `not:real`, `__proto__` and a cast unknown id.
- **T-05-16-02 (mitigate):** the gate runs in the required `boundaries` job, and `ci-ok` depends on it.
- **T-05-16-03 (mitigate):** handler errors are caught and surfaced as a toast naming the action only (unit test asserts the internal message is absent). The 05-14 actions keep writing the ledger.

## Self-Check: PASSED

- **Files:** all created files exist: `actions/{types,dispatch,dispatch.test,ActionDispatchProvider}.ts(x)`, `actions/handlers/{nav,widget,board,stage,palette,why,tune,privacy}.ts`, `overview/savedDigest.ts`, `scripts/check-orphaned-actions{,.test}.mjs`.
- **Commits:** a7577d8, 73ff80e and 820ff5e are on the branch. `git log e57f489..HEAD --diff-filter=D --name-only`: no deletions.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 137 files, 1388 passed, 1 skipped (baseline 1378 + 9 dispatcher + 1 registry) |
| `pnpm check:actions` | clean (37 actions, 8 groups, 25 data-actions, 108 files) |
| `pnpm test:check-actions` | 9/9 |
| `pnpm test:core:coverage` | 36 files, 457 passed (thresholds met) |
| `pnpm boundaries` | no violations (554 modules) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` (clean dist) | exit 0 |
| `pnpm test:perf` | all budgets pass |
| `pnpm test:bundle` | clean, 33 assets |
| `pnpm validate:palette` | 0 blocking |
| workflow hygiene | clean |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines: `public/alpha/orbit.js`, `world-atlas.js`) |

- **Playwright,** with a scratch config on port 4395 (deleted before committing):
  - workspace-regression, workspace-overrides, workspace-orbit and workspace-engine: 28/28.
  - Full a11y project: 80/80, including workspace-cutover.
- **Acceptance greps:**
  - `satisfies Record<ActionId, ActionHandler>` matches in `ActionDispatchProvider.tsx`.
  - The handlers directory lists all eight files.
  - The widget group has 3 or more snooze/shelve/private matches, and `'board:undo-last'` matches.
  - The direct-mutator grep returns nothing.
  - NavMenu has 11 `data-action=` attributes.
  - `dispatch('widget:pin'` matches in `OverviewDeck.tsx`.
  - `"check:actions"` matches in `package.json`, `check:actions` in `ci.yml`, and `Orphaned actions` in `TESTING.md`.
