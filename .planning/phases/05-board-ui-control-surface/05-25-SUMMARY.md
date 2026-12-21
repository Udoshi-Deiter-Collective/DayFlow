---
phase: 05-board-ui-control-surface
plan: 25
subsystem: ui
tags: [privacy-curtain, redaction, aria, forms, twins, toasts, orbit, in-orbit, popover, tdd, e2e]

requires:
  - phase: 05-board-ui-control-surface
    provides: "05-07 MASK/redactAnyFormInput/redactTwinModel; 05-14 WorkspaceWatch.private; 05-19..05-23 tiles, shelf, spread, Why, narration; 05-18 privacy mirror"
provides:
  - "FormView `masked` (every <text> glyph MASK + aria-hidden, svg named 'Hidden by Privacy Curtain', geometry unchanged) and TableTwinView `masked`"
  - "CURTAIN_LABEL exported from @dayflow/ui"
  - "privacy/curtain.ts: isCurtained, FINANCIAL_WATCH_IDS, HIDDEN_WATCH, curtainedName, curtainedNamesFor, curtained-name store (set/get/subscribe), maskCurtainedNames"
  - "privacy/MaskedText.tsx: structural MASK span with role=img name"
  - "In-orbit list (OverviewDeck) rendered from splitOrbitEntries: board, then 'Calm shelf · N', aria-current on the focused row, data-shelf-reason on shelved rows"
  - "Popover catches Escape on the window (capture) while open"
affects: [05-26, Phase 6 A11Y, Glance/Watches/Saved/Brief privacy follow-up]

tech-stack:
  added: []
  patterns:
    - "Masked forms are built from the ORIGINAL input (some layouts depend on label length) and FormView masks the glyphs; twins are projected from the REDACTED input (the caption is the label)"
    - "Accessible names under the curtain: 'Hidden by Privacy Curtain' for masked content, 'Hidden watch' where a control or dialog is named after a Watch"
    - "Toasts mask curtained names at render from a tiny external store the workspace keeps current, so toasts already on screen mask when P is pressed"
    - "data-masked on every masked surface (tile, spread body, shelf row, Why row/popover body, Orbit node, In-orbit row, svg, table)"

key-files:
  created:
    - apps/web/src/workspace/privacy/curtain.ts
    - apps/web/src/workspace/privacy/curtain.test.ts
    - apps/web/src/workspace/privacy/MaskedText.tsx
    - apps/web/e2e/workspace-privacy.a11y.spec.ts
  modified:
    - packages/ui/src/forms/FormView.tsx
    - packages/ui/src/forms/FormView.test.ts
    - packages/ui/src/forms/TableTwinView.tsx
    - packages/ui/src/index.ts
    - apps/web/src/workspace/board/BoardTile.tsx
    - apps/web/src/workspace/board/WidgetSpread.tsx
    - apps/web/src/workspace/board/CalmShelf.tsx
    - apps/web/src/workspace/board/ReflowNarration.tsx
    - apps/web/src/workspace/why/WhyOverlay.tsx
    - apps/web/src/workspace/why/WhyPopover.tsx
    - apps/web/src/workspace/orbit/OrbitStageIsland.tsx
    - apps/web/src/workspace/orbit/OrbitCard.tsx
    - apps/web/src/workspace/orbit/OrbitFullscreenView.tsx
    - apps/web/src/workspace/overview/OverviewDeck.tsx
    - apps/web/src/workspace/ui/Toast.tsx
    - apps/web/src/workspace/ui/Popover.tsx
    - apps/web/src/workspace/shell/Ticker.tsx
    - apps/web/src/workspace/WorkspaceApp.tsx
    - apps/web/src/workspace/workspace.css
    - apps/web/e2e/workspace-palette.a11y.spec.ts
    - apps/web/e2e/workspace-engine.a11y.spec.ts
    - apps/web/e2e/workspace-overrides.a11y.spec.ts

