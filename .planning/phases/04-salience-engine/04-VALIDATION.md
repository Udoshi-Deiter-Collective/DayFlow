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

> Populated from RESEARCH.md §Validation Architecture (requirement→test map). Every plan task maps to a row.

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 01-1 | 04-01 | 1 | ENG-01, ENG-02 | T-04-01 | deterministic fixtures; term-order SSOT | typecheck | `pnpm --filter @widgethub/core exec tsc -b --force` | ❌ W0 | ⬜ pending |
| 01-2 | 04-01 | 1 | ENG-01 | T-04-01 | injected-entropy fixtures (no Math.random/Date.now) | lint+typecheck | `pnpm --filter @widgethub/core exec tsc -b --force && pnpm lint` | ❌ W0 | ⬜ pending |
| 01-3 | 04-01 | 1 | QUAL-03 | T-04-02 | coverage gate not silently dropped | coverage | `pnpm --filter @widgethub/core test -- --run --coverage` | ❌ W0 | ⬜ pending |
| 02-1 | 04-02 | 2 | ENG-01 | T-04-04 | 1e-9 fixed-order f64 sum (no reduce) | unit+property | `pnpm --filter @widgethub/core test -- --run src/salience/components.test.ts src/salience/score.test.ts` | ❌ W0 | ⬜ pending |
| 02-2 | 04-02 | 2 | ENG-07, ENG-08 | T-04-05, T-04-06 | anti-filter-bubble floor; override precedence | property | `pnpm --filter @widgethub/core test -- --run src/salience/overrides.test.ts` | ❌ W0 | ⬜ pending |
| 03-1 | 04-03 | 2 | TUNE-01 | T-04-09 | ±0.08 clamp under extreme input | unit+property | `pnpm --filter @widgethub/core test -- --run src/tuning/types.test.ts src/tuning/resolve.test.ts src/tuning/sliders.test.ts` | ❌ W0 | ⬜ pending |
| 03-2 | 04-03 | 2 | TUNE-01 | T-04-07, T-04-08 | WH-TUNE-v1 allowlist decode + PII strip (fuzz) | unit+property | `pnpm --filter @widgethub/core test -- --run src/tuning/ledger.test.ts src/tuning/codec.test.ts` | ❌ W0 | ⬜ pending |
| 03-3 | 04-03 | 2 | TUNE-01 | T-04-10, T-04-11 | migration v3 byte-identical rollback; parameterized SQL | unit | `pnpm --filter @widgethub/store test -- --run` | ✅ extend | ⬜ pending |
| 04-1 | 04-04 | 3 | ENG-03, ENG-04 | T-04-12, T-04-13, T-04-14 | state-threaded damping; focus-lock gate; move budget | unit | `pnpm --filter @widgethub/core test -- --run src/damping/` | ❌ W0 | ⬜ pending |
| 04-2 | 04-04 | 3 | ENG-05 | T-04-15 | exactly-one-hero at every breakpoint | unit+property | `pnpm --filter @widgethub/core test -- --run src/layout/solve.test.ts` | ❌ W0 | ⬜ pending |
| 05-1 | 04-05 | 3 | TUNE-02 | T-04-19 | bounded ≤0.15 boost; confirmation-gated recipes | unit | `pnpm --filter @widgethub/core test -- --run src/rules/recipes.test.ts` | ❌ W0 | ⬜ pending |
| 05-2 | 04-05 | 3 | TUNE-02 | T-04-20 | 21-day EWMA; chronotype ≥4 switches; deterministic | unit | `pnpm --filter @widgethub/core test -- --run src/tuning/affinity.test.ts src/tuning/chronotype.test.ts` | ❌ W0 | ⬜ pending |
| 05-3 | 04-05 | 3 | TUNE-02 | T-04-16, T-04-17, T-04-18 | lockedKnob + >2.5σ/T1+ immunity; replay-gated bounds | property | `pnpm --filter @widgethub/core test -- --run src/tuning/calibrator.test.ts` | ❌ W0 | ⬜ pending |
| 06-1 | 04-06 | 4 | ENG-02, ENG-06, ENG-10 | T-04-21, T-04-23, T-04-25 | byte-identical replay + golden; populated cold start; late-arrival non-anomaly | golden+unit | `pnpm --filter @widgethub/core test -- --run src/engine/` | ❌ W0 | ⬜ pending |
| 06-2 | 04-06 | 4 | ENG-09 | T-04-22 | reported bench artifact + enforced op-count proxy (no fake R1 gate) | benchmark+gate | `pnpm build && node scripts/engine-bench.mjs && node scripts/check-perf-budgets.mjs` | ❌ W0 | ⬜ pending |
| 06-3 | 04-06 | 4 | QUAL-03 | T-04-24 | full five-dir ≥95% branch gate enforced in CI | coverage gate | `pnpm --filter @widgethub/core test -- --run --coverage && pnpm lint && pnpm typecheck` | ❌ W0 | ⬜ pending |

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
