---
phase: 05-board-ui-control-surface
plan: 04
subsystem: connectors
tags: [connectors, signals, news-desk, rss, provenance, retention]

requires:
  - phase: 02-connectors
    provides: connector contract (Normalizer, NormalizeCtx, ConnectorManifest), buildSignal, certifyConnector, six-fixture harness, RSS feed.items normalizer
provides:
  - STREAM_KEYS.feedStory = 'feed.story' (scalar n=1 story markers, no text)
  - SignalParts.fetchedVia optional override (default 'device')
  - normalizeNewsDesk + NEWS_DESK_MANIFEST + NEWS_DESKS (certified, fetchedVia 'relay')
  - storyMarkersFromFeedItems (RSS feed.items -> feed.story, fetchedVia 'derived')
affects: [watches, board-store, story-volume baseline, BOARD-03]

tech-stack:
  added: []
  patterns:
    - "Provenance override via SignalParts.fetchedVia — relay-aggregated payloads and derived markers never claim 'device'"
    - "Text-retention escape hatch: mirror a text stream as scalar count markers (low-cadence, 400 d) carrying no text"

key-files:
  created:
    - packages/connectors/src/news-desk/manifest.ts
    - packages/connectors/src/news-desk/normalize.ts
    - packages/connectors/src/news-desk/normalize.test.ts
    - packages/connectors/src/news-desk/markers.ts
    - packages/connectors/src/news-desk/markers.test.ts
    - packages/connectors/src/news-desk/index.ts
    - packages/connectors/src/news-desk/__fixtures__/{ok,empty,malformed,rate-limited,skewed-clock,late-arrival}.json
  modified:
    - packages/core/src/signals/stream-keys.ts
    - packages/connectors/src/signal-builder.ts
    - packages/connectors/src/index.ts

key-decisions:
  - "news-desk upstreamId = contentHash(['news-desk', desk, url]); headline/date edits do not fork a story, same url on two desks is two stories"
  - "Groups with a non-string or blank publisher are dropped (no 'unknown' publisher bucket)"
  - "Entry dates outside the ECMAScript Date range (|ms| > 8.64e15) fall back to fallbackObservedAtMs instead of throwing in toISOString()"
  - "Story URLs > 2048 chars are dropped; URL is never persisted, only hashed"
  - "Markers skip feed items whose observedAt is unparseable rather than throwing"

requirements-completed: [BOARD-03]

duration: 7min
completed: 2026-12-20
---

# Phase 5 Plan 04: News-Desk feed.story Signals Summary

**Certified pure `news-desk` normalizer turning the server-aggregated `/alpha/news` payload into text-free scalar `feed.story` markers (fetchedVia 'relay'), plus an RSS marker deriver (fetchedVia 'derived') so story volume survives the 7-day text GC for the 28-day baseline.**

## Performance

- **Duration:** ~7 min
- **Started:** 2026-12-20T22:07Z
- **Completed:** 2026-12-20T22:14Z
- **Tasks:** 2 (both TDD: RED + GREEN commits each)
- **Files:** 15 created/modified

## Accomplishments

- `STREAM_KEYS.feedStory = 'feed.story'` added to the canonical registry in core.
- `buildSignal` now honours an optional `parts.fetchedVia` (`'device' | 'relay' | 'derived'`), defaulting to `'device'` — all existing connectors unchanged (their tests still pass).
- `normalizeNewsDesk`: structural validation from `unknown`, desk allowlist (`local|world|culture|fintech|social|tech`), https-only URLs, caps (12 groups, 60 entries/group, publisher ≤ 80 chars), in-payload dedup by upstreamId; emits scalar n=1, unit `count`, dims `{desk, publisher}`, `fetchedVia: 'relay'`.
- `NEWS_DESK_MANIFEST` (cadence 600 s, 144/day, low-cadence, content-hash, `/alpha/news`) self-certifies.
- `storyMarkersFromFeedItems(items, desk, ctx)`: filters `feed.items`, preserves the item's observedAt, `contentHash(['marker', upstreamId ?? id])`, publisher = `dimensions.feed ?? 'rss'` (≤ 80), desk slug guard `/^[a-z][a-z0-9-]{0,23}$/`.
- Package barrel exports `NEWS_DESK_MANIFEST`, `NEWS_DESKS`, `NewsDesk`, `normalizeNewsDesk`, `storyMarkersFromFeedItems`.

## Task Commits

1. **Task 1: feed.story key, fetchedVia override, news-desk normalizer + fixtures**
   - RED `185a2e5` test(05-04): add failing news-desk normalizer tests and six-fixture matrix
   - GREEN `1fe27ec` feat(05-04): feed.story stream key and certified news-desk normalizer
