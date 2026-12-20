---
phase: 05-board-ui-control-surface
plan: 02
subsystem: ui
tags: [react, typescript, monorepo, pnpm, action-registry, fuzzy-search, svg-forms, css]

# Dependency graph
requires:
  - phase: 03-forms
    provides: "@dayflow/forms builders + tableTwin, gallery FormRenderer, 03-10 :not([font-size]) hero cascade fix, 343 gallery baselines"
  - phase: 05.1-react-workspace
    provides: "workspace NavMenu/shell/shortcuts whose existing actions seed the registry"
provides:
  - "@dayflow/ui workspace package (dist exports + ./forms.css export), referenced by root and web tsconfigs"
  - "Typed action registry split into eight group files; ALL_ACTIONS, ActionId, ACTION_GROUP_FILES, isActionId, actionById"
  - "Zero-dependency fuzzy matcher: fuzzyScore, rankActions"
  - "Shared FormView, TableTwinView, FORM_BUILDERS/TWIN_PROJECTORS/hasBuilder and forms.css (hero cascade fix) in @dayflow/ui"
affects: [05-16, 05-17, 05-18, 05-19, 05-21, 05-22, 05-24, 05-25, 05-26, workspace form rendering, orphaned-action gate]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Registry-per-group-file: each later plan appends only to the group file it owns (no shared registry edits across parallel plans)"
    - "Shared CSS exported from a workspace package via an exports subpath (@dayflow/ui/forms.css) and imported by each consumer"
    - "isActionId narrows untrusted strings through a Map lookup (rejects prototype keys)"

key-files:
  created:
    - packages/ui/package.json
    - packages/ui/tsconfig.json
    - packages/ui/tsconfig.test.json
    - packages/ui/vitest.config.ts
    - packages/ui/src/index.ts
    - packages/ui/src/actions/types.ts
    - packages/ui/src/actions/groups/{nav,widget,board,stage,palette,why,tune,privacy}.ts
    - packages/ui/src/actions/registry.ts
    - packages/ui/src/actions/registry.test.ts
    - packages/ui/src/actions/fuzzy.ts
    - packages/ui/src/actions/fuzzy.test.ts
    - packages/ui/src/forms/forms.css
  modified:
    - packages/ui/README.md
    - packages/ui/src/forms/FormView.tsx (moved from apps/web/src/gallery/FormRenderer.tsx)
    - packages/ui/src/forms/FormView.test.ts (moved from apps/web/src/gallery/FormRenderer.test.ts)
    - packages/ui/src/forms/TableTwinView.tsx (moved from apps/web/src/gallery)
    - packages/ui/src/forms/formRegistry.ts (moved from apps/web/src/gallery/builders.ts)
    - apps/web/src/gallery/FormCard.tsx
    - apps/web/src/gallery/LivePreview.tsx
    - apps/web/src/gallery/Gallery.tsx
    - apps/web/src/gallery/gallery.css
    - apps/web/package.json
    - apps/web/tsconfig.json
    - tsconfig.json
    - pnpm-lock.yaml

key-decisions:
  - "Registry split into eight group files; stage/palette/why start as empty `as const` arrays owned by 05-19/05-17/05-22"
  - "P = Privacy Curtain (TUNE-04) and G = Glance recorded in registry.ts as deliberate deviations from PRD §9.7; Pin has no single key"
  - "fuzzyScore tries every position of the first query character and keeps the best greedy alignment, so a later word-start match beats an earlier mid-word one"
  - "packages/ui tsconfig uses project references to core/forms/tokens so tsc -b orders builds"
  - "react is a peerDependency of @dayflow/ui (resolved from the existing root/web react 19.3.1); no new lockfile package"

patterns-established:
  - "Action ids are group:verb matching /^[a-z]+:[a-z0-9-]+$/, labels ≤ 48 chars, group equals owning file (enforced by registry.test.ts)"
  - "Any surface rendering FormView imports '@dayflow/ui/forms.css' (research Pitfall 9)"

requirements-completed: [BOARD-07, TUNE-04]

# Metrics
duration: 11min
completed: 2026-12-20
---

# Phase 5 Plan 02: @dayflow/ui revival Summary

**`@dayflow/ui` revived as a workspace package that holds an eight-file typed action registry, a zero-dependency subsequence matcher, and the shared FormView/TableTwinView/builder registry with the hero `:not([font-size])` CSS fix. The gallery now renders through it with unchanged markup, and all 343 gallery baselines still pass.**

