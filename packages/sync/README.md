# @widgethub/sync

Yjs documents, the E2EE envelope, and transport. Layout, configuration, and preferences sync as
CRDTs encrypted client-side; the server stores opaque blobs and is zero-knowledge (ADR-0007). Pins
and mutes are grow-only sets so a pin made on any device survives a merge.

## Boundary rule

`sync` depends on `core` types and imports no app. No feature may depend on the relay retaining
signals beyond its 72-hour ring buffer (ADR-0008). Enforced by `dependency-cruiser` (plan 02).

## Filled in

M2 — CRDT sync, E2EE envelope, and transport, alongside the relay. Not part of this milestone; the
web client proves the thesis first.
