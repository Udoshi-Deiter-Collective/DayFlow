---
phase: 02-signals-store-keyless-data
reviewed: 2026-12-15T23:30:02Z
depth: standard
files_reviewed: 115
files_reviewed_list:
  - apps/web/e2e/a11y.spec.ts
  - apps/web/package.json
  - apps/web/src/App.tsx
  - apps/web/src/inspector/ExportPanel.tsx
  - apps/web/src/inspector/format.test.ts
  - apps/web/src/inspector/format.ts
  - apps/web/src/inspector/inspector.css
  - apps/web/src/inspector/Inspector.tsx
  - apps/web/src/inspector/RebuildPanel.tsx
  - apps/web/src/inspector/RetentionPanel.tsx
  - apps/web/src/inspector/SourceManager.tsx
  - apps/web/src/inspector/StreamsTable.tsx
  - apps/web/src/inspector/useStoreHost.ts
  - apps/web/src/inspector/verdict.ts
  - apps/web/src/main.tsx
  - apps/web/src/store-host/circuit-breaker.test.ts
  - apps/web/src/store-host/circuit-breaker.ts
  - apps/web/src/store-host/db-client.ts
  - apps/web/src/store-host/db-worker.ts
  - apps/web/src/store-host/default-sources.ts
  - apps/web/src/store-host/index.ts
  - apps/web/src/store-host/ingest.test.ts
  - apps/web/src/store-host/ingest.ts
  - apps/web/src/store-host/registry.ts
  - apps/web/src/store-host/scheduler.test.ts
  - apps/web/src/store-host/scheduler.ts
  - apps/web/src/store-host/transport.test.ts
  - apps/web/src/store-host/transport.ts
  - apps/web/src/store-host/url-guard.test.ts
  - apps/web/src/store-host/url-guard.ts
  - apps/web/tsconfig.json
  - apps/web/vite.config.ts
  - apps/web/vitest.config.ts
  - docs/adr/README.md
  - docs/DATA_SOURCES.md
  - .github/workflows/ci.yml
  - package.json
  - packages/connectors/package.json
  - packages/connectors/src/certification.test.ts
  - packages/connectors/src/certification.ts
  - packages/connectors/src/harness.test-util.ts
  - packages/connectors/src/holidays/index.ts
  - packages/connectors/src/holidays/manifest.ts
  - packages/connectors/src/holidays/normalize.test.ts
  - packages/connectors/src/holidays/normalize.ts
  - packages/connectors/src/ics/index.ts
  - packages/connectors/src/ics/manifest.ts
  - packages/connectors/src/ics/normalize.test.ts
  - packages/connectors/src/ics/normalize.ts
  - packages/connectors/src/index.ts
  - packages/connectors/src/open-meteo/index.ts
  - packages/connectors/src/open-meteo/manifest.ts
  - packages/connectors/src/open-meteo/normalize.test.ts
  - packages/connectors/src/open-meteo/normalize.ts
  - packages/connectors/src/rss/index.ts
  - packages/connectors/src/rss/manifest.ts
  - packages/connectors/src/rss/normalize.test.ts
  - packages/connectors/src/rss/normalize.ts
  - packages/connectors/src/signal-builder.ts
  - packages/connectors/src/solar-lunar/index.ts
  - packages/connectors/src/solar-lunar/manifest.ts
  - packages/connectors/src/solar-lunar/normalize.test.ts
  - packages/connectors/src/solar-lunar/normalize.ts
  - packages/connectors/src/types.ts
  - packages/connectors/tsconfig.json
  - packages/connectors/tsconfig.test.json
  - packages/connectors/vitest.config.ts
  - packages/core/src/baseline/compute.test.ts
  - packages/core/src/baseline/compute.ts
  - packages/core/src/baseline/index.ts
  - packages/core/src/baseline/mad.test.ts
  - packages/core/src/baseline/mad.ts
  - packages/core/src/index.ts
  - packages/core/src/metrics/derive.test.ts
  - packages/core/src/metrics/derive.ts
  - packages/core/src/metrics/index.ts
  - packages/core/src/signals/envelope.ts
  - packages/core/src/signals/guards.test.ts
  - packages/core/src/signals/guards.ts
  - packages/core/src/signals/hash.test.ts
  - packages/core/src/signals/hash.ts
  - packages/core/src/signals/index.ts
  - packages/core/src/time/cycle-segments.test.ts
  - packages/core/src/time/cycle-segments.ts
  - packages/core/src/time/ephemeris.test.ts
  - packages/core/src/time/ephemeris.ts
  - packages/core/src/time/ulid.test.ts
  - packages/core/src/time/ulid.ts
  - packages/store/package.json
  - packages/store/src/db.ts
  - packages/store/src/index.ts
  - packages/store/src/migrations/list.ts
  - packages/store/src/migrations/run.ts
  - packages/store/src/repo/export.ts
  - packages/store/src/repo/insert.ts
  - packages/store/src/repo/query.ts
  - packages/store/src/repo/rebuild.ts
  - packages/store/src/repo/retention.ts
  - packages/store/src/schema/index.ts
  - packages/store/src/schema/v1.ts
  - packages/store/src/serialize.ts
  - packages/store/src/__tests__/corruption.test.ts
  - packages/store/src/__tests__/helpers.ts
  - packages/store/src/__tests__/idempotent.test.ts
  - packages/store/src/__tests__/late-arrival.test.ts
  - packages/store/src/__tests__/migration.test.ts
  - packages/store/src/__tests__/rebuild.test.ts
  - packages/store/src/__tests__/retention.test.ts
  - packages/store/tsconfig.json
  - packages/store/tsconfig.test.json
  - packages/store/vitest.config.ts
  - scripts/check-bundle-composition.mjs
  - scripts/ci-local.mjs
  - tsconfig.json
  - vitest.config.ts
