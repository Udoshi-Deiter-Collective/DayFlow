---
phase: 03-the-nine-forms
plan: 13
subsystem: testing
tags: [playwright, visual-regression, a11y, baselines, forms, screen-reader]

# Dependency graph
requires:
  - phase: 03-the-nine-forms (plan 12)
    provides: "coherent, isolation-typechecking HEAD with the forms render-truth producers (roundedEnd + displayFooterHeight + 11 content-sized/rounded builders) committed in b4f3aba"
  - phase: 03-the-nine-forms (plan 10)
    provides: "hero cascade fix (:not([font-size]) scoping) + gallery-render-size.a11y.spec.ts rendered-size gate"
provides:
  - "All 343 gallery visual baselines re-blessed in the pinned playwright:v1.66.0-noble container on the content-sized/rounded render truth — the FORM-01 visual gate now protects honest renders at HEAD across all six themes"
  - "In-container proof that pnpm test:forms + pnpm test:a11y are green at HEAD against the regenerated 343-baseline, 6-theme matrix (the run VERIFICATION.md said never happened post-Emberline)"
  - "A11Y-01 mandatory manual screen-reader pass recorded over two forms (status-list Action column reachable through the DOM twin; stat-tile twin fully announced)"
  - "docs/forms-matrix-policy.md dated note recording the intentional global content-sized re-bless (not churn)"
affects: [03-VERIFICATION, phase-3-final-verification, phase-5-visual-render]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Container-only baseline capture from a PRISTINE worktree (mcr.microsoft.com/playwright:v1.66.0-noble) so the uncommitted Phase-5 body never contaminates the render path"
    - "Behavioral (not count-delta) sanity checks for a global re-bless: hero paints 48/64px, arc-meter center text middle-anchored, sentinels byte-identical, count invariant 343 — a near-zero diff would itself be the anomaly"

key-files:
  created:
    - .planning/phases/03-the-nine-forms/03-13-SUMMARY.md
  modified:
    - apps/web/e2e/__screenshots__ (all 343 gallery-*.png regenerated)
    - docs/forms-matrix-policy.md (dated content-sized re-bless note)

key-decisions:
  - "[03-13] Re-blessed ALL 343 gallery baselines (global diff) in the pinned container on 03-12's coherent HEAD — the [SU] Option-A ruling accepts the content-sized card dimension change as the product's render truth; the Emberline-era uniform ~255×286 baselines are retired"
  - "[03-13] User approved the human-verify checkpoint (content-sized hero/arc-meter/stat-tile/status-list renders blessed across six themes) and confirmed the A11Y-01 manual screen-reader pass over two forms (status-list + stat-tile) — 2026-12-16"

patterns-established:
  - "Global re-bless auditability: pre/post sha256 inventories prove the diff is global-but-sentinel-clean; the matrix-policy doc records the intentional dimension change so the full-PNG commit reads as deliberate, not churn"

requirements-completed: [FORM-01, FORM-06, A11Y-01]

# Metrics
duration: ~continuation (Task 1 executed in prior session; Task 2 checkpoint resolved this session)
completed: 2026-12-16
---

# Phase 3 Plan 13: Re-bless 343 Baselines (Content-Sized Render Truth) Summary

**All 343 gallery visual baselines re-blessed in the pinned playwright:v1.66.0-noble container on the content-sized/rounded render truth, with in-container test:forms + test:a11y green at HEAD and the A11Y-01 manual screen-reader pass recorded over two forms.**

## Performance

- **Tasks:** 2 (Task 1 auto — regenerate + verify + reconcile + commit; Task 2 checkpoint:human-verify — approved)
- **Files modified:** 344 (343 gallery PNGs + docs/forms-matrix-policy.md) in the Task-1 commit; 3 metadata files in the close-out commit
- **Completed:** 2026-12-16

## Accomplishments

- Regenerated ALL 343 gallery visual baselines INSIDE the pinned `mcr.microsoft.com/playwright:v1.66.0-noble` container from a pristine worktree built at HEAD — a full, global re-bless (every PNG changed by design, per the [SU] Option-A ruling), captured off the host render path.
- Proved in-container at HEAD (NO `--update-snapshots`): `pnpm test:forms` green against the regenerated 343-baseline/6-theme matrix, and `pnpm test:a11y` green (zero serious/critical axe across six themes; keyboard flip-to-twin reachable; `gallery-render-size.a11y.spec.ts` hero-paints-at-48/64px assertions pass; status-list twin Action-column DOM assertion passes). This is the run VERIFICATION.md said never happened post-Emberline.
- Reconciled the matrix shape: on-disk gallery count stayed exactly 343; the 12 `token-sheet-*` sentinels are byte-identical (sentinel sha256 diff empty); 0 PNGs added/deleted; no product source modified.
- User approved the human-verify checkpoint and confirmed the A11Y-01 manual screen-reader pass over two forms.
- All three remaining VERIFICATION gaps and all three 03-11 STOP conditions are now closed end to end; Phase 3 is ready for final re-verification.

## Task Commits

