---
phase: 03-the-nine-forms
plan: 10
subsystem: ui
tags: [forms, svg, css-cascade, playwright, a11y, visual-regression, gallery]

# Dependency graph
requires:
  - phase: 03-the-nine-forms
    provides: "the committed renderer fontSize emission (0f60210, inert), arc-meter anchor fix (5c6d0e9), status-list twin Action column (fb44d21), TextNode.fontSize/anchor contract"
provides:
  - "Hero figure paints at its 48/64px mark-spec size at runtime — the scoped gallery.css :not([font-size]) rule lets the font-size presentation attribute win the cascade (closes VERIFICATION gap 1 hero-cascade at the source+test level)"
  - "gallery-render-size.a11y.spec.ts — an in-browser rendered-size regression test that reads getComputedStyle(...).fontSize, proven to FAIL on the HEAD inert CSS and PASS on the scoped fix (cannot false-green on a markup-only change)"
  - "status-list flip-to-twin a11y assertion proving the D-08/FORM-06 Action column is reachable through the DOM twin (not only the role=img SVG)"
  - "a clean, correct source state for Plan 03-11 to re-capture hero + arc-meter baselines in the pinned container"
affects: [03-11, 05-board-ui-control-surface]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "CSS cascade scoping via :not([presentation-attribute]) so an SVG presentation attribute (font-size) can win against author stylesheet rules — the correct fix for a per-node size override React emits as an attribute"
    - "Rendered-size regression tests read getComputedStyle in a real browser (Playwright a11y project) rather than string-matching serialized markup, so cascade defeats cannot false-green"

key-files:
  created:
    - apps/web/e2e/gallery-render-size.a11y.spec.ts
  modified:
    - apps/web/src/gallery/gallery.css
    - apps/web/src/gallery/FormRenderer.tsx
    - apps/web/e2e/gallery-a11y.spec.ts

key-decisions:
  - "Fixed the hero cascade by SCOPING the default CSS value-size rule behind :not([font-size]) (not by switching to inline style) — the working tree already carried this scoped fix + the data-form-svg hook; isolated and committed it rather than re-authoring"
  - "Named the new spec gallery-render-size.a11y.spec.ts so the a11y project's unanchored testMatch /a11y\\.spec\\.ts/ collects it — a bare gallery-render-size.spec.ts would match NEITHER project and be silently skipped"
  - "Committed ONLY the four Phase-3 gap-round files and DISCARDED the 355 host-generated (non-container) baseline PNGs; the unrelated ~41 modified source files + untracked packages/ui,services/relay,deploy trees were left untouched for their own disposition"

patterns-established:
  - "Pattern: fix a lost-cascade override by removing the unconditional author rule and re-adding it behind :not([attr]), so the node carrying the explicit attribute matches no author rule and the presentation attribute paints"
  - "Pattern: prove a render-correctness fix with a getComputedStyle assertion in the a11y Playwright project, RED-GREEN verified against a stashed revert"

requirements-completed: [FORM-01, A11Y-01]

# Metrics
duration: 4 min
completed: 2026-12-16
---

# Phase 3 Plan 10: Hero cascade fix + rendered-size regression test + status-list twin a11y Summary

**The hero figure now paints at its 48/64px mark-spec size (scoped-CSS cascade win), locked by an in-browser getComputedStyle regression test that FAILS on the inert HEAD CSS and PASSES on the fix, plus a status-list flip-to-twin assertion closing the D-08 Action-column coverage hole.**

## Performance

- **Duration:** 4 min
- **Started:** 2026-12-16T23:55:43Z
- **Completed:** 2026-12-16T23:59:44Z
- **Tasks:** 1 (TDD: RED → GREEN + a11y assertion, single scoped commit)
- **Files modified:** 4 (committed) + 355 PNGs discarded

## Accomplishments

