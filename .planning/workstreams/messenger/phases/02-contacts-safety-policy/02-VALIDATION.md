---
phase: 2
slug: contacts-safety-policy
status: draft
nyquist_compliant: true
wave_0_complete: true
created: 2026-12-24
---

# Phase 2 — Validation Strategy

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | Vitest 5.1.2 (project `relay`); Python `unittest` inside the pinned Synapse image |
| **Config file** | `services/relay/vitest.config.ts`; `services/relay/vitest.integration.config.ts` (both exist) |
| **Quick run command** | `pnpm test:relay` |
| **Full suite command** | `pnpm lint && pnpm typecheck && pnpm boundaries && pnpm test:relay` |
| **Integration command** | `pnpm test:messenger:integration` (own Compose project, removed afterwards; also runs the Python tests) |

## Sampling Rate

- After every task commit: full suite command
- At the end of plans 02 to 07, 09 and 10: integration command
- Before `/gsd-verify-work`: both green

## Per-Requirement Verification Map

| Requirement | Secure behavior | Plan | Test type | Command | Status |
|---|---|---|---|---|---|
| MSG-155 | Invite works once, expires, is revocable, and needs confirmation | 02, 03 | unit + Postgres | both | passed 2026-12-24 |
| MSG-155 | Others see only the name typed for messaging | 02, 03, 09 | unit + integration | both | passed 2026-12-24 |
| MSG-155 | One answer for every refused redemption; no account data leaks | 03 | unit | `pnpm test:relay` | passed 2026-12-24 |
| MSG-155 | Direct Matrix calls cannot create, invite, join or send without contact | 05, 06, 09 | integration | `pnpm test:messenger:integration` | passed 2026-12-24 |
| MSG-155 | Every refused createRoom variant leaves no room | 05, 06 | unittest + integration | `pnpm test:messenger:integration` | passed 2026-12-24 |
| MSG-155 | No free text in any membership event or redaction | 05, 06 | unittest + integration | `pnpm test:messenger:integration` | passed 2026-12-24 |
| MSG-155 | No plain messages; strangers get no to-device message | 05, 06, 09 | unittest + integration | `pnpm test:messenger:integration` | passed 2026-12-24 |
| MSG-156 | Block refuses at once, before the room job runs, room keys included | 09 | integration | `pnpm test:messenger:integration` | passed 2026-12-24 |
| MSG-156 | To-device stops at a block; 200 on refusal, 503 without the relay | 01, 05, 06, 09 | unit + unittest + integration | both | passed 2026-12-24 |
| MSG-156 | Block ends the direct room, also after an outage | 04 | unit + integration | both | passed 2026-12-24 |
| MSG-156 | The blocked person sees the same as after a removal (except D-45) | 02, 03, 09 | unit + integration | both | passed 2026-12-24 |
| MSG-156 | Accept against block has one safe result | 02 | Postgres | `pnpm test:messenger:integration` | passed 2026-12-24 |
| MSG-158 | No allowed band, no session; minors off ends sessions | 03, 09 | unit + integration | both | passed 2026-12-24 |
| MSG-158 | Every band pair and method follows the table | 01, 02, 09 | unit + Postgres + integration | both | passed 2026-12-24 |
| MSG-158 | 18+ to younger stops messaging until review; so does an answer under 13 from an account with a band | 02, 03, 09 | unit + integration | both | passed 2026-12-24 |
| MSG-159 | Stored report equals the submitted bytes | 07 | unit | `pnpm test:relay` | passed 2026-12-24 |
| MSG-159 | Every read leaves a record; the app role cannot select | 07, 09 | unit + Postgres | both | passed 2026-12-24 |
| MSG-159 | Report text in no log and no readable column | 07, 09 | unit + integration | both | passed 2026-12-24 |
| MSG-159 | No purge before 180 days after closure, none under a hold | 07 | unit + Postgres | both | passed 2026-12-24 |
| Phase 1 | Flag off is unchanged | 10 | unit | `pnpm test:relay` | passed 2026-12-24 |

## Wave 0 Requirements

The Phase 1 harness covers most needs. Each item is created by the plan that first uses it, before the code it tests.

- [x] Shared cases for both safety stores, `safety-store-cases.ts` (plan 02)
- [x] Rooms, sync and account data in `fake-matrix.ts` (plan 04)
- [x] `createRoomBody`, `encryptedEvent` in `support.ts` (plan 04)
- [x] Stub modes `deny_send` and `deny_to_device` (plan 05)
- [x] `useRealRelay` (plan 09)

## Manual-Only Verifications

| Behavior | Why manual | Who |
|---|---|---|
| Bands, pair rules, launch countries, under-13 retries | Legal question | H-5 |
| A blocked person may infer a block in a group with a minor (D-45) | Safety choice | Product owner |
| Owner of the report queue, safety role | Staffing | H-6 |
| 180 days, length of a legal hold | Legal question | H-7 |
| Registration for child-safety reporting, and when a report counts as knowledge | Legal question | Counsel |

None blocks the code. All block a launch.

**Approval:** pending