findings:
  critical: 1
  warning: 11
  info: 11
  total: 23
status: issues
---

# Phase 2: Code Review Report

**Reviewed:** 2026-12-15T23:30:02Z
**Depth:** standard
**Files Reviewed:** 115 (all non-test source, config, CI, and script files read in full; test files read as context and spot-checked against intent)
**Status:** issues

## Summary

Phase 2 (signals, store & keyless data) is architecturally disciplined: `packages/core` holds zero runtime deps and no ambient clock/entropy reads (verified by grep and by the injected `Clock`/`Rng` ports throughout); `packages/store` and `packages/connectors` contain no network/DOM/OPFS access; only `apps/web/src/store-host/` touches fetch and the OPFS worker; transport is https-only via `validateSourceUrl` with a 2 MB streamed cap and 15 s timeout; inspector CSS is strictly `--wh-*` tokens. Migration backup/rollback (SIG-04), idempotent upsert (SIG-02), and byte-identical rebuild (SIG-01) are well-built and well-tested at the unit level.

The findings cluster at the **seams the unit tests do not cross**:

1. **One Critical**: the ICS recurrence expansion is CPU-unbounded for hostile RRULEs starting in the past — it defeats the exact DoS mitigation (T-02-13) the file documents, and it runs on the main thread.
2. **The biggest Warning**: the stream keys the connectors actually emit (`weather.temperature`, `sky.daylightSeconds`, `sky.moonPhase`, `calendar.holiday`) do not match the keys `DEFAULT_METRIC_DEFS` and the retention/rollup machinery expect (`weather.temp`, `solar.daylight`, `lunar.phase`, `holiday.today`). Four of six default metrics and the entire high-cadence rollup path are dead at runtime, masked by tests that fabricate `weather.temp` signals.
3. Several contract-vs-implementation gaps: content-hash separator weaker than documented, seed idempotency keyed differently than documented, export fidelity losing `ttlSeconds` despite the "full envelope fidelity" claim, and the browser `importDb` not recycling the open connection the way the Node port does.

## Critical Issues

### CR-01: ICS recurrence expansion is CPU-unbounded for RRULEs starting in the past (DoS on the main thread — the exact T-02-13 threat this code claims to mitigate)

