---
phase: 02-contacts-safety-policy
plan: 08
subsystem: docs
tags: [messenger, safety, reports, privacy, known-limits, synapse]

requires:
  - phase: 02-05
    provides: "The policy module and its contract"
  - phase: 02-06
    provides: "Findings from the attacks on the live server"
  - phase: 02-07
    provides: "Reports, the record of openings, holds and the purge"
provides:
  - "The exception for reports in PRD 15.5, DF-161, MSG-161 and the messenger plan"
  - "Known limits in deploy/synapse/README.md"
  - "A module README that matches the code"
affects: [02-09, 02-10, phase-4, phase-8]

tech-stack:
  added: []
  patterns: []

key-files:
  created: []
  modified:
    - docs/DayFlow-PRD.md
    - docs/DayFlow-Messenger-Plan.md
    - .planning/workstreams/messenger/REQUIREMENTS.md
    - deploy/synapse/README.md
    - deploy/synapse/dayflow_policy/README.md

key-decisions:
  - "Known limits lists every limit reported by plans 02-01 to 02-07 that an operator should know, not only the eight in the plan"

requirements-completed: []

completed: 2026-12-24
---

# Phase 2 Plan 08: Exception for reports and known limits Summary

**The PRD now says that reports are the one place where message text reaches DayFlow, and the homeserver's README lists 31 limits that an operator should know**

Only documents changed. MSG-156 and MSG-159 are not marked complete: the live matrix is plan 02-09, and the preview on the screen is Phase 4. ADR-0015 and Amendment A2 are still proposed.

## Commits

1. **Task 1: The exception for reports** - `542bedb`
2. **Task 2: Module README and known limits** - `64a0632`

## Verification

| Check | Result |
|---|---|
| Task 1 and Task 2 verify commands | Exit 0 |
| `lint`, `typecheck`, `boundaries` before both commits | Exit 0 |
| Removed lines in the PRD diff | 1 (at most 2 allowed) |
| New ticked boxes | None |
| Changes under `services` or to the module's Python files | None |
| "Known limits" has 8 bullets | **Not met on purpose: 31**, see deviation 1 |

No tests were run, because no code changed. The statements were compared with the module, the relay, migrations 008 and 009, and the Apache files by reading.

## Deviations

1. **31 limits instead of 8**, in five groups. The orchestrator asked for all limits from 02-01 to 02-07 and STATE.md.
2. **The module replaces four private methods and calls two more**, not two as the plan says. The README names them.
3. **D-39 is worded more exactly.** The database password gives the encrypted report without a record. Reading it also needs the relay's master key.
4. **The PRD also says that an open report is not deleted.** Otherwise "180 days" would promise too much.
5. **"Turning the messenger off" was corrected.** It named only the revocation worker. The room cleanup and the report purge stop too, and nothing new can be sent.
6. **The stop rule in the messenger plan** said "any plaintext reaches a server". It now leaves out reports.
7. **The upgrade section** names the live tests and the two canaries.

## Statements the code does not confirm

- **Single process.** The configuration starts no workers and the tests use one process. That the group limit and the guard would fail with more was not tested. The README says only that they were built and tested for one.
- **Synapse logs the path of a request that fails inside it.** This comes from a test run in 02-06. It was not repeated here.
- **Database backups keep deleted reports.** This follows from how backups work. No backup job for the messenger exists yet.
- **An event already on its way may still arrive** (D-36). No test shows it.
- **"Only an authorised administrator"** in the PRD means every DayFlow admin today (H-6). The README says so.

## Other documents that do not match yet

These were left alone, because the plan does not cover them. A person should decide on them with H-1.

- **ADR-0015** says that the relay "never receives message content or keys" (item 5) and stores "never messages". It does not mention reports. It also calls Synapse "unmodified", while the module replaces four of its methods at run time.
- **PRD 18.6** calls a block "complete and quiet". D-30 and D-45 limit both.
- **PRD 13.8** says that reports are restricted to the safety role. That role does not exist yet.
- **PRD 15.5** lists what the operator can see, but not the messaging name, the age band or blocks.

## Self-Check: PASSED
