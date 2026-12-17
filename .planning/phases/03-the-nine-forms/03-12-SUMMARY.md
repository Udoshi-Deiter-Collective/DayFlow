---
phase: 03-the-nine-forms
plan: 12
subsystem: the-nine-forms
tags: [forms, render-truth, git-triage, isolation-typecheck, FORM-01, FORM-06, A11Y-01]
requires:
  - "committed FormRenderer.tsx roundedEnd consumer (9156538, round-3)"
  - "committed builders.ts FORM_BUILDERS/TWIN_PROJECTORS dispatch (HEAD)"
  - "committed gallery.css card-sizing rules (HEAD)"
provides:
  - "RectNode.roundedEnd?: 'right' | 'top' producer field (closes isolation typecheck break)"
  - "displayFooterHeight(display) export consumed by 10 forms builders"
  - "content-sized/footer-aware render truth in 11 forms builders"
  - "regenerated --wh-space-container-max: 100% token"
  - "gallery FormCard STATE_BADGE_TONE state-badge render"
  - "coherent self-typechecking HEAD for Plan 03-13 baseline re-bless"
affects:
  - "Plan 03-13 (re-bless all 343 baselines on this coherent HEAD)"
tech-stack:
  added: []
  patterns:
    - "git triage: precise per-file staging (never git add -A); revert files that import an excluded tree"
    - "pristine-worktree isolation proof (git worktree add --detach + frozen install) as the trust anchor against false-green"
key-files:
  created: []
  modified:
    - packages/forms/src/tree/node.ts
    - packages/forms/src/forms/arc-meter.ts
    - packages/forms/src/forms/baseline-band.ts
    - packages/forms/src/forms/bullet.ts
    - packages/forms/src/forms/display.ts
    - packages/forms/src/forms/flow.ts
    - packages/forms/src/forms/heat-grid.ts
    - packages/forms/src/forms/hero.ts
    - packages/forms/src/forms/horizon-strip.ts
    - packages/forms/src/forms/sparkline.ts
    - packages/forms/src/forms/stat-tile.ts
    - packages/forms/src/forms/status-list.ts
    - packages/forms/src/forms/forms.test.ts
    - packages/tokens/src/themes/foundation.ts
    - packages/tokens/generated/themes.css
    - apps/web/src/gallery/FormCard.tsx
    - apps/web/src/gallery/FormRenderer.test.ts
  reverted:
    - apps/web/src/gallery/Gallery.tsx
    - apps/web/src/App.tsx
decisions:
  - "[03-12] Committed EXACTLY the 17 render-path producer files from the co-mingled working tree; reverted Gallery.tsx/App.tsx (they imported the excluded ../ui/Shell); left the non-render Phase-5/relay/ui/deploy/alpha/docs body untouched for its own disposition"
  - "[03-12] HEAD now typechecks in isolation on a pristine worktree — 03-11 STOP condition #1 CLOSED"
metrics:
  duration: "~2 min"
  completed: "2026-12-17"
  tasks: 1
  files_committed: 17
  files_reverted: 2
---

# Phase 03 Plan 12: Land the Forms Render-Truth Producers Summary

Triaged a deliberately co-mingled working tree and landed exactly the 17 render-path producer files the committed `FormRenderer.tsx`/`builders.ts` consumers require — the `RectNode.roundedEnd` field, the `displayFooterHeight` export, the 11 content-sized/rounded forms builders, the regenerated `--wh-space-container-max` token, and the gallery FormCard state-badge render — proven to typecheck, build, test, and palette-validate on a pristine worktree built from the new HEAD. This closes 03-11 STOP condition #1 (HEAD now typechecks in isolation), making the tree a coherent source state on which Plan 03-13 can honestly re-bless all 343 baselines.

## What Was Done

Single task: triage + isolated producer commit + pristine-worktree isolation proof.