## Performance

- **Duration:** about 11 min
- **Started:** 2026-12-20T22:07:55Z
- **Completed:** 2026-12-20T22:19Z
- **Tasks:** 3 (4 commits, TDD RED + GREEN on Task 2)
- **Files modified:** 32 (812 insertions, 116 deletions vs base 787df6e)

## Accomplishments
- `@dayflow/ui` builds under `tsc -b`, is referenced by the root and web tsconfigs, and is linked in `pnpm-lock.yaml`. The lockfile diff adds only the `packages/ui` importer and the web link; no external package was added.
- The typed action registry (D-18) has 30 initial actions across nav/widget/board/tune/privacy, plus empty stage/palette/why groups for their owning plans. `isActionId` rejects unknown ids and prototype keys (T-05-02-02).
- `fuzzyScore`/`rankActions` give first-char, word-start and consecutive bonuses and a gap penalty. They also match keywords, keep ties in registry order, and cap results at a limit.
- The form renderer, twin and builder registry were moved with `git mv`, so history follows. The CSS was cut verbatim and checked with `diff` (T-05-02-03). The gallery imports `@dayflow/ui/forms.css` before `gallery.css`.

## Task Commits

1. **Task 1: Scaffold @dayflow/ui and wire shared config**: `cc0a9bd` (chore)
2. **Task 2: Grouped typed action registry and fuzzy matcher**: `e235b44` (test, RED), `84f0b60` (feat, GREEN)
3. **Task 3: Move form renderer, twin and builder registry into @dayflow/ui**: `a058517` (refactor)

## Files Created/Modified
- `packages/ui/package.json`: `@dayflow/ui` with `.` (dist) and `./forms.css` exports; depends on core/forms/tokens; react is a peer dependency
- `packages/ui/tsconfig.json` / `tsconfig.test.json` / `vitest.config.ts`: package build config, test config and the `ui` vitest project
- `packages/ui/src/actions/types.ts`: `ActionGroup`, `ActionDescriptor<Id>`
- `packages/ui/src/actions/groups/*.ts`: the eight group files, each exporting `<GROUP>_ACTIONS` and `<Group>ActionId`
- `packages/ui/src/actions/registry.ts`: `ALL_ACTIONS`, `ActionId`, `ACTION_GROUP_FILES`, `isActionId`, `actionById`, plus a header documenting the PRD §9.7 deviations
- `packages/ui/src/actions/fuzzy.ts`: `fuzzyScore`, `rankActions`
- `packages/ui/src/forms/FormView.tsx`, `TableTwinView.tsx`, `formRegistry.ts`, `FormView.test.ts`: moved from the gallery
- `packages/ui/src/forms/forms.css`: the `.df-form-*` typography and `.gallery-twin*` rules, moved verbatim
- `apps/web/src/gallery/{FormCard,LivePreview,Gallery}.tsx`, `gallery.css`: now consume `@dayflow/ui`; the form CSS block was removed from `gallery.css`
- `tsconfig.json`, `apps/web/tsconfig.json`, `apps/web/package.json`, `pnpm-lock.yaml`: shared config wiring (this plan is the single writer of these)

## Decisions Made
- Keywords were added where the label lacks an obvious search term, e.g. tune presets get `tune` and the privacy curtain gets `hide`/`redact`/`private`. This makes "tune" rank tune actions first, as the behaviour spec requires.
- `validate-palette.mjs` validates token themes, not CSS by path, so it needed no change for `packages/ui/src/**/*.css`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking/lint] `packages/ui/vitest.config.ts` has no `biome-ignore` comment**
- **Found during:** Task 1
- **Issue:** The plan said to copy forms' `// biome-ignore lint/style/noDefaultExport` comment. Biome 2.6.11 reports that suppression as `suppressions/unused`, which is a lint error, in every existing vitest config.
- **Fix:** The comment was replaced by a plain explanatory comment, so the new package passes lint cleanly.
- **Files modified:** packages/ui/vitest.config.ts
- **Committed in:** cc0a9bd

**2. [Rule 3 - Tooling] Visual gate container command adjusted**
- **Found during:** Task 3
- **Issue:** `corepack` is not present in `mcr.microsoft.com/playwright:v1.66.0-noble` (`corepack: command not found`). Running against `$PWD` with `--network host` would also have left root-owned `node_modules` in the worktree. It could also have reused a parallel agent's preview server on 127.0.0.1:4173 (`reuseExistingServer` is true without CI).
- **Fix:** The gate ran on an rsync copy of the worktree in the scratchpad, using the container's default network namespace (port 4173 isolated), `-e CI=1`, and `npm i -g pnpm@10.28.2`. The copy was removed afterwards.
- **Verification:** See Self-Check.

