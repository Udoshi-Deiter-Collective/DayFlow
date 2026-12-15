---
phase: 2
slug: signals-store-keyless-data
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-12-15
---

# Phase 2 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (workspace glob config from Phase 1) |
| **Config file** | `vitest.config.ts` (root workspace glob — new packages slot in) |
| **Quick run command** | `pnpm vitest run --project <package>` (scoped to touched package) |
| **Full suite command** | `pnpm test` |
| **Estimated runtime** | ~60 seconds |

---

## Sampling Rate

- **After every task commit:** Run the scoped quick command for the touched package
- **After every plan wave:** Run `pnpm test`
- **Before `/gsd-verify-work`:** Full suite must be green plus `pnpm check` (lint + typecheck + build)
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| (filled by planner — one row per task) | | | SIG-01..05, CONN-01, CONN-02 | | | | | | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] `packages/store` and `packages/connectors` gain `package.json` + `tsconfig.json` + vitest wiring (pnpm ignores README-only dirs today)
- [ ] Six-fixture skeletons per connector (`ok/empty/malformed/rate-limited/late-arrival/skewed-clock`)
- [ ] Rebuild-equivalence harness (drop + rebuild + hash compare) available before derivation tasks land

*Existing Phase 1 infrastructure (vitest, Biome, Playwright, CI) covers the rest.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Inspector hash-match verdict visible | SIG-01 | Human-checkable UAT surface per CONTEXT D-04 | Open inspector, click drop-and-rebuild, verify hash verdict shows match |
| Live connector fetch against real providers | CONN-01 | Network/CORS behavior can't run in CI | Add a source, click fetch-now, verify signals appear with correct ages |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