- **Closed VERIFICATION gap 1 (hero cascade) at the source+test level.** The hero figure measured **18px** against HEAD's inert `.wh-form-text--value { font-size: 18px }` (the `0f60210` defect) and measures **64px** (hero tier) / **48px** (standard tier) against the scoped `:not([font-size])` fix. A non-hero bullet value stays **< 48px**, proving the scoping does not leak the hero size onto every value text.
- **Added `gallery-render-size.a11y.spec.ts`** — reads `getComputedStyle(...).fontSize` in a real browser; collected by the a11y project (3 tests listed, not silently skipped); RED→GREEN proven. It catches the cascade-defeat class a markup string-match (FormRenderer.test.ts) cannot.
- **Added the status-list flip-to-twin a11y assertion** to `gallery-a11y.spec.ts`, proving the committed Action column (`['Status','Item','Value','Action']`, `r.action`) is reachable through the DOM twin (`th` "Action" + the fixture's "Renew"/"Pay" cell), not only inside the `role="img"` SVG — closing the D-08/FORM-06 browser-level hole the existing stat-tile + horizon-strip coverage left open.
- **Committed exactly four files in isolation** and **discarded 355 untrustworthy host-generated PNGs**, leaving the container-generated baselines as the sole trusted truth for Plan 03-11.

## Task Commits

1. **Task 1: rendered-size regression test + hero cascade fix + status-list twin a11y** - `9156538` (fix)

No separate plan-metadata commit is listed here; STATE/ROADMAP/SUMMARY metadata is committed in the follow-up docs commit.

## Files Created/Modified

- `apps/web/e2e/gallery-render-size.a11y.spec.ts` (created) - in-browser rendered-size regression: hero paints 64/48, non-hero value < 48; measured via `getComputedStyle`.
- `apps/web/src/gallery/gallery.css` (modified) - default `.wh-form-text--value` sizing scoped behind `:not([font-size])` (6 occurrences: default + status-list + bullet/flow/sparkline/baseline-band) so the hero's `font-size` presentation attribute wins; all colours remain `--wh-*` tokens (palette gate green on all 6 themes).
- `apps/web/src/gallery/FormRenderer.tsx` (modified) - `<svg data-form-svg={tree.formId}>` scoping hook + `<text fontSize={node.fontSize}>` emission (working-tree fix, isolated and committed).
- `apps/web/e2e/gallery-a11y.spec.ts` (modified) - added the status-list flip-to-twin Action-column reachability test.

## RED → GREEN Proof (rendered-size regression)

| State | gallery.css | hero-hero measured | hero-standard measured | non-hero bullet | Result |
|-------|-------------|--------------------|------------------------|-----------------|--------|
| **RED** (HEAD, stashed to inert) | `.wh-form-text--value { font-size: 18px }` unconditional | **18px** (expected ≥48/64) | **18px** (expected 48) | small | **2 FAILED, 1 passed** — catches the inert-fix class |
| **GREEN** (working-tree scoped fix) | `.wh-form-text--value:not([font-size])` scoping + `data-form-svg` hook | **64px** | **48px** | **< 48px** | **3 PASSED** |

The RED proof was executed on the host (Chromium present at `~/.cache/ms-playwright`): `git stash push -- apps/web/src/gallery/gallery.css` → build → run (2 failed, measured 18px) → `git stash pop` → build → run (3 passed, measured 64/48). The full a11y project (`gallery-render-size` + `gallery-a11y`) runs **18 passed, exit 0**, including axe zero serious/critical across all 6 themes.

## Host Gate Results (on the committed scoped state)

| Gate | Command | Result |
|------|---------|--------|
| typecheck | `pnpm typecheck` (tsc -b) | exit 0 |
| build (vite, stricter) | `pnpm --filter @widgethub/web build` | exit 0 (built in ~0.5s) |
| vitest | `pnpm test -- --run` | exit 0 — 754 passed, 1 skipped (incl. committed table-twin.test.ts Action assertion) |
| palette | `pnpm validate:palette` | exit 0 — all 6 themes PASS, 0 blocking failures |
| a11y specs | `pnpm exec playwright test --project=a11y gallery-render-size gallery-a11y` | exit 0 — 18 passed |

## Decisions Made

- **Isolated the existing working-tree fix rather than re-authoring it.** The `<git_state_blocker>` and `<cascade_fix_explanation>` were confirmed exactly: gallery.css already carried 6 `:not([font-size])` hits (0 at HEAD) and FormRenderer.tsx already carried `data-form-svg` (0 at HEAD) + `fontSize={node.fontSize}`. The fix was correct; the job was to isolate + commit + prove it, which the RED→GREEN cycle did.
- **Spec filename is load-bearing:** named `gallery-render-size.a11y.spec.ts` so the a11y project's unanchored `testMatch /a11y\.spec\.ts/` collects it (verified via `--list`: 3 tests). A bare `.spec.ts` name would match no project and be silently skipped.
- **Scope discipline:** `git add` named exactly four paths; the commit touches 0 PNGs / 0 `packages/` / 0 `services/` / 0 `apps/web/public/`.

## Deviations from Plan

None - plan executed exactly as written.

The git-state anomaly the plan predicted (dirty tree far beyond plan-owned paths) was found exactly as described and handled per the plan's Steps 5–7; it is reported below, not treated as a deviation.

## Issues Encountered

- **HEAD advanced since the plan was authored (expected).** The plan said "expect `8712031`" but HEAD was `aefdb4f`. Per the orchestrator note, the two extra commits (`aa44fe5`, `aefdb4f`) are `.planning` docs-only commits (the round-3 gap plans themselves); no source files changed between `8712031` and `aefdb4f`. Treated `aefdb4f` as the expected HEAD and did not stop.

## GIT-STATE ANOMALY (REQUIRES USER DISPOSITION)

**The working tree was found massively dirty at HEAD `aefdb4f`, far beyond the "clean on all plan-owned paths" state STATE.md recorded after the 03-09 halt.** `git status --short` showed:

- **~41 modified product-source files unrelated to this gap round** — e.g. `packages/forms/src/forms/*.ts` (arc-meter, baseline-band, bullet, display, flow, heat-grid, hero, horizon-strip, sparkline, stat-tile, status-list), `packages/tokens/**`, `packages/forms/src/tree/node.ts`, `apps/web/src/App.tsx`, `apps/web/src/gallery/{FormCard,Gallery}.tsx`, `apps/web/src/inspector/**`, `apps/web/src/sentinel/**`, `apps/web/public/alpha/**`, `DESIGN.md`, `README.md`, `.env.example`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `vitest.config.ts`, `apps/web/vite.config.ts`, `docs/ROADMAP.md`, `apps/web/e2e/orbit-a11y.spec.ts`.
- **Untracked trees/files:** `apps/web/src/ui/`, `services/relay/`, `deploy/`, `apps/web/server.mjs`, `apps/web/public/alpha/{onboarding.js,satellites.css,satellites.js}`, `scripts/check-satellites.mjs`, `docs/AUTH-AND-USER-MANAGEMENT-SPEC.md`.
- **355 modified `*.png` under `apps/web/e2e/__screenshots__/visual/`** — the entire baseline set PLUS the Phase-1 sentinel `token-sheet-*` baselines, regenerated on the HOST (not the pinned `playwright:v1.66.0-noble` container), therefore untrustworthy (T-03-14).

**What this plan did about it:**
- Committed ONLY the four scoped Phase-3 gap-round files (`9156538`); verified `git show --stat --name-only HEAD` matches exactly the four, with 0 PNGs / 0 `packages/` / 0 `services/` / 0 `apps/web/public/`.
- Discarded the 355 host PNGs (`git checkout -- apps/web/e2e/__screenshots__/visual`); `git status --short apps/web/e2e/__screenshots__` is now empty, so the committed container-generated baselines remain the trusted truth.
- **Left the ~41 unrelated modified source files + untracked `packages/ui`/`services/relay`/`deploy` trees exactly as-is, uncommitted.** This is a large body of what appears to be Phase-5 / relay / orbit / onboarding / auth work. **It needs its own disposition (most likely Phase 5) — flagging it for the user.** It was neither committed, reverted, nor judged here.

## Next Phase Readiness

- **VERIFICATION gap 1 (hero cascade) is now CLOSED at the source+test level.** The hero paints 48/64px and a rendered-size regression test locks it so the `0f60210` inert-fix class cannot false-green again.
- **D-08/FORM-06 status-list Action reachability is now proven at the browser level** (in addition to the committed vitest unit assertion).
- **Plan 03-11 must now:** re-capture the hero + arc-meter baselines in the pinned `playwright:v1.66.0-noble` container on this clean, correct source state, re-run the full 343-baseline gate suite, and perform the human-verify + A11Y-01 manual screen-reader pass.
- **Blocker for the user:** the dirty-tree anomaly above — the large unrelated uncommitted body of work needs an owner/disposition before it drifts further or collides with Plan 03-11's container regen.

## Self-Check: PASSED

- `apps/web/e2e/gallery-render-size.a11y.spec.ts` — FOUND on disk
- `.planning/phases/03-the-nine-forms/03-10-SUMMARY.md` — FOUND on disk
- Commit `9156538` — FOUND in git history (touches exactly the four scoped files; 0 PNGs/packages/services/public)
- `git status --short apps/web/e2e/__screenshots__` — EMPTY (355 host PNGs discarded)

---
*Phase: 03-the-nine-forms*
*Completed: 2026-12-16*