- **HEAD at start:** `b1b952b` (`docs(03): mark 03-09 and 03-11 superseded per [SU] round-4 Option-A ruling`). The plan was authored against `f4fd50c`, but the two intervening commits (`9ab5a75`, `b1b952b`) are docs-only and touch no render-path source, so the triage manifest held exactly as written. The last product-source commit remains `9156538`.
- **New producer commit:** `b4f3aba` — `fix(03-12): land the forms render-truth producers — roundedEnd + displayFooterHeight + content-sized cards (FORM-01)`. 17 files changed, 841 insertions / 338 deletions.

### The 17-file commit (`git show --stat b4f3aba`)

```
apps/web/src/gallery/FormCard.tsx
apps/web/src/gallery/FormRenderer.test.ts
packages/forms/src/forms/arc-meter.ts
packages/forms/src/forms/baseline-band.ts
packages/forms/src/forms/bullet.ts
packages/forms/src/forms/display.ts
packages/forms/src/forms/flow.ts
packages/forms/src/forms/forms.test.ts
packages/forms/src/forms/heat-grid.ts
packages/forms/src/forms/hero.ts
packages/forms/src/forms/horizon-strip.ts
packages/forms/src/forms/sparkline.ts
packages/forms/src/forms/stat-tile.ts
packages/forms/src/forms/status-list.ts
packages/forms/src/tree/node.ts
packages/tokens/generated/themes.css
packages/tokens/src/themes/foundation.ts
```

Grep-verified: exactly 17 files, and the commit touches NO excluded path (no `services/`, `apps/web/src/ui/`, `deploy/`, `.png`, `tsconfig.json`, `vitest.config.ts`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `package.json`, `Gallery.tsx`, `App.tsx`, `DESIGN.md`, `README.md`, `.env.example`, `docs/ROADMAP.md`, `inspector/`, `sentinel/`, `alpha/`).

Producers confirmed committed at HEAD:
- `git show HEAD:packages/forms/src/tree/node.ts | grep -c roundedEnd` = 1 (the field)
- `git show HEAD:packages/forms/src/forms/display.ts | grep -c displayFooterHeight` = 2 (export + doc)
- `git show HEAD:packages/tokens/generated/themes.css | grep -c 'wh-space-container-max: 100%'` = 7 (source + 6 theme blocks); `themes.css` diff is ONLY `--wh-space-container-max` (no color change — palette-gate safe).

### The 2 files REVERTED to HEAD (and why)

- **`apps/web/src/gallery/Gallery.tsx`** — working-tree edit added `import { Shell } from '../ui/Shell.js'` and wrapped the FormCard grid in `<Shell>`. REVERTED to its HEAD (Shell-free) version.
- **`apps/web/src/App.tsx`** — working-tree edit added `import { Shell } from './ui/Shell'`. REVERTED to its HEAD (Shell-free) version.

Both were reverted (not committed) because they import the EXCLUDED `apps/web/src/ui/` tree, which stays uncommitted. Committing them would re-break isolation with a dangling import to an uncommitted tree. After revert, `grep -c "import { Shell }"` is `0` for both. This is the critical difference from 03-10's whole-file sweep.

## Pristine-Worktree Isolation Proof (03-11 STOP #1 gate)

A fresh `git worktree add --detach /tmp/wh-0312-pristine b4f3aba` + `pnpm install --frozen-lockfile` (against the UNCHANGED committed lockfile — relay lock edits stayed uncommitted; pnpm v10.28.2) was run with ZERO working-tree contamination. All four gates exit 0:

| Gate | Exit code | Notes |
|------|-----------|-------|
| `pnpm typecheck` (tsc -b) | **0** | **03-11 STOP #1 CLOSED** — the `roundedEnd` consumer finally has its `node.ts` producer |
| `pnpm --filter @widgethub/web build` (vite) | **0** | 345 modules (coherent WITHOUT the excluded `../ui/Shell`; host had 347 w/ uncommitted Shell) |
| `pnpm test -- --run` (vitest) | **0** | **74 test files, 726 tests passed, 0 failed** |
| `pnpm validate:palette` | **0** | all 6 themes PASS; only `--wh-space-container-max` changed, no raw colors |

