---
phase: 2
slug: signals-store-keyless-data
status: verified
threats_open: 0
asvs_level: 1
created: 2026-12-16
---

# Phase 2 — Security

> Per-phase security contract: threat register, accepted risks, and audit trail.

---

## Trust Boundaries

| Boundary | Description | Data Crossing |
|----------|-------------|---------------|
| external payload → core guards | Untrusted connector payloads validated before becoming a Signal; core/signals guards are the first structural checkpoint | untrusted feed/calendar/API bytes |
| npm registry → lockfile | New deps (@sqlite.org/sqlite-wasm, fast-xml-parser, ical.js, fast-check) cross the supply-chain boundary | third-party package code |
| in-memory Signal → SQLite row | Serialization must not corrupt or misclassify (money integrity, retention class) | personal signals |
| derived cache ↔ signal truth | metric_sample/baseline are caches; corrupted cache never authoritative — recovery is drop+rebuild | derived metrics |
| at-rest data (OPFS file) | Signal DB holds personal signals; origin isolation + 7-day text retention is the Phase-2 posture | text/content signals (most sensitive class) |
| external provider payload → normalizer | Possibly hostile feed/calendar/API payloads parsed into Signals; normalizer is the parse-robustness boundary | XML / ICS / JSON bytes |
| user-supplied URL → fetch | User-added feed/ICS URL is untrusted and crosses into a network request | URL string |
| network response → normalizer | Provider responses (possibly hostile/oversized) cross into parsing | response bytes (2 MB cap, 15 s timeout) |
| main thread ↔ DB worker | Messages cross the worker boundary; the worker is the single DB writer | SQL operations |
| device ↔ Open-Meteo | Geolocation coordinates (D-07) cross to Open-Meteo only; never elsewhere | lat/lon coordinates |
| rendered signal values → DOM | Signal text user-visible on-device only; XSS-safe React rendering | signal text/content |
| exported JSON → user filesystem | Export leaves the app only by explicit user download; it is the user's own data | full signal export |

---

## Threat Register

