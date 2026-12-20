---
phase: 05-board-ui-control-surface
plan: 08
subsystem: store-host
tags: [db-worker, dbclient, validation, news-desk, rss, locale, sqlite]

requires:
  - phase: 05-board-ui-control-surface
    provides: "05-03 store v4 board repo (appendBoardAction, readBoardActions, interaction events, app_kv, topicVolume, publisherMix, firstLaunchAt)"
  - phase: 05-board-ui-control-surface
    provides: "05-04 normalizeNewsDesk, NEWS_DESK_MANIFEST, storyMarkersFromFeedItems, STREAM_KEYS.feedStory"
  - phase: 04
    provides: "v3 tuning repo (upsertTuningProfile, readTuningProfile, appendLedgerEntry, readLedger, upsertMutedTopic, readActiveMutedTopics)"
provides:
  - "board-ops.ts: BOARD_OP_TYPES (15 ops), isBoardOpType, handleBoardOp, MAX_READ_ROWS"
  - "DbClient typed methods: appendBoardAction, readBoardActions, appendInteraction, readInteractions, readKv, writeKv, topicVolume, publisherMix, firstLaunchAt, readTuningProfile, writeTuningProfile, appendTuningLedger, readTuningLedger, upsertMute, readActiveMutes"
  - "news-ingest.ts: ingestNewsGroups, NEWS_DESK_SOURCE_ID, EXTERNAL_STATUS"
  - "ingest.ts: RSS_SOURCE_DESKS (default:rss:nasa -> space) with feed.story markers"
  - "scheduler.ts: 'skipped-external' PollOutcome"
  - "registry.retargetSource + RetargetResult"
  - "locale-sync.ts: syncLocaleSources, LocaleTarget"
  - "default-sources.ts exports openMeteoForecastUrl, holidaysUrl, utcYearOf"
affects: [05-11 workspace wiring, BoardStore, Watches, Tuning Drawer/Studio, inspector]

tech-stack:
  added: []
  patterns:
    - "Worker ops validated in a pure module (board-ops.ts) so they are testable against node:sqlite; the worker only delegates"
    - "External (non-polled) sources: status 'external' plus config.external so a status flip cannot make them polled"
    - "Registry config writes merge a patch into the current config_json instead of overwriting it from a stale snapshot"

key-files:
  created:
    - apps/web/src/store-host/board-ops.ts
    - apps/web/src/store-host/board-ops.test.ts
    - apps/web/src/store-host/news-ingest.ts
    - apps/web/src/store-host/news-ingest.test.ts
    - apps/web/src/store-host/locale-sync.ts
    - apps/web/src/store-host/locale-sync.test.ts
    - apps/web/src/store-host/node-db.test-support.ts
  modified:
    - apps/web/src/store-host/db-worker.ts
    - apps/web/src/store-host/db-client.ts
    - apps/web/src/store-host/db-client.test.ts
    - apps/web/src/store-host/ingest.ts
    - apps/web/src/store-host/ingest.test.ts
    - apps/web/src/store-host/scheduler.ts
    - apps/web/src/store-host/scheduler.test.ts
    - apps/web/src/store-host/registry.ts
    - apps/web/src/store-host/default-sources.ts
    - apps/web/src/store-host/index.ts

key-decisions:
  - "Validation failures throw TypeError('invalid <op> payload') before any write; every list read is capped at 500 rows (interaction-read keeps the newest 500, still ascending)"
  - "The aggregate reads (topic-volume, publisher-mix) only accept STREAM_KEYS.feedStory"
  - "InteractionKind and the tuning enums are mirrored as runtime sets in board-ops.ts, because core exports them as types only"
  - "The news-desk row is status 'external' with config.external = true and defaultKey 'external:news-desk'. A user pause or remove is respected; a resumed (active) row is reset to external"
  - "retargetSource stores the endpoint in config_json, since the source table has no endpoint column, and clears etag/last_modified, which belong to the old URL"
  - "syncLocaleSources clears lastPolledAtMs on retarget so the new place is due on the next tick"
  - "LocaleTarget.country is ISO alpha-2 (map from WorkspaceLocale.countryCode, not .country); the optional name is the only source of config.city.name"