**File:** `packages/connectors/src/ics/normalize.ts:90-111`
**Issue:** The expansion loop increments `occurrences` only for occurrences **emitted** (those at/after `ctx.nowMs - FORWARD_WINDOW_MS`), and `break`s only once `occStartMs > windowEndMs`. For a hostile event like `DTSTART:19700101T000000Z` + `RRULE:FREQ=SECONDLY` (or `MINUTELY`), the iterator must step through every occurrence from 1970 to now−90d — millions to billions of `iterator.next()` calls, each allocating `ICAL.Time` objects — before either cap can trip. `MAX_OCCURRENCES` never fires (nothing is emitted while skipping) and the window-end break never fires (occurrences are all before it). A user-pasted calendar URL is the delivery vector (passes the https-only guard and the 2 MB cap easily — the payload is a few hundred bytes), and `ingestPayload` runs this on the **main thread** (the DB worker only runs SQL), so the UI hangs.
**Fix:**
```typescript
// DoS cap #3: total iterator steps, counting skipped pre-window occurrences too.
const MAX_ITERATIONS = 5000;

let next = iterator.next();
let steps = 0;
while (next && occurrences < MAX_OCCURRENCES && ++steps <= MAX_ITERATIONS) {
  ...
  next = iterator.next();
}
```
Better still, seed the iterator at the window start so pre-window occurrences are never visited: `event.iterator(ICAL.Time.fromJSDate(new Date(ctx.nowMs - FORWARD_WINDOW_MS), true))` — keep the step cap as defence-in-depth. Add a fixture test: a minutely RRULE with a decades-old DTSTART must normalize within a bounded time/step count.

## Warnings

### WR-01: Stream-key contract mismatch — 4 of 6 default metrics and the whole high-cadence rollup are dead at runtime

**File:** `packages/core/src/metrics/derive.ts:98-153`, `packages/store/src/repo/retention.ts:31` (vs. `packages/connectors/src/*/manifest.ts` / normalizers)
**Issue:** `DEFAULT_METRIC_DEFS` reads `weather.temp`, `solar.daylight`, `lunar.phase`, `holiday.today`, but the connectors emit `weather.temperature`, `sky.daylightSeconds`, `sky.moonPhase`, `calendar.holiday`. Consequences: (a) those four metrics never derive samples or baselines from real connector data — only `weather.code` and `feed.items` work; (b) `HIGH_CADENCE_STREAMS = {'weather.temp'}` never matches, so real weather-temperature signals are classified `low-cadence` by `classFor` (stamped with a 400-day `expires_at` instead of the 35-day/rollup treatment) and `rollupHighCadence` never rolls anything up; (c) `OPEN_METEO_MANIFEST.retentionClass: 'high-cadence'` is declared but ignored by `classFor`. Every store test fabricates `weather.temp` signals directly (`packages/store/src/__tests__/helpers.ts:73`), so the suite cannot catch this.
**Fix:** Single-source the stream keys — e.g. export stream-key constants from each connector manifest and build `DEFAULT_METRIC_DEFS`/`HIGH_CADENCE_STREAMS` from them (or derive `classFor` from the manifest `retentionClass` by connector). Add one integration test that runs each real normalizer's `ok` fixture output through `deriveMetricSamples(signals, DEFAULT_METRIC_DEFS)` and asserts non-empty samples per declared metric.

### WR-02: Open-Meteo hourly upstream-id makes the earliest forecast the permanent record for each hour

