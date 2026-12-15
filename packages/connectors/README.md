# @widgethub/connectors

Pure normalizers, one directory per connector: a provider payload → `Signal[]` and nothing else.
Transport lives in the host, which is what lets the same connector run device-side or relay-side
unchanged.

## Boundary rule

> `connectors` **may import** `core` types. They **must not** contain transport code — connectors
> are pure normalizers. (CONTRIBUTING.md §3)

Enforced by `dependency-cruiser` (plan 02); importing an HTTP client fails CI with a named violation.

## Filled in

Phase 2 — the three keyless connectors (Open-Meteo, ICS, RSS), each shipping its six-fixture
golden-and-failure matrix.
