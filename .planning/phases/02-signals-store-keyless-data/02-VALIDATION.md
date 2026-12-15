---
phase: 2
slug: signals-store-keyless-data
status: planned
nyquist_compliant: true
wave_0_complete: false
created: 2026-12-15
updated: 2026-12-15
---

# Phase 2 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest (workspace glob config from Phase 1) + Playwright (opfs-sahpool browser path + inspector a11y) |
| **Config file** | `vitest.config.ts` (root workspace glob — new packages slot in); `apps/web` Playwright for browser |
| **Quick run command** | `pnpm vitest run --project <package>` (scoped to touched package) |
| **Full suite command** | `pnpm test` then `pnpm check` (lint + tsc -b + vite build) |
| **Estimated runtime** | ~60 seconds unit; Playwright inspector spec ~30s |

---

## Sampling Rate

- **After every task commit:** Run the scoped quick command for the touched package
- **After every plan wave:** Run `pnpm test`
- **Before `/gsd-verify-work`:** Full suite must be green plus `pnpm check` (lint + typecheck + build) and the new `integration` CI job
- **Max feedback latency:** 120 seconds

---

## Per-Task Verification Map

| Task ID | Plan | Wave | Requirement | Threat Ref | Secure Behavior | Test Type | Automated Command | File Exists | Status |
|---------|------|------|-------------|------------|-----------------|-----------|-------------------|-------------|--------|
| 01-T1 | 01 | 1 | SIG-01, SIG-03 | T-02-01, T-02-02 | envelope guards reject malformed signals; canonical hash | unit | `pnpm exec vitest run --project core` | ❌ Wave 0 | ⬜ pending |
| 01-T2 | 01 | 1 | SIG-01 (D-01) | T-02-02 | deterministic baseline math; observedAt windowing | unit (property) | `pnpm exec vitest run --project core` | ❌ Wave 0 | ⬜ pending |
| 01-T3 | 01 | 1 | SIG-01, SIG-03 | T-02-03, T-02-04 | supply-chain gates; SHA-pinned CI job | config | `pnpm typecheck && pnpm security:deps && pnpm security:workflows && pnpm audit --audit-level high --prod` | ❌ Wave 0 | ⬜ pending |
| 02-T1 | 02 | 2 | SIG-02, SIG-04 | T-02-06, T-02-11 | idempotent upsert; migration backup+rollback | integration | `pnpm exec vitest run --project store -t "migration" && -t "idempotent"` | ❌ Wave 0 | ⬜ pending |
| 02-T2 | 02 | 2 | SIG-01, SIG-03 | T-02-07, T-02-08 | byte-identical rebuild; late-arrival no phantom | integration | `pnpm exec vitest run --project store -t "rebuild" && -t "late"` | ❌ Wave 0 | ⬜ pending |
| 02-T3 | 02 | 2 | SIG-05 | T-02-09, T-02-10 | per-class GC + rollup; corruption recovery by rebuild | integration | `pnpm exec vitest run --project store -t "retention" && -t "corruption"` | ❌ Wave 0 | ⬜ pending |
| 03-T1 | 03 | 2 | CONN-01, CONN-02 | T-02-15, T-02-17 | pure normalizer; forecast confidence<1; observedAt truth | unit | `pnpm exec vitest run --project connectors -t "open-meteo" && -t "solar"` | ❌ Wave 0 | ⬜ pending |
| 03-T2 | 03 | 2 | CONN-01, CONN-02 | T-02-12, T-02-14 | XML entity-expansion disabled; content-hash idempotency | unit | `pnpm exec vitest run --project connectors -t "rss" && -t "holiday"` | ❌ Wave 0 | ⬜ pending |
| 03-T3 | 03 | 2 | CONN-01, CONN-02 | T-02-13 | bounded RRULE expansion (DoS); certification recorded | unit | `pnpm exec vitest run --project connectors -t "ics"` | ❌ Wave 0 | ⬜ pending |
| 04-T1 | 04 | 3 | CONN-01, CONN-02 | T-02-18, T-02-19, T-02-20 | https-only URL guard; response cap+timeout; backoff breaker | unit | `pnpm exec vitest run -t "transport" && -t "url-guard" && -t "circuit"` | ❌ Wave 0 | ⬜ pending |
| 04-T2 | 04 | 3 | SIG-04, CONN-01 | T-02-24 | opfs-sahpool worker (no COOP/COEP); scheduler conditional req | integration | `pnpm exec vitest run -t "scheduler" && pnpm build` | ❌ Wave 0 | ⬜ pending |
| 04-T3 | 04 | 3 | SIG-02, CONN-01 | T-02-21, T-02-22, T-02-23 | idempotent ingest; opt-in geolocation; no-proxy honest fail | unit | `pnpm exec vitest run -t "ingest" && pnpm boundaries && pnpm typecheck && pnpm build && pnpm lint` | ❌ Wave 0 | ⬜ pending |
| 05-T1 | 05 | 4 | SIG-01, CONN-01 | T-02-26 | token-only UI; XSS-safe React rendering | unit | `pnpm exec vitest run -t "format" && node scripts/scan-raw-colors.mjs && pnpm validate:palette` | ❌ Wave 0 | ⬜ pending |
| 05-T2 | 05 | 4 | SIG-01, SIG-04, SIG-05 | T-02-25, T-02-28 | visible hash verdict; migration-rollback affordance; URL guard inline | unit+build | `pnpm build && node scripts/scan-raw-colors.mjs && pnpm validate:palette && pnpm test:bundle` | ❌ Wave 0 | ⬜ pending |
| 05-T3 | 05 | 4 | SIG-01 | T-02-28 | real opfs boot + hash MATCH + axe zero serious/critical (inspector block in a11y.spec.ts) | e2e (Playwright) | `pnpm exec playwright test --project=a11y` | ❌ Wave 0 | ⬜ pending |
| 05-T4 | 05 | 4 | CONN-01, SIG-02, SIG-03, SIG-04, SIG-05 | T-02-21, T-02-23 | live fetch, CORS honesty, forced-migration rollback (success criterion 5), GC, export — by hand | checkpoint:human-verify | n/a (human UAT; automated proofs in 02-T1/02-T2/05-T3) | n/a | ⬜ pending |

*Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [x] **Plan 02-01 Task 3 IS the Wave 0 scaffold** — `packages/store` + `packages/connectors` gain `package.json` + `tsconfig.json` + vitest wiring; deps installed; `integration` CI job activated; root tsconfig references added (single-writer plan).
- [ ] Six-fixture skeletons per connector (`ok/empty/malformed/rate-limited/late-arrival/skewed-clock`) — created in 02-03 alongside each normalizer (test-first).
- [ ] Rebuild-equivalence harness (drop + rebuild + hash compare) — `rebuildDerived`/`rebuildDigest` in 02-02 Task 2, before retention lands.
- [ ] `node:sqlite` is the store test driver (no `better-sqlite3`, empty `onlyBuiltDependencies` preserved) — decided in 02-01 Task 3.
- [ ] `fast-check` devDep for property tests — installed in 02-01 Task 3 (single writer).

*Existing Phase 1 infrastructure (vitest, Biome, Playwright, CI 10-job suite) covers the rest. The `integration` job is the one new required CI suite this phase activates.*

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Inspector hash-match verdict visible | SIG-01 | Human-checkable UAT surface per CONTEXT D-04 (automated proof in 05-T3 Playwright) | Open inspector, click drop-and-rebuild, verify the verdict badge shows MATCH with identical digests |
| Live connector fetch against real providers | CONN-01 | Network/CORS behavior can't run in CI (perishable default set) | Add a source, click fetch-now, verify signals appear with correct ages; fetch again → no duplicates |
| CORS-blocked feed fails honestly, no proxy | D-08 | Live CORS wall; verify in the network tab | Add a known-blocked feed (e.g. BBC RSS); confirm `stalled` + plain reason; confirm no proxy request |
| City search without geolocation prompt | D-07 | Browser permission behavior | Add weather via city search; confirm no geolocation prompt unless "use my location" clicked |
| Forced migration failure rolls back, DB intact | SIG-04 (ROADMAP success criterion 5) | Must be hand-demonstrable per D-04 (automated proof in 02-T1 store migration test) | Click "Simulate migration failure (rollback test)" in the Rebuild panel; confirm the verdict reads rolled-back-cleanly with user_version unchanged and the inspector still opens |

---

## Validation Sign-Off

- [x] All tasks have `<automated>` verify or are the human-verify checkpoint (05-T4) whose automated proofs live in 02-T2/05-T3
- [x] Sampling continuity: no 3 consecutive tasks without automated verify
- [x] Wave 0 covers all MISSING references (02-01 Task 3 is the scaffold; fixtures/harness land test-first in their plans)
- [x] No watch-mode flags
- [x] Feedback latency < 120s
- [x] `nyquist_compliant: true` set in frontmatter

**Approval:** approved (planner)
