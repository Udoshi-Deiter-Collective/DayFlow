# @widgethub/store

SQLite schema, migrations, queries, and retention/GC. `signal` is the only source of truth;
`metric_sample` and `baseline` are caches, fully rebuildable — a rebuild is byte-identical.

## Boundary rule

`store` depends on `core` types for the Signal envelope and imports no app. Migrations are
forward-only, versioned, idempotent, with a pre-migration backup. Enforced by `dependency-cruiser`
(plan 02).

## Filled in

Phase 2 — the signal envelope, SQLite store (wa-sqlite/OPFS on web), migrations, and retention/GC.
