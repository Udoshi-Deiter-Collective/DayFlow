---
phase: 03-the-nine-forms
plan: 08
subsystem: visual-regression / gates
tags: [forms, visual-regression, baselines, a11y, gate-reconciliation, gap-closure, form-01, form-06]
gap_closure: true

# Dependency graph
requires:
  - phase: 03-the-nine-forms
    provides: "Plan 06 render fixes (end-anchored right-edge text, segment-derived flow height, fraction-safe compact(), collision-free arc-meter track)"
  - phase: 03-the-nine-forms
    provides: "Plan 07 twin fixes (TWIN_PROJECTORS wiring, real DisplayState.confidence, lossless heat-grid/horizon-strip twins)"
provides:
  - "229 gallery visual baselines encoding the CORRECTED renders, captured byte-accurately in the pinned mcr.microsoft.com/playwright:v1.66.0-noble container"
  - "FORM-01 re-verification evidence: in-container test:forms green on the honest renders (no longer protecting the '420'->'42' / clipped-action / dropped-legend-row corruption)"
  - "FORM-06 re-verification evidence: in-container test:a11y green on the new TWIN_PROJECTORS lossless-twin text path (zero serious/critical axe)"
affects: [03-VERIFICATION, phase-03-re-verification, salience-engine]

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Visual baselines are the final gate-reconciliation step: regenerated ONLY after source/twin fixes land and host gates are green, inside the CI-pinned Playwright container so font rendering is byte-identical to CI"
    - "A baseline delta scoped to exactly the specimens whose geometry/text changed (60 of 229) is the audit signal that no unintended render drifted"

key-files:
  created:
    - .planning/phases/03-the-nine-forms/03-08-SUMMARY.md
  modified:
    - apps/web/e2e/__screenshots__/visual (60 gallery-*.png regenerated)

key-decisions:
  - "In-place --update-snapshots (no bulk-delete) so the 229-count tripwire stays meaningful — the three corrected forms overwrite in place at their existing filenames (filenames are height-independent)"
  - "Only 60 of 229 baselines changed (bullet/status-list/flow x 5 tiers x 4 themes) — the other 169 (arc-meter, baseline-band, heat-grid, horizon-strip, sparkline, hero, stat-tile, CVD, data-states, reduced-motion) were byte-identical because Plan 06/07 did not alter their SVG geometry; the Plan-07 twin text changes affect gallery-a11y.spec.ts content, not the visual PNGs"
  - "No a11y-spec assertion-string update was required: gallery-a11y.spec.ts asserts keyboard reachability and ARIA structure (not exact twin prose), so test:a11y stayed green against the new lossless-twin wording with no test edit"

requirements-completed: [FORM-01, FORM-06]

# Metrics
duration: 15min
completed: 2026-12-16
---

# Phase 3 Plan 08: Visual-Baseline Regeneration & Gate Reconciliation Summary

**Regenerated the gallery visual baselines inside the CI-pinned Playwright v1.66.0-noble container so they encode the Plan-06/07 corrected renders instead of the corruption they were silently protecting — 60 of 229 baselines shifted (bullet, status-list, flow), the FORM-01 visual gate and the FORM-06 a11y gate are green on the honest renders and the new lossless-twin path, and the human-verify checkpoint was approved by the user. This closes the last of the five 03-VERIFICATION gaps; SC-1 is now true against honest renders.**

## Performance

- **Duration:** ~15 min
- **Started:** 2026-12-16 (Task 1 capture committed 07:03 ET)
- **Completed:** 2026-12-16
- **Tasks:** 2 (1 auto, 1 checkpoint:human-verify)
- **Files modified:** 60 regenerated baseline PNGs (no product source touched)

## Task Commits

