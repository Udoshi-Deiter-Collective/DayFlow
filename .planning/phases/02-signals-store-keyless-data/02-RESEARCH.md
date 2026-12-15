# Phase 2: Signals, Store & Keyless Data - Research

**Researched:** 2026-12-15
**Domain:** Browser-persistent SQLite (wa-sqlite/sqlite-wasm + OPFS), append-only signal store, robust-statistics baselines, keyless device-direct connectors (Open-Meteo, ICS, RSS/Atom, solar/lunar)
**Confidence:** HIGH on store topology, CORS, baseline math, and connector shapes (all tool-verified this session); MEDIUM on exact library choices (justified recommendations, planner has discretion per CONTEXT.md)

## Summary

This phase builds the signal substrate and its first four keyless producers. The two highest-leverage findings are both perishable and both change what the planner can lock:

1. **Use the official `@sqlite.org/sqlite-wasm` with the `opfs-sahpool` VFS, not `wa-sqlite`, for WidgetHub's topology.** `wa-sqlite@1.0.0` is the npm `latest` but is a single-maintainer project; the official SQLite WASM build is published by the SQLite team, is current (`3.55.0-build1`, 2026-12-09), and its `opfs-sahpool` VFS is the one VFS that needs **no COOP/COEP headers and no SharedArrayBuffer** `[VERIFIED: sqlite.org/wasm/doc persistence.md]`. Its single-connection constraint is a feature here: WidgetHub already mandates a single engine worker that owns derivation (ENG-09, Appendix C.2), so one writer is the design, not a limitation. `opfs-sahpool` also exposes exactly the two methods SIG-04 needs: synchronous `exportFile(name) → Uint8Array` (pre-migration backup) and `importDb(name, bytes)` (clean rollback) `[VERIFIED: sqlite.org forum + persistence.md]`.

2. **The default-feed set D-06 wants to lock is constrained by live CORS reality, verified by curl this session (2026-12-15).** Open-Meteo forecast/geocoding/air-quality are all `ACAO: *` (clean). For RSS, **NASA (`www.nasa.gov/feed/`), NYT HomePage, USGS earthquakes, NOAA SWPC, and Wikimedia "On this day"** send `ACAO: *`; **BBC, The Verge, Ars Technica, GitHub `.atom`, NPR, CNN all send NO `Access-Control-Allow-Origin`** and are therefore unreadable from a browser. **No public-holiday *ICS* endpoint sends CORS headers** (Google, Thunderbird, officeholidays all blocked). The only CORS-clean holiday source is **nager.date's JSON API** — which returns `304` on `If-Modified-Since` with CORS intact. This forces a planning decision: the "public holiday" default is a JSON connector (nager.date), not an ICS one; the ICS connector still exists but serves user-supplied calendar URLs and is day-0-blocked for most public calendars (D-08 honest-failure path).

Everything else — baseline median+MAD math (pulled forward per D-01), ULID generation, byte-identical rebuild, scheduling/backoff, rollups — is pure, well-specified, and buildable with zero or minimal dependencies, keeping `core` dep-free (ADR-0001) and concentrating any new deps in `store`/`connectors`.

**Primary recommendation:** Store = official `@sqlite.org/sqlite-wasm` + `opfs-sahpool` VFS in a dedicated worker (no COOP/COEP). Core stays zero-dep: hand-roll ULID, median/MAD, and solar/lunar in `core`. Connectors package carries `fast-xml-parser` (RSS/Atom, runs in Node + browser) and `ical.js` (ICS RRULE expansion) as justified deps; validation guards are hand-rolled in `core/signals` and Zod lives only at the `store`/`connectors` boundary. Default feeds: Open-Meteo (weather/air), NASA + one of {USGS, NOAA SWPC, Wikimedia} (RSS, all with ETag), nager.date (holidays, JSON), solar/lunar (local, always available).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Derivation boundary (vs Phase 4)**
- **D-01: Real baseline math lands in Phase 2.** `core/metrics` (signal → metric_sample windowing) and `core/baseline` implement the actual ENG-02 computation — rolling median + MAD per cycle segment, provisional below 7 in-segment observations — not a placeholder. Phase 4 *consumes* baselines; it does not build them. Rationale: the late-arrival and rebuild-identity criteria are only honestly testable against real baseline semantics, and the math is pure, well-specified stats.
- **D-02: Deliberately broad metric set.** Cover every `SignalValue` kind the four connectors can emit (scalar, interval, enum, text, bool) with at least one derived metric each, so Phase 3 forms and Phase 4 scoring inherit realistic variety. Exact metric definitions are planner's choice within that mandate.

**Visibility surface**
- **D-03: Signals inspector page** in `apps/web` alongside the Phase 1 sentinel: table of streams with row counts, latest values, `observedAt`/`ingestedAt` ages, provenance, confidence. Plain tables — no dependency on the nine forms.
- **D-04: Inspector includes manual triggers** — fetch-now per source, drop-and-rebuild derived tables with a visible hash-match verdict (success criterion 2), and run-GC-now. Every phase success criterion must be demonstrable by hand in UAT, not only in CI.

