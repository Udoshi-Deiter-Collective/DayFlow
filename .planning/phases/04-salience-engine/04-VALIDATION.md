---
phase: 04
slug: salience-engine
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-12-16
---

# Phase 04 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (workspace-pinned) + fast-check@4.3.0 + @vitest/coverage-v8@5.1.2 |
| **Config file** | packages/core/vitest.config.ts (coverage thresholds added this phase per QUAL-03) |
| **Quick run command** | `pnpm --filter @widgethub/core test -- --run` |
| **Full suite command** | `pnpm typecheck && pnpm test -- --run && pnpm validate:palette` |
| **Estimated runtime** | ~60 seconds |

---

## Sampling Rate

- **After every task commit:** Run `pnpm --filter @widgethub/core test -- --run`
- **After every plan wave:** Run `pnpm typecheck && pnpm test -- --run && pnpm validate:palette`
- **Before `/gsd-verify-work`:** Full suite must be green, including the new ≥95% branch-coverage gate on salience/layout/baseline/rules/tuning
- **Max feedback latency:** 90 seconds

---

## Per-Task Verification Map

> To be filled by the planner: every plan task maps to a row. Populated from RESEARCH.md §Validation Architecture (requirement→test map).

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| (planner fills) | | | ENG-01..10, QUAL-03, TUNE-01..02 | | | unit/property/bench | | ❌ W0 | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] Coverage thresholds wired into packages/core vitest config (branch ≥95% on salience/, layout/, baseline/, rules/, tuning/) — currently NO thresholds exist anywhere (verified by research)
- [ ] Deterministic churn-storm fixture generator (seeded, injected clock) — shared by damping + replay tests
- [ ] Golden-layout fixture corpus seed (cross-platform byte-identical check)

*Existing vitest/fast-check infrastructure covers the rest.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| <16ms p95 tick on reference hardware (R1) | ENG (perf) / QUAL | No self-hosted R1 runner exists (CI is ubuntu-latest only — verified 2026-12-16); hosted-runner wall-time is noise | Run seeded micro-bench locally on R1-class hardware; CI carries a reported bench artifact + deterministic op-count proxy gate |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 90s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
