---
phase: 02-signals-store-keyless-data
verified: 2026-12-15T23:55:00Z
status: gaps_found
score: 3/5 must-haves verified
overrides_applied: 0
gaps:
  - truth: "Open-Meteo, ICS calendar, RSS/Atom, and solar/lunar connectors fetch device-direct with conditional requests and backoff, and their output is visible as signals in the store"
    status: partial
    reason: "Connectors insert signals correctly and the transport layer is complete, but the stream keys emitted by four connectors do not match DEFAULT_METRIC_DEFS: open-meteo emits 'weather.temperature' (expected 'weather.temp'), solar-lunar emits 'sky.daylightSeconds'/'sky.moonPhase' (expected 'solar.daylight'/'lunar.phase'), holidays emits 'calendar.holiday' (expected 'holiday.today'). Only 'weather.code' and 'feed.items' are correctly wired. Four of six default metrics derive zero samples from real connector data at runtime; only tests that fabricate 'weather.temp' signals pass."
    artifacts:
      - path: "packages/core/src/metrics/derive.ts"
        issue: "DEFAULT_METRIC_DEFS uses stream keys weather.temp/solar.daylight/lunar.phase/holiday.today that no connector emits"
      - path: "packages/connectors/src/open-meteo/normalize.ts"
        issue: "Emits streamKey 'weather.temperature', not 'weather.temp'"
      - path: "packages/connectors/src/solar-lunar/normalize.ts"
        issue: "Emits 'sky.daylightSeconds'/'sky.moonPhase', not 'solar.daylight'/'lunar.phase'"
      - path: "packages/connectors/src/holidays/normalize.ts"
        issue: "Emits 'calendar.holiday', not 'holiday.today'"
      - path: "packages/store/src/repo/retention.ts"
        issue: "HIGH_CADENCE_STREAMS = {'weather.temp'} never matches real signals; real weather temperature signals are classified low-cadence"
    missing:
      - "Align DEFAULT_METRIC_DEFS stream keys with actual connector-emitted stream keys (or vice versa), and add an integration test running each connector's ok fixture through deriveMetricSamples asserting non-empty samples"
  - truth: "Each connector passes the certification checklist including the full failure matrix (401/403/429/5xx/malformed/empty/clock-skew), and a forced migration failure rolls back cleanly from the pre-migration backup"
    status: failed
    reason: "The ICS normalizer has an unbounded RRULE iteration path (CR-01): the MAX_OCCURRENCES cap counts only emitted occurrences (those within the future window), not iterator steps. A RRULE with DTSTART in the distant past (e.g. 1970) + high frequency (FREQ=MINUTELY or SECONDLY) causes the iterator to step through millions of pre-window occurrences before the window-end break fires, hanging the main thread indefinitely. The skewed-clock fixture uses a future DTSTART so it correctly terminates; the attack scenario (past DTSTART) is not represented in any fixture and is not tested. This defeats T-02-13 — the exact DoS mitigation the file documents. The 'malformed' matrix row passes, but a real hostile user-pasted calendar URL exercises the unpatched path."
    artifacts:
      - path: "packages/connectors/src/ics/normalize.ts"
        issue: "iterator steps are unbounded for pre-window occurrences; MAX_OCCURRENCES only counts emitted signals (line 95-110). No total step cap exists."
      - path: "packages/connectors/src/ics/__fixtures__/skewed-clock.json"
        issue: "Fixture uses DTSTART:20261216T080000Z (future date); does not exercise the past-DTSTART iteration-bomb scenario"
    missing:
      - "Add a total iterator-step cap (e.g. MAX_ITERATIONS = 5000) counting all iterator.next() calls regardless of emission, or seed the iterator at the window start: event.iterator(ICAL.Time.fromJSDate(new Date(ctx.nowMs - FORWARD_WINDOW_MS), true))"
      - "Add a fixture with a past-dated DTSTART (e.g. 19700101) + FREQ=MINUTELY and assert normalization completes within a bounded step count"
---

# Phase 2: Signals, Store & Keyless Data — Verification Report

