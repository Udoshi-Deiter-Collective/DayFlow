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
| **Database command** | `pnpm test:relay:database` (all relay tests with a throwaway Postgres 17 and Redis 7; also the CI job `relay-database`) |
| **Integration command** | `pnpm test:messenger:integration` (own Compose project, removed afterwards; also runs the Python tests) |

## Sampling Rate

- After every task commit: full suite command
- At the end of plans 02 to 07 and 09 to 12: integration command
- Before `/gsd-verify-work`: both green
- **Before merging to main:** the integration command, run by hand on the commit that is merged, with exit 0. CI does not run it, because it starts a whole homeserver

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
| MSG-156 | In a group that holds only two people, a block or a removal stops messages both ways at once, and the job leaves it (D-56) | 11 | unit + integration | both | passed 2026-12-24 |
| MSG-156 | Once the contact has ended, nobody can be brought into a group that holds only two people, also before the job runs (D-60) | 12 | unit + integration | both | passed 2026-12-24 |
| MSG-155 | A device message to another person holds only what an encrypted client sends (D-61) | 12 | unittest + integration | `pnpm test:messenger:integration` | passed 2026-12-24 |
| MSG-156 | A group of three adults goes on after a removal (D-56) | 11 | unit + integration | both | passed 2026-12-24 |
| MSG-156 | Slow or failing jobs of one person hold up neither others nor a new block (D-59) | 11 | unit + Postgres | both | passed 2026-12-24 |
| MSG-156 | No contact, invite or block route in any request log (D-58) | 11 | unit + integration | both | passed 2026-12-24 |
| MSG-156 | The blocked person sees the same as after a removal and an ordinary leave, and gets the same answers before the job has run (D-62) | 02, 03, 09, 13 | unit + integration | both | passed 2026-12-24 |
| MSG-156 | Whoever blocks leaves every shared group, whatever the ages, and nobody can bring the two together again (D-62) | 13 | unit + unittest + integration | both | passed 2026-12-24 |
| MSG-156 | Of an adult and a minor, whichever ends the contact leaves their groups, and the other is refused nothing (D-62) | 13 | unit + integration | both | passed 2026-12-24 |
| MSG-156 | Accept against block has one safe result | 02 | Postgres | `pnpm test:messenger:integration` | passed 2026-12-24 |
| MSG-158 | No allowed band, no session; minors off ends sessions | 03, 09 | unit + integration | both | passed 2026-12-24 |
| MSG-158 | Every band pair and method follows the table | 01, 02, 09 | unit + Postgres + integration | both | passed 2026-12-24 |
| MSG-158 | A change to or from 18+ stops messaging until review; so does an answer under 13 from an account with a band (D-55) | 02, 03, 09, 11 | unit + Postgres + integration | both | passed 2026-12-24 |
| MSG-158 | Only an admin changes a band that an admin has set (D-54) | 11 | unit + Postgres + integration | both | passed 2026-12-24 |
| MSG-159 | Stored report equals the submitted bytes | 07 | unit | `pnpm test:relay` | passed 2026-12-24 |
| MSG-159 | No message is refused in a report for what it says; the largest report fits (D-57) | 11 | unit + integration | both | passed 2026-12-24 |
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
| A third person may infer a block, because an invitation is refused (D-62) | Safety choice, decided 2026-12-24 | Product owner |
| In a group of three or more adults, messages go on after a removal (D-56) | Safety choice, decided 2026-12-24 | Product owner |
| Deputy for the report queue, contact address, safety role | Staffing | H-6 |
| Proxy log and web application firewall in front of the relay | Host configuration | Phase 8 |
| 180 days, length of a legal hold | Legal question | H-7 |
| Registration for child-safety reporting, and when a report counts as knowledge | Legal question | Counsel |

None blocks the code. All block a launch.

**Approval:** pending