---

**Total deviations:** 2 auto-fixed (both tooling and blocking). No scope creep, and no files were touched outside `files_modified`.

## Issues Encountered
- **Pre-existing, out of scope (not fixed):** in the pinned container, `apps/web/e2e/visual.spec.ts` "token sheet renders" fails for all 12 theme × motion combinations. The expected height is 2185 px and the received height is 2167 px. The **identical 12 failures occur on the untouched base commit 787df6e** (run in the same container). This plan did not cause them, and they do not involve the gallery. The orchestrator should route this to whichever plan owns the token sheet / sentinel surface. It was not logged to `deferred-items.md` because parallel worktree agents share that file.
- Stale comment: `apps/web/src/gallery/fixtures.ts:117` still says "see builders.ts". That file is outside this plan's `files_modified`, so it was left unchanged. Harmless; a later plan touching fixtures can update it.

## Known Stubs
- `packages/ui/src/actions/groups/stage.ts`, `palette.ts`, `why.ts` are intentionally empty `[] as const` arrays. Plans 05-19, 05-17 and 05-22 fill them, and each file's doc comment names its owner. They do not block this plan's goal.

## User Setup Required
None. No external service configuration is required.

## Next Phase Readiness
- Later Phase 5 plans can append to their own group file and import `FormView`/`TableTwinView`/`FORM_BUILDERS` and `@dayflow/ui/forms.css` from the workspace.
- The workspace has not imported `forms.css` yet. Whichever plan first renders `FormView` in the workspace must import it and extend `gallery-render-size.a11y.spec.ts` to a workspace hero (research Pitfall 9).

## Self-Check: PASSED

- Files: `packages/ui/{package.json,tsconfig.json,tsconfig.test.json,vitest.config.ts,src/index.ts}`, `src/actions/{types,registry,fuzzy}.ts`, 8 group files, and `src/forms/{FormView.tsx,TableTwinView.tsx,formRegistry.ts,forms.css}` all exist. `apps/web/src/gallery/FormRenderer.tsx` no longer exists.
- Commits on branch: cc0a9bd, e235b44, 84f0b60, a058517.
- `pnpm typecheck` (tsc -b): exit 0
- `pnpm boundaries`: "no dependency violations found (451 modules, 1262 dependencies cruised)", exit 0
- `pnpm exec biome check packages/ui apps/web/src/gallery tsconfig.json apps/web/package.json apps/web/tsconfig.json`: clean. Repo-wide `pnpm lint` fails only on pre-existing errors in files outside this plan, such as alpha-news.ts, playwright.config.ts and the existing vitest configs' unused suppressions.
- `pnpm exec vitest run --project ui --project web`: 27 files, 140 tests passed. `ui` alone: 3 files (registry 9, fuzzy 11, FormView 4).
- `pnpm test` (all vitest projects): 102 files passed; 836 tests passed, 1 skipped
- `pnpm build` (turbo, incl. `@dayflow/web` vite build): 8/8 tasks successful
- `pnpm test:bundle`: clean. `pnpm test:perf`: all budgets passed. `pnpm security:deps`: OK. `pnpm validate:palette`: 0 blocking failures.
- `CI=1 pnpm exec playwright test apps/web/e2e/gallery-render-size.a11y.spec.ts apps/web/e2e/gallery-a11y.spec.ts --project=a11y`: 18 passed. These include hero 64 px, hero 48 px and non-hero scoping.
- Pinned visual gate (`pnpm test:forms`, playwright v1.66.0-noble container): 349 passed, 12 failed. All 343 gallery baselines pass. The 12 failures are the pre-existing token-sheet height mismatch, reproduced identically on base 787df6e. No baseline was re-blessed, and `git status apps/web/e2e/__screenshots__` is clean.
- Acceptance greps: `":not([font-size])"` appears 6 times in forms.css. `df-form-text` appears 0 times in gallery.css. Gallery imports `@dayflow/ui/forms.css`. There are no `./FormRenderer` or `./builders` imports. `from 'react'` does not appear in `packages/ui/src/actions`.

---
*Phase: 05-board-ui-control-surface*
*Completed: 2026-12-20*