key-decisions:
  - "Masked SVG trees are built from the original input, not the redacted one: the horizon strip draws a leader line only for labels of some lengths, so building from MASK labels moved geometry. FormView `masked` already blanks every glyph and the accessible name, so the original strings never reach the DOM"
  - "Twins are projected from the redacted input: the twin caption is the input label, and 05-07's contract keeps captions as structure"
  - "Empty twin cells stay empty under the curtain (redactText keeps ''); every non-empty cell is MASK"
  - "MaskedText uses role='img' + aria-label: axe flags aria-label on a generic span (aria-prohibited-attr), and role=img makes the dots presentational"
  - "Controls and dialogs named after a Watch say 'Hidden watch' (spread title, Why popover, cluster buttons, shelf restore buttons, Orbit node, Why row, toast Undo button) so screen readers do not read bullet characters"
  - "Market pulse masks values and deltas; instrument names (ETH / USD, US 2Y) are public instrument labels, not user data, and stay readable. The sparklines keep their geometry (same rule as forms)"
  - "The lead-story image of a curtained Watch is hidden in the inspectors (it can show the story)"
  - "Hub signals (Phase 5.2) are not Watches; their Why hints were already masked by boardCandidates and they are otherwise out of this plan's scope"

requirements-completed: [TUNE-04]

duration: ~75min
completed: 2026-12-21
---

# Phase 5 Plan 25: Privacy Curtain structural redaction Summary

**Pressing P now hides financial Watches (fintech, Ethereum, Prediction markets, Solana, and any custom Fintech or Markets Watch) and every Watch marked private on every Phase 5 surface. Their names, figures and stories are replaced by `••••` in the DOM and the accessibility tree. Nothing is blurred. Cards keep their shape, so the board does not reflow when the curtain toggles.**

## Performance

- **Duration:** about 75 min
- **Completed:** 2026-12-21
- **Tasks:** 3 (4 commits: TDD RED + GREEN, surfaces, e2e)
- **Files:** 4 created, 22 modified

## Accomplishments

- **Forms and twins (`@dayflow/ui`):**
  - `FormView masked` replaces every `<text>` glyph with `MASK` and sets `aria-hidden` on it.
  - The svg is named "Hidden by Privacy Curtain" and carries `data-masked`.
  - Path, rect, line, circle and arc attributes are byte-identical to the unmasked render, across all ten forms (`FORM_IDS` loop).
  - `TableTwinView masked` renders `redactTwinModel(model)` and labels the table.
- **Policy (`privacy/curtain.ts`):**
  - `isCurtained(watch, curtainOn)` covers the default financial ids, the Fintech and Markets kinds, and `private: true`.
  - A small curtained-name store and `maskCurtainedNames` mask toast text. Longer names are replaced first.
- **Surfaces:**
  - **Grid tiles:** name, forms and twins are masked; controls say "Hidden watch".
  - **Spread:** the title reads "Hidden watch"; forms, twins, story headlines and History details are masked.
  - **Calm shelf:** rows and restore buttons are masked.
  - **Why overlay rows and Why popover:** the row is masked and named after "Hidden watch"; the popover label is masked.
  - **Reflow narration and "Board updated" chip:** masked both when the sentence is written and again at render.
  - **Orbit:** node labels and accessible names are masked, as are the focus label in the Orbit card transport and the fullscreen rail and inspector.
  - **Overview:** the In-orbit list, inspector and priority feed headlines and deks are masked.
  - **Market pulse:** uses `MaskedText`.
  - **Ticker:** the ETH item and curtained headline items are masked, each with an ARIA label.
  - **Toasts:** text and the Undo button's name are masked.
