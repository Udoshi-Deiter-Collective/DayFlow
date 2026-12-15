---
phase: 02-signals-store-keyless-data
plan: 04
subsystem: infra
tags: [opfs-sahpool, sqlite-wasm, web-worker, fetch, conditional-requests, circuit-breaker, ssrf, scheduler, ingest, open-meteo, geocoding, registry, cors]

# Dependency graph
requires:
  - phase: 02-01
    provides: "@widgethub/core — Clock/Rng ports, createUlidFactory, contentHash, seededRng, nextInt"
  - phase: 02-02
    provides: "@widgethub/store — Db port, MIGRATIONS/migrate (SIG-04 backup+rollback), insertSignals, rebuildDerived, runRetention, signalsByObservedWindow/SinceIngested, exportSignalHistory"
  - phase: 02-03
    provides: "@widgethub/connectors — five pure normalizers + manifests (cadence/conditionalRequests/defaultEndpoints), NormalizeCtx contract"
provides:
  - "apps/web store-host: the only layer allowed to touch the network (transport) and OPFS (db-worker)"
  - "url-guard: https-only SSRF scheme allowlist for user-supplied feed/ICS URLs (T-02-18); relay-boundary documented"
  - "transport: fetchConditional with If-None-Match/If-Modified-Since, 2 MB streamed byte cap + 15 s AbortController timeout, honest CORS-blocked failure (D-08, no relay)"
  - "circuit-breaker: per-source exponential backoff + injected-Rng jitter + half-open/close (D-10, T-02-20)"
  - "db-worker: single-writer opfs-sahpool DB (no COOP/COEP, no SharedArrayBuffer, ADR-0012), wraps OpfsSAHPoolDatabase as the store Db port, migrate() on boot, simulate-migration-failure SIG-04 UAT"
  - "db-client: main-thread typed request/response bridge, response correlation by id, no SQL on the main thread"
  - "scheduler: cadence polling + breaker gate + conditional requests + refresh-on-open backfill; blocked -> stalled (D-08); injected IngestFn (DI, no forward ref)"
  - "registry: add/remove/pause/resume/list/setStatus/recordPoll -> source table (D-05); user URLs pass the SSRF guard"
  - "default-sources: curated CORS-verified day-0 set (Open-Meteo, nager.date GB D-13, NASA RSS, local solar/lunar); seedDefaultSources idempotent (D-06)"
  - "ingest: NORMALIZERS dispatch + NormalizeCtx builder + idempotent insert (SIG-02); makeIngestFn adapter; geocodeCity + useMyLocation opt-in (D-07)"
  - "createStoreHost: single DI assembly point wiring scheduler with makeIngestFn"
affects: [02-05-inspector, 03-forms, 04-salience-engine, 06-instrumentation-replay-corpus, 08-onboarding]

# Tech tracking
tech-stack:
  added: ["@sqlite.org/sqlite-wasm 3.55.0-build1 (apps/web, opfs-sahpool browser path)", "@widgethub/core/store/connectors as workspace deps of apps/web"]
  patterns:
    - "Host-owns-transport: apps/web/store-host is the sole network + OPFS layer; core/store/connectors stay pure (boundary-clean)"
    - "Db port adapter in the worker: OpfsSAHPoolDatabase mapped onto the store's synchronous Db port so migrate/insert/rebuild/retention run unchanged in the worker (same exportFile/importDb Uint8Array contract as node:sqlite)"
    - "Dependency injection for the scheduler's ingest: IngestFn contract defined in scheduler.ts, concrete makeIngestFn supplied only at the index.ts assembly point — no forward reference"
    - "Discriminated-union fetch results (ok/not-modified/blocked/rate-limited/error) the scheduler switches on; honest failure never proxied (D-08)"

key-files:
  created:
    - apps/web/src/store-host/url-guard.ts
    - apps/web/src/store-host/transport.ts
    - apps/web/src/store-host/circuit-breaker.ts
    - apps/web/src/store-host/db-worker.ts
    - apps/web/src/store-host/db-client.ts
    - apps/web/src/store-host/scheduler.ts
    - apps/web/src/store-host/registry.ts
    - apps/web/src/store-host/default-sources.ts
    - apps/web/src/store-host/ingest.ts
    - apps/web/src/store-host/index.ts
    - apps/web/src/store-host/{url-guard,transport,circuit-breaker,scheduler,ingest}.test.ts
    - apps/web/vitest.config.ts
  modified:
    - apps/web/vite.config.ts
    - apps/web/tsconfig.json
    - apps/web/package.json
    - vitest.config.ts
    - pnpm-lock.yaml