**File:** `packages/connectors/src/open-meteo/normalize.ts:238` (with `packages/store/src/repo/insert.ts:20-21`)
**Issue:** The hourly upstream id is `contentHash(['weather.temperature', 'hourly', String(observedAtMs)])` — it encodes only the validity hour. The store's `ON CONFLICT ... DO NOTHING` means first-write-wins: once a 7-day-ahead forecast row (confidence 0.7, `kind: 'forecast'`) lands for hour X, every subsequent refetch — including the improved near-term forecast and the eventual actual observation — is silently dropped. The permanent record for every hour becomes the *least accurate* forecast ever fetched for it, and `deriveMetricSamples` does not filter by confidence, so baselines are built from stale forecasts. This undermines the pitfall-4 honesty goal the file documents. Secondary: the hash omits lat/lon, so two locations polled under one source would collide (currently one location per source, but nothing enforces it).
**Fix:** Include the phase in the key so an observation can coexist with (or supersede) the forecast — e.g. `contentHash([stream, isForecast ? 'forecast' : 'observation', String(observedAtMs), lat, lon])` — and decide explicitly how the engine treats forecast-vs-observation pairs for the same hour (e.g. derivation prefers the max-confidence signal per (stream, observedAt)).

### WR-03: `contentHash` field separation is weaker than documented — space-join plus 8-bit code-unit folding can collide distinct signals

**File:** `packages/core/src/signals/hash.ts:48-54`
**Issue:** The doc comment says "A NUL separator between parts keeps field boundaries significant", but the code does `parts.join(' ')`. Any part containing a space creates boundary ambiguity: `contentHash(['a b', 'c']) === contentHash(['a', 'b c'])`. RSS uses this hash over `[title, link, date]` (`rss/normalize.ts:109`) and titles routinely contain spaces, so two distinct feed items can silently dedupe — data loss through the SIG-02 idempotency path. Additionally `charCodeAt(i) & 0xff` folds all non-Latin-1 characters onto the low byte (e.g. U+0161 'š' hashes as 0x61 'a'), widening the collision class for non-English titles. The unit test (`hash.test.ts:51`) only checks a space-free example.
**Fix:**
```typescript
const input = parts.join(' ');
// and hash full code points:
const code = input.codePointAt(i) ?? 0; // mix all bits, e.g. two FNV steps for >0xff
```
Any change is hash-breaking, so do it now — before a real corpus exists — and add a test asserting `contentHash(['a b','c']) !== contentHash(['a','b c'])`.

### WR-04: `rollupHighCadence` can collapse rows still inside the 35-day raw window, and the delete+insert is not transactional

**File:** `packages/store/src/repo/retention.ts:127-193`
**Issue:** (a) Bucket selection filters `observed_at < cutoff`, but the median read (line 152-159) and the DELETE (line 172-175) cover the full hour `[lo, hi)` with no cutoff filter. For the hour straddling the cutoff, rows *younger* than 35 days are deleted and absorbed into the aggregate (violating the "35 days raw" invariant by up to an hour), and `rolledUp += n` undercounts the rows actually deleted. (b) The DELETE and the aggregate INSERT are separate statements with no `BEGIN`/`COMMIT`; a crash between them permanently loses raw rows from `signal` — the only source-of-truth table (the migration runner is transactional, this path is not).
**Fix:** Restrict to fully-elapsed buckets (`WHERE observed_at < ?` with cutoff aligned down to the hour: `const alignedCutoff = Math.floor(cutoff / HOUR_MS) * HOUR_MS`) in all three statements, and wrap each bucket's delete+insert in `db.exec('BEGIN')` / `db.exec('COMMIT')` with a rollback on throw.

### WR-05: Browser `importDb` leaves the open sqlite handle stale and discards a possible promise

**File:** `apps/web/src/store-host/db-worker.ts:92-95`
**Issue:** `void pool.importDb(DB_FILENAME, bytes)` replaces the file bytes under a **still-open** `OpfsSAHPoolDatabase`, whose page cache and schema cookie belong to the old image; the `void` also discards a potentially async return, so statements can run before the import completes. The Node port deliberately closes and reopens the handle (`packages/store/src/db.ts:110-114`); the browser port does not mirror that. This is the path both the SIG-04 migration rollback and the user-facing `import-backup` ride in production — the exact paths that must not read stale/corrupt state.
**Fix:** Close the db, await the import, reopen, and rebind — e.g. make the worker own a mutable handle like `openNodeDb` does:
```typescript
importDb: async (bytes) => {
  sqliteDb.close();
  await pool.importDb(DB_FILENAME, bytes);
  sqliteDb = new pool.OpfsSAHPoolDb(DB_FILENAME);
}
```
(Requires making `Db.importDb` async or queueing in the worker; the worker message handler is already async.)

