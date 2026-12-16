---
phase: 3
slug: the-nine-forms
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-12-16
---

# Phase 3 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest 5.1.2 (unit), Playwright 1.66.0 (visual regression + axe 4.14.1) |
| **Config file** | see RESEARCH.md Validation Architecture — packages/forms gets its own vitest config; Playwright runs in the pinned container from Phase 1 |
| **Quick run command** | `pnpm --filter @widgethub/forms test` |
| **Full suite command** | `pnpm test && pnpm exec playwright test` (visual matrix + axe gallery) |
| **Estimated runtime** | ~60 seconds unit; visual matrix longer (container) |

---

## Sampling Rate

- **After every task commit:** Run `pnpm --filter @widgethub/forms test`
- **After every plan wave:** Run full suite (unit + typecheck + lint gates)
- **Before `/gsd-verify-work`:** Full suite must be green, including visual-regression matrix and axe gallery
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

*To be filled by the planner — one row per task.*

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 3-01-01 | 01 | 1 | FORM-01 | — | N/A | unit | `pnpm --filter @widgethub/forms test` | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `packages/forms` test scaffolding (vitest config + first spec stubs for the form union typecheck gate)
- [ ] Visual-regression matrix harness (tiers × themes × CVD × reduced-motion) reusing the pinned Playwright container
- [ ] axe form-gallery harness reusing the Phase 2 axe pattern

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Forecast-vs-measurement distinguishability "at a glance" | FORM-05 | Perceptual judgment beyond pixel assertions | Open form gallery, compare forecast and measured marks in all four themes |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