1. **Task 1: Regenerate ALL 343 baselines in pinned container on coherent HEAD, re-run full gate suite at HEAD, reconcile 343 count + matrix-policy note** — `bd5b861` (fix) — 343 gallery `gallery-*.png` baselines + `docs/forms-matrix-policy.md`
2. **Task 2: Human-verify content-sized renders + A11Y-01 manual screen-reader pass** — checkpoint:human-verify, RESOLVED (user typed "approved" 2026-12-16); no code change

**Plan metadata (this close-out):** `docs(03-13)` — `03-13-SUMMARY.md` + `STATE.md` + `ROADMAP.md`

_Dependency context: this plan rests on `b4f3aba` (03-12 producers) and `8cb615c` (03-12 metadata)._

## Execution Facts (Task 1, verified against the repo in this continuation)

**Container tag:** `mcr.microsoft.com/playwright:v1.66.0-noble` (the tag pinned as `@playwright/test 1.66.0`, used by the CI `visual` job).

**Pristine precondition (03-12's gate re-confirmed, HEAD 8cb615c in a detached worktree built from HEAD):**
- `pnpm typecheck` exit 0
- `pnpm --filter @widgethub/web build` exit 0 (345 modules)
- `pnpm test -- --run` 726/726 passed, 0 failed
- `pnpm validate:palette` exit 0 (6 themes)
- All producer greps present (`roundedEnd`, `displayFooterHeight`, `:not([font-size])`, `data-form-svg`, `anchor: 'middle'` ≥2, `'Action'`, `gallery-render-size.a11y.spec.ts`).

**Regen run** (in-container, `--update-snapshots`, `visual` project, `gallery-visual` scope): 343 passed.

**In-container verify at HEAD** (NO `--update-snapshots`):
- `pnpm test:forms` 361/361 (343 gallery + 12 sentinels + 6 surface-chart) — green against the regenerated matrix.
- `pnpm test:a11y` 33/33 — zero serious/critical axe across six themes; keyboard flip-to-twin reachable; `gallery-render-size.a11y.spec.ts` hero-paints-at-48/64px assertions passed in-container (first in-container confirmation of the cascade fix under CI font rendering); status-list twin Action-column DOM assertion passed.

**Reconciliation (verified in the repo now):**
- Gallery baseline count: exactly **343** on disk; `bd5b861` touched 343 gallery PNGs, all change-type `M` (0 added, 0 deleted).
- Global diff: all 343 PNGs changed (full re-bless per [SU] Option-A ruling — the near-zero-diff anomaly did NOT fire; a near-zero diff would have meant the producers did not land). Proven by `/tmp/pre-regen-all.sha256` vs `/tmp/post-regen-all.sha256`.
- Sentinels: the 12 `token-sheet-*.png` baselines are byte-identical (sentinel sha256 diff empty; `bd5b861` touched 0 sentinels; 12 present on disk).
- No source file modified: `bd5b861` touched exactly 1 non-PNG file — `docs/forms-matrix-policy.md`.

**Matrix-policy note:** `docs/forms-matrix-policy.md` carries a dated note (2026-12-16) recording the global re-bless from the Emberline-era uniform card (~255×286) to CONTENT-SIZED cards (`displayFooterHeight` footer bands + `roundedEnd` data-end bars + `container-max: 100%`), per the [SU] Option-A ruling — the full-PNG diff is intentional, not churn. The 343 count table is unchanged (4 occurrences of "343"; "content-sized" note present at lines 132/135).

**ROADMAP SC-1 verify (no edit):** `.planning/ROADMAP.md` Phase-3 SC-1 already reads "all six themes" (2 occurrences) — verified, no edit.

## Checkpoint Resolution (Task 2)

**Type:** checkpoint:human-verify (blocking)
**Resolution:** User typed **"approved"** (2026-12-16).

- The content-sized hero / arc-meter / stat-tile / status-list renders are blessed across the six themes (lumen-light, lumen-dark, paper-light, carbon-dark, emberline-light, emberline-dark): hero figure paints at its large 48/64px mark-spec scale; arc-meter center value + label middle-anchored and inside the card; content-sized cards clean (footer band does not overlap; rounded data-end bars correct).
- **A11Y-01 manual screen-reader pass confirmed over two forms:** the status-list twin exposes the Action column header and its cells ("Renew"/"Pay") plus the Status/Item/Value columns — all reachable through the DOM twin WITHOUT touching the `role="img"` SVG face (closes D-08); the stat-tile twin is fully announced (caption + all cells). Two forms satisfy the A11Y-01 "manual screen-reader pass per release" gate.

## Decisions Made

- **Global re-bless accepted.** Per the [SU] Option-A ruling, every one of the 343 PNGs changed — the content-sized card dimension change is the product's accepted render truth. The Emberline-era uniform ~255×286 baselines (last written by cd49fc5) are retired.
- **Behavioral sanity checks, not a scoped-delta tripwire.** Because the delta is global, the trust checks are hero-paints-48/64px, arc-meter center-text middle-anchored, sentinels byte-identical, count invariant 343, and the human-verify bless — not a ~60-PNG diff expectation (03-11's superseded expectation).

## Deviations from Plan

### Auto-fixed Issues

None requiring a source fix. Two execution notes from the Task-1 session (handled inline, not STOPs):

**1. [Pre-existing Phase-2 flake — flagged, not fixed] Transient OPFS-worker inspector a11y test timeout**
- **Found during:** Task 1, first `pnpm test:a11y` run in-container.
- **Issue:** `apps/web/e2e/a11y.spec.ts:70` (rebuild-verdict, 5s timeout) raced once under container load — a Phase-2 OPFS-worker test, unmodified by this plan.
- **Fix:** Clean re-run passed 33/33 including it; no change made. Flagged here as a **known pre-existing Phase-2 flake** worth hardening later (out of scope for this plan — SCOPE BOUNDARY: not caused by this task's changes).
- **Files modified:** none.

**2. [Incidental, self-corrected] Defensive git checkout reverted the regen PNGs once**
- **Found during:** Task 1 flake investigation.
- **Issue:** A defensive `git checkout` during investigation reverted the regenerated PNGs.
- **Fix:** The deterministic in-container regen was re-run and reproduced the identical blessed set (hash-verified against the post-regen inventory). No net effect on the committed baselines.
- **Files modified:** none beyond the final re-blessed set in `bd5b861`.

---

**Total deviations:** 0 source changes. 2 execution notes (1 pre-existing flake flagged, 1 self-corrected incidental).
**Impact on plan:** None — no scope creep, no source touched, baselines reproduced deterministically.

## Issues Encountered

- The pre-existing Phase-2 OPFS-worker inspector a11y test (`a11y.spec.ts:70`) is a **known flake** under container load (5s rebuild-verdict timeout race). It passed on clean re-run. Recommend hardening its timeout/wait in a future Phase-2 touch; it is not a Phase-3 defect.

## Gaps and STOP Conditions Closed (end to end)

All three remaining VERIFICATION gaps:
1. **Hero cascade / fontSize** — hero paints 48/64px, locked in-container by `gallery-render-size.a11y.spec.ts` (fixed at source in 03-10, producers landed in 03-12, confirmed in-container here).
2. **Arc-meter anchor** — center value + label middle-anchored (2 nodes; the 03-11 "==3" criterion was a transcription error), confirmed by eye at human-verify.
3. **Status-list twin Action column** — reachable through the DOM twin, proven by in-container `test:a11y` + the committed DOM assertion + the manual screen-reader pass.

All three 03-11 STOP conditions:
1. **HEAD typechecks in isolation** — closed by 03-12 (b4f3aba) and re-confirmed by this plan's pristine precondition.
2. **Baselines re-blessed on a coherent HEAD** — closed here (343 global re-bless in the pinned container).
3. **In-container gate suite confirmed at HEAD** — closed here (`test:forms` + `test:a11y` green in the pinned container, NO `--update-snapshots`).

## Next Phase Readiness

- **Phase 3 is ready for final re-verification.** SC-1 ("all nine forms render per mark specs … visual-regression matrix green" across all six themes) and SC-5 / FORM-06 / D-08 (lossless keyboard-reachable twin; Action column reachable) should now pass — the 343 baselines encode the honest content-sized renders at HEAD, the full suite is green in the actual pinned container, and the A11Y-01 manual pass is recorded.

- **OPEN — unrelated Phase-5 working-tree body (still untouched, needs its own disposition BEFORE Phase 5):** the repo working tree carries a large uncommitted Phase-5 body that Plans 03-10/03-12/03-13 deliberately left alone:
  - Untracked trees: `services/relay/`, `apps/web/src/ui/`, `deploy/`, `apps/web/server.mjs`, `docs/AUTH-AND-USER-MANAGEMENT-SPEC.md`, `scripts/check-satellites.mjs`, alpha `onboarding.js` / `satellites.css` / `satellites.js`.
  - Modified (relay shared-config wiring + alpha/orbit + inspector/sentinel + vite): `tsconfig.json`, `vitest.config.ts`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `package.json`, `.env.example`, `docs/ROADMAP.md`, `DESIGN.md`, `README.md`, `apps/web/vite.config.ts`, `apps/web/public/alpha/*`, `apps/web/src/inspector/*`, `apps/web/src/sentinel/*`, `apps/web/e2e/orbit-a11y.spec.ts`, `scripts/package-web-alpha.mjs`, `.planning/phases/04-salience-engine/04-CONTEXT.md`.
  - This body must get its own disposition (likely Phase 5) before it drifts or collides — it is NOT part of this plan and was NOT committed here.

## Self-Check: PASSED

- `.planning/phases/03-the-nine-forms/03-13-SUMMARY.md` — FOUND (this file)
- Task-1 commit `bd5b861` — FOUND (343 gallery PNGs all `M` + `docs/forms-matrix-policy.md`, 0 added/deleted, 0 sentinels touched)
- 03-12 commit `b4f3aba` — FOUND
- 343 gallery baselines on disk — FOUND (count == 343); 12 `token-sheet-*` sentinels — FOUND (byte-identical)
- No PNG or source file changed in this continuation — CONFIRMED (metadata-only close-out)

---
*Phase: 03-the-nine-forms*
*Completed: 2026-12-16*