**Source configuration & CORS posture**
- **D-05: Source-management UI** on the inspector surface — add/remove/pause sources, persisted to the real `source` table. This exercises the connector-registration path Phase 8 onboarding will later drive.
- **D-06: Curated CORS-verified defaults** so a fresh profile has data on day 0 (previews ENG-10's cold-start posture): weather for a default location, a public-holiday ICS, 2–3 RSS feeds verified to send CORS headers, plus solar/lunar (no network). **Research must verify candidate feeds' CORS headers before planning locks the default set.** *(DONE — see "CORS Verification" section. Note the public-holiday ICS requirement cannot be met CORS-clean; nager.date JSON is the substitute.)*
- **D-07: Weather location = city search first.** Open-Meteo's keyless geocoding API as the primary path; a "use my location" button behind the browser geolocation permission as an opt-in convenience. No permission prompt unless asked for. Location never leaves the device.
- **D-08: CORS-blocked feeds fail honestly — no proxy of any kind this milestone.** A blocked source goes `stalled` with the real reason in plain language ("this feed's server doesn't allow browser access"); the limitation is documented. Mirrors the Phase 7 scope guard: a proxy converts zero-custody into traffic brokering; the M2 relay is the designed answer.

**Retention, scheduling & corpus capture**
- **D-09: Full rollup machinery now.** Per-class retention including the 35-day→hourly rollup path, tested against synthetic aged fixtures (the only way to test it in any phase). Rollups must preserve baseline fidelity (~2% of size, PRD §13.8) — build them alongside the baseline math so the two stay honest against each other.
- **D-10: Cadence scheduler as the host transport layer.** Each connector declares its polling cadence and rate budget (already a certification item); the host scheduler polls while the app is open with conditional requests (ETag/If-Modified-Since), backoff + jitter from injected entropy, and a circuit breaker. Refresh-on-open catches up after absence via `observedAt` backfill. No web background sync this milestone.
- **D-11: Signal-history export ships now.** JSON export with full envelope fidelity from the inspector/store layer, documented as the replay-corpus capture format Phase 6's runner will consume. Starts the calendar-gated corpus clock with a real artifact. Consent flow and compensated collection remain Phase 6.

### Claude's Discretion
- Store/fetch-host runtime placement (OPFS sync access handles effectively require a dedicated worker — planner decides exact topology and any COOP/COEP header needs)
- Envelope validation placement given `core`'s zero-runtime-dep rule (hand-rolled guards in `core/signals` vs Zod at the store/connector boundary packages)
- ULID generation using the existing injected clock/entropy ports
- Byte-identical rebuild mechanics (canonical row ordering, serialization, hash comparison)
- Migration backup/rollback mechanics on OPFS
- Late-arrival test fixture design (no transaction connector exists until Phase 7 — synthetic stream acceptable)
- Exact default feed/ICS choices within D-06, subject to CORS verification
- Inspector visual treatment (must use Lumen tokens — the palette validator gates it like everything else)

### Deferred Ideas (OUT OF SCOPE)
- **Consent flow + compensated collection program** → Phase 6 (QUAL-02) by design; Phase 2 only ships the capture format/export
- **Dev-only CORS proxy** — considered and rejected (D-08); recorded so it is not re-proposed under test-coverage pressure
- **Hourly-rollup consumption in scoring** → Phase 4 decides how rollups feed baselines beyond the fidelity guarantee D-09 establishes
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| SIG-01 | Signals append-only, immutable, sole source of truth; `metric_sample`+`baseline` rebuild byte-identically from `signal` | Byte-identical rebuild mechanics (canonical ordering + deterministic serialization + SQL/app hashing) in "Byte-Identical Rebuild"; `core/metrics`+`core/baseline` pure derivation per D-01 |
| SIG-02 | Re-fetching a provider window creates no duplicate signals (idempotent upsert on `upstream_id` or content hash) | Partial unique index `signal_upstream_uq` (PRD §14.1); `INSERT ... ON CONFLICT DO NOTHING`; content-hash fallback for feeds without stable IDs — see "Idempotent Ingest" |
| SIG-03 | Analytics/baselines read `observedAt`; "new since last seen" reads `ingestedAt`; 48h-late lands on true date without phantom anomaly | Time-honesty is schema-level (two INTEGER epoch-ms columns + two indexes); baseline windows query `observed_at`; the diff ribbon queries `ingested_at` — see "Time Honesty" + late-arrival test |
| SIG-04 | SQLite store (wa-sqlite+OPFS on web) with forward-only migrations, pre-migration backup, clean rollback on failure | `@sqlite.org/sqlite-wasm` + `opfs-sahpool` VFS; `exportFile`/`importDb` backup+rollback; versioned `user_version`-driven migrations — see "Store Topology" + "Migrations" |
| SIG-05 | Retention and GC run per data class on idle; text/content defaults to 7 days | Retention classes from PRD §13.8; `requestIdleCallback`-driven incremental GC; 35-day→hourly rollup path — see "Retention & GC" |
| CONN-01 | Open-Meteo, ICS, RSS/Atom, solar/lunar deliver signals device-direct with conditional requests and backoff | All four connector shapes + fetch-host transport (ETag/If-Modified-Since, backoff+jitter, circuit breaker) — see "Connectors" + "Scheduling/Backoff"; CORS verified live |
| CONN-02 | Connectors are pure normalizers passing the certification checklist incl. failure matrix (401/403/429/5xx/malformed/empty/skew) | 16-item checklist (DATA_SOURCES.md) + six-fixture matrix (TESTING.md); normalizer purity enforced by `connectors-no-transport` depcruise rule — see "Certification" |
</phase_requirements>

## Project Constraints (from CLAUDE.md + repo invariants)

These carry the same authority as locked decisions. The planner must not recommend anything that violates them.

- **TypeScript strict, no `any`.** Repo already enforces `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `isolatedModules` via `tsconfig.base.json` `[VERIFIED: tsconfig.base.json]`. Use `unknown` + narrow at boundaries.
- **Named exports only.** No default exports — except where a tool's config loader requires one (vitest config files carry a `biome-ignore lint/style/noDefaultExport` — follow that established pattern) `[VERIFIED: packages/core/vitest.config.ts]`.
- **`core` has zero runtime dependencies** (ADR-0001). `packages/core/package.json` ships empty `dependencies`/`peerDependencies`/`optionalDependencies` and the `core-no-runtime-deps` depcruise rule plus `scripts/check-core-purity.mjs` enforce it. `core/signals`, `core/metrics`, `core/baseline`, `core/time` land here and must stay dep-free `[VERIFIED: packages/core/package.json, tools/boundary-rules.cjs]`.
- **`core` has no DOM/network/I/O.** `core-no-node-builtins` forbids node builtins; `tsconfig.json` sets `lib: ["ES2022"], types: []` so DOM globals don't type-check `[VERIFIED: packages/core/tsconfig.json]`. The store's OPFS/worker code and all `fetch` live in `apps/web` (the host) or a thin non-core package, **never** in `core`.
- **No ambient clock/entropy in `core`.** `Date.now()`/`Math.random()` are a lint error in `core` via the GritQL `no-ambient-clock` plugin. Use the existing `Clock`/`Rng` ports (`packages/core/src/time/clock.ts`: `fixedClock`, `seededRng`, `nextInt`) for `ingestedAt`, ULID entropy, and backoff jitter `[VERIFIED: packages/core/src/time/clock.ts]`.
- **Connectors are pure normalizers** (`connectors-no-transport`): no transport code. The rule forbids importing node HTTP builtins (`http|https|http2|net|tls|dgram|dns`) but **does NOT catch the `fetch` global** — purity here is structural (the normalizer signature is `payload → Signal[]`), so the plan must keep every connector's exported normalizer free of `fetch`/network and put all transport in the host `[VERIFIED: tools/boundary-rules.cjs]`.
- **No charting library anywhere** (ADR-0006/0009): the inspector uses plain HTML tables (D-03), never a chart dep. `no-charting-library` depcruise rule + `check-bundle-composition.mjs` denylist enforce it `[VERIFIED: tools/boundary-rules.cjs]`.
- **Inspector UI must pass the palette validator** — no raw colors; use Lumen tokens; `scripts/scan-raw-colors.mjs` and `validate:palette` gate it `[CITED: CONTEXT.md D-05, 01-CONTEXT.md]`.
- **Supply-chain gates are live.** Any new dep must pass `pnpm audit --audit-level high --prod` (zero high/critical) and must not add a `postinstall`/`preinstall`/`prepare` script unless allowlisted in `pnpm-workspace.yaml onlyBuiltDependencies` (currently empty = no scripts permitted). `@sqlite.org/sqlite-wasm`, `fast-xml-parser`, `ical.js`, `ulidx` must be checked against this before locking `[VERIFIED: pnpm-workspace.yaml, .github/workflows/ci.yml security job]`.
- **`pnpm check` runs both `tsc -b` AND `vite build`** — vite build is stricter. Verify with both `[VERIFIED: TESTING.md, package.json]`.

## Standard Stack

### Core (lands in `packages/core` — MUST stay zero-dep)
| Module | Purpose | Dependency posture |
|--------|---------|--------------------|
| `core/signals` | Signal envelope types (PRD §6.3) + hand-rolled validation guards | Zero-dep. Hand-rolled `isSignal`/narrowing — no Zod in core. |
| `core/metrics` | signal → `metric_sample` derivation + windowing (D-01) | Zero-dep pure functions |
| `core/baseline` | rolling median + MAD per cycle segment, provisional-<7 rule (D-01, ENG-02) | Zero-dep pure functions |
| `core/time` | ULID generation (uses existing `Clock`/`Rng`), cycle-segment keys, DST-safe windows | Zero-dep. ULID hand-rolled (~50 LOC). Already has `clock.ts`. |

### Supporting (lands in `packages/store` and `packages/connectors` — deps allowed, must be justified)
| Library | Version (verified) | Purpose | Package | Why this one |
|---------|---------|---------|---------|--------------|
| `@sqlite.org/sqlite-wasm` | **3.55.0-build1** (2026-12-09) `[VERIFIED: npm view]` | Browser SQLite + OPFS persistence | `store` (web) | Official SQLite-team build; actively maintained; `opfs-sahpool` VFS needs no COOP/COEP; built-in `exportFile`/`importDb` for SIG-04 backup/rollback. Apache-2.0. |
| `better-sqlite3` | **13.2.0** `[VERIFIED: npm view]` | Node-side SQLite for store unit/integration tests | `store` (devDep, test-only) | Same SQL dialect; lets migration round-trip + rebuild-equivalence run in Vitest/Node without a browser. **Has a native build (`install` script)** — needs an `onlyBuiltDependencies` allowlist entry (reviewed security decision) OR use a prebuilt/alternative. See pitfall. |
| `fast-xml-parser` | **5.12.1** `[VERIFIED: npm view]` | RSS/Atom/JSON-Feed parsing in both Node (tests) and browser | `connectors` | Pure JS (no DOM dependency), runs identically in Node and browser — unlike `DOMParser` which is browser-only. MIT. ~1.3 MB unpacked (tree-shakes to much less). |
| `ical.js` | **2.2.1** `[VERIFIED: npm view]` | ICS/iCalendar parsing + **RRULE recurrence expansion** | `connectors` | Mozilla's reference implementation (powers Thunderbird); robust RRULE expansion — the hard part of ICS. MPL-2.0 (file-level copyleft, Apache-2.0-compatible for use as a dependency). No runtime deps. ~1.2 MB unpacked. |
| `ulidx` | **2.4.1** `[VERIFIED: npm view]` | *(alternative to hand-rolled ULID)* monotonic ULID | — | MIT. Pulls `layerr@^3`. **NOT recommended** — ULID is ~50 LOC and `core` must stay zero-dep; hand-roll instead. Listed for completeness. |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `@sqlite.org/sqlite-wasm` (`opfs-sahpool`) | `wa-sqlite` + `OPFSCoopSyncVFS` | wa-sqlite's `OPFSCoopSyncVFS` supports limited multi-tab concurrency (8-10 workers tested) and good large-DB perf, and the PowerSync 2026 survey recommends it `[CITED: powersync.com/blog/sqlite-persistence-on-the-web]`. But `wa-sqlite@1.0.0` is single-maintainer and its npm `latest` predates the official build's rapid cadence; multi-tab concurrency is a non-requirement for WidgetHub's single-engine-worker design (ENG-09). The official `opfs-sahpool` wins on maintenance, no-header-requirement, and built-in backup/restore. **The PRD §14.1 names `wa-sqlite` specifically — see Assumptions A1; if the planner prefers to honor the PRD literally, `wa-sqlite` is viable but reopens the COOP/COEP question.** |
| `ical.js` | `ts-ics` (2.4.9, MIT, 191 KB) or hand-rolled | `ts-ics` is smaller and TS-native but RRULE support is thinner. Hand-rolling ICS parsing is fine for VEVENT fields but **RRULE expansion is genuinely hard** (BYDAY/BYMONTHDAY/BYSETPOS, DST, EXDATE) — do not hand-roll it. `node-ical` pulls `temporal-polyfill` + `rrule-temporal` (heavier). `ical.js` is the proven choice. |
| `fast-xml-parser` | browser `DOMParser` | `DOMParser` is browser-only; connector normalizers must run in Node for the six-fixture test matrix (TESTING.md). A single parser that runs in both keeps the normalizer genuinely pure and testable. If avoiding the dep, inject a `parseXml` port from the host (hand-rolled regex parsing of feeds is a known footgun — don't). |
| hand-rolled solar/lunar | `suncalc` (2.1.4) / `astronomy-engine` (2.1.19, MIT) | `suncalc` is tiny (~60 KB) and popular but its npm license field is empty (repo is BSD-2-Clause — unverified via registry, see A4). `astronomy-engine` is MIT, far more accurate, but 1.8 MB. For sunrise/sunset/moon-phase the NOAA/Meeus algorithms are public-domain and ~150-200 LOC — **hand-roll in `core/time`** to keep solar/lunar truly zero-network AND zero-dep, which also lets it be the always-available day-0 source (CONTEXT.md specifics). |

**Installation (illustrative — single-writer rule applies, see "Phase 1 Integration"):**
```bash
# in packages/store
pnpm add @sqlite.org/sqlite-wasm
pnpm add -D better-sqlite3            # test-only; triggers native build gate
# in packages/connectors
pnpm add fast-xml-parser ical.js
# core: NOTHING — ULID, median/MAD, solar/lunar all hand-rolled
```

## Architecture Patterns

### Recommended package layout
```
packages/
├── core/src/
│   ├── signals/       # envelope types + hand-rolled guards (SIG envelope §6.3)
│   ├── metrics/       # signal → metric_sample derivation, windowing (D-01)
│   ├── baseline/      # median + MAD per cycle segment, provisional rule (D-01)
│   └── time/          # clock.ts (exists) + ulid.ts + cycle-segments.ts + ephemeris.ts
├── store/src/
│   ├── schema/        # DDL per migration version (PRD §14.1 verbatim)
│   ├── migrations/    # forward-only, user_version-driven; backup+rollback
│   ├── db.ts          # opfs-sahpool init, connection, exportFile/importDb wrappers
│   ├── repo/          # signal insert (idempotent), queries, rebuild, retention/GC
│   └── worker.ts      # dedicated DB worker (sahpool requires a Worker)
└── connectors/
    ├── open-meteo/    # normalizer + manifest (cadence, rate budget) + __fixtures__/
    ├── ics/           # normalizer (ical.js) + manifest + __fixtures__/
    ├── rss/           # normalizer (fast-xml-parser) + manifest + __fixtures__/
    └── solar-lunar/   # normalizer (pure, calls core/time ephemeris) + __fixtures__/
apps/web/src/
├── store-host/        # owns the Worker, fetch transport, scheduler, circuit breaker
└── inspector/         # D-03/04/05 UI (plain Lumen-token tables, no forms dep)
```

### Pattern 1: Store runs in a dedicated Worker; host owns transport
**What:** `opfs-sahpool` must run in a Worker (not the main thread) `[VERIFIED: sqlite.org persistence.md]`. All `fetch` lives in the host (`apps/web/store-host`), never in `core` or `connectors`. The flow: host fetches payload → passes payload to a pure connector normalizer → gets `Signal[]` → sends to the DB worker for idempotent insert.
**When to use:** Always — it satisfies connectors-purity, core-purity, and the single-writer DB model simultaneously.
**Example (init, main-thread side talks to worker):**
```typescript
// apps/web/store-host/db.ts — host side (DOM/network allowed here, NOT in core)
// Source: https://sqlite.org/wasm/doc/trunk/persistence.md (opfs-sahpool)
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';

const sqlite3 = await sqlite3InitModule();
const poolUtil = await sqlite3.installOpfsSAHPoolVfs({ name: 'widgethub-opfs' });
const db = new poolUtil.OpfsSAHPoolDb('/widgethub.db');  // persistent, no COOP/COEP needed
// Backup before a migration (SIG-04):
const backup: Uint8Array = poolUtil.exportFile('/widgethub.db');
// Rollback on migration failure:
poolUtil.importDb('/widgethub.db', backup);
```

### Pattern 2: Idempotent ingest on the partial unique index
**What:** Insert signals with `ON CONFLICT DO NOTHING` against `signal_upstream_uq (source_id, stream_key, upstream_id) WHERE upstream_id IS NOT NULL` (PRD §14.1). Connectors lacking a stable upstream id supply a deterministic content hash as `upstream_id` (certification requirement).
**When to use:** Every signal write. This is what makes re-polling (D-10) and the 304-driven refresh safe (SIG-02, success criterion 3).
**Example:**
```sql
-- Source: PRD §14.1
INSERT INTO signal (id, source_id, stream_key, observed_at, ingested_at, value_kind, ...)
VALUES (?, ?, ?, ?, ?, ?, ...)
ON CONFLICT (source_id, stream_key, upstream_id) DO NOTHING;  -- partial index
```

### Pattern 3: Baseline math (D-01 / ENG-02) — pure, in core
**What:** Per PRD §7.2 + ENGINE.md: `z = (x − median) / (1.4826 · MAD)` against the baseline for the **matching cycle segment**. A baseline row = `(metric, cycle_segment) → {median, MAD, p25, p75, n, computed_at}`. Provisional when `n < 7` in-segment observations (must not fire alerts above T2 — but alerts are Phase 6; Phase 2 just produces the provisional flag).
**Cycle segmentation:** ENGINE.md/PRD describe "the matching cycle segment" — the planner must choose the segment key per metric. The documented example is **hour-of-day and day-of-week** ("2.4× your usual **Tuesday**", ENGINE.md explainability example implies day-of-week segmentation). Recommend: a composite segment key the metric declares (e.g., `dow` for spending-like metrics, `hour` for sensor-like). D-02's broad metric set should exercise at least two segmentation strategies.
**Example:**
```typescript
// packages/core/baseline/mad.ts — zero-dep, pure
// Source: PRD §7.2, ENGINE.md "Stage 3 — the score"
export const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);  // immutable copy
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
export const mad = (xs: readonly number[], med: number): number =>
  median(xs.map((x) => Math.abs(x - med)));
