# @widgethub/core

Pure TS. No DOM, no network, no I/O. Zero runtime deps. Houses the salience engine: signals,
metrics, baseline, salience scoring + damping, layout solver, rules/alerts, and board time.

## Boundary rule

> `core` **may import** nothing from the repo. It **must not** have any runtime dependency — it runs
> in a worker, on mobile, and in Node. (CONTRIBUTING.md §3)

Enforced two ways: `packages/core/tsconfig.json` sets `lib: ["ES2022"]` + `types: []` so the DOM,
`fetch`, storage, and Node builtins are unreachable identifiers; `dependency-cruiser` (plan 02) fails
CI on any repo import.

## Filled in

Phases 1, 2, and 4 — the clock/entropy ports land in Phase 1; signals/metrics/baseline in Phase 2;
salience/layout/rules in Phase 4.
