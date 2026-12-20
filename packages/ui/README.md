# @dayflow/ui

Shared, app-independent UI pieces for web and desktop, built on `core`, `forms` and `tokens`.
Revived narrowly in Phase 5 (D-13 / D-18, research "Shared Components"): only pure logic and the
shared form renderer live here. Workspace-specific React surfaces (command palette dialog, grid,
spread, popovers, Tune drawer/studio) stay in `apps/web/src/workspace/` and reuse the 5.1 primitives.

## Boundary rule

> `ui` **may import** `core`, `forms`, `tokens`. (CONTRIBUTING.md §3)

No app imports another app, and no package imports an app. Enforced by `dependency-cruiser`
(plan 02).

## Contents

- **`src/actions/`: typed action registry (D-18, BOARD-07).** Single source of truth for every user
  action. It is split into eight group files (`groups/nav.ts`, `widget.ts`, `board.ts`, `stage.ts`,
  `palette.ts`, `why.ts`, `tune.ts`, `privacy.ts`) so later plans each append only to the group
  they own. `registry.ts` composes them into `ALL_ACTIONS` and the `ActionId` union and provides
  `isActionId` / `actionById`. The ⌘K palette and the orphaned-action CI gate both read it.
  Framework-free: no React import.
- **`src/actions/fuzzy.ts`: in-house subsequence matcher.** `fuzzyScore` and `rankActions` rank
  palette results with zero runtime dependencies.
- **Why copy** (`src/why/`, later Phase 5 wave): pure placement-explanation copy.
- **Privacy redaction** (later Phase 5 wave): structural redaction of form inputs for the
  Privacy Curtain (TUNE-04).
- **`src/forms/`: shared form renderer.** `FormView` (FormTree to SVG), `TableTwinView` (the
  lossless table twin), the `FORM_BUILDERS` / `TWIN_PROJECTORS` registry, and `forms.css` (the
  `.df-form-*` typography including the `:not([font-size])` hero cascade fix, plus twin table
  styles). Import the stylesheet with `import '@dayflow/ui/forms.css';` anywhere a form renders.