### WR-06: `seedDefaultSources` dedupes by connector+endpoint, not the documented stable key — removed/replaced defaults resurrect on every app open

**File:** `apps/web/src/store-host/default-sources.ts:91-112`
**Issue:** The doc comments (lines 43-45, 86-89) say re-seeding "finds the existing key and inserts nothing", and `defaultKey` is written into config — but it is never read. Dedup is by `connector + ':' + endpoint`. If the user removes the default London weather source, or replaces it with Paris via `buildWeatherSource` (same connector, different endpoint), the next `useStoreHost` mount re-seeds London. The user cannot permanently remove or replace a default.
**Fix:** Dedup on `config.defaultKey`: `const seen = new Set(existing.map((s) => s.config?.['defaultKey']).filter(Boolean))`, and persist a tombstone (e.g. `removedDefaults` in a settings row, or keep the row with `status: 'removed'`) if user removal should survive re-seeding.

### WR-07: Inspector action errors become unhandled rejections; a crashed worker hangs every pending request forever

**File:** `apps/web/src/inspector/RebuildPanel.tsx:32-48`, `RetentionPanel.tsx:22-29`, `ExportPanel.tsx:22-41`, `SourceManager.tsx:54-85`; `apps/web/src/store-host/db-client.ts:55-70`
**Issue:** Panel handlers use `try { ... } finally { setBusy(false) }` with no `catch`, invoked as `void onRebuild()` — a rejection from the worker (e.g. SQL error) resets `busy` but surfaces nowhere, contradicting `useStoreHost`'s stated contract ("errors are surfaced into a visible `error` string and never swallowed"); only `refresh`/`init` actually catch. Compounding it, `createDbClient` registers `onmessage` but no `onerror`/`onmessageerror`: if the worker throws at top level or fails structured-clone, every pending promise in the `pending` map stays unresolved forever — the UI silently wedges with `busy` stuck via a promise that never settles.
**Fix:** Add a `catch` in each handler that routes the message into the hook's `error` state (expose a `setError`/`reportError` on the hook), and in `createDbClient` add `w.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message)); pending.clear(); }` (same for `onmessageerror`).

### WR-08: `geocodeCity` throws on a non-JSON 200 response

**File:** `apps/web/src/store-host/ingest.ts:169`
**Issue:** The `fetch` is wrapped in try/catch, but `await response.json()` is not — a 200 with a non-JSON body (captive portal, proxy error page) rejects out of `geocodeCity`, violating its documented "returns []" failure contract and surfacing as an unhandled rejection in the city-search UI.
**Fix:**
```typescript
let data: unknown;
try {
  data = await response.json();
} catch {
  return [];
}
```

### WR-09: `assertSourceSql` is a substring check, not a guard — arbitrary SQL passes with the word "source" anywhere in it

**File:** `apps/web/src/store-host/db-worker.ts:139-144`
**Issue:** The comment claims the raw-SQL registry path is guarded "to the `source` table only — no arbitrary DDL/DML elsewhere", but the check is `/\bsource\b/i.test(sql)`. `DELETE FROM signal WHERE 'source'='source'` passes; so does a multi-statement string (`UPDATE source ...; DROP TABLE signal`) since sqlite-wasm's `exec` runs all statements in the string. The caller is same-origin code, so this is defence-in-depth rather than a trust boundary — but a defence that doesn't defend is worse than none because the comment claims coverage reviewers will rely on.
**Fix:** The registry issues a small fixed set of statements (`registry.ts`); replace free-form `source-exec`/`source-query` messages with typed operations (`source-insert`, `source-update-status`, ...) handled in the worker, or at minimum allowlist exact statement prefixes and reject semicolons: `/^\s*(SELECT|INSERT INTO source|UPDATE source|DELETE FROM source)\b/i` plus `sql.includes(';') → reject`.

