---
phase: 1
slug: homeserver-sessions
status: draft
nyquist_compliant: true
wave_0_complete: true
created: 2026-12-24
---

# Phase 1 — Validation Strategy

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 5.1.2 (project `relay`); Python `unittest` inside the pinned Synapse image |
| **Config file** | `services/relay/vitest.config.ts`; `services/relay/vitest.integration.config.ts` (Wave 0) |
| **Quick run command** | `pnpm test:relay` |
| **Full suite command** | `pnpm lint && pnpm typecheck && pnpm boundaries && pnpm test:relay` |
| **Integration command** | `pnpm test:messenger:integration` (own Compose project, removed afterwards) |

## Sampling Rate

- After every task commit: full suite command
- After every wave from the one that adds the harness: integration command
- Before `/gsd-verify-work`: both green

## Per-Requirement Verification Map

| Requirement | Secure behavior | Test type | Command | Status |
|---|---|---|---|---|
| MSG-151 | Only approved devices get a session; no JWT in the response; flag off is 404 | unit | `pnpm test:relay` | passed 2026-12-24 |
| MSG-151 | Synapse offers no usable public login; proxy rules block login, register, admin and internal paths | integration | `pnpm test:messenger:integration` | passed 2026-12-24 |
| MSG-152 | Every revocation path queues; retry, 429, outage and ordering races hold | unit | `pnpm test:relay` | passed 2026-12-24 |
| MSG-152 | Tokens fail within 60 s of revocation, including after a Synapse restart; triggers and RLS hold | integration | `pnpm test:messenger:integration` | passed 2026-12-24 |
| MSG-153 | Random identifiers; new device ID after revocation; log canary | unit | `pnpm test:relay` | passed 2026-12-24 |
| MSG-154 | Closed configuration asserted and probed live | unit + integration | both | passed 2026-12-24 |
| MSG-157 | Module and relay endpoint deny on every failure | unittest + integration | both | passed 2026-12-24 |

## Wave 0 Requirements

- [x] Integration harness: Compose override, controllable stub policy service, runner script
- [x] `services/relay/vitest.integration.config.ts`
- [x] Python test directory in `deploy/synapse/dayflow_policy/`
- [x] Messenger environment helper in `services/relay/src/test-helpers.ts`

## Manual-Only Verifications

None in this phase.

**Approval:** pending
