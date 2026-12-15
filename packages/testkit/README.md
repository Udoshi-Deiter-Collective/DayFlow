# @widgethub/testkit

The replay runner, synthetic signal generators, and golden snapshots. Home of the replay corpus —
consented, anonymized, multi-month signal histories with human-labeled "what should have been at the
top" annotations. Corpus contents are never committed (see `.gitignore`).

## Boundary rule

`testkit` depends on `core` types and the store/engine it exercises; it imports no app and ships no
production code. The replay corpus's consent is separate from telemetry consent — explicit,
compensated, revocable. Enforced by `dependency-cruiser` (plan 02).

## Filled in

Phases 4 and 6 — synthetic generators and golden snapshots in Phase 4; the replay runner and the
corpus-collection program in Phase 6. Corpus collection is calendar-gated and starts early.
