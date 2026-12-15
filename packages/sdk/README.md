# @widgethub/sdk

The public widget SDK (Apache 2.0): the widget manifest contract, its linter, and the authoring
harness. A widget `render` returns a form tree composed from the nine forms — never arbitrary DOM
(ADR-0003) — and runs with no network access (ADR-0004).

## Boundary rule

`sdk` depends only on `core` types and `forms`; it imports no app and holds no transport. SDK
*interfaces* are designed from day one so widgets are manifest-shaped, even though publishing lands
later. Enforced by `dependency-cruiser` (plan 02).

## Filled in

M4 — the public SDK, linter, and marketplace harness. Interfaces are shaped now; publishing is
deferred.