patterns-established:
  - "node-db.test-support.ts: tests get a real migrated store plus a DbClient slice that applies the worker's source-sql guard"

requirements-completed: [BOARD-05, BOARD-03, TUNE-03]

duration: 10min
completed: 2026-12-20
---

# Phase 5 Plan 08: Store-Host Board/Tuning Ops, News Ingest and Locale Sync Summary

**The store host now has typed, payload-validated DB-worker ops for the v4 board repo and the v3 tuning repo, with no new raw SQL. It also gains:**
- **news ingest:** stores the `/alpha/news` desk payload the workspace already fetched as relay-provenance `feed.story` markers, with no second poll
- **NASA markers:** the NASA feed also produces `feed.story` markers for the space desk
- **locale sync:** the Open-Meteo, solar/lunar and holidays sources now follow the user's city

## Performance

- **Duration:** ~10 min
- **Started:** 2026-12-20T22:21:24Z
- **Completed:** 2026-12-20T22:31:06Z
- **Tasks:** 3 (all TDD: one RED and one GREEN commit each)
- **Files:** 17 (7 created, 10 modified)

## Accomplishments

- **`board-ops.ts`** handles 15 ops (`board-*`, `interaction-*`, `kv-*`, `topic-volume`, `publisher-mix`, `first-launch`, `tuning-*`, `mute-upsert`, `mutes-active`). Each op has its own guard covering:
  - types
  - length caps: id/scope/widgetId ≤ 128, reason ≤ 140, kv value ≤ 4096, before/after ≤ 8 KB, profile ≤ 16 KB
  - allowlists for op, actor, kind, stream and tuning enums
  - the kv key regex `^[a-z0-9:._-]{1,64}$`
  - limit clamping to 500
- **`db-worker.ts`:** `WorkerRequest.type` is widened by `BoardOpType`. Its `default:` branch calls `handleBoardOp(db, req.type, req.payload)` for board ops; any other unknown type still throws. Existing cases are unchanged.
- **`DbClient`:** 15 new typed methods, one per op. Write methods resolve to `void`.
- **`ingestNewsGroups`:**
  - On first use it creates the `news-desk` source row (`status 'external'`, config `{external: true, fetchedVia: 'relay', endpoint: '/alpha/news'}`).
  - It runs `normalizeNewsDesk` and inserts the result. Calling it again with the same payload inserts 0.
  - The file contains no `fetch(`.
- **`ingestPayload`:** for an rss source whose `config.defaultKey` maps through `RSS_SOURCE_DESKS`, it adds `storyMarkersFromFeedItems(signals, desk, ctx)` to the same single insert.
- **Scheduler:** returns `'skipped-external'` for `status === 'external'` or `config.external === true`. It skips before the breaker and before any fetch, even when the poll is forced.
- **`registry.retargetSource`:** checks the endpoint with `validateSourceUrl` (https only), merges the config patch into the current config, keeps `defaultKey` pinned, and nulls etag/last_modified.
- **`syncLocaleSources`:**
  - Range-checks lat/lon (anything outside ±90/±180 or non-finite writes nothing) and checks country against `/^[A-Z]{2}$/`.
  - Only writes to a source when something changed. It skips tombstoned defaults, and a refused retarget skips only that source.
- **`index.ts`** exports `ingestNewsGroups`, `NEWS_DESK_SOURCE_ID`, `NewsIngestDeps`, `syncLocaleSources`, `LocaleTarget`, `RSS_SOURCE_DESKS`, `BOARD_OP_TYPES`, `BoardOpType`, `MAX_READ_ROWS` and `RetargetResult`.

## Task Commits

1. **Task 1: Typed board/tuning ops, worker delegation and DbClient methods**
   - RED `6a8e2e2` test(05-08): add failing board/tuning op and DbClient method tests
   - GREEN `80626db` feat(05-08): typed board/tuning worker ops with payload validation