### WR-10: Round-trip and export silently null `ttlSeconds`, contradicting the D-11 "full envelope fidelity" claim

**File:** `packages/store/src/serialize.ts:174`; `packages/store/src/repo/export.ts:5-7, 25-31`
**Issue:** `signalToRow` never persists `ttlSeconds` (only the derived `expires_at` stamp is stored), and `rowToSignal` hardcodes `ttlSeconds: null`. `exportSignalHistory` documents "Signals are emitted with full envelope fidelity (every field survives a round-trip)" — but any signal ingested with a provider storage-term TTL (the A1 checklist item: "Provider storage terms encoded as ttlSeconds") exports with `ttlSeconds: null`. A Phase-6 replay of the corpus would therefore apply different retention than the live run did. The idempotent round-trip test only compares `value`, so this is untested.
**Fix:** Either add a `ttl_seconds INTEGER` column in a v2 migration and round-trip it, or document in `SignalHistoryExport` that `ttlSeconds` is intentionally collapsed into `expires_at` semantics — and correct the "every field survives" comment either way. A round-trip test asserting the full `Signal` object (`expect(restored).toEqual(original)`) would have caught this.

### WR-11: Holidays default bakes the seed-time year into the endpoint — it never rolls over

**File:** `apps/web/src/store-host/default-sources.ts:28, 39-40, 57-63`
**Issue:** `DEFAULT_YEAR = new Date().getUTCFullYear()` is read once at module load (also an ambient-clock read at module scope, bypassing the injected `Clock` that everything else in the host uses), and `holidaysUrl(DEFAULT_YEAR, 'GB')` is persisted into the source row's endpoint. After December 31 the source keeps polling the *previous* year's `PublicHolidays/<year>/GB` forever — `holiday` signals silently stop covering upcoming dates, with no stall and no error. The idempotent seeding (correctly) won't add a new-year source because the connector matches an existing row.
**Fix:** Resolve the year at poll time rather than registration time — store the country in config (already done) and have the scheduler/ingest derive the URL from `clock.now()` for the holidays connector (e.g. a `resolveEndpoint(source, nowMs)` hook), or re-seed/update the endpoint when the year in the persisted endpoint differs from the clock's year.

## Info

### IN-01: Comment claims a NUL-separated composite key; code uses a space

**File:** `packages/core/src/baseline/compute.ts:45, 53`
**Issue:** "The NUL separator keeps the composite key unambiguous" — the key is `` `${sample.metric} ${segment}` ``. Benign today (segment keys never contain spaces), but the comment documents a property the code doesn't have — same drift as WR-03.
**Fix:** Use `' '` as written, or fix the comment.

### IN-02: ICS window comment says "90-day forward window" but the code also emits 90 days backward

**File:** `packages/connectors/src/ics/normalize.ts:9-12, 102`
**Issue:** Occurrences from `ctx.nowMs - FORWARD_WINDOW_MS` are emitted. Likely intentional (past events feed baselines), but the module doc and the T-02-13 description only mention the forward window.
**Fix:** Document the backward window explicitly (it doubles the emission budget an attacker can fill).

### IN-03: `@widgethub/store` declares `@sqlite.org/sqlite-wasm` as a dependency but never imports it

**File:** `packages/store/package.json:22`
**Issue:** The only reference is a comment in `retention.ts`. The browser VFS lives in `apps/web` (which declares its own dependency). Unused runtime dep on the "pure SQL" package.
**Fix:** Remove it from `packages/store/package.json`.

### IN-04: `Db.pragma` interpolates name/value into SQL

**File:** `packages/store/src/db.ts:94-102`; `apps/web/src/store-host/db-worker.ts:81-88`
**Issue:** `` `PRAGMA ${name} = ${value}` `` on a public port method. All current callers pass the literal `'user_version'` and a typed number, so no live injection — but it is an injection-shaped pattern on an exported interface.
**Fix:** Validate `name` against `/^[a-z_]+$/` and `Number.isInteger(value)` in both implementations.

