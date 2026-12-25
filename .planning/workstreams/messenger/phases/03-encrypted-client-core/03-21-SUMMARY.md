---
phase: 03-encrypted-client-core
plan: 21
subsystem: messenger
tags: [interface, routing, playwright]
provides:
  - "screenFor(facts): the table 'Which screen opens' as code"
  - "Field, ErrorLine, Dialog closeOnBackdrop, icon triangle-alert"
  - "The states page on 4174 (apps/web/e2e/messenger-states)"
affects: [03-22, 03-23, 03-24, 04-04]
requirements-completed: []
completed: 2026-12-24
---

# Phase 3 Plan 21: Shared Interface and Routing Summary

**One pure function decides which screen opens, and screens can be tested without a server**

Commits: `fce8a89` (shared pieces, states page), `0ede9a8` (routing).

## Evidence
- `routing.ts`: 84 tests, 100% branch coverage, three properties with 5,000 runs each.
- Encrypted sync: its browser and unit tests pass and are unchanged since `8317ca8`. The DOM of `Field` without the new options is compared as text.
- With a foreign server on 4173 or on 4174, Playwright stops before the first test. Tried both.
- Initial chunks have grown by 162 of 1,024 bytes since the messenger began (90 before this plan). `messenger-states` is in no file of the product build.

## Decisions
1. `Resume` is declared in `routing.ts`, because plan 03-12 adds it to the package later. It should then be imported.
2. A void record (`obsolete`) goes on at row 8a, not 9, so that a running wait is not skipped.
3. If anything needed is unknown, a record gives U1, K5 or K6 by its path. K1, T1, I1 and L2 never open on unknown facts.
4. `wait: 'unknown'` gives U1 on a device without its keys, also where the key could be entered, as the plan says.
5. `{ id: 'load' }` means that the package must open first. If that fails, the caller sets `real` and `resume` to `no_answer`, or it stays at `load`.
6. The states page is built and then served, and has a `tsconfig.json` of its own in the root references.

## Bookmarked
- A local preview on 4173 must be stopped before browser tests; before, it was reused without a word.

## Self-Check: PASSED