2. **Task 2: News-desk ingest, RSS markers and external source status**
   - RED `4379935` test(05-08): add failing news-desk ingest, NASA marker and external-skip tests
   - GREEN `5d8c5e3` feat(05-08): news-desk ingest, NASA story markers, external sources never polled
3. **Task 3: Locale sync and store-host barrel**
   - RED `f57a9f6` test(05-08): add failing locale-sync and retargetSource tests
   - GREEN `f115cca` feat(05-08): locale sync for device-direct sources and store-host barrel

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Test support file outside files_modified: `apps/web/src/store-host/node-db.test-support.ts`**
- **Issue:** The plan says to drive the tests against `openNodeDb`. That function is not on `@dayflow/store`'s package exports (on purpose, to keep the surface browser-safe), and the web tsconfig has no Node types, so a web test cannot import it.
- **Fix:** Added a test-only helper. It loads `node:sqlite` through a runtime specifier, wraps it as the store `Db` port, and runs the real `migrate(MIGRATIONS)`. It also provides `dbClientOver(db)`, which applies `assertSourceSql`, so the new news-desk and retarget SQL are proven legal under the worker's guard. Three test files share it, and application code never imports it.
- **Commit:** 6a8e2e2

**2. [Rule 1 - Bug] `retargetSource` wrote to an `endpoint` column that does not exist**
- **Issue:** The plan's SQL was `UPDATE source SET endpoint = ?, config_json = ?`, but the `source` table has no `endpoint` column. The endpoint lives in `config_json`.
- **Fix:** It now runs `UPDATE source SET config_json = ?, etag = NULL, last_modified = NULL WHERE id = ?`, with the endpoint merged into the config.
- **Commit:** f115cca

**3. [Rule 1 - Bug] Stale conditional-request validators after a retarget**
- **Issue:** Holidays use conditional GET. Keeping the GB etag after switching to `/US` could produce a false 304, and the new country's holidays would never load.
- **Fix:** `retargetSource` clears etag and last_modified. A test covers this.
- **Commit:** f115cca

**4. [Rule 2 - Correctness] `retargetSource` merges a patch and returns a result**
- **Issue:** The plan had it write a full `config` and return `Promise<void>`. Writing a full config built from a `listSources` snapshot could overwrite a concurrent `recordPoll`'s `lastPolledAtMs`, or drop `defaultKey`.
- **Fix:** It reads the current config, merges the patch and pins `defaultKey`. It returns `{ok} | {ok:false, reason}`, the same shape as `addSource`, so locale-sync can abort one source without try/catch.
- **Commit:** f115cca

**5. [Rule 2 - Correctness] The external news-desk source survives status changes**
- **Issue:** `registry.resumeSource` sets status to `'active'`. A status-only check would let a resumed news-desk row be polled at `/alpha/news`, which is the second poll the plan forbids. Also, `removeSource` hard-deletes rows without a `defaultKey`, so the next ingest would silently re-create a source the user removed.
- **Fix:**
  - The scheduler also skips when `config.external === true`.
  - The row carries `defaultKey: 'external:news-desk'`, so a remove leaves a tombstone instead of deleting the row.
  - `ingestNewsGroups` respects `paused`/`removed`, resets any other status back to `external`, and inserts with `ON CONFLICT (id) DO NOTHING` so two overlapping first calls cannot race.
- **Commit:** 5d8c5e3

**6. [Rule 2 - Correctness] Locale sync clears `lastPolledAtMs` and drops stale city names**
- **Issue:** Without this, the Weather Watch would keep showing London for up to one cadence (30 min) after a city change, and `config.city.name` would still say 'London' on New York coordinates.
- **Fix:** A retarget sets `lastPolledAtMs: null`. `city.name` now comes only from `LocaleTarget.name`, a new optional field.
- **Commit:** f115cca