export const robustZ = (x: number, med: number, madv: number): number =>
  madv === 0 ? 0 : (x - med) / (1.4826 * madv);  // guard MAD=0 (constant segment)
```

### Pattern 4: `observedAt` vs `ingestedAt` is schema-level (SIG-03)
**What:** Two INTEGER epoch-ms columns, two indexes (`signal_window_ix` on `observed_at`, `signal_arrival_ix` on `ingested_at`). Baselines/metrics window on `observed_at`; the "new since last seen" ribbon queries `ingested_at`. A 48h-late signal has `observed_at` = true event time (so it lands in the correct baseline segment and does NOT register as a new anomaly) and `ingested_at` = now.
**When to use:** Every connector sets `observedAt` from the fact's true timestamp. The certification checklist item "`observedAt` is when the fact was true, not when it was fetched" is the enforcement.

### Anti-Patterns to Avoid
- **Putting `fetch` or OPFS code in `core` or `connectors`.** Breaks core-purity and connector-purity. Transport is a host concern. The depcruise rules catch node HTTP builtins but NOT `fetch` — so this is a review+structure discipline, not an automatic gate. Make the normalizer signature `payload → Signal[]` the hard boundary.
- **Running the store on the main thread.** `opfs-sahpool` requires a Worker; main-thread OPFS sync access handles are unavailable `[VERIFIED: sqlite.org persistence.md]`.
- **Computing baselines on `ingestedAt`.** Produces phantom anomalies on late data — the exact failure SIG-03 exists to prevent.
- **Floating-point money.** `value.money` is integer minor units (§6.3). Store in `value_minor INTEGER` + `value_ccy`, never `REAL`.
- **Hand-rolling RRULE expansion.** DST, BYSETPOS, EXDATE make it a rewrite magnet. Use `ical.js`.
- **Proxying CORS-blocked feeds.** Explicitly rejected (D-08). Fail to `stalled` with a plain-language reason.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Browser SQLite + OPFS persistence | Custom IndexedDB-backed VFS | `@sqlite.org/sqlite-wasm` `opfs-sahpool` | VFS correctness (locking, torn writes, WAL) is a multi-year effort; the official build is maintained by the SQLite team |
| ICS RRULE recurrence expansion | Custom recurrence engine | `ical.js` | BYDAY/BYMONTHDAY/BYSETPOS/EXDATE + DST is a notorious correctness sink |
| RSS/Atom/JSON-Feed parsing | Regex/string parsing | `fast-xml-parser` | Feed XML is wildly inconsistent (namespaces, CDATA, encodings); regex parsing of markup is the canonical footgun |
| Pre-migration backup/rollback | Manual file copy logic | `opfs-sahpool` `exportFile`/`importDb` | Synchronous, atomic-at-the-file-level, purpose-built; raw OPFS file copy races the DB connection |
| **(DO hand-roll)** ULID | — | ~50 LOC in `core/time` using `Clock`/`Rng` | Spec is public-domain, trivial; a dep would violate core zero-dep rule |
| **(DO hand-roll)** median/MAD/robust-z | — | pure functions in `core/baseline` | Trivial, must be deterministic + dep-free |
| **(DO hand-roll)** solar/lunar ephemeris | — | NOAA/Meeus algorithms in `core/time` | ~150-200 LOC public-domain; keeps it zero-network AND zero-dep; `suncalc` license is unverified via registry |

**Key insight:** The split is clean — anything requiring battle-tested correctness against messy external formats (SQLite VFS, ICS RRULE, feed XML) is a dependency in `store`/`connectors`; anything that is pure, small, well-specified, and must be deterministic (ULID, stats, ephemeris) is hand-rolled in zero-dep `core`.

## Runtime State Inventory

> Phase 2 is greenfield for `store`/`connectors` (README-only placeholders) but modifies shared Phase-1 files. This is the "what persists outside the repo" check for the integration.

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | **OPFS database file** (`/widgethub.db` in origin-private FS) will hold signals/metrics/baselines once this phase ships. No prior data exists (greenfield). The `user_version` PRAGMA stores the migration version. | Migrations own schema evolution; no migration of existing data (none exists yet). |
| Live service config | None — no external service holds WidgetHub state. Default-source definitions (D-06) live in-repo as seed data and in the `source` table (D-05). | None. |
| OS-registered state | None — browser PWA, no OS task registration this milestone (D-10: no background sync). | None. |
| Secrets/env vars | None — all four connectors are keyless (Tier A). No secrets introduced this phase. | None — verified against DATA_SOURCES.md Tier A (all 🟢 keyless). |
| Build artifacts / installed packages | `pnpm-lock.yaml` changes (new deps). `better-sqlite3` has a native `install` script → if used, needs an `onlyBuiltDependencies` allowlist entry; a stale/incorrect entry fails `pnpm security:deps`. New package `dist/` outputs under `tsc -b` + Turbo. | Add deps in the single-writer plan; decide `better-sqlite3` native-build allowlist vs alternative up front. |

## Common Pitfalls

### Pitfall 1: Picking the wrong OPFS VFS and inheriting COOP/COEP
**What goes wrong:** Choosing the standard `opfs` VFS (or wa-sqlite's SAB-based variants) silently requires COOP+COEP response headers and SharedArrayBuffer; without them the DB fails to open, and the headers break embedding and some third-party resources.
**Why it happens:** Most tutorials demo the standard `opfs` VFS. The header requirement is easy to miss until deploy.
**How to avoid:** Use `opfs-sahpool`, which needs **no COOP/COEP and no SharedArrayBuffer** `[VERIFIED: sqlite.org persistence.md + multiple sources]`. Accept its single-connection constraint (fine for WidgetHub's single engine worker).
**Warning signs:** `SharedArrayBuffer is not defined`, "OPFS unavailable outside Worker", or DB-open failures only in production.

### Pitfall 2: `better-sqlite3` native build vs the supply-chain gate
**What goes wrong:** Adding `better-sqlite3` for Node-side tests triggers a native `install` script, which the `onlyBuiltDependencies: []` policy blocks (`pnpm security:deps` fails), so the test harness can't build.
**Why it happens:** Phase 1 locked an empty build-script allowlist as a security decision (T-3).
**How to avoid:** Decide the test harness up front. Options: (a) add `better-sqlite3` to `onlyBuiltDependencies` as a reviewed, documented security decision (it's devDep-only, never shipped); (b) run store tests against `@sqlite.org/sqlite-wasm` in Node via its Node entry; (c) use `node:sqlite` (Node 22.5+ built-in — Node 22.22.1 is pinned here `[VERIFIED: node --version]`, `node:sqlite` is available experimental). **Recommend (c) for pure SQL round-trip tests** (zero new build-script surface) and keep the browser `opfs-sahpool` path exercised in Playwright.
**Warning signs:** `pnpm install` warns about ignored build scripts; `security:deps` fails in CI.

### Pitfall 3: Byte-identical rebuild broken by REAL float formatting / JSON key order / row order
**What goes wrong:** Dropping and rebuilding `metric_sample`+`baseline` produces tables that differ only in floating-point text representation, JSON key ordering in `value_json`/`dimensions`/`provenance`, or non-deterministic row order — failing the rebuild-equivalence test (SIG-01, success criterion 2) for spurious reasons.
**Why it happens:** SQLite `REAL` round-trips are stable but app-layer serialization isn't; `JSON.stringify` key order follows insertion order; `SELECT` without `ORDER BY` has no guaranteed order.
**How to avoid:** (1) Canonical JSON: sort object keys before serializing (`dimensions`, `provenance`, enum domains). (2) Deterministic derivation: baselines computed by a pure function over `observed_at`-ordered input. (3) Hash the rebuild by comparing a canonical digest — e.g., `SELECT ... ORDER BY <pk> ` then hash the ordered rows app-side, OR use SQLite's built-in ordering + a content hash. The inspector's "hash-match verdict" (D-04) surfaces this. (4) Avoid storing derived REALs where an exact integer/string suffices.
**Warning signs:** Rebuild hash differs run-to-run on identical input; diff shows only whitespace/ordering.

### Pitfall 4: Forecast rows treated as measurements
**What goes wrong:** Open-Meteo returns future-dated hourly/daily forecasts; storing them with `confidence: 1` and `observedAt: now` makes forecasts look like measurements and corrupts baselines.
**Why it happens:** The API shape doesn't distinguish "forecast" from "observation" — it's the connector's job.
**How to avoid:** Forecast rows get `confidence < 1` (§6.3 design note) and `observedAt` = the forecast validity timestamp (future). "Current conditions" is the closest to a measurement. The UI (Phase 3) renders confidence visually; the store just records it honestly.
**Warning signs:** A weather baseline that "predicts the future"; anomaly scores on forecast rows.

### Pitfall 5: Open-Meteo has no ETag — conditional requests don't help it
**What goes wrong:** Building the scheduler assuming all connectors support ETag/If-Modified-Since; Open-Meteo sends neither `[VERIFIED: curl 2026-12-15]`, so 304-based dedup never fires for weather.
**Why it happens:** Forecast data is regenerated every 1-6h; there's no stable entity to validate against.
**How to avoid:** Cadence for Open-Meteo is **budget-driven** (poll every N minutes per the declared cadence), and idempotency comes from the `upstream_id`/content-hash + partial unique index, NOT from 304s. RSS feeds (NASA, USGS, NOAA SWPC) DO support ETag/Last-Modified → use conditional requests there. nager.date supports If-Modified-Since → 304 `[VERIFIED: curl 2026-12-15]`.
**Warning signs:** Weather re-fetches producing "zero new rows" via 304 (impossible — it's via idempotent insert).

### Pitfall 6: Single-writer rule on shared Phase-1 files
**What goes wrong:** Parallel plan waves both edit `pnpm-lock.yaml`, root `tsconfig.json` references, or `ci.yml` → merge conflicts / clobbered refs (the exact failure the user's worktree-sweep memory warns about).
**Why it happens:** Phase 1 established a single-writer convention precisely to keep waves conflict-free.
**How to avoid:** Concentrate ALL shared-file writes (new deps in lockfile, new `tsconfig` references for `store`/`connectors`, the new `integration` CI job, any `onlyBuiltDependencies` entry) in ONE plan/wave. The vitest config already uses a glob (`packages/*/vitest.config.ts`) so new packages' test projects slot in WITHOUT editing the root `[VERIFIED: vitest.config.ts]`.
**Warning signs:** Two plans both touching `tsconfig.json` or `pnpm-lock.yaml`.

## Code Examples

### Idempotent content hash for feeds without a stable id (connector, pure)
```typescript
// packages/connectors/rss/normalize.ts — pure, no fetch
// Source: PRD §14.1 ("deterministic content hash") + DATA_SOURCES.md certification
import type { Signal } from '@widgethub/core';  // types only
// Hash is deterministic over the item's stable fields; host passes it as upstream_id.
// (Hashing lives in core/signals as a pure helper so both connectors and store agree.)
export const rssItemToSignal = (item: RssItem, ctx: NormalizeCtx): Signal => ({
  id: ctx.ulid(),                 // ULID from injected clock/entropy, assigned at ingest
  sourceId: ctx.sourceId,
  streamKey: 'feed.items',
  observedAt: item.pubDate ?? ctx.fallbackObservedAt,  // true publish time
  ingestedAt: ctx.now,            // injected clock
  value: { kind: 'text', v: item.title, truncated: false },
  unit: null,
  dimensions: { feed: ctx.sourceId },  // low-cardinality only
  provenance: { connector: 'rss', connectorVersion: '1', fetchedVia: 'device',
    upstreamId: item.guid ?? ctx.contentHash(item) },  // stable id or content hash
  confidence: 1,
  ttlSeconds: null,               // text/content class → 7d retention applied by store
  schemaVersion: 1,
});
```

### ULID, hand-rolled in core (zero-dep, deterministic)
```typescript
// packages/core/time/ulid.ts — zero-dep; uses existing Clock/Rng ports
// Source: https://github.com/ulid/spec (public domain)
import type { Clock, Rng } from './clock.js';
const ENC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';  // Crockford base32
// 48-bit ms timestamp + 80 random bits; monotonic mode increments random part
// when the ms equals the previous call (preserves sort order within a ms).
export const createUlidFactory = (clock: Clock, rng: Rng) => {
  let lastMs = -1;
  let lastRand: number[] = [];
  return (): string => { /* encode time + (monotonic-incremented) entropy -> 26 chars */ };
};
```

### Migration with backup + rollback (host/store, SIG-04)
```typescript
// packages/store/migrations/run.ts (invoked from the DB worker)
// Source: PRD §14.1 + sqlite.org opfs-sahpool exportFile/importDb
export const migrate = (db: Db, pool: SAHPool, migrations: Migration[]) => {
  const current = db.pragma('user_version', { simple: true }) as number;
  const pending = migrations.filter((m) => m.version > current);
  if (pending.length === 0) return;
  const backup = pool.exportFile('/widgethub.db');      // pre-migration backup
  try {
    for (const m of pending) {
      db.exec('BEGIN'); m.up(db); db.pragma(`user_version = ${m.version}`); db.exec('COMMIT');
    }
  } catch (err) {
    db.exec('ROLLBACK');
    pool.importDb('/widgethub.db', backup);             // clean rollback, report
    throw new MigrationError(`rolled back to v${current}`, { cause: err });
  }
};
```

## State of the Art

| Old Approach | Current Approach (2026) | When Changed | Impact |
|--------------|-------------------------|--------------|--------|
| `wa-sqlite` as the default browser SQLite | Official `@sqlite.org/sqlite-wasm` (SQLite team, Apache-2.0) is the maintained reference; `opfs-sahpool` VFS solves the COOP/COEP problem | `opfs-sahpool` added SQLite 3.43.0; same-thread multi-conn lock bug fixed 3.54; `@sqlite.org/sqlite-wasm@3.55.0` 2026-12-09 | PRD §14.1 names `wa-sqlite` — recommend deviating to the official build (see A1). Removes the header requirement. |
| COOP/COEP + SharedArrayBuffer mandatory for OPFS | `opfs-sahpool` needs neither | SQLite 3.43.0+ | No cross-origin-isolation headers to deploy; simpler PWA. |
| `DOMParser` for feed parsing | Isomorphic parser (`fast-xml-parser`) so normalizers run in Node tests | ongoing | Connector purity + the six-fixture matrix both satisfied by one parser. |
| `node-gyp` native `better-sqlite3` for all SQLite tests | `node:sqlite` built into Node 22.5+ | Node 22.x | Store SQL round-trip tests with zero native-build / build-script surface. |

**Deprecated/outdated:**
- `wa-sqlite`'s `buildless` branch — no longer maintained per the repo `[CITED: github.com/rhashimoto/wa-sqlite]`.
- Treating the npm `latest` of `wa-sqlite` (1.0.0, Jan 2024) as the current state — active work moved on; the official build is more current.

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | Deviating from PRD §14.1's named `wa-sqlite` to official `@sqlite.org/sqlite-wasm`+`opfs-sahpool` is acceptable. PRD/STATE say ADRs are consumed-not-re-decided and deviating from a stack choice may need a new ADR. | Standard Stack | If the deviation needs an ADR, the plan must add one (ADR-0012-ish). Both libraries work; the risk is process, not capability. **Confirm with user or add an ADR.** |
| A2 | Cycle segmentation = metric-declared (hour-of-day and/or day-of-week), inferred from ENGINE.md's "your usual Tuesday" example. The docs say "matching cycle segment" without an exhaustive enumeration. | Baseline math | If the intended segmentation is richer (e.g., weekday/weekend, hour×dow composite), baseline rows and the provisional-<7 counting change. **Re-read ENGINE.md with planner; confirm segment definition.** |
| A3 | `node:sqlite` (experimental, Node 22.5+) is acceptable for store unit tests. | Pitfall 2 | If the team rejects experimental APIs, fall back to allowlisting `better-sqlite3`'s build script. |
| A4 | `suncalc` is BSD-2-Clause (repo) but npm registry license field is empty. Recommendation is to hand-roll anyway, so this doesn't gate. | Alternatives | Only matters if the planner chooses `suncalc` over hand-rolling; then verify the license. |
| A5 | `ical.js` MPL-2.0 (file-level copyleft) is compatible with Apache-2.0 distribution as an unmodified dependency. | Standard Stack | MPL-2.0 is generally Apache-2.0-compatible for use-as-dependency (no combination copyleft), but **confirm with the project's license policy** before locking, since WidgetHub is Apache-2.0 and open-source-by-default. |
| A6 | Default RSS feeds' CORS posture is stable enough to lock for day-0 defaults. CORS headers are a server config that can change without notice. | CORS Verification | A default feed could start sending no ACAO and go `stalled` (D-08 handles gracefully). Re-verify before release; treat as perishable like the fintech measurements. |

## Open Questions

1. **ICS connector's day-0 role given no CORS-clean public ICS exists.**
   - What we know: Google/Thunderbird/officeholidays ICS endpoints send no CORS headers `[VERIFIED: curl 2026-12-15]`. The ICS connector's normalizer is still needed (user-supplied calendar URLs, and future relay path), but it cannot be a day-0 default from a public holiday calendar.
   - What's unclear: whether D-06's "public-holiday ICS" intent is satisfied by substituting the nager.date JSON holiday connector (CORS-clean) and reclassifying ICS as a user-added source only.
   - Recommendation: Ship ICS as a user-add connector + fixtures; make the day-0 "holidays" default the nager.date JSON source. Document the ICS CORS wall per D-08. Flag for planner/user confirmation — this is a real scope nuance in D-06.

2. **Does deviating from `wa-sqlite` require a new ADR?** (see A1)
   - Recommendation: add a short ADR-0012 ("Official sqlite-wasm + opfs-sahpool for web store") in the same spirit as ADR-0011; it's cheap and keeps the stack-decision trail honest.

3. **Exact cycle-segment definition for D-01 baselines.** (see A2)
   - Recommendation: planner re-reads ENGINE.md §Deviation + §7.6 and pins per-metric segment keys as part of the D-02 metric-set definition.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | build/test/CI | ✓ | 22.22.1 `[VERIFIED]` | — (pinned ≥22.12 in engines) |
| pnpm | package mgmt | ✓ | 10.28.2 `[VERIFIED: packageManager]` | — |
| curl (CORS verification) | research/dev | ✓ | 8.18.0 `[VERIFIED]` | — |
| `node:sqlite` built-in | store unit tests (recommended) | ✓ (Node 22.5+, experimental) | in 22.22.1 | `better-sqlite3` via allowlist |
| Playwright + pinned container | browser store (`opfs-sahpool`) + inspector tests | ✓ | `mcr.microsoft.com/playwright:v1.66.0-noble` (Phase 1) `[VERIFIED: ci.yml]` | — |
| Open-Meteo API | weather/air/geocoding connector | ✓ (CORS-clean, keyless) | live | — |
| nager.date API | holidays default | ✓ (CORS-clean, 304-capable) | live | officeholidays ICS as user-add only |
| CORS-clean RSS (NASA/USGS/NOAA/Wikimedia/NYT) | RSS default feeds | ✓ | live | any one feed going dark → `stalled` (D-08) |

**Missing dependencies with no fallback:** None.
**Missing dependencies with fallback:** Public-holiday **ICS** (no CORS-clean source) → nager.date **JSON** substitutes for the day-0 default; ICS normalizer ships for user-supplied URLs.

## CORS Verification (PERISHABLE — measured 2026-12-15 via curl with browser-style Origin)

> D-06 requires this before planning locks defaults. These are live `Access-Control-Allow-Origin` (ACAO) measurements. Re-verify before release — treat like the fintech CORS measurements (STATE.md perishable-finding note). A feed that stops sending ACAO simply goes `stalled` (D-08).

### Open-Meteo (all CORS-clean — recommended day-0 weather defaults)
| Endpoint | Status | ACAO | ETag/Last-Mod | Verdict |
|----------|--------|------|---------------|---------|
| `api.open-meteo.com/v1/forecast` | 200 | `*` | none | ✅ use; cadence budget-driven (no conditional req) |
| `geocoding-api.open-meteo.com/v1/search` | 200 | `*` | none | ✅ use (D-07 city search) |
| `air-quality-api.open-meteo.com/v1/air-quality` | 200 | `*` | none | ✅ use |

### RSS/Atom — CORS-clean (usable as defaults)
| Feed | Status | ACAO | ETag | Last-Modified | Verdict |
|------|--------|------|------|---------------|---------|
| NASA `www.nasa.gov/feed/` | 200 | `*` | ✅ yes | ✅ yes | ✅ **best RSS default** — CORS + full conditional req (verified 304 on If-None-Match) |
| NASA image-of-the-day `/rss/dyn/image_of_the_day.rss` | 200 (after 301) | `*` | ✅ | ✅ | ✅ good second feed |
| USGS earthquakes `.atom` all_hour | 200 | `*` | — | ✅ | ✅ good (If-Modified-Since) |
| NOAA SWPC `services.swpc.noaa.gov/products/alerts.json` | 200 | `*` | ✅ | ✅ | ✅ JSON-feed-ish space weather |
| Wikimedia "On this day" REST feed | 200 | `*` | ✅ (weak) | — | ✅ daily content |
| NYT HomePage `rss.nytimes.com/...HomePage.xml` | 200 | `*` | — | — | ✅ usable; no conditional req → budget cadence |

### RSS/Atom — CORS-BLOCKED (cannot be browser defaults; user-add → `stalled` per D-08)
| Feed | Status | ACAO | Note |
|------|--------|------|------|
| BBC News `feeds.bbci.co.uk/news/rss.xml` | 200 | **none** | blocked |
| The Verge `/rss/index.xml` | 200 | **none** | blocked (has ETag but no ACAO) |
| Ars Technica `feeds.arstechnica.com/...` | 200 | **none** | blocked |
| GitHub releases/commits `.atom` | 200 | **none** | blocked (common surprise) |
| NPR `feeds.npr.org/1001/rss.xml` | 200 | `https://apps.npr.org` (scoped) | blocked for our origin |
| CNN `rss.cnn.com/...` | 200 | **none** | blocked (also stale content) |
| Hacker News `hnrss.org/frontpage` | (no response) | — | unreachable at test time |