2. **Task 2: Story markers derived from device-direct RSS items**
   - RED `79654f4` test(05-04): add failing story-marker derivation tests
   - GREEN `2546ade` feat(05-04): derive feed.story markers from device-direct RSS items

No REFACTOR commits were needed.

## Acceptance Checks

- `feedStory: 'feed.story'` present in stream-keys.ts (line 38).
- `fetchedVia: 'relay'` present in news-desk/normalize.ts; `parts.fetchedVia ?? 'device'` in signal-builder.ts.
- Title/excerpt manual check: the only `title|excerpt` hit in normalize.ts is the module doc comment (line 11). Neither field is read from the entry; only `url` (hashed) and `date` are. `normalize.test.ts` asserts that no title, excerpt, image or URL appears anywhere in `JSON.stringify(signal)`.
- `grep -rn "fetch(" packages/connectors/src/news-desk` returns nothing (pure).
- `fetchedVia: 'derived'` present in markers.ts; `storyMarkersFromFeedItems` exported from packages/connectors/src/index.ts.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Out-of-range numeric dates would throw**
- **Found during:** Task 1
- **Issue:** The plan's `Number.isFinite(date)` guard accepts e.g. `1e20`, and `new Date(1e20).toISOString()` throws `RangeError`, which breaks the "never throws" guarantee.
- **Fix:** Dates outside ±8.64e15 ms fall back to `ctx.fallbackObservedAtMs`. The malformed fixture includes a `1e20` date to prove it.
- **Files modified:** packages/connectors/src/news-desk/normalize.ts, __fixtures__/malformed.json
- **Commit:** 1fe27ec

**2. [Rule 2 - Missing validation] URL length cap and blank-publisher guard**
- **Found during:** Task 1
- **Issue:** A huge URL string would be hashed with no limit. A non-string or blank `source` has no meaningful publisher dimension.
- **Fix:** URLs over 2048 chars are dropped. Groups whose `source` is not a non-empty string (after trim) are dropped.
- **Commit:** 1fe27ec

**3. [Rule 1 - Bug] Unparseable item observedAt in markers**
- **Found during:** Task 2
- **Issue:** `Date.parse` on a corrupt observedAt gives NaN, and `isoUtc(NaN)` throws.
- **Fix:** Such items are skipped. A test covers it.
- **Commit:** 2546ade

No files outside `files_modified` were touched.

## Issues Encountered

- A fresh worktree needs `pnpm typecheck` (tsc -b) to build `@dayflow/core`'s `dist/` before vitest can resolve it. This was expected and did not count as a fix attempt.
- `Signal.provenance.upstreamId` is optional, not nullable (exactOptionalPropertyTypes), and text values need `truncated`. The test fixtures were adjusted to match.

## Deferred Issues (out of scope, pre-existing)

- `pnpm lint` (biome check .) exits 1 with 2 errors in files this plan did not touch: `apps/web/public/alpha/orbit.js:1300` (noUnusedVariables) and `apps/web/public/alpha/world-atlas.js` (format). `biome check packages/connectors packages/core` reports no errors. Its 7 warnings are pre-existing (useMathMinMax in core, unused suppressions in vitest configs). These are logged here rather than in deferred-items.md to avoid write conflicts with the parallel wave-1 worktrees.

## Known Stubs

None.

## Threat Flags

None. Every surface is covered by T-05-04-01..04:
- type guards, allowlist and https-only (01)
- caps (02)
- no-text assertion (03)
- relay/derived provenance (04)

## Next Phase Readiness

- The BoardStore/Watch wiring can ingest `normalizeNewsDesk(await res.json(), ctx)` from `/alpha/news` and call `storyMarkersFromFeedItems(rssSignals, 'space', ctx)` after each NASA RSS ingest.
- `feed.story` classes as `low-cadence` through the existing `classFor` (scalar → low-cadence), so it gets 400-day retention with no store changes.

## Self-Check: PASSED

- Files: all 15 created/modified files exist (`ls packages/connectors/src/news-desk` shows index/manifest/normalize/markers + tests + 6 fixtures).
- Commits: 185a2e5, 1fe27ec, 79654f4, 2546ade all present in `git log`.
- `pnpm typecheck` (tsc -b): exit 0.
- `pnpm exec vitest run --project connectors --project core`: Test Files 43 passed (43), Tests 493 passed (493).
- `pnpm test:connectors`: Test Files 9 passed (9), Tests 128 passed (128).
- `pnpm test:core`: Test Files 34 passed (34), Tests 365 passed (365).
- `pnpm boundaries`: no dependency violations found (441 modules, 1244 dependencies cruised).
- `pnpm lint`: FAILS on 2 pre-existing errors in apps/web/public/alpha/* (see Deferred Issues); changed packages are clean.
- `certifyConnector(NEWS_DESK_MANIFEST).failed` is `[]` (asserted in normalize.test.ts).