1. **Task 1: Regenerate the 229 visual baselines in the pinned container and re-run all gates** — `f01355e` (test)
   - Regenerated inside `mcr.microsoft.com/playwright:v1.66.0-noble` (the tag pinned as `@playwright/test 1.66.0` and used by the CI `visual` job) via the exact `--update-snapshots` command baked into 03-04-SUMMARY, then re-verified in the same container with NO `--update-snapshots`.
   - **60 baselines modified** — bullet, status-list, and flow, each × 5 tiers (compact/hero/primary/shelved/standard) × 4 themes (lumen-light/lumen-dark/paper-light/carbon-dark). These are precisely the three specimens whose SVG geometry/text shifted under Plan 06 (end-anchored value/action text, segment-derived flow box height). The remaining 169 gallery baselines were byte-identical and correctly left untouched.
   - **Gallery count reconciled to 229** — the tripwire held; no coverage lost or added (the matrix's 200 core grid + 16 data states + 12 CVD + 1 reduced-motion).
   - **In-container gates green:** `pnpm test:forms` → 241 passed; `pnpm test:a11y` → 19 passed (zero serious/critical axe violations; keyboard flip reachability green on the new lossless-twin text).
   - **Host gates green before capture:** `pnpm typecheck`, `pnpm --filter @widgethub/web build` (stricter vite build), 433 vitest tests, `pnpm validate:palette` — all exit 0.
   - **Scope discipline held:** the commit touches ONLY `gallery-*.png` under `apps/web/e2e/__screenshots__/visual` — zero files under `packages/` or `apps/web/src/`. This was a capture-and-verify step, not a source change.

2. **Task 2: Human verify the corrected forms before blessing the baselines** — `checkpoint:human-verify` (no code change)
   - **Resolution: APPROVED BY USER.** The user inspected the regenerated gallery preview and blessed the baselines, confirming each corrected render and twin by eye:
     - **bullet** value reads its full number (not clipped "42"), right-aligned inside the card;
     - **status-list** action chips read full words ("Renew", "Pay"), not "Re"/"Pa";
     - **flow** hero legend shows all five rows including the fifth ("Other 160"), none clipped below the card;
     - **heat-grid** table twin lists every cell (lossless), not a peak-per-row summary;
     - **horizon-strip** twin shows event end times (Ends column);
     - **forecast** twin reports the real confidence (fixture 0.6 → "60%"), not the fabricated "99%".
   - No remaining defect was reported, so no reopening of Plan 06/07 was required — the approval is a positive bless, not a masked defect.

**Plan metadata:** final docs commit carries this SUMMARY + STATE + ROADMAP.

## FORM-01 / FORM-06 Re-Verification Evidence Now In Place

This plan supplies the evidence the 03-VERIFICATION report said was missing:

- **FORM-01 ("every quantitative claim renders legibly and honestly"):** the visual-regression matrix (`pnpm test:forms`) is green *against the corrected renders* in the pinned container. The baselines no longer encode the "420"→"42" clip, the clipped status-list actions, or the dropped flow legend row — the FORM-01 gate now protects the honest render instead of the corruption. The 60-baseline delta is the audit trail of exactly which specimens the source fixes corrected.
- **FORM-06 ("the table twin is lossless and is the rendered path of record"):** the axe/a11y gate (`pnpm test:a11y`) is green *against the new `TWIN_PROJECTORS` lossless-twin text* (Plan 07's rendered path), with zero serious/critical violations and keyboard flip reachability intact. The heat-grid-lists-every-cell and horizon-strip-end-times twins are exercised through the gate, confirming the lossless twin is the path the gate verifies.

## Decisions Made

- **In-place `--update-snapshots`, no bulk-delete.** Baseline filenames (`gallery-{formId}-{tier}-{theme}.png`) are independent of specimen height, so the flow-height fix overwrites in place. Avoiding a bulk-delete keeps the 229-count tripwire meaningful and leaves no orphaned PNGs.
- **Accept a 60-of-229 delta as correct, not suspicious.** Plan 06 only changed bullet/status-list/flow SVG geometry; Plan 07's twin changes are *text in the a11y spec*, not pixels in the visual PNGs. A delta larger than 60 would have been the tripwire for an unintended render drift.
- **No a11y assertion-string edit.** `gallery-a11y.spec.ts` asserts keyboard reachability and ARIA structure (not exact twin prose), so it stayed green against the new wording with zero test edit — a test-truth update was anticipated by the plan but proved unnecessary.

## Deviations from Plan

None — plan executed as written. The human-verify checkpoint was reached and resolved by explicit user approval. No new rendering defect surfaced in any baseline (the scope-guard STOP condition was not triggered), no product source was modified, and no a11y assertion update was needed.

## Known Stubs

None. This plan regenerates test artifacts only; it introduces no placeholder values, empty data sources, or TODO/FIXME markers.

## Threat Flags

None. Per the plan's threat register, baseline regeneration is a pure CI/test artifact with no runtime surface (T-03-08-03 accepted). The tampering/integrity threat (T-03-08-01) was mitigated as designed: baselines captured only after source fixes landed and host gates were green, in the pinned container, and blessed by the human-verify checkpoint; the exact container tag and command are recorded for provenance (T-03-08-02).

## Next Phase Readiness

- **All five 03-VERIFICATION gaps are now closed:** CR-01 (render clipping), WR-01 (fraction compact), WR-04 (arc-meter track collision) via Plan 06; WR-02 (fabricated confidence) and WR-03/D-08 (twin disconnection) via Plan 07; and the gate-reconciliation (stale baselines pinning the corruption) via this plan.
- **SC-1 ("all nine forms render per mark specs … visual-regression matrix green") is now true against honest renders.** FORM-01 is unblocked and FORM-06 is fully satisfied with the lossless twin as the rendered-and-gated path.
- **Phase 3 is ready for re-verification.** The verifier can re-run the full gate suite in the pinned container and confirm all five gaps are closed with evidence (this SUMMARY + the 60-baseline delta + the green in-container test:forms/test:a11y).

## Self-Check: PASSED

- Task 1 commit `f01355e` present in git log (verified) — 60 `gallery-*.png` modified, zero source files.
- Gallery baseline count in tree reconciles (gallery-*.png present; the 229 gallery matrix + Phase-1 sentinel baselines share the `__screenshots__/visual` dir).
- This SUMMARY written to `.planning/phases/03-the-nine-forms/03-08-SUMMARY.md`.
- Leftover vite preview server on port 4173 stopped (port confirmed freed).

---
*Phase: 03-the-nine-forms*
*Completed: 2026-12-16*
