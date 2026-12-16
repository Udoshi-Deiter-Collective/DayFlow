---
phase: 03-the-nine-forms
plan: 05
subsystem: ui
tags: [alpha-demo, design-md, palette-gate, raw-color-scan, vanilla-js]

# Dependency graph
requires:
  - phase: 02 (sentinel/store + alpha orbit demo surface)
    provides: the in-flight alpha orbit demo (orbit.css/index.html/orbit.js/board.js/briefing.js) and the raw-color palette gate this plan reconciles
provides:
  - Narrow, documented exclusion of apps/web/public/alpha/** from the raw-color scan (SCAN_EXCLUDED_PREFIXES in scripts/scan-raw-colors.mjs)
  - docs/alpha-demo-design.md recording the separate-surface ruling and the 2026-12-16 "DESIGN.md governs" ruling
  - Human-verified conformance of the alpha demo to the current DESIGN.md (midnight/oat palette, Source Sans 3, 3D sphere, reserved #FF5036 accent)
affects: [alpha demo, palette validator, any future DESIGN.md-governed surface]

# Tech tracking
tech-stack:
  added: []
  patterns: ["Separate-surface scope rule: non-Lumen surfaces are excluded from the Lumen palette gate by a named, dated, documented prefix — never by weakening the gate"]

key-files:
  created: [docs/alpha-demo-design.md]
  modified: [scripts/scan-raw-colors.mjs]

key-decisions:
  - "USER RULING 2026-12-16: DESIGN.md (current, in-repo) governs the alpha surface; PLAN.md Task 2's literal acceptance greps (four-color flat palette, Barlow Semi Condensed, 2D interrupted ellipses) were stale against it and were discarded"
  - "Scan exclusion kept narrow: ONLY apps/web/public/alpha/ — apps/web/src/** and packages/** remain fully gated"

patterns-established:
  - "Separate surface: the alpha demo defines its OWN local CSS custom properties, never --wh-* tokens, and never imports @widgethub/forms or @widgethub/tokens"

requirements-completed: []

# Metrics
duration: ~8min (agent time across initial + continuation runs)
completed: 2026-12-16
---

# Phase 3 Plan 05: Alpha Demo / DESIGN.md Reconciliation Summary

**Raw-color gate narrowly excludes the DESIGN.md-governed alpha surface with a documented scope ruling; the demo itself was audited section-by-section against the current DESIGN.md, found already conformant (zero code changes), and human-approved**

## Performance

- **Duration:** ~8 min agent execution (plus a user decision checkpoint and a human-verify checkpoint)
- **Completed:** 2026-12-16
- **Tasks:** 3 (2 auto + 1 human-verify checkpoint)
- **Files modified:** 2

## Accomplishments
- `scripts/scan-raw-colors.mjs` gained `SCAN_EXCLUDED_PREFIXES = ['apps/web/public/alpha/']` with a dated inline rationale; both Scan A (raw colors) and Scan B (dangling token refs) skip the alpha surface; `pnpm validate:palette` exits 0 (four Lumen themes PASS, 0 raw hits)
- `docs/alpha-demo-design.md` records the separate-surface ruling: the alpha demo is governed by DESIGN.md, excluded from the Lumen gate by the named rule, and forbidden from importing the forms grammar or `--wh-*` tokens
- Section-by-section audit of the alpha surface against the current DESIGN.md: palette roles (midnight `#101521` scanning surface / oat `#EDECE2` type / paper reading view / 24-color categorical set / `#FF5036` reserved to main button + one changed phrase), Source Sans 3 400/600 via @font-face, rotatable 3D sphere with reduced-motion instant-settle, no gradients/shadows/glows, XSS-safe rendering (`esc()` + https-only URL gating) — **all already conformant; no code changes required**
- Human-verify checkpoint passed: user inspected the preview at http://127.0.0.1:4173/ and approved on 2026-12-16

## Task Commits

1. **Task 1: Reconcile alpha surface with palette gate + record scope ruling** — `d02e0f7` (chore)
2. **Task 2: Audit/finish alpha surface against current DESIGN.md (ruling applied)** — `403d4ea` (docs — scope doc updated with the ruling; no code changes needed)
3. **Task 3: Human verify** — approved by user, no commit

## Files Created/Modified
- `scripts/scan-raw-colors.mjs` — narrow alpha-surface exclusion from both scans, with dated rationale comment
- `docs/alpha-demo-design.md` — separate-surface scope record + 2026-12-16 ruling

## Decisions Made
- **DESIGN.md governs (user ruling, 2026-12-16):** the plan's Task 2 literals were written against an older DESIGN.md draft; executing them would have regressed a conformant surface. The plan's intent-level requirements (reserved accent, @font-face wiring, no forbidden effects, reduced-motion, no token/forms leakage, XSS-safe text) were verified and all hold.

## Deviations from Plan

**1. [Rule 4 — Architectural conflict, user-ruled] PLAN.md Task 2 contradicted its own normative spec**
- **Found during:** Task 2 (restyle)
- **Issue:** Task 2's acceptance greps demanded a four-color flat palette (`#101012`/`#F3F0E9`/`#747479`), Barlow Semi Condensed headlines, and two 2D interrupted elliptical orbit paths. The current repo DESIGN.md mandates midnight/oat + categorical palette, Source Sans 3 throughout, and a rotatable 3D sphere — and explicitly states a flat pair of ellipses fails the interaction. The surface already implemented the current spec.
- **Resolution:** Execution paused at a decision checkpoint; user ruled "DESIGN.md governs". Task 2 became a verify-and-finish audit against the current spec instead of a literal restyle. No regression was performed.
- **Verification:** `pnpm validate:palette` exit 0; `pnpm --filter @widgethub/web build` exit 0; human-verify approved.

**Total deviations:** 1 (Rule 4, user-ruled)
**Impact on plan:** Plan intent (a DESIGN.md-conformant alpha demo + reconciled palette gate) fully delivered; the stale literal criteria were discarded by explicit user ruling. No scope creep.

## Issues Encountered
- A stale vite preview server from a prior session's agent worktree held port 4173 during checkpoint verification; the orchestrator killed it and restarted the preview from the main tree.

## User Setup Required
None — no external service configuration required.

## Next Phase Readiness
- The palette gate is green with the alpha surface excluded by a named rule — Plans 03-02/03-03/03-04 (Lumen forms, gallery, visual gates) proceed under the fully-gated Lumen token system, unaffected by the alpha surface.

---
*Phase: 03-the-nine-forms*
*Completed: 2026-12-16*