Host gates (dirty tree, staged state, pre-commit) also all passed: typecheck 0, build 0, vitest **755 tests (754 passed / 1 skipped)** 0, palette 0. The pristine count (726) is lower because the committed tree correctly excludes the uncommitted relay/ui test files — the 726 reflect only the committed render truth.

This is the exact gate 03-11 showed HEAD failing. `vite build` had been a false green then (esbuild strips types); the pristine `tsc -b` now proves the type is really present.

## EXCLUDED Phase-5/Relay/UI/Alpha/Docs Body — LEFT UNTOUCHED for its own disposition

This plan neither committed nor reverted the following. All 31 entries remain in the working tree exactly as found (confirmed `test -d services/relay && test -d apps/web/src/ui && test -f docs/AUTH-AND-USER-MANAGEMENT-SPEC.md` succeeds, and `git status --short` still shows them):

**Untracked trees/files (9):**
- `services/relay/` (Fastify + @simplewebauthn + @fastify/* relay service)
- `apps/web/src/ui/` (Shell.tsx + shell.css — the tree Gallery/App would have imported)
- `deploy/`
- `apps/web/server.mjs`
- `apps/web/public/alpha/onboarding.js`
- `apps/web/public/alpha/satellites.css`
- `apps/web/public/alpha/satellites.js`
- `scripts/check-satellites.mjs`
- `docs/AUTH-AND-USER-MANAGEMENT-SPEC.md`

**Modified shared config (relay-only wiring, 5):**
- `tsconfig.json` (services/relay refs), `vitest.config.ts` (services/*), `pnpm-workspace.yaml` (relay onlyBuiltDependencies), `pnpm-lock.yaml` (fastify/@simplewebauthn/@fastify/* deps), `package.json` (test:relay/relay:migrate scripts)

**Modified non-render (17):**
- `DESIGN.md`, `README.md`, `.env.example`, `docs/ROADMAP.md`
- `apps/web/src/inspector/Inspector.tsx`, `apps/web/src/inspector/inspector.css`
- `apps/web/src/sentinel/ThemeSwitcher.tsx`, `apps/web/src/sentinel/TokenSheet.tsx`, `apps/web/src/sentinel/sentinel.css`
- `apps/web/vite.config.ts`
- `apps/web/public/alpha/{board.js, orbit.css, orbit.js, index.html, generated/theme.css}`
- `apps/web/e2e/orbit-a11y.spec.ts`
- `scripts/package-web-alpha.mjs`

No `*.png` under `apps/web/e2e/__screenshots__/` was touched (`git status --short apps/web/e2e/__screenshots__` is EMPTY).

## Deviations from Plan

None — plan executed exactly as written. The only note: HEAD had advanced from the plan's recorded `f4fd50c` to `b1b952b` via two docs-only commits before execution started; this is not a deviation (the triage manifest's structural invariants — `roundedEnd` WT-only producer, committed consumer, Shell imports, no modified PNG — all held exactly), and the commit message trailer uses `fix(03-12)` scoping per the GSD per-task convention.

## Authentication Gates

None.

## Remaining Open (Plan 03-13's job)

- **03-11 STOP #2 — stale baselines:** all 343 committed baselines are the Emberline-era uniform ~255×286 PNGs; HEAD now renders content-sized cards (the dimension change is global, so EVERY PNG will change). Plan 03-13 must regenerate ALL 343 in the pinned playwright container on THIS coherent HEAD (`b4f3aba`) and re-bless them as the new render truth.
- **In-container gate suite + human-verify + A11Y-01 screen-reader pass** remain unconfirmed and are Plan 03-13's responsibility.
- The excluded non-render Phase-5/relay/ui/deploy/alpha body still needs its own disposition (likely Phase 5) before it drifts or collides.

## Self-Check: PASSED

- All 17 committed files exist in the working tree and in commit `b4f3aba`.
- Commit `b4f3aba` exists in git history.
- Pristine-worktree gates all exit 0 (recorded above).
- Excluded body intact and uncommitted (31 entries).
- Gallery.tsx / App.tsx carry no Shell import and are not in the commit.
