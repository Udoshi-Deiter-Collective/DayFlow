# Phase 2: Signals, Store & Keyless Data - Context

**Gathered:** 2026-12-15
**Status:** Ready for planning

<domain>
## Phase Boundary

The signal substrate and the first real data flowing through it. Deliverables:

1. **The signal store** (SIG-01..04) — append-only `signal` table as the sole source of truth in SQLite (wa-sqlite + OPFS on web), per the literal DDL in PRD §14.1; forward-only versioned migrations with pre-migration backup and clean rollback; idempotent ingest on `upstream_id`/content hash; `observedAt`/`ingestedAt` time-honesty throughout.
2. **Derivation that rebuilds byte-identically** (SIG-01) — `metric_sample` and `baseline` as caches rebuildable from `signal` alone, **including the real median+MAD-per-cycle-segment baseline math pulled forward from ENG-02** (see D-01).
3. **Retention & GC** (SIG-05) — per-class retention per PRD §13.8 including the hourly-rollup path for high-cadence signals, running incrementally on idle.
4. **Four keyless connectors** (CONN-01, CONN-02) — Open-Meteo, ICS calendar, RSS/Atom, solar/lunar (local ephemeris, no network), each a pure normalizer with host-side transport (conditional requests, backoff + jitter, circuit breaker), each passing the 16-item certification checklist and six-fixture failure matrix.
5. **A dev-grade visibility surface** — signals inspector + source management in `apps/web` (see D-03..D-05), the phase's human-checkable proof and the permanent debug surface for Phases 3–5.
6. **Replay-corpus capture format** — a consented signal-history JSON export (D-11); the consent *program* stays in Phase 6.

Not in this phase: the nine forms, salience scoring, board UI, alerts, money/import connectors (Phase 7), any proxy or relay.

</domain>

<decisions>
## Implementation Decisions

### Derivation boundary (vs Phase 4)
- **D-01: Real baseline math lands in Phase 2.** `core/metrics` (signal → metric_sample windowing) and `core/baseline` implement the actual ENG-02 computation — rolling median + MAD per cycle segment, provisional below 7 in-segment observations — not a placeholder. Phase 4 *consumes* baselines; it does not build them. Rationale: the late-arrival and rebuild-identity criteria are only honestly testable against real baseline semantics, and the math is pure, well-specified stats.
- **D-02: Deliberately broad metric set.** Cover every `SignalValue` kind the four connectors can emit (scalar, interval, enum, text, bool) with at least one derived metric each, so Phase 3 forms and Phase 4 scoring inherit realistic variety. Exact metric definitions are planner's choice within that mandate.

### Visibility surface
- **D-03: Signals inspector page** in `apps/web` alongside the Phase 1 sentinel: table of streams with row counts, latest values, `observedAt`/`ingestedAt` ages, provenance, confidence. Plain tables — no dependency on the nine forms.
- **D-04: Inspector includes manual triggers** — fetch-now per source, drop-and-rebuild derived tables with a visible hash-match verdict (success criterion 2), and run-GC-now. Every phase success criterion must be demonstrable by hand in UAT, not only in CI.