**Phase Goal:** Signals become the sole source of truth — append-only, idempotent, time-honest, durable — and four keyless providers are already filling it with real data
**Verified:** 2026-12-15T23:55:00Z
**Status:** gaps_found
**Re-verification:** No — initial verification

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | Open-Meteo, ICS calendar, RSS/Atom, and solar/lunar connectors fetch device-direct with conditional requests and backoff, and their output is visible as signals in the store | PARTIAL | Signals DO insert; transport, URL guard, scheduler with backoff/circuit-breaker, and conditional requests (If-None-Match/If-Modified-Since) are all implemented and tested. Human UAT confirmed day-0 data visible in inspector. HOWEVER: stream-key contract mismatch means 4/6 DEFAULT_METRIC_DEFS produce no metric_samples from real connector data (WR-01 from code review confirmed in codebase) |
| 2 | Deleting and rebuilding metric_sample and baseline from signal alone produces byte-identical tables | VERIFIED | rebuildDerived calls real core deriveMetricSamples + computeBaselines; computed_at excluded from digest; two-rebuild digest equality tested; Playwright a11y spec asserts MATCH verdict in real opfs-sahpool browser. Human UAT confirmed. Note: stream-key mismatch means real connector data produces nearly empty derived tables, but the rebuild mechanism itself is byte-identical. |
| 3 | Re-fetching the same provider window twice adds zero new signal rows (idempotent on upstream_id or content hash) | VERIFIED | ON CONFLICT (source_id, stream_key, upstream_id) WHERE upstream_id IS NOT NULL DO NOTHING correctly implemented. Human UAT confirmed zero duplicates on second fetch. All connectors supply stable upstream_id or deterministic contentHash. |
| 4 | A transaction ingested 48 hours late lands on its true observed date, is picked up by baselines there, and does not register as a new anomaly | VERIFIED | store/repo/query.ts: signalsByObservedWindow uses observed_at; signalsSinceIngested uses ingested_at. late-arrival.test.ts passes. Human UAT confirmed. |
| 5 | Each connector passes the certification checklist including the full failure matrix (401/403/429/5xx/malformed/empty/clock-skew), and a forced migration failure rolls back cleanly from the pre-migration backup | FAILED | ICS normalizer has CPU-unbounded RRULE iteration for past-dated RRULEs (CR-01) — MAX_OCCURRENCES counts only emitted occurrences, not total iterator steps; a past-DTSTART RRULE iterates indefinitely before the window-end break fires. The skewed-clock fixture uses a future DTSTART and correctly terminates, masking the attack scenario. Migration rollback is correctly implemented and human-verified. |

