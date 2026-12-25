---
phase: 03-encrypted-client-core
plan: 02
subsystem: messenger
tags: [messenger, matrix-js-sdk, boundaries]
provides:
  - "packages/messenger with the whole interface in contract.ts"
  - "Boundary rule matrix-sdk-only-in-messenger"
affects: [03-03, 03-04, 03-05]
requirements-completed: []
completed: 2026-12-24
---

# Phase 3 Plan 02: Package and Its Boundary Summary

**`@dayflow/messenger` holds the interface without any SDK type, and is the only package that may import the Matrix SDK**

Commits: `8560d9f` (package and interface), `562ed68` (boundary rule).

## Evidence
- Boundary fixtures: the new case failed before the rule existed. Now it reports `matrix-js-sdk`, `@matrix-org/*` and a second file beside the one exception, and nothing else.
- `lint`, `typecheck`, `boundaries`, `security:deps`, projects `messenger`, `boundaries` and `relay`: exit 0.

## Deviations
1. `matrix-js-sdk` stays a dev dependency of the root as well: `key-queries.itest.ts` cannot resolve it otherwise. The plan allowed this; a test checks both versions and that no other manifest has it.
2. `OpenResult` takes the client's type as a parameter, so that `createMessengerClient` can return only what exists so far without functions that throw.
3. The contract already has the members that plans 06, 07, 18 and 19 add to `keys` and `trust`. `resume` (plan 12) is not in it, because that plan comes later.
4. `content-type` is in `onlyBuiltDependencies` with a review note (author-side `prepare` only).
5. MSG-150 is not marked as complete; plans 03-02 to 03-04 cover only parts of it.

In commit `8560d9f` alone, `pnpm install --frozen-lockfile` fails, because `apps/web/package.json` follows in the next commit.

## Self-Check: PASSED
