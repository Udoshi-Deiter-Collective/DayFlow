# @widgethub/forms

The nine forms: a platform-agnostic form tree plus SVG/Canvas renderers. No charting library enters
the dependency tree (ADR-0006); pie, donut, and dual-axis forms do not exist (ADR-0009).

## Boundary rule

> `forms` **may import** `core` types and `tokens`. It **must not** import `ui`. (CONTRIBUTING.md §3)

Enforced by `dependency-cruiser` (plan 02); a `forms` → `ui` edge fails CI with a named violation.

## Filled in

Phase 3 — the nine-form grammar with its full visual-regression matrix.