**Score:** 3/5 truths verified (SC-2, SC-3, SC-4 pass; SC-1 partial; SC-5 fails on ICS RRULE)

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| packages/core/src/signals/envelope.ts | Signal<T> interface + SignalValue union | VERIFIED | Contains 'export interface Signal', all 9 SignalValue kinds, Unit/DataClass types |
| packages/core/src/signals/guards.ts | Hand-rolled isSignal/isSignalValue | VERIFIED | No Zod, hand-rolled type narrowing |
| packages/core/src/signals/hash.ts | contentHash + canonicalJson | VERIFIED | FNV-1a 64-bit, canonicalJson with recursive key sort |
| packages/core/src/time/ulid.ts | createUlidFactory(clock, rng) | VERIFIED | Monotonic ULID from injected Clock/Rng ports |
| packages/core/src/time/ephemeris.ts | sunTimes/moonPhase, zero network | VERIFIED | NOAA/Meeus, no fetch, no network calls |
| packages/core/src/metrics/derive.ts | deriveMetricSamples + DEFAULT_METRIC_DEFS | STUB (stream-key mismatch) | deriveMetricSamples function is correct; DEFAULT_METRIC_DEFS uses keys that do not match any connector output for 4/6 metrics |
| packages/core/src/baseline/compute.ts | computeBaselines, provisional < 7 | VERIFIED | PROVISIONAL_THRESHOLD = 7, pure deterministic |
| packages/core/src/baseline/mad.ts | robustZ with 1.4826 scale | VERIFIED | 1.4826 scale, MAD=0 guard, immutable sort |
| packages/store/src/schema/v1.ts | PRD §14.1 DDL verbatim | VERIFIED | CREATE TABLE signal present, signal_upstream_uq partial index, 3 secondary indexes |
| packages/store/src/migrations/run.ts | exportFile backup + importDb rollback | VERIFIED | backup before migration, importDb on throw, MigrationError |
| packages/store/src/repo/insert.ts | ON CONFLICT DO NOTHING idempotent | VERIFIED | Correct partial index predicate |
| packages/store/src/repo/rebuild.ts | rebuildDerived + rebuildDigest | VERIFIED | Calls core math, computed_at excluded from digest |
| packages/store/src/repo/retention.ts | runRetention, text 7 days, high-cadence rollup | PARTIAL | GC incremental with batchSize, text=7 days correct. HIGH_CADENCE_STREAMS={'weather.temp'} never matches real connector signals (mismatch from WR-01) |
| packages/connectors/src/certification.ts | 16-item certifyConnector | VERIFIED | CERTIFICATION_ITEMS list + certifyConnector validator |
| packages/connectors/src/open-meteo/normalize.ts | normalizeOpenMeteo | VERIFIED | No fetch, correct observedAt/confidence honesty for forecast vs current |
| packages/connectors/src/rss/normalize.ts | normalizeRss, processEntities:false | VERIFIED | processEntities:false confirmed, no transport code |
| packages/connectors/src/ics/normalize.ts | normalizeIcs, bounded RRULE | STUB (CR-01) | File exists and works for most cases; iteration-bomb for past-dated RRULEs is not bounded by step count, only by emission count |
| packages/connectors/src/holidays/normalize.ts | normalizeHolidays | VERIFIED | No network, nager.date D-13 |
| packages/connectors/src/solar-lunar/normalize.ts | normalizeSolarLunar, calls core ephemeris | VERIFIED | sunTimes/moonPhase from core, no fetch |
| apps/web/src/store-host/db-worker.ts | opfs-sahpool in Worker | VERIFIED | installOpfsSAHPoolVfs, no COOP/COEP comment |
| apps/web/src/store-host/transport.ts | fetchConditional, conditional requests, honest CORS failure | VERIFIED | If-None-Match/If-Modified-Since, 2MB streamed cap, 15s timeout, blocked result for CORS failures |
| apps/web/src/store-host/url-guard.ts | https-only validation | VERIFIED | Protocol check, plain-language reasons |
| apps/web/src/store-host/scheduler.ts | cadence polling + refresh-on-open | VERIFIED | createScheduler with injected IngestFn, refreshOnOpen, stalled marking |
| apps/web/src/store-host/circuit-breaker.ts | backoff + injected Rng | VERIFIED | nextInt(rng, ...) injected entropy, exponential backoff |
| apps/web/src/store-host/default-sources.ts | CORS-verified day-0 defaults | VERIFIED | NASA RSS, nager.date, Open-Meteo, solar/lunar local |
| apps/web/src/inspector/RebuildPanel.tsx | Hash-match verdict + migration rollback | VERIFIED | MATCH/MISMATCH badge, simulateMigrationFailure button |
| apps/web/e2e/a11y.spec.ts | Playwright opfs + hash verdict + axe | VERIFIED | Inspector block in a11y.spec.ts, MATCH assertion, axe zero serious/critical |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| packages/core/src/metrics/derive.ts (DEFAULT_METRIC_DEFS) | connector-emitted stream keys | streamKey equality | NOT_WIRED | DEFAULT_METRIC_DEFS expects 'weather.temp', 'solar.daylight', 'lunar.phase', 'holiday.today'; connectors emit 'weather.temperature', 'sky.daylightSeconds', 'sky.moonPhase', 'calendar.holiday'. Only 'weather.code' and 'feed.items' match. |
| packages/store/src/repo/retention.ts (HIGH_CADENCE_STREAMS) | connector-emitted stream keys | stream key set membership | NOT_WIRED | HIGH_CADENCE_STREAMS={'weather.temp'}; real weather signals have streamKey 'weather.temperature'; no real signal ever triggers high-cadence rollup |
| packages/store/src/repo/rebuild.ts | @widgethub/core deriveMetricSamples + computeBaselines | import from core | WIRED | Direct import verified |
| apps/web/src/store-host/ingest.ts | connector normalizers + store insertSignals | NORMALIZERS dispatch map | WIRED | Dispatch by source.connector to correct normalizer |
| apps/web/src/store-host/db-worker.ts | @sqlite.org/sqlite-wasm opfs-sahpool | installOpfsSAHPoolVfs in Worker | WIRED | Confirmed |
| apps/web/src/store-host/transport.ts | source etag/last_modified | conditional request headers | WIRED | If-None-Match/If-Modified-Since set when present |
| apps/web/src/inspector/useStoreHost.ts | store-host (createDbClient, scheduler, registry) | createStoreHost | WIRED | Imports confirmed |
| packages/connectors/src/ics/normalize.ts | ical.js RRULE iterator | MAX_OCCURRENCES cap | PARTIAL | Cap counts emissions not steps; past-dated RRULEs iterate unboundedly before window-end break |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|-------------------|--------|
| packages/core/src/metrics/derive.ts (DEFAULT_METRIC_DEFS) | metric_sample rows | connector signal streamKey match | No (4/6 metrics) | HOLLOW — DEFAULT_METRIC_DEFS stream keys do not match connector-emitted stream keys for Open-Meteo temperature, solar/lunar, holidays; real ingested signals produce zero metric_samples for these metrics |
| packages/store/src/repo/retention.ts (rollupHighCadence) | high-cadence rollup | HIGH_CADENCE_STREAMS matching real signals | No | HOLLOW — HIGH_CADENCE_STREAMS={'weather.temp'} never matched; rollup path dead for real data |
| apps/web/src/inspector/StreamsTable.tsx | streams | real connector data via store | Yes (partial) | FLOWING for the signals table (signals DO insert); hollow for the metric_samples/baselines panel because derivation is dead for 4/6 default metrics |