**7. [Scope] `handleBoardOp` is not re-exported from `index.ts`**
- Only `BOARD_OP_TYPES`, `BoardOpType` and `MAX_READ_ROWS` are exported. `handleBoardOp` runs only inside the worker, so it stays off the main-thread barrel. `pnpm test:bundle` is clean.

---

**Total deviations:** 7: 1 blocking, 2 bugs, 3 correctness, 1 scope note. None are architectural.

## Notes for 05-11 (wiring)

- Call `syncLocaleSources(registry, { latitude, longitude, country: locale.countryCode, name: locale.name }, clock.now())`, debounced, whenever the locale changes. `WorkspaceLocale.country` is a display name, not a code.
- Call `ingestNewsGroups({ db: dbClient, clock, rng }, groups)` with the payload `fetchLiveNews` already returned.
- `storyMarkersFromFeedItems` (from 05-04) takes the publisher from the RSS item's `dimensions.feed`, which the RSS normalizer sets to the **source id**. So `publisherMix('feed.story', 'space', …)` reports the NASA source's ULID as the publisher. A display mapping, or a connector-side publisher label, is a follow-up; it is not in this plan's files.

## Deferred Issues (out of scope, pre-existing)

- `pnpm lint` exits 1 on the 2 known errors in `apps/web/public/alpha/orbit.js:1300` and `apps/web/public/alpha/world-atlas.js`. Both were present at base 0354bdb. Biome reports no errors and no warnings in `apps/web/src/store-host` (bracket-access `useLiteralKeys` infos only, the same as the rest of the store-host).

## Threat Model Compliance

- **T-05-08-01:** each op has its own guard, with length caps, allowlists for op, kind, stream and enums, and JSON size caps. Repo calls are parameterized. Tested.
- **T-05-08-02:** `git diff 0354bdb -- apps/web/src/store-host/source-sql-guard.ts` is empty. The new news-desk and retarget statements pass the existing guard, proven through `dbClientOver`.
- **T-05-08-03:** `retargetSource` calls `validateSourceUrl` before writing. Lat/lon are range-checked and the country is checked against `/^[A-Z]{2}$/`.
- **T-05-08-04:** the normalizer caps apply, inserts are idempotent (tested), and the scheduler never polls `external` (tested).
- **T-05-08-05:** board, interaction and kv reads require a scope. List reads are capped at 500. The v3 tuning tables have no scope column by design.

## Known Stubs

None. The workspace call sites are 05-11's scope, as the plan states.

## Self-Check: PASSED

- Files: all 7 created files exist, and the 10 modified files are in `git diff --stat 0354bdb..HEAD` (17 files).
- Commits 6a8e2e2, 80626db, 4379935, 5d8c5e3, f57a9f6 and f115cca are present in `git log`.
- `pnpm exec vitest run --project web apps/web/src/store-host`: 11 files, **119 tests passed**.
- `pnpm test` (all vitest projects): Test Files 110 passed; Tests 1005 passed, 1 skipped.
- `pnpm typecheck` (tsc -b): exit 0.
- `pnpm boundaries`: no dependency violations (479 modules, 1357 dependencies).
- `pnpm --filter @dayflow/web build` (vite): exit 0.
- `pnpm test:perf`: all performance-budget checks passed. `pnpm test:bundle`: composition clean.
- `pnpm exec biome check apps/web/src/store-host --diagnostic-level=error`: exit 0.
- Acceptance greps:
  - `export const handleBoardOp` is in board-ops.ts, and `handleBoardOp(` is in db-worker.ts.
  - db-client.ts has 8 matches for `readBoardActions|topicVolume|readTuningProfile|upsertMute`.
  - `export const ingestNewsGroups` is present, and `'external'` appears in both news-ingest.ts and scheduler.ts.
  - `storyMarkersFromFeedItems(` is in ingest.ts, and news-ingest.ts has no `fetch(`.
  - `export const syncLocaleSources` is present. registry.ts contains `retargetSource` and `validateSourceUrl`. index.ts has 2 lines matching `syncLocaleSources|ingestNewsGroups`.