### Public-holiday calendars
| Source | Type | Status | ACAO | Verdict |
|--------|------|--------|------|---------|
| nager.date `/api/v3/PublicHolidays/{year}/{cc}` | JSON | 200 | `*` | ✅ **the holiday default** — CORS-clean + 304 on If-Modified-Since (verified) |
| nager.date `/api/v3/NextPublicHolidays/{cc}` | JSON | 200 | `*` | ✅ alternative query shape |
| Google US Holidays ICS | ICS | 200 | **none** (OPTIONS also none) | ❌ blocked — the canonical "public holiday ICS" is unusable from a browser |
| Thunderbird `USHolidays.ics` | ICS | 200 | **none** | ❌ blocked (has ETag+Last-Mod, but no CORS) |
| officeholidays `/ics/usa` | ICS | 200 | **none** | ❌ blocked |
| webcal.fi, icloud published, kayaposoft enrico | ICS/JSON | 526/400/403 | none | ❌ error/blocked |

**Bottom line for D-06 defaults:** weather = Open-Meteo (forecast + air + geocoding); holidays = **nager.date JSON** (ICS has no CORS-clean public source); RSS = **NASA feed** + one or two of {USGS quakes, NOAA SWPC, Wikimedia On-this-day, NYT}; solar/lunar = local (always available). This set gives a populated day-0 board with no proxy and no keys.