### Behavioral Spot-Checks

Runnable entry points exist (pnpm dev, pnpm test). Integration tests were run at plan completion time and reported passing. Human UAT was performed and approved for all 8 manual criteria. Spot-checks not re-run in this verification pass (would require pnpm dev + live network or test execution environment).

| Behavior | Evidence | Status |
|----------|----------|--------|
| Signal insert idempotency | store idempotent.test.ts passes; human UAT confirmed | PASS |
| Late-arrival landing on observedAt | store late-arrival.test.ts passes; human UAT confirmed | PASS |
| Byte-identical rebuild | store rebuild.test.ts passes; Playwright a11y spec asserts MATCH verdict | PASS |
| Migration failure rollback | migration.test.ts passes; human UAT confirmed clean rollback | PASS |
| ICS RRULE past-DTSTART termination | No test covers this scenario; skewed-clock fixture uses future DTSTART only | FAIL |
| DEFAULT_METRIC_DEFS derive samples from real connectors | Store tests fabricate 'weather.temp' signals directly; no integration test runs real connector ok fixtures through deriveMetricSamples | FAIL |

### Requirements Coverage

| Requirement | Source Plans | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| SIG-01 | 02-01, 02-02, 02-05 | Signal is sole source of truth; metric_sample+baseline rebuild byte-identically | SATISFIED | rebuildDerived + digest comparison verified. Caveat: derived tables are mostly empty when built from real connector data due to stream-key mismatch, but the rebuild mechanism itself is byte-identical. |
| SIG-02 | 02-01, 02-02, 02-04 | No duplicate signals on re-fetch | SATISFIED | ON CONFLICT DO NOTHING on partial unique index; human UAT confirmed |
| SIG-03 | 02-01, 02-02 | 48h-late signal lands on observedAt | SATISFIED | observedAt/ingestedAt split implemented and tested |
| SIG-04 | 02-02, 02-04, 02-05 | SQLite with forward-only migrations, pre-migration backup, clean rollback | SATISFIED | exportFile/importDb round-trip in both Node and browser paths; human UAT confirmed |
| SIG-05 | 02-02, 02-05 | Retention GC per data class, text 7 days | PARTIAL | GC runs correctly; text=7 days correct. High-cadence rollup path dead due to stream-key mismatch (WR-01). |
| CONN-01 | 02-03, 02-04, 02-05 | Four keyless connectors, device-direct, conditional requests, backoff | PARTIAL | Transport layer complete and human-verified for 3 of 4 connectors. ICS iteration-bomb means hostile user-pasted ICS calendar can hang the main thread. |
| CONN-02 | 02-03 | Connectors pass certification checklist including failure matrix | PARTIAL | 4 of 5 connectors fully certified. ICS iteration-bomb is a gap in the malformed/clock-skew failure matrix — not all hostile payloads are handled safely. |

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| packages/connectors/src/ics/normalize.ts | 91-111 | RRULE iterator steps unbounded for past-DTSTART events; MAX_OCCURRENCES counts emissions not steps | Blocker | UI hangs on hostile or old ICS calendar URL; defeats T-02-13 DoS mitigation |
| packages/core/src/metrics/derive.ts | 101-150 | DEFAULT_METRIC_DEFS stream keys do not match connector-emitted stream keys (4/6 mismatched) | Blocker | 4/6 default metrics produce zero metric_samples from real data at runtime; baselines hollow |
| apps/web/src/store-host/db-worker.ts | 92-94 | void pool.importDb(DB_FILENAME, bytes) — no await, stale open handle not closed/reopened | Warning | SIG-04 migration rollback and import-backup may execute statements against stale page cache; Node port closes/reopens correctly, browser port does not mirror this |
| packages/core/src/signals/hash.ts | 54 | parts.join(' ') instead of NUL separator despite doc claiming NUL | Warning | Hash collision possible for parts containing spaces (e.g. RSS titles); two distinct feed items may silently dedupe via SIG-02 idempotency path |
| apps/web/src/store-host/default-sources.ts | 28 | DEFAULT_YEAR = new Date().getUTCFullYear() baked at module load time | Warning | Holidays source endpoint baked with seed-time year; never rolls over to next year; ambient clock read bypasses injected Clock |
| packages/store/src/repo/retention.ts | 127-193 | rollupHighCadence: DELETE + INSERT not transactional per bucket | Warning | Crash between DELETE and INSERT permanently loses raw signal rows |
| packages/store/src/serialize.ts | 174 | ttlSeconds: null hardcoded in rowToSignal | Info | D-11 export loses ttlSeconds; "full envelope fidelity" claim contradicted |