- **Blur removed:** the `.df-ws-masked { filter: blur(6px) }` rule and both Ticker usages are gone. `.df-ws-mask` only sets letter-spacing.
- **Motion:** `motionFreeze.set('privacy', …)` and `whyOverlayStore.setPrivacy` (which dispatches `privacy-on`) were already wired in `WorkspaceApp` by 05-22/05-24 and are unchanged.
- **Handoffs closed:**
  - **OverviewDeck In-orbit list:** now renders `splitOrbitEntries(entries, shelvedEntries)`, the board followed by "Calm shelf · N", scoped by scenario. The focused row has `aria-current`, and shelved rows keep their Sample label and carry `data-shelf-reason`.
  - **J/K spec:** the palette spec asserts `aria-current` instead of `.current`.
  - **`OrbitStageIsland`:** the deprecated `onOpenFocused` prop is removed.
  - **Escape race:** `ui/Popover.tsx` catches Escape on the window in the capture phase, so the ⋯ menu inside the spread can no longer close the spread.

## Task Commits

1. **Task 1: Masked FormView/TableTwinView, curtain policy, MaskedText:** `15d36e0` (test, RED), `4120586` (feat, GREEN)
2. **Task 2: Apply the curtain across every surface; remove blur:** `675c664` (feat)
3. **Task 3: Privacy e2e:** `e5497fe` (test)

## Files Created/Modified

See `key-files` in the frontmatter. Files outside the plan's `files_modified`:

| File | Owner this wave | Why |
| --- | --- | --- |
| `packages/ui/src/index.ts` | (barrel) | export `CURTAIN_LABEL` |
| `apps/web/src/workspace/ui/Popover.tsx` | 05-25 (assigned) | Escape race handoff |
| `apps/web/src/workspace/orbit/OrbitCard.tsx`, `OrbitFullscreenView.tsx` | 05-25 (orbit/*) | focus label, fullscreen rail and inspector leaked names and stories |
| `apps/web/src/workspace/shell/Ticker.tsx` | unowned | the only other `df-ws-masked` usage (the acceptance criterion requires none) |
| `apps/web/src/workspace/WorkspaceApp.tsx` | unowned | ticker items carry curtained names and headlines; keeps the toast name store current |
| `apps/web/e2e/workspace-palette.a11y.spec.ts` | spec | J/K uses `aria-current`; `rows` excludes the calm shelf the list now shows |
| `apps/web/e2e/workspace-engine.a11y.spec.ts`, `workspace-overrides.a11y.spec.ts` | spec | the In-orbit list now keeps muted Watches on its calm shelf: count non-muted rows, and assert the muted row is labelled Muted |

None of these files belong to 05-26 (tune/*, shell/shortcuts.ts, actions/handlers/tune.ts, ui actions/groups/tune.ts, core, scripts).

## Decisions Made

See `key-decisions` in the frontmatter.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Building masked trees from the redacted input moved geometry**
- **Found during:** Task 1 (the ten-form geometry test)
- **Issue:** `horizon-strip` draws a leader line that depends on label length, so a tree built from `MASK` labels lost one `<line>`.
- **Fix:** `formParts(input, tier, masked)` builds the tree from the original input and the twin from `redactAnyFormInput(input)`. FormView `masked` guarantees that no original glyph or label is emitted.
- **Files:** `BoardTile.tsx`, `FormView.test.ts`
- **Commit:** `4120586`, `675c664`

**2. [Rule 2 - Critical] Leaks the plan's file list did not name**
- **Found during:** Task 2
- **Issue:** the Orbit card's focus label, the fullscreen Orbit rail and inspector, the Overview inspector and priority feed, the lead-story image, and the ticker's headline items all rendered curtained names or stories.
- **Fix:** masked with `MaskedText` and `isCurtained`, or hidden in the case of the image.
- **Files:** `OrbitCard.tsx`, `OrbitFullscreenView.tsx`, `OverviewDeck.tsx`, `WorkspaceApp.tsx`
- **Commit:** `675c664`

**3. [Rule 3 - Blocking] Specs encoded the old In-orbit list**
- **Found during:** Task 2 (full a11y run)
- **Issue:** with the calm shelf in the list (the 05-15/05-20 handoff), four tests failed:
  - three counted muted Watches as gone;
  - one expected the Sample badge on Live music, which the live engine puts on its calm shelf.
- **Fix:** the Sample badge now shows on shelved rows too (R3 honesty). The specs count non-muted rows through `data-shelf-reason`, and the engine spec additionally asserts that the muted Watch is still listed and labelled Muted.
- **Commit:** `675c664`

**4. [Note] The `filter: blur` acceptance grep matches the glass rules**
- `grep -rn "filter: blur" apps/web/src/workspace/workspace.css` matches the `backdrop-filter: blur(...)` glass rules at lines 39, 41 and 283, because they contain the substring.
- The plan says these are unaffected. The only `filter: blur` rule, `.df-ws-masked`, is removed, and `grep -rn "df-ws-masked" apps/web/src` returns nothing.

## Issues Encountered

- The 05-24 summary recorded the workspace chunk at 84.9%. Main at `21b95b1` was already at 54 520 B (88.7%); this plan adds 657 B, reaching 55 177 B (89.8% of 60 KB). That was checked by building the base commit in a scratch worktree, which was then removed.
- The deferred `ambient yaw` flake: this plan changed only the Orbit node label, not motion or ring geometry, so it was left alone.

## Known Stubs

None. `MASK`/`Masked` text under the curtain is intentional output, not a placeholder.

## Threat Flags

None. No new network, auth, file or schema surface.
- **T-05-25-01:** blur removed; the DOM, innerText and a11y-tree scan passes on both faces.
- **T-05-25-02:** accessible names read "Hidden by Privacy Curtain" or "Hidden watch".
- **T-05-25-03:** every Phase 5 text surface is masked; the acceptance grep count is 7.
- **T-05-25-04:** `redactTwinModel` masks every twin cell.

## Handoffs

- **Not in Phase 5 board scope, so still unmasked under the curtain:**
  - the Watches route (`WatchesView`) list of names;
  - Saved bookmarks;
  - Daily Brief;
  - Glance answers other than Fintech (GlanceDrawer masks only `kind === 'Fintech'` entries);
  - the Watch names in the scenario editor;
  - Hub headlines on promoted Hub tiles.
- **Satellite pills** in the "Banking & fintech" ring (Chase, PayPal, Coinbase) stay readable. They are user bookmarks, not values, but the alpha masked them. Decide in Phase 6 whether to restore that.
- **`curtain.ts` name store:** a toast that names a curtained Watch is masked at render from the store `WorkspaceApp` keeps current. Any new toast or text surface outside the board components should call `maskCurtainedNames` too.

## Self-Check: PASSED

- **Files exist:** `privacy/curtain.ts`, `curtain.test.ts`, `MaskedText.tsx` and `e2e/workspace-privacy.a11y.spec.ts`: FOUND
- **Commits** `15d36e0`, `4120586`, `675c664`, `e5497fe`: FOUND
- **Install, typecheck and unit tests:**
  - `pnpm install --frozen-lockfile`: ok.
  - `pnpm typecheck`: exit 0.
  - `pnpm test`: 155 files, 1628 passed and 1 skipped (baseline 1604 + 24 new).
  - `pnpm test:core:coverage`: 457 passed, thresholds held.
- **Gate checks:**
  - `pnpm check:actions`: clean (62 actions).
  - `pnpm boundaries`: no violations (622 modules).
  - `pnpm boundaries:core-purity`: OK.
  - `pnpm validate:palette`: 0 failures.
- **Build and bundle:**
  - `pnpm build` (after deleting `dist`): ok.
  - `pnpm test:perf`: passed. Main is 49.2%; the workspace chunk is 55 177 B, 89.8%.
  - `pnpm test:bundle`: clean (47 assets).
- **Biome:** `pnpm exec biome check . --diagnostic-level=error` shows only the 3 known errors in `apps/web/public/alpha`.
- **Playwright a11y project** (scratch config on port 4406, 6 workers): 130/130 passed (124 existing + 6 new). The scratch config was deleted.
- **Deletions:** `git log 21b95b1..HEAD --diff-filter=D --name-only` lists none.