### IN-05: Simulated-migration comment overstates what the poison migration does

**File:** `apps/web/src/store-host/db-worker.ts:189-194`
**Issue:** The comment says "The poison also CREATEs a table first so the rollback has real schema to undo" — the `up` only throws; no table is created. The UAT proves less than documented (the Node-side test `migration.test.ts` does do the CREATE-then-throw variant).
**Fix:** Add `db.exec('CREATE TABLE poison_probe (x INTEGER)')` before the throw, or fix the comment.

### IN-06: Truncated text can render a double ellipsis

**File:** `apps/web/src/inspector/format.ts:83` (with `:44`)
**Issue:** `value.truncated ? `${truncate(value.v)}…` : ...` — when the already-truncated text also exceeds `TEXT_MAX`, `truncate` appends `…` and the branch appends a second one.
**Fix:** `const shown = truncate(value.v); return value.truncated && shown === value.v ? `${shown}…` : shown;`

### IN-07: `--passWithNoTests` on `test:store` / `test:connectors` can mask a project-config regression

**File:** `package.json:23-24`
**Issue:** The flag was needed while the packages didn't exist; now that both projects have real suites, a vitest project-name typo or glob regression would silently pass CI's integration job.
**Fix:** Drop `--passWithNoTests` from both scripts.

### IN-08: Registry config_json read-modify-write races with itself

**File:** `apps/web/src/store-host/registry.ts:177-197`
**Issue:** `setSourceStatus(reason)` and `recordPoll` both do `readConfig` → `writeConfig` across awaits. Interleaved calls for the same source (e.g. a forced fetch racing the open-backfill) can lose one side's config update (stalledReason vs lastPolledAtMs).
**Fix:** Use single-statement JSON updates (`UPDATE source SET config_json = json_set(config_json, '$.lastPolledAtMs', ?)`), or serialize per-source registry writes.

### IN-09: A timeout that fires mid-body is reported as `blocked` instead of `timeout`

**File:** `apps/web/src/store-host/transport.ts:135-156`
**Issue:** The AbortError check only covers the initial `doFetch` throw. If the 15 s timer fires during `readCapped` streaming, the read rejects with AbortError into the generic catch at line 151 → `{ status: 'blocked', reason: "this feed's server doesn't allow browser access" }` — a misleading stall reason for a slow-loris body (the exact case the timeout exists for).
**Fix:** In the second catch, re-check `err instanceof DOMException && err.name === 'AbortError'` and return `{ status: 'error', code: 'timeout' }`.

### IN-10: Failed polls never advance `lastPolledAtMs`, so a stalled source is re-attempted every scheduler pass until the breaker opens

**File:** `apps/web/src/store-host/scheduler.ts:184-202` (with `registry.ts:185-197`)
**Issue:** `recordPoll` runs only on `ok`/`not-modified`; the blocked/rate-limited/error branches leave `lastPolledAtMs` untouched, so `isDue` stays true and every `pollAllDue` re-hits the failing endpoint until three consecutive failures open the breaker. For a `rate-limited` source in particular, three extra immediate retries is the opposite of what the 429 asked for.
**Fix:** On failure, still advance the poll timestamp (without touching etag/status), or have the breaker open on the first `rate-limited` result.

### IN-11: Rollup detects prior aggregates by LIKE-matching serialized JSON

**File:** `packages/store/src/repo/retention.ts:140, 156, 174`
**Issue:** `dimensions NOT LIKE '%"rolledUp":"1"%'` is a string-match on canonical JSON. It works with the current writer, but any future dimension whose value happens to contain that substring, or a formatting change in the writer, breaks the exclusion silently.
**Fix:** Use `json_extract(dimensions, '$.rolledUp') IS NULL` (JSON1 is available in both sqlite builds), or key the exclusion off `provenance.connector = 'rollup'` via a real column (`upstream_id LIKE 'rollup-%'` is already stable).

---

_Reviewed: 2026-12-15T23:30:02Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