key-decisions:
  - "apps/* added to the root vitest workspace projects glob so the store-host Node unit suite runs alongside packages/* and tools/* (the opfs-sahpool worker path stays a Playwright test, 02-05)"
  - "db-worker.ts excluded from the web vitest project; db-client references the worker only via new URL (never a static import) so no test loads sqlite-wasm/OPFS"
  - "transport reads the response body via a streamed byte cap (reader.cancel() on over-cap) so an oversized feed is aborted mid-read, not buffered — the real T-02-19 DoS mitigation"
  - "circuit breaker attempt counter starts at 0 at the trip threshold (first open = base*2^0), so backoff grows from one base interval; jitter is nextInt(rng, baseMs) from the injected Rng"
  - "registry persists endpoint/conditionalRequests/userSupplied/lastPolledAt in config_json (the v1 source table has no dedicated columns for them), keeping the PRD §14.1 DDL unchanged"
  - "source-exec/source-query worker messages are guarded to SQL mentioning the source table only — the registry cannot run arbitrary DML elsewhere"

patterns-established:
  - "Host transport layer: fetch + OPFS live ONLY in apps/web/store-host; the connectors-no-transport boundary rule plus the pure Normalizer<P> signature keep packages/connectors network-free"
  - "Worker as single DB writer: all SQL crosses the main↔worker boundary; the main thread holds only promise-returning client methods"
  - "Honest failure (D-08): blocked/rate-limited/error -> stalled source with a plain-language reason; grep-asserted absence of 'proxy'; no relay exists this milestone"

requirements-completed: [CONN-01, CONN-02, SIG-02, SIG-04]

# Metrics
duration: 15min
completed: 2026-12-15
---

# Phase 2 Plan 04: Fetch Host & Store Worker Summary

**The apps/web store-host transport layer: an opfs-sahpool DB worker (single writer, no COOP/COEP) behind a typed db-client, a conditional-request fetch transport with response caps + honest CORS-blocked failure (no relay), a deterministic-jitter circuit breaker, a cadence scheduler with refresh-on-open backfill, a source registry (D-05), and the curated CORS-verified day-0 default set (D-06/D-13) with Open-Meteo city search (D-07) — wiring the pure connectors to the idempotent store.**

## Performance

- **Duration:** ~15 min
- **Started:** 2026-12-15T22:34:57Z
- **Completed:** 2026-12-15T22:50:08Z
- **Tasks:** 3
- **Files modified:** 20 (16 created in store-host, 4 shared config/lockfile edits)

## Accomplishments