### Human Verification Required

No additional human verification is needed — the phase passed human UAT for live-network criteria (Task 4 of plan 02-05, all 8 items confirmed "approved"). The gaps identified are code-level defects, not items requiring manual UI testing.

### Gaps Summary

Two blockers prevent full goal achievement:

**Gap 1 — Stream-key contract mismatch (WR-01 from code review):** `DEFAULT_METRIC_DEFS` in `packages/core/src/metrics/derive.ts` and `HIGH_CADENCE_STREAMS` in `packages/store/src/repo/retention.ts` use stream keys (`weather.temp`, `solar.daylight`, `lunar.phase`, `holiday.today`) that no connector ever emits. The actual keys emitted are `weather.temperature`, `sky.daylightSeconds`, `sky.moonPhase`, `calendar.holiday`. This means: (a) four of six default metrics produce zero metric_samples from real connector data at runtime — the salience engine has no real baseline for these; (b) the high-cadence rollup path is dead because `classFor()` never matches real weather signals; (c) `rebuildDerived` on a live database with real connector data produces nearly empty derived tables. Store tests only fabricate `weather.temp` signals and do not catch this. This is a data-flow severing — signals flow from connectors to the store, but are never promoted to metric_samples or baselines. The full data pipeline from "connector output" to "signals visible in the store AND picked up by baselines" (SC-1 and implicitly SC-2) is broken for the majority of default metrics.

**Gap 2 — ICS RRULE iteration-bomb (CR-01 from code review):** `packages/connectors/src/ics/normalize.ts` caps RRULE expansion by counting emitted occurrences (`MAX_OCCURRENCES = 500`), but emitted occurrences are those falling within the 90-day forward window. A hostile or legitimately old ICS calendar event with `DTSTART` in the distant past (e.g. 1970) and `FREQ=MINUTELY` requires the iterator to call `iterator.next()` approximately 29 million times before reaching the window start — none of these calls emit, so `occurrences` stays at 0, the `occurrences < MAX_OCCURRENCES` check never trips, and only `occStartMs > windowEndMs` can stop the loop. This is O(steps-from-DTSTART-to-now) CPU cost on the main thread for user-pasted calendar URLs. It defeats the documented T-02-13 mitigation. The existing `skewed-clock` fixture uses a future-dated DTSTART so it passes correctly, masking the attack. This means the certification checklist's "failure matrix" for ICS (malformed/skew cases) is incomplete — SC-5 is not fully met.

Both gaps require targeted fixes, not rearchitecting. The underlying store infrastructure (SIG-01/02/03/04/05) is solid. The transport layer, UI, and certification harness structure are correct. Only the stream-key alignment and the ICS step-cap need to be addressed to close this phase.

---

_Verified: 2026-12-15T23:55:00Z_
_Verifier: Claude (gsd-verifier)_