## Validation Architecture

> `workflow.nyquist_validation: true` `[VERIFIED: .planning/config.json]` — section included.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.1.2 (unit/integration), Playwright 1.66.0 (browser store + inspector a11y/visual) `[VERIFIED: package.json]` |
| Config file | root `vitest.config.ts` uses glob `packages/*/vitest.config.ts` — new packages add their own project config without editing root `[VERIFIED]` |
| Quick run command | `pnpm test` (all vitest projects) / `pnpm test --project store` / `--project connectors` |
| Full suite command | `pnpm check` (lint + `tsc -b` + `vite build`) then `pnpm ci` (`scripts/ci-local.mjs`) |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| SIG-01 | rebuild `metric_sample`+`baseline` from `signal` is byte-identical | integration | `pnpm test --project store -t "rebuild equivalence"` | ❌ Wave 0 |
| SIG-02 | re-fetch window → zero new rows (idempotent upsert) | integration | `pnpm test --project store -t "idempotent upsert"` | ❌ Wave 0 |
| SIG-03 | 48h-late signal lands on observedAt, no phantom anomaly | unit+integration | `pnpm test --project core -t "late arrival"` / `--project store` | ❌ Wave 0 |
| SIG-04 | migration round-trip + forced-failure rollback from backup | integration | `pnpm test --project store -t "migration rollback"` | ❌ Wave 0 |
| SIG-05 | per-class retention + GC on idle + 35d→hourly rollup | integration | `pnpm test --project store -t "retention"` (synthetic aged fixtures) | ❌ Wave 0 |
| CONN-01 | device-direct fetch w/ conditional requests + backoff | integration (host) | Playwright/host test against recorded fixtures | ❌ Wave 0 |
| CONN-02 | normalizer purity + six-fixture failure matrix per connector | unit | `pnpm test:connectors --connector=open-meteo` (×4) | ❌ Wave 0 |
| D-01 | median+MAD per cycle segment, provisional-<7 | unit (property, fast-check) | `pnpm test --project core -t "baseline"` | ❌ Wave 0 |