| Threat ID | Category | Component | Disposition | Mitigation | Status |
|-----------|----------|-----------|-------------|------------|--------|
| T-02-01 | Tampering | core/signals/guards.ts | mitigate | `guards.ts:43-48` integer money minor, `:117` confidence ∈ [0,1], `:112` flat string dimensions — hand-rolled isSignal/isSignalValue | closed |
| T-02-02 | Tampering | core/signals/hash.ts | mitigate | `hash.ts:19-36` canonicalJson recursive key sort; `:55-84` FNV-1a 64-bit deterministic contentHash | closed |
| T-02-03 | Elevation/Supply-chain | npm deps + pnpm-lock.yaml | mitigate | `pnpm-workspace.yaml:8` empty onlyBuiltDependencies; `ci.yml:348` security:deps; `:353` audit --audit-level high --prod; no better-sqlite3 | closed |
| T-02-04 | Tampering | ci.yml integration job | mitigate | `ci.yml:385-390` SHA-pinned actions; `:387` persist-credentials:false; `:383` timeout-minutes:15; no continue-on-error; `:370` security:workflows gate | closed |
| T-02-05 | Info-disclosure | core determinism (ULID) | accept | Accepted risk AR-02-01 — spec-intended sortability, no PII, local-only ids | closed |
| T-02-06 | Tampering | store repo/insert.ts | mitigate | `insert.ts:21` ON CONFLICT (source_id, stream_key, upstream_id) WHERE upstream_id IS NOT NULL DO NOTHING | closed |
| T-02-07 | Tampering | store repo/rebuild.ts | mitigate | `rebuild.ts:29-32` dropDerived; `:88-128` rebuildDerived from signal truth via core D-01 math; rebuildDigest pre/post comparison | closed |
| T-02-08 | Tampering | observedAt vs ingestedAt | mitigate | `query.ts:16-29` analytics on observed_at; `:36-40` signalsSinceIngested the only ingested_at query (diff ribbon) | closed |
| T-02-09 | DoS/Availability | retention GC / rollup | mitigate | `retention.ts:85-110` LIMIT batchSize batched GC; `:127-224` hourly rollup; no inline VACUUM on UI thread | closed |
| T-02-10 | Info-disclosure | at-rest signal data | accept | Accepted risk AR-02-02 — 7-day text retention (`retention.ts:25`) + origin isolation; CryptoKey deferred per PRD §14.1 | closed |
| T-02-11 | DoS | migration backup size | accept | Accepted risk AR-02-03 — one exportFile() per migration run (`migrations/run.ts:46-47`), bounded at alpha volume | closed |
| T-02-12 | DoS | rss/normalize.ts XML parse | mitigate | `rss/normalize.ts:36-42` processEntities:false (entity expansion disabled); `:27` MAX_ITEMS = 500 | closed |
| T-02-13 | DoS | ics/normalize.ts RRULE | mitigate | `ics/normalize.ts:35` 90-day forward window; `:37` MAX_OCCURRENCES = 500; `:46` MAX_ITERATIONS = 5000 (CR-01 iteration-bomb cap) | closed |
| T-02-14 | Tampering | normalizer idempotency | mitigate | Stable upstream_id or deterministic contentHash fallback in all five connectors (rss `:108-110`, ics uid#recurrenceId, holidays, open-meteo) | closed |
| T-02-15 | Spoofing/Integrity | observedAt honesty | mitigate | `open-meteo/normalize.ts:28` FORECAST_CONFIDENCE = 0.7; observedAt = fact-true-time via utc_offset_seconds (`:54`), never fetch time | closed |
| T-02-16 | Info-disclosure | feed/calendar text content | mitigate | `retention.ts:25` text: 7-day GC; rss manifest retentionClass 'text'; no payload logging; React-escaped rendering | closed |
| T-02-17 | Elevation | transport in a connector | mitigate | Pure `payload → Signal[]` contract; no `fetch(` in normalizer source; depcruise `connectors-no-transport` rule (tools/boundary-rules.cjs) | closed |
| T-02-18 | Info-disclosure/SSRF | store-host/url-guard.ts | mitigate | `url-guard.ts:37-43` https-only scheme allowlist; relay boundary documented `:5-15`; called in registry.ts before any source write | closed |
| T-02-19 | DoS | store-host/transport.ts | mitigate | `transport.ts:65-88` readCapped streams with reader.cancel() on cap; `:51-52` 15 s timeout + 2 MB cap; `:114-116` AbortController | closed |
| T-02-20 | DoS/Availability | store-host/circuit-breaker.ts | mitigate | `circuit-breaker.ts:97` exponential backoff + injected-Rng jitter; half-open on nowMs ≥ openUntilMs | closed |
| T-02-21 | Spoofing/Privacy | geocodeCity / geolocation (D-07) | mitigate | `ingest.ts:15-17` geolocation strictly opt-in, never on load; coordinates only to Open-Meteo forecast endpoint (`:211-215`) | closed |
| T-02-22 | Tampering | store-host/ingest.ts idempotency | mitigate | Single insert path `ingest.ts:81` through the T-02-06 partial-unique-index ON CONFLICT DO NOTHING | closed |
| T-02-23 | Info-disclosure | no-proxy posture (D-08) | mitigate | `transport.ts:5-10` NO relay/server-side intermediary; `:58` BLOCKED_REASON plain language; grep-verified zero "proxy" occurrences | closed |
| T-02-24 | Info-disclosure | at-rest OPFS data | accept | Accepted risk AR-02-04 — same posture as T-02-10; docs/SECURITY.md:22 T-6 covers the full at-rest plan | closed |
| T-02-25 | Tampering/SSRF | SourceManager add-source | mitigate | `SourceManager.tsx:57-59` validateSourceUrl inline before any registry write; registry.ts guards userSupplied sources | closed |
| T-02-26 | Info-disclosure | signal values in inspector | mitigate | React-escaped rendering; grep confirms no dangerouslySetInnerHTML in StreamsTable.tsx / SourceManager.tsx; no payload logging | closed |
| T-02-27 | Info-disclosure | at-rest OPFS data | accept | Accepted risk AR-02-05 — same posture as T-02-24 | closed |
| T-02-28 | Integrity | hash-match verdict | mitigate | `rebuild.ts:52-80` rebuildDigest over deterministically-ordered rows; verdict.ts compares pre-drop vs post-rebuild digest; Playwright asserts MATCH on real opfs-sahpool VFS | closed |
| T-02-29 | DoS | run-GC / rebuild buttons | accept | Accepted risk AR-02-06 — manual triggers bounded by batchSize-limited GC and per-bucket atomic rollup | closed |

*Status: open · closed*
*Disposition: mitigate (implementation required) · accept (documented risk) · transfer (third-party)*

---

## Accepted Risks Log

| Risk ID | Threat Ref | Rationale | Accepted By | Date |
|---------|------------|-----------|-------------|------|
| AR-02-01 | T-02-05 | ULID 48-bit timestamp is spec-intended sortability; local-only ids, no PII, never leave the device this milestone. No action required. | PLAN disposition, verified by gsd-security-auditor | 2026-12-16 |
| AR-02-02 | T-02-10 | Text-class signals carry user content; OPFS origin isolation + 7-day retention (`expires_at` stamped at insert) minimizes exposure. CryptoKey non-extractable per-DB encryption planned per PRD §14.1. | PLAN disposition, verified by gsd-security-auditor | 2026-12-16 |
| AR-02-03 | T-02-11 | exportFile() VACUUM-INTO backup before each migration copies the whole DB; alpha volume is small and bounded; backups transient (pre-migration only). Streaming/incremental backup planned for production volumes. | PLAN disposition, verified by gsd-security-auditor | 2026-12-16 |
| AR-02-04 | T-02-24 | Same posture as AR-02-02: OPFS file origin-scoped, text signals GC'd at 7 days; docs/SECURITY.md T-6 (SQLCipher) covers the full at-rest plan. | PLAN disposition, verified by gsd-security-auditor | 2026-12-16 |
| AR-02-05 | T-02-27 | Same posture as AR-02-04 (duplicate register entry from the 02-05 surface). | PLAN disposition, verified by gsd-security-auditor | 2026-12-16 |
| AR-02-06 | T-02-29 | Inspector run-GC/rebuild buttons are dev-grade manual triggers over already-incremental, batchSize-bounded store ops; a manual trigger cannot do more harm than the automatic path. | PLAN disposition, verified by gsd-security-auditor | 2026-12-16 |

*Accepted risks do not resurface in future audit runs.*

---

## Security Audit Trail

| Audit Date | Threats Total | Closed | Open | Run By |
|------------|---------------|--------|------|--------|
| 2026-12-16 | 29 | 29 | 0 | gsd-security-auditor (claude-sonnet-4-6) |

### Audit Notes (2026-12-16)

- State B run: no prior SECURITY.md; register built from the five 02-0X-PLAN.md `<threat_model>` blocks. No `## Threat Flags` sections present in any SUMMARY.md.
- All 23 mitigate-disposed threats verified with code evidence; all 6 accept-disposed threats verified against documented rationale (retention class confirmed 7-day, no silent encryption claim).
- Implementation files were read-only throughout the audit; no changes made.
- Uncommitted working-tree modifications to `apps/web/public/alpha/*` and `scripts/package-web-alpha.mjs` are outside the audited Phase-2 boundary (store-host / inspector / packages) and affect no registered threat.
- `security:workflows` gate (scripts/check-workflow-hygiene.mjs) enforces no `continue-on-error`; the informational dev-audit step uses a shell `|| true` as the sanctioned, documented exception (`ci.yml:356`).

---

## Sign-Off

- [x] All threats have a disposition (mitigate / accept / transfer)
- [x] Accepted risks documented in Accepted Risks Log
- [x] `threats_open: 0` confirmed
- [x] `status: verified` set in frontmatter

**Approval:** verified 2026-12-16