- **SSRF scheme guard + honest-failure transport (CONN-01, T-02-18/19/23):** `validateSourceUrl` is an https-only allowlist for user feed/ICS URLs with the relay-boundary (DNS rebinding / private-range) documented as out-of-milestone. `fetchConditional` sends `If-None-Match`/`If-Modified-Since`, enforces a 2 MB **streamed** byte cap (aborts mid-read) and a 15 s `AbortController` timeout, and fails HONESTLY to `blocked` on a thrown fetch (CORS/network) with a plain-language reason — NO relay, NO intermediary (D-08, grep-asserted absence of "proxy").
- **Deterministic circuit breaker (D-10, T-02-20):** per-source exponential backoff `base*2^attempt + nextInt(rng, base)` from an injected Rng (reproducible with `seededRng`), half-opens after the backoff elapses, closes on success — a flapping source cannot hammer a free public API.
- **opfs-sahpool DB worker, the single writer (SIG-04, ADR-0012):** boots `installOpfsSAHPoolVfs` (no COOP/COEP, no SharedArrayBuffer) in a Worker, wraps `OpfsSAHPoolDatabase` onto the store's synchronous `Db` port so `migrate`/`insert`/`rebuild`/`retention` run unchanged, and exposes `simulate-migration-failure` which runs the store's real backup/rollback against the live OPFS VFS (the 02-05 SIG-04 UAT affordance). Verified the worker bundles under Vite as its own ES-module chunk + `sqlite3.wasm` with no COOP/COEP.
- **Cadence scheduler with refresh-on-open backfill (D-10):** polls each source at its `cadenceSeconds` gated by the breaker, sends conditional requests, calls an **injected** `IngestFn` on `ok` (DI — no forward reference to the ingest glue), marks `blocked`/`rate-limited`/`error` sources `stalled` with a plain reason (D-08). `refreshOnOpen` polls all due sources once; signals land on their true `observedAt` (SIG-03) so a backfill is not a wall of anomalies.
- **Source registry (D-05) + curated day-0 defaults (D-06/D-13):** `addSource`/`removeSource`/`pause`/`resume`/`list`/`setSourceStatus`/`recordPoll` persist to the `source` table via a guarded worker path — the exact Phase-8 onboarding path. `DEFAULT_SOURCES` is the CORS-verified set (Open-Meteo London, nager.date GB holidays, NASA RSS, local solar/lunar) and `seedDefaultSources` is idempotent (PERISHABLE re-verify note).
- **Ingest glue + city search (SIG-02, D-07):** `ingestPayload` dispatches by `source.connector` to the pure normalizer, builds the `NormalizeCtx` (real ULID factory + core `contentHash`), and inserts idempotently; `makeIngestFn` is the scheduler's injected adapter. `geocodeCity` uses the keyless Open-Meteo geocoding API; `useMyLocation` is strictly opt-in (geolocation only inside a named user-action function, never on load).
- **33 store-host tests + full 288-test cross-project suite green;** boundaries (128 modules), typecheck, build (worker bundles), and lint all pass.

## Task Commits

Each task was committed atomically:

1. **Task 1: url-guard, conditional-request transport, circuit breaker** — `afbbea7` (feat; TDD tests + impl together)
2. **Task 2: opfs-sahpool DB worker, db-client, cadence scheduler** — `667dee9` (feat; TDD scheduler tests + impl, worker/client typecheck+build)
3. **Task 3: source registry (D-05), day-0 defaults (D-06/D-13), ingest glue, city search (D-07)** — `0b88f9e` (feat; TDD ingest tests + impl)

_TDD note: each task authored its unit tests against the real contracts and committed once green. The opfs-sahpool worker boot is intentionally covered by the inspector Playwright test in 02-05, not a Node unit (documented in scheduler.test.ts / vitest.config.ts)._

## Files Created/Modified

- `apps/web/src/store-host/url-guard.ts` — `validateSourceUrl` https-only allowlist (T-02-18)
- `apps/web/src/store-host/transport.ts` — `fetchConditional` conditional requests + streamed 2 MB cap + 15 s timeout + honest blocked failure (D-08)
- `apps/web/src/store-host/circuit-breaker.ts` — `createCircuitBreaker` backoff + injected-Rng jitter (D-10)
- `apps/web/src/store-host/db-worker.ts` — single-writer opfs-sahpool DB worker; Db-port adapter; message handlers incl. `simulate-migration-failure` (SIG-04) + guarded `source-exec`/`source-query`
- `apps/web/src/store-host/db-client.ts` — main-thread request/response bridge (id correlation)
- `apps/web/src/store-host/scheduler.ts` — `createScheduler` cadence/breaker/refresh-on-open; `IngestFn` contract (DI)
- `apps/web/src/store-host/registry.ts` — `createRegistry` source-table CRUD (D-05)
- `apps/web/src/store-host/default-sources.ts` — `DEFAULT_SOURCES` + idempotent `seedDefaultSources` (D-06/D-13)
- `apps/web/src/store-host/ingest.ts` — `ingestPayload`/`makeIngestFn` + `geocodeCity`/`buildWeatherSource`/`useMyLocation` (SIG-02, D-07)
- `apps/web/src/store-host/index.ts` — host surface re-exports + `createStoreHost` DI assembly point
- `apps/web/src/store-host/{url-guard,transport,circuit-breaker,scheduler,ingest}.test.ts` — 33 unit tests
- `apps/web/vitest.config.ts` — `web` Node unit project (db-worker excluded)
- `apps/web/vite.config.ts` — `worker: { format: 'es' }` for the module worker
- `apps/web/tsconfig.json` — project references to core/store/connectors
- `apps/web/package.json` — core/store/connectors/sqlite-wasm workspace deps
- `vitest.config.ts` — `apps/*/vitest.config.ts` added to the workspace projects glob
- `pnpm-lock.yaml` — apps/web deps recorded