### Sampling Rate
- **Per task commit:** `pnpm test --project <affected>` (core/store/connectors) + `pnpm lint`
- **Per wave merge:** `pnpm check` (tsc -b + vite build) + full `pnpm test`
- **Phase gate:** full suite + the new `integration` CI job green before `/gsd-verify-work`; browser `opfs-sahpool` path exercised in Playwright inside the pinned container.

### Wave 0 Gaps
- [ ] `packages/store/vitest.config.ts` + `packages/connectors/vitest.config.ts` — register the test projects (glob picks them up; no root edit)
- [ ] `packages/store/src/__tests__/` — migration round-trip, idempotent upsert, retention/GC, rebuild-equivalence, corruption recovery (TESTING.md "Store test rows")
- [ ] `packages/connectors/<name>/__fixtures__/{ok,empty,malformed,rate-limited,late-arrival,skewed-clock}.json` ×4 connectors (six each)
- [ ] `packages/core/baseline/*.test.ts` — property-based median/MAD/robust-z + provisional rule
- [ ] fast-check: add `fast-check` devDep (property tests per TESTING.md) — concentrate in single-writer plan
- [ ] **Activate the `integration` CI job** in `.github/workflows/ci.yml` and add it to `ci-ok`'s `needs:` array (the deferred `integration` row reserved for this phase — TESTING.md) — single-writer plan owns this edit
- [ ] Node-side SQLite for store tests: `node:sqlite` (recommended) or allowlist `better-sqlite3` build