### Source configuration & CORS posture
- **D-05: Source-management UI** on the inspector surface — add/remove/pause sources, persisted to the real `source` table. This exercises the connector-registration path Phase 8 onboarding will later drive.
- **D-06: Curated CORS-verified defaults** so a fresh profile has data on day 0 (previews ENG-10's cold-start posture): weather for a default location, a public-holiday ICS, 2–3 RSS feeds verified to send CORS headers, plus solar/lunar (no network). **Research must verify candidate feeds' CORS headers before planning locks the default set.**
- **D-07: Weather location = city search first.** Open-Meteo's keyless geocoding API as the primary path; a "use my location" button behind the browser geolocation permission as an opt-in convenience. No permission prompt unless asked for. Location never leaves the device.
- **D-08: CORS-blocked feeds fail honestly — no proxy of any kind this milestone.** A blocked source goes `stalled` with the real reason in plain language ("this feed's server doesn't allow browser access"); the limitation is documented. Mirrors the Phase 7 scope guard: a proxy converts zero-custody into traffic brokering; the M2 relay is the designed answer.

### Retention, scheduling & corpus capture
- **D-09: Full rollup machinery now.** Per-class retention including the 35-day→hourly rollup path, tested against synthetic aged fixtures (the only way to test it in any phase). Rollups must preserve baseline fidelity (~2% of size, PRD §13.8) — build them alongside the baseline math so the two stay honest against each other.
- **D-10: Cadence scheduler as the host transport layer.** Each connector declares its polling cadence and rate budget (already a certification item); the host scheduler polls while the app is open with conditional requests (ETag/If-Modified-Since), backoff + jitter from injected entropy, and a circuit breaker. Refresh-on-open catches up after absence via `observedAt` backfill. No web background sync this milestone.
- **D-11: Signal-history export ships now.** JSON export with full envelope fidelity from the inspector/store layer, documented as the replay-corpus capture format Phase 6's runner will consume. Starts the calendar-gated corpus clock with a real artifact. Consent flow and compensated collection remain Phase 6.

### Post-research rulings (2026-12-15, user-confirmed)
- **D-12: Official `@sqlite.org/sqlite-wasm` + `opfs-sahpool` VFS, not wa-sqlite.** Deviation from PRD §14.1's naming, ruled after research: no COOP/COEP headers, no SharedArrayBuffer, dedicated-worker model, and built-in `exportFile()`/`importDb()` serving SIG-04's pre-migration backup/rollback. **Plans must include writing ADR-0012 recording this deviation.**
- **D-13: nager.date JSON is the day-0 holiday default** (keyless, CORS-clean, honors If-Modified-Since). No public-holiday ICS endpoint is browser-CORS-readable (verified 2026-12-15, perishable). The ICS connector still ships per CONN-01, exercised by tests and user-supplied URLs; D-06's default set is amended accordingly.

### Claude's Discretion
- Store/fetch-host runtime placement (OPFS sync access handles effectively require a dedicated worker — planner decides exact topology and any COOP/COEP header needs)
- Envelope validation placement given `core`'s zero-runtime-dep rule (hand-rolled guards in `core/signals` vs Zod at the store/connector boundary packages)
- ULID generation using the existing injected clock/entropy ports
- Byte-identical rebuild mechanics (canonical row ordering, serialization, hash comparison)
- Migration backup/rollback mechanics on OPFS
- Late-arrival test fixture design (no transaction connector exists until Phase 7 — synthetic stream acceptable)
- Exact default feed/ICS choices within D-06, subject to CORS verification
- Inspector visual treatment (must use Lumen tokens — the palette validator gates it like everything else)

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Signal envelope, store schema & retention
- `docs/WidgetHub-PRD.md` §6.3 — the Signal envelope (normative TS interface + `SignalValue` union; money is integer minor units; `dimensions` low-cardinality only)
- `docs/WidgetHub-PRD.md` §6.4 — widget lifecycle (`warming`/`stalled` semantics the store must support)
- `docs/WidgetHub-PRD.md` §14.1 — literal `signal` DDL including the partial unique index for idempotent upsert; companion tables; encryption-at-rest notes for web
- `docs/WidgetHub-PRD.md` §13.8 — retention classes, defaults, rollup fidelity note, GC-on-idle rules
- `docs/ARCHITECTURE.md` — monorepo boundaries (connectors = pure normalizers, transport in host), caches-vs-truth, failure semantics (clock skew > 5 min warned), workspace status (store/connectors are README-only placeholders gaining source this phase)

### Baseline math (pulled forward per D-01)
- `docs/ENGINE.md` — normative baseline spec: rolling median + MAD, cycle segmentation, provisional threshold
- `docs/WidgetHub-PRD.md` §7.6 — cold start / warming behavior baselines must honor

### Connectors & certification
- `docs/DATA_SOURCES.md` — Tier A rows for Open-Meteo (CC-BY attribution rendered in widget detail), ICS, RSS, solar/lunar (no network); the 16-item certification checklist; "rate limits as courtesy"
- `docs/WidgetHub-PRD.md` §15.1 — three fetch paths; device-direct is normative-preferred
- `docs/WidgetHub-PRD.md` §15.4 — certification checklist rationale
- `docs/SECURITY.md` — SSRF guard posture for user-supplied URLs (applies to user-added feed/ICS URLs)
- `docs/PRIVACY.md` — local-first claims the no-proxy ruling (D-08) and on-device location (D-07) protect

### Testing & CI
- `docs/TESTING.md` — six-fixture matrix (`ok/empty/malformed/rate-limited/late-arrival/skewed-clock`), store test rows (migration round-trip, idempotent upsert, retention/GC, corruption recovery), rebuild-equivalence and late-arrival required cases, and the reserved `integration` CI job that activates this phase
- `.github/workflows/ci.yml` — the live 10-job pipeline the integration job joins

### Package charters & ADRs
- `packages/store/README.md`, `packages/connectors/README.md` — boundary rules and phase charters
- `docs/adr/README.md` — ADR-0001 (core purity: zero runtime deps constrains where validation lives), ADR-0008 (relay never a queryable history — context for D-08/D-11)

### Prior phase
- `.planning/phases/01-foundation-build-gates/01-CONTEXT.md` — toolchain decisions carried forward (Biome/GritQL, Turborepo, tsc -b, single-writer rule)

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/core/src/time/clock.ts` — `Clock`/`Rng` ports with `fixedClock`/`seededRng`: use for `ingestedAt` stamping, backoff jitter, and ULID entropy (determinism rule: no ambient `Date.now()`/`Math.random()`; the Biome ambient-clock plugin already lints `core`)
- `apps/web/src/sentinel/` — the Phase 1 sentinel app; the inspector route lands beside it and inherits the visual/a11y/bundle harnesses
- `packages/tokens` — Lumen tokens; any inspector UI must pass the palette validator (no raw colors)
- `scripts/scan-raw-colors.mjs` — raw-color gate that will scan new UI files

### Established Patterns
- `packages/store` and `packages/connectors` are README-only (no `package.json`/`tsconfig.json` — pnpm ignores them). This phase creates both; plan waves must respect Phase 1's single-writer rule for shared files (`pnpm-lock.yaml`, root tsconfig references, CI workflow)
- Six-fixture convention: `packages/connectors/<name>/__fixtures__/{ok,empty,malformed,rate-limited,late-arrival,skewed-clock}.json` with `pnpm test:connectors --connector=<name>`
- CI jobs are named, SHA-pinned, non-bypassable; the `integration` row in TESTING.md is explicitly reserved for this phase — activating it follows the same pattern

### Integration Points
- dependency-cruiser rules from plan 01-02 already name `store`/`connectors` boundaries — importing an HTTP client from a connector fails CI the moment the package exists
- Phase 3 forms read `metric_sample`; Phase 4 consumes `baseline` (per D-01) and the engine worker protocol (PRD Appendix C.2) sits atop this store
- Phase 8 onboarding drives the same source-registration path D-05's UI exercises

</code_context>

<specifics>
## Specific Ideas

- The rebuild trigger in the inspector shows a **hash-match verdict** — the byte-identity proof is a visible artifact, not just a passing test
- Open-Meteo attribution (CC-BY 4.0) must be recorded in source metadata now so Phase 3/8 can render it in the widget detail view per `docs/DATA_SOURCES.md`
- Solar/lunar is computed locally with **no network** — it also serves as the always-available day-0 source when every network feed is blocked or absent
- The curated default sources are a preview of ENG-10's "never a blank board" posture: a user who connects nothing still sees real data
- Export format from D-11 is the contract Phase 6's replay runner consumes — document it as such, version it

</specifics>

<deferred>
## Deferred Ideas

- **Consent flow + compensated collection program** → Phase 6 (QUAL-02) by design; Phase 2 only ships the capture format/export
- **Dev-only CORS proxy** — considered and rejected (D-08); recorded so it is not re-proposed under test-coverage pressure
- **Hourly-rollup consumption in scoring** → Phase 4 decides how rollups feed baselines beyond the fidelity guarantee D-09 establishes

</deferred>

---

*Phase: 02-signals-store-keyless-data*
*Context gathered: 2026-12-15*