## Decisions Made

- **`apps/*` added to the vitest workspace glob** — the store-host Node unit suite (transport/url-guard/circuit/scheduler/ingest) runs with `packages/*` and `tools/*`; the opfs-sahpool worker path stays a 02-05 Playwright test.
- **db-worker excluded from the web vitest project; db-client references the worker only via `new URL`** — no test statically imports sqlite-wasm, keeping the Node unit suite fast and OPFS-free.
- **Streamed byte cap over a buffered read** — `readCapped` cancels the reader the moment the body crosses `maxBytes`, the honest T-02-19 DoS mitigation (an oversized feed is never buffered to completion).
- **Registry stores endpoint/conditionalRequests/userSupplied/lastPolledAt in `config_json`** — the v1 `source` DDL (PRD §14.1) has no dedicated columns for these, so they live in the existing config_json blob rather than migrating the schema (which this plan does not own).
- **`source-exec`/`source-query` worker path is guarded to the `source` table** — the raw-SQL registry bridge rejects SQL that does not mention `source`, so it cannot run arbitrary DML against `signal`/`metric_sample`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Wired `apps/*` into the vitest workspace + added workspace deps to apps/web**
- **Found during:** Task 1 (first store-host tests)
- **Issue:** The root `vitest.config.ts` projects glob was `packages/*` + `tools/*` only — `apps/web/src/store-host/*.test.ts` would never be discovered, so the plan's `pnpm exec vitest run -t ...` acceptance commands would report 0 matched tests. Separately, `apps/web` did not declare `@widgethub/core`/`store`/`connectors`/`sqlite-wasm`, so the store-host imports would not resolve.
- **Fix:** Added `apps/*/vitest.config.ts` to the workspace glob + created `apps/web/vitest.config.ts` (Node project, db-worker excluded); added the four workspace/npm deps to `apps/web/package.json` and relinked.
- **Files modified:** vitest.config.ts, apps/web/vitest.config.ts, apps/web/package.json, pnpm-lock.yaml
- **Verification:** `pnpm exec vitest run -t "transport"` etc. discover and pass; `pnpm boundaries`/`pnpm typecheck`/`pnpm build` clean.
- **Committed in:** `afbbea7` (Task 1 commit)

**2. [Rule 3 - Blocking] `pnpm install` + dependency-dist build required in the fresh worktree**
- **Found during:** Task 1 (first `pnpm exec vitest run`)
- **Issue:** This git worktree had no `node_modules` and the workspace package dists were not built, so `@widgethub/core`/`store`/`connectors` failed to resolve via their `exports` maps (the same CI ordering 02-03 documented — `turbo run build` precedes test/boundaries).
- **Fix:** `pnpm install --frozen-lockfile` (then a lockfile update for the new apps/web deps) and `pnpm build` to materialize the dists before running tests/boundaries.
- **Files modified:** (none — environment setup)
- **Verification:** All suites + boundaries green after the dists exist.
- **Committed in:** n/a (environment, not a code change)

**3. [Rule 1 - Bug] Reworded "proxy" out of transport.ts to satisfy the D-08 grep-asserted absence**
- **Found during:** Task 1 (acceptance grep `grep -qi "proxy"` must return NOTHING)
- **Issue:** The transport doc comments used the word "proxy" to state the no-proxy posture, which tripped the plan's grep-asserted absence of "proxy" (same class as 02-01's comment-vs-grep mismatch).
- **Fix:** Reworded to "relay / server-side intermediary / routed through an intermediary server" — identical D-08 meaning, no literal "proxy" substring.
- **Files modified:** apps/web/src/store-host/transport.ts
- **Verification:** `grep -qi "proxy" apps/web/src/store-host/transport.ts` returns nothing; transport tests still green.
- **Committed in:** `afbbea7` (Task 1 commit)