## Security Domain

> `security_enforcement` absent from config = enabled. Section included.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V1 Architecture | yes | Local-first; signals never leave device this milestone (no relay); no proxy (D-08) |
| V2 Authentication | no | No auth this phase (all four connectors keyless, Tier A) |
| V3 Session Management | no | No sessions |
| V4 Access Control | no | Single-user device-local store |
| V5 Input Validation | **yes** | Hand-rolled guards in `core/signals` (envelope) + **Zod at the `store`/`connectors` boundary** (CONTEXT.md discretion) — validate every connector payload and every user-supplied source URL before it becomes a Signal/row |
| V6 Cryptography | partial | PRD §14.1 notes web OPFS: sensitive classes additionally encrypted with a non-extractable `CryptoKey`. **Full at-rest encryption is likely out of Phase 2 scope** (text/content 7-day retention mitigates); confirm with planner. Never hand-roll crypto — use WebCrypto `SubtleCrypto`. |
| V7 Error Handling | yes | Connectors fail honestly to `stalled` with plain-language reason (D-08); migration failure rolls back and reports (SIG-04) |
| V11 Business Logic | yes | Idempotency (SIG-02) + time-honesty (SIG-03) are correctness/anti-abuse controls |
| V13 API / SSRF | **yes** | User-supplied feed/ICS URLs (D-05) — SSRF posture per SECURITY.md T-4 |

