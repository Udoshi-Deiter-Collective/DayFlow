# Phase 2: Signals, Store & Keyless Data - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-15
**Phase:** 02-signals-store-keyless-data
**Areas discussed:** Derivation boundary vs Phase 4, Signal visibility surface, Source config & feed CORS reality, Retention/GC & scheduling depth

---

## Derivation boundary vs Phase 4

| Option | Description | Selected |
|--------|-------------|----------|
| Pull real baseline math forward | Phase 2 implements core/metrics AND core/baseline with the real ENG-02 median+MAD-per-cycle-segment computation; Phase 4 consumes baselines | ✓ |
| Placeholder derivation, real math in Phase 4 | Framework + rebuild harness with simple aggregates; Phase 4 swaps in median+MAD and re-goldens | |
| Schema + rebuild harness only | Tables + canonical serialization + drop-and-rebuild test over a trivial identity derivation | |

**User's choice:** Pull real baseline math forward (recommended)
**Notes:** The late-arrival and rebuild-identity criteria are only honestly testable against real baseline semantics; the math is pure, well-specified stats with no throwaway work.

| Option | Description | Selected |
|--------|-------------|----------|
| You decide | Planner picks a minimal-but-real metric set | |
| Deliberately broad set | At least one metric per SignalValue kind the four connectors can emit (scalar, interval, enum, text, bool) | ✓ |
| Single golden stream | One metric end-to-end as the canonical worked example | |

**User's choice:** Deliberately broad set
**Notes:** Gives Phase 3 forms and Phase 4 scoring realistic variety from day one.

---

## Signal visibility surface

| Option | Description | Selected |
|--------|-------------|----------|
| Signals inspector page | Dev-grade route in apps/web: streams, row counts, latest values, ages, provenance, confidence | ✓ |
| Console/CLI dump only | pnpm script / devtools helper dumping store contents | |
| Integration tests only | Criterion proven purely in CI | |

**User's choice:** Signals inspector page (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Include manual triggers | Fetch-now per source, drop-and-rebuild with hash verdict, run-GC-now | ✓ |
| Read-only inspector | Display only; operations via tests and scripts | |
| You decide | Planner chooses based on UAT needs | |

**User's choice:** Include manual triggers (recommended)
**Notes:** Every success criterion demonstrable by hand in UAT, not only in CI.

---

## Source config & feed CORS reality

| Option | Description | Selected |
|--------|-------------|----------|
| Source-management UI | Add/remove/pause sources from the inspector, persisted to the real `source` table | ✓ |
| Config file / env defaults | Sources declared in a dev config file read at startup | |
| Hardcoded dev defaults | Fixed compiled-in set for the whole phase | |

**User's choice:** Source-management UI (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Curated CORS-verified set | Weather default + holiday ICS + 2–3 CORS-verified RSS feeds + solar/lunar; research verifies candidates | ✓ |
| No defaults — explicit add only | Fresh profile starts empty except solar/lunar | |
| You decide | Planner picks, subject to CORS verification | |

**User's choice:** Curated CORS-verified set (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| City search + optional geolocation | Open-Meteo keyless geocoding primary; geolocation behind an opt-in button | ✓ |
| Browser geolocation first | Prompt on first weather fetch; manual fallback | |
| Manual lat/lon only | Plain text field, no geolocation API | |

**User's choice:** City search + optional geolocation (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Honest failure, no proxy | CORS-blocked source goes `stalled` with the real reason; no proxy this milestone | ✓ |
| Dev-only local proxy | Honest failure in product + unbundled local proxy for dev testing | |
| User-supplied proxy URL | Power-user setting routing through a user-operated proxy | |

**User's choice:** Honest failure, no proxy (recommended)
**Notes:** Mirrors the Phase 7 scope guard — a proxy converts zero-custody into traffic brokering; the M2 relay is the designed answer.

---

## Retention/GC & scheduling depth

| Option | Description | Selected |
|--------|-------------|----------|
| Build rollups now | Full per-class retention incl. hourly-rollup path, tested with synthetic aged fixtures | ✓ |
| Per-class deletion only, rollups deferred | GC enforces windows now; rollups carried as a named deferred row | |

**User's choice:** Build rollups now (recommended)
**Notes:** Rollups must preserve baseline fidelity (~2% of size, PRD §13.8) — building them alongside the pulled-forward baseline math keeps the two honest against each other.

| Option | Description | Selected |
|--------|-------------|----------|
| Cadence scheduler | Declared cadence/rate budget per connector; polling while open with conditional requests, backoff + jitter, circuit breaker; refresh-on-open backfill | ✓ |
| Fetch on open + manual only | One pass on open plus the fetch-now button | |
| You decide | Planner picks within certification constraints | |

**User's choice:** Cadence scheduler (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Ship export now | JSON signal-history export, documented as the replay-corpus capture format | ✓ |
| Defer entirely to Phase 6 | Nothing corpus-related in Phase 2 | |

**User's choice:** Ship export now (recommended)
**Notes:** Starts the calendar-gated corpus clock with a real artifact; consent flow and compensation stay in Phase 6.

---

## Claude's Discretion

- Store/fetch-host worker topology (OPFS constraints), COOP/COEP needs
- Envelope validation placement relative to core's zero-dep rule
- ULID generation via injected clock/entropy
- Byte-identical rebuild mechanics (ordering, serialization, hashing)
- Migration backup/rollback mechanics on OPFS
- Late-arrival fixture design (synthetic stream)
- Exact default feeds within the CORS-verified mandate
- Inspector visual treatment (Lumen tokens required)

## Deferred Ideas

- Consent flow + compensated collection program → Phase 6 (by design)
- Dev-only CORS proxy — rejected, recorded so it is not re-proposed
- Rollup consumption in scoring → Phase 4