**4. [Rule 2 - Missing Critical] Guarded the raw-SQL registry worker path to the source table**
- **Found during:** Task 3 (registry → db-worker source-exec/source-query)
- **Issue:** The registry needs a parameterized SQL path to the `source` table, but a raw `source-exec` that ran any SQL would let the registry mutate `signal`/`metric_sample` — a correctness/trust-boundary gap (the plan assigns `mitigate` to the main↔worker boundary).
- **Fix:** `assertSourceSql` rejects any SQL not mentioning the `source` table before executing it in the worker.
- **Files modified:** apps/web/src/store-host/db-worker.ts
- **Verification:** registry tests + ingest tests green; typecheck clean.
- **Committed in:** `0b88f9e` (Task 3 commit)

---

**Total deviations:** 4 (3 blocking, 1 missing-critical). **Impact:** all necessary to make the plan's own acceptance criteria pass (test discovery, dependency resolution, the D-08 grep, the worker trust boundary). No scope creep — no behavior beyond the plan's tasks.

## Issues Encountered

- **sqlite-wasm `BindingSpec` vs the store `SqlParam[]`:** the opfs-sahpool `Database` bind API wants `readonly BindableValue[]`; the store's `Stmt` port uses `SqlParam[]` (`string|number|null`, a subset). Resolved by copying the params into a fresh `BindableValue[]` in the Db-port adapter (not a cast through `unknown`). Resolved within Task 2.
- **WebWorker vs DOM lib for db-worker.ts:** the worker uses `self.onmessage`/`MessageEvent`; a `/// <reference lib="webworker" />` at the file head supplies the worker globals without adding `WebWorker` to the whole apps/web lib set (which would leak worker globals into React code). Typecheck clean under `skipLibCheck`. Resolved within Task 2.
- **Worker-bundle proof:** `pnpm build` does not emit a worker chunk until something in the entry graph imports `createDbClient` (the inspector does so in 02-05). Verified the worker genuinely bundles NOW via a throwaway probe entry (`db-worker-*.js` 232 kB + `sqlite3.wasm` 909 kB, no COOP/COEP), then removed the probe — so the acceptance "the worker bundles" is demonstrated, not assumed.

## Known Stubs

None. The `return []` paths in `ingest.ts` (`geocodeCity` on a blocked/non-ok fetch) and `return {}` in `registry.ts` (`parseConfig` on a missing/invalid config_json) are honest empty-result guards, not UI placeholder stubs — no hardcoded empty data flows to a rendered surface, no "coming soon"/TODO/placeholder text anywhere in the store-host source.

## User Setup Required

None — all sources in this plan are keyless (Open-Meteo, nager.date, NASA RSS, local solar/lunar). No env vars, secrets, or external service configuration introduced.

## Next Phase Readiness

- **02-05 (inspector):** `createStoreHost` assembles dbClient + registry + scheduler; `db-client.simulateMigrationFailure()` drives the SIG-04 success-criterion-5 UAT; `registry.listSources()` + `setSourceStatus` back the source list and the stalled-reason display; `geocodeCity`/`buildWeatherSource` back the city-search UI; `exportHistory`/`rebuild`/`runRetention` back the inspector triggers. Importing `index.ts` is what pulls the DB worker into the real build graph (and finally bundles the worker chunk into the app).
- **03/04:** the engine/forms read `metric_sample`/`baseline`, which are now populated end-to-end: fetched payload → pure normalizer → idempotent store → derived rebuild.
- **Perishable (carry forward):** the CORS-verified default endpoints (Open-Meteo ×3, NASA RSS, nager.date) were verified 2026-12-15 and MUST be re-measured before release — a feed that stops sending ACAO simply goes `stalled` (D-08), it is never recovered via an intermediary.
- **No blockers.** CONN-01/CONN-02 transport half, SIG-02 idempotent refresh/re-poll, and SIG-04 worker backup/rollback are all satisfied; D-05/D-06/D-07/D-08/D-13 all honored.

## Self-Check: PASSED

- All 16 store-host source/test files + `apps/web/vitest.config.ts` + this SUMMARY verified present on disk.
- All three task commits (`afbbea7`, `667dee9`, `0b88f9e`) verified in git history.
- 33 store-host tests + full 288-test cross-project suite green; `pnpm boundaries` (128 modules), `pnpm typecheck`, `pnpm build` (worker bundles, no COOP/COEP), and `pnpm lint` all exit 0.

---
*Phase: 02-signals-store-keyless-data*
*Completed: 2026-12-15*