### Known Threat Patterns for this stack
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| SSRF via user-added feed/ICS URL | Tampering/Info-disclosure | `https`-only scheme allowlist; **device-direct browser fetch is itself a partial mitigation** (same-origin policy + no server to pivot from), but still validate scheme and reject non-http(s). Full SSRF suite (DNS rebinding, private-range rejection) is the relay's job (SECURITY.md §15.2) — not applicable to a browser `fetch` this milestone, but document the boundary. `[CITED: SECURITY.md T-4]` |
| XML/feed parser DoS (billion-laughs, deep nesting, decompression bomb) | DoS | `fast-xml-parser` with entity-expansion disabled; cap response size + parse depth in the host transport; 15s timeout (SECURITY.md response-capping posture) |
| Malformed/hostile ICS (huge RRULE expansion) | DoS | Bound RRULE expansion to a fixed forward window (e.g., next 90 days); never expand unbounded recurrences |
| Prompt-injection via feed/calendar text | (deferred) | Not applicable Phase 2 (no LLM here); text stored as `value.text`, 7-day retention. Relevant to Phase 4/6 narration. |
| Signal content leakage in logs | Info-disclosure | No signal payloads in logs (SECURITY.md "No payload logging"); inspector shows values to the user only, on-device |
| Idempotency bypass → duplicate/phantom data | Tampering | Partial unique index + content-hash fallback (SIG-02); observedAt-based analytics (SIG-03) |

## Phase 1 Integration Mechanics (concrete, from on-disk inspection)

The planner must touch these shared files to bring `store`/`connectors` to life. **Concentrate shared-file writes in one plan/wave (single-writer rule).**

| File | Change needed | Single-writer? |
|------|---------------|----------------|
| `packages/store/package.json`, `packages/connectors/package.json` | CREATE (currently README-only — pnpm ignores dirs without package.json) | per-package (own plan) |
| `packages/store/tsconfig.json` (+`.test.json`), `packages/connectors/tsconfig.json` | CREATE, extend `tsconfig.base.json`, pattern from `packages/core/tsconfig.json` | per-package |
| root `tsconfig.json` | ADD `references` for the 4 new tsconfigs (store, store.test, connectors, connectors.test) | **SHARED — one plan** |
| `pnpm-lock.yaml` / root `package.json` | ADD deps (`@sqlite.org/sqlite-wasm`, `fast-xml-parser`, `ical.js`, `fast-check`, test-SQLite) | **SHARED — one plan** |
| `pnpm-workspace.yaml` `onlyBuiltDependencies` | ADD entry IF using `better-sqlite3` (native build) | **SHARED — one plan** |
| `.github/workflows/ci.yml` | ACTIVATE `integration` job + add to `ci-ok` `needs:` array (deferred row reserved for this phase) | **SHARED — one plan** |
| root `vitest.config.ts` | NO EDIT — glob `packages/*/vitest.config.ts` auto-includes new projects | — (each package adds own config) |
| `.dependency-cruiser.cjs` / `tools/boundary-rules.cjs` | NO EDIT — `connectors-no-transport` already names `packages/connectors/` and fires the moment the package exists | — |
| `apps/web` | ADD inspector route beside `src/sentinel/`; reuse its visual/a11y/bundle harnesses | per-plan |

**Note on the `connectors-no-transport` rule:** it forbids node HTTP builtins but not the `fetch` global. Connector purity against `fetch` is enforced structurally (normalizer = `payload → Signal[]`), not by depcruise. Keep all transport in `apps/web/store-host`.

## Sources

### Primary (HIGH confidence)
- `sqlite.org/wasm/doc/trunk/persistence.md` — OPFS VFS options, `opfs-sahpool` no-COOP/COEP, Worker requirement, concurrency, browser support
- SQLite user forum (`sqlite.org/forum`) — `opfs-sahpool` `exportFile`/`importDb` backup/restore signatures; 3.54 lock-bug fix
- `github.com/rhashimoto/wa-sqlite` — VFS class list (OPFSCoopSyncVFS, AccessHandlePoolVFS, OPFSAnyContextVFS, OPFSWriteAheadVFS), buildless-branch deprecation
- `open-meteo.com/en/docs` — forecast/geocoding/air-quality shapes, timezone/ISO8601, CC-BY, forecast-not-measurement semantics
- `github.com/ulid/spec` — ULID structure + monotonic mode
- Repo on-disk (VERIFIED this session): `tsconfig.base.json`, `packages/core/{package.json,tsconfig.json,src/time/clock.ts,src/index.ts}`, `tools/boundary-rules.cjs`, `.dependency-cruiser.cjs`, `vitest.config.ts`, `.github/workflows/ci.yml`, `pnpm-workspace.yaml`, `package.json`
- Live curl CORS probes (VERIFIED 2026-12-15): Open-Meteo ×3, ~20 RSS/Atom/holiday endpoints
- npm registry (`npm view`): version/license/size for all candidate libraries
- WidgetHub docs (normative): PRD §6.3/6.4/7.6/13.8/14.1/15.1/15.4, ENGINE.md, ARCHITECTURE.md, DATA_SOURCES.md, TESTING.md, SECURITY.md, adr/README.md

### Secondary (MEDIUM confidence)
- `powersync.com/blog/sqlite-persistence-on-the-web` (May 2026 survey) — wa-sqlite status, VFS tradeoffs. NOTE: its claim that `opfs-sahpool` requires COOP/COEP CONTRADICTS the official SQLite docs; the official docs win (see A1 conflict resolution in Summary).

### Tertiary (LOW confidence)
- General ULID/ICS/RSS blog posts (used only to corroborate, not as sole source)

## Metadata

**Confidence breakdown:**
- Store topology (opfs-sahpool, no COOP/COEP, backup/rollback): HIGH — official SQLite docs + multiple corroborating sources + resolved a cross-source conflict
- CORS of default feeds: HIGH as of 2026-12-15 (live curl), but PERISHABLE — re-verify before release
- Baseline math / ULID / rebuild mechanics: HIGH — pure, well-specified, from normative docs
- Library version/license facts: HIGH — `npm view` this session
- Exact library *choices*: MEDIUM — justified recommendations; CONTEXT.md grants planner discretion
- `wa-sqlite` deviation needing an ADR: MEDIUM — process assumption (A1)

**Research date:** 2026-12-15
**Valid until:** CORS table + npm versions ≈ 7 days (fast-moving/perishable); store topology + baseline math ≈ 30 days (stable)
