---
phase: 05-board-ui-control-surface
plan: 18
subsystem: web-tuning
tags: [tune-03, d-23, tuning-profile, ledger, df-tune-v1, faucets, horizon-lens, drop-cap, action-registry, tdd]

requires:
  - phase: 05-board-ui-control-surface
    plan: 06
    provides: describeTuningProfile, HORIZON_WINDOWS (the lens the engine reads)
  - phase: 05-board-ui-control-surface
    plan: 12
    provides: LiveBoardEnginePort.setProfile, faucetClosedDesks (desk:<desk> convention)
  - phase: 05-board-ui-control-surface
    plan: 16
    provides: typed dispatcher, tune handler group, check:actions gate
provides:
  - tuningBridge.ts — CORE_BASE_PROFILE, legacyToCore, coreToLegacyView, sanitizeProfile, decodeAnyTuningCode, legacyViewChanged, AnyTuningDecode
  - coreTuningStore.ts — createCoreTuningStore, CoreTuningStore, TuningDb, CORE_TUNING_KEY ('df_tuning_core_v1'), IMPORT_REASON, scopedTuningStorage
  - BoardContextValue.coreTuning / coreTuningStore; engine.setProfile on every core profile change
  - tuningCodec DropCap = 3 | 5 | 10 | 'all', normalizeDropCap
  - registry + handlers — tune:depth-30s/2m/10m, tune:horizon-intraday/30d/long, tune:dropcap-3/5/10/all, tune:faucet-toggle (needsTarget), tune:essential-toggle
  - toggleFaucet (handlers/tune.ts)
affects: [05-17 palette, 05-19 action cluster (faucet on a card), 05-23 keep-still latch, 05-24 L1 drawer, 05-26 L2 studio + unified history, engine-side DB attach]

tech-stack:
  added: []
  patterns:
    - "Dual write: updateTuning writes the 5.1 view and calls coreTuningStore.update(p => legacyToCore(next, p)); a core-side change brings the 5.1 view along through one effect guarded by legacyViewChanged"
    - "Core profile is a useSyncExternalStore source (subscribe/getProfile); the engine effect is `if (isLivePort(engine)) engine.setProfile(coreTuning)`"
    - "Untrusted profile input (pasted code OR localStorage mirror) goes through the core decoder plus sanitizeProfile; local-only fields (faucets, curtain) never come from a shared code"

key-files:
  created:
    - apps/web/src/workspace/state/tuningBridge.ts
    - apps/web/src/workspace/state/tuningBridge.test.ts
    - apps/web/src/workspace/state/coreTuningStore.ts
    - apps/web/src/workspace/state/coreTuningStore.test.ts
    - apps/web/src/workspace/actions/handlers/tune.test.ts
  modified:
    - apps/web/src/workspace/state/tuningCodec.ts
    - apps/web/src/workspace/state/tuningCodec.test.ts
    - apps/web/src/workspace/state/boardStore.tsx
    - apps/web/src/workspace/overview/TuneBoardDialog.tsx
    - apps/web/src/workspace/overview/overview.css
    - packages/ui/src/actions/groups/tune.ts
    - apps/web/src/workspace/actions/handlers/tune.ts

key-decisions:
  - "A shared code (either format) never changes the user's Source Faucets or Privacy Curtain: decodeAnyTuningCode keeps them from the base profile, matching the core codec's PII strip"
  - "Legacy 'custom' over a core-only preset (markets, culture) keeps the core preset, so the round trip core → 5.1 view → core does not lose it"
  - "A non-custom preset sets salienceOffsets to BUILT_IN_PRESETS[preset]; 'custom' keeps the profile's own offsets"
  - "A no-op update (e.g. a mute-only change, which has no core counterpart) writes no ledger entry and does not notify"
  - "First-time users (no 5.1 tuning or board in storage) get no 'Imported your earlier tuning' entry; an unreadable mirror is rebuilt from the 5.1 tuning with a ledger note"
  - "The live port exposes no DbClient, so localStorage ('df_tuning_core_v1', account-scoped) is the persistence today; attachDb is implemented and tested and queues every entry until a DB is attached"
  - "Tune history now shows the core ledger with a per-entry Undo (applyRollback) instead of the 5.1 Restore-by-code; 5.1-only changes (ticker, Simple/Advanced) no longer appear there"
  - "The export (Tune code block and tune:export-code) is the core DF-TUNE-v1:{json} format; the 5.1 token encoder survives for the 5.1 ledger copy and old codes"

patterns-established:
  - "Core-only knobs are changed with coreTuningStore.update in a handler; knobs with a 5.1 counterpart go through updateTuning so both sides move together"

requirements-completed: [TUNE-03]

duration: ~35min
completed: 2026-12-20
---

# Phase 5 Plan 18: Tune rewired onto the core TuningProfile Summary

**The workspace's tuning now runs on the Phase 4 core `TuningProfile`. A pure bridge maps the 5.1 `TuningConfig` both ways. An authoritative core store mints a `makeLedgerEntry` row for every change, undoes changes through `applyRollback`, imports both `DF-TUNE-v1:{json}` and 5.1 `DF-TUNE-v1::TOKEN` codes, and imports a 5.1 user's tuning once ("Imported your earlier tuning"). The live engine gets `setProfile` on every change. Twelve new palette-parity actions (reading depth, Time-Horizon Lens, Drop Cap, per-desk Source Faucets, Essential only) change engine inputs.**

## Performance

- **Duration:** about 35 min (22:16 to 22:52 EST)
- **Tasks:** 3, as 5 commits (two TDD test commits)
- **Files:** 5 created, 7 modified, 0 deleted

## Accomplishments

### Bridge (`state/tuningBridge.ts`)

- `legacyToCore(legacy, base)` applies every mapping row in the plan:
  - depth → bandwidth (`orient_30s` / `brief_2m` / `deep_10m`);
  - halfLife → `intake.halfLifeHours`, clamped to 24..168;
  - diversity → `intake.diversityFloorPct`;
  - dropCap → `intake.dropCap`;
  - mindfulGate → `intentionalGate.enabled`;
  - essentialOnly → `essentialOnlyActive`;
  - stillMotion → sensory `still` (otherwise `standard`, or `texture_first` when the base already has it);
  - privacy → `privacyCurtainActive`;
  - preset → `activePreset`, with the matching built-in offsets.
- Core-only fields pass through untouched: the lens, faucets, hand-tuned offsets, schedule and the rest.
- `CORE_BASE_PROFILE` is the Orient profile on the 5.1 defaults, and `legacyToCore(defaultTuning(), CORE_BASE_PROFILE)` deep-equals it.
- `coreToLegacyView` replaces only the overlapping fields. A fast-check property (300 runs over `normalizeTuning` outputs and varied base presets, sensory modes and lenses) proves that every overlapping field round-trips.
- `decodeAnyTuningCode` behaves as follows:
  - **Input checks:** it trims the code, caps it at 4096 characters, then branches on the prefix.
  - **5.1 codes:** decoded through the 5.1 decoder, merged over the base's 5.1 view, then passed through `legacyToCore`.
  - **Core codes:** decoded through `decodeCoreTuningCode`, then merged onto the base. The faucets and curtain always come from the base.
  - **Clamping:** both paths go through `sanitizeProfile`, which clamps the half-life, diversity floor and indie bias ranges and the ±0.08 offsets, and bounds the faucet list to 64 ids of 128 characters or fewer.

### 5.1 codec (`state/tuningCodec.ts`)

- `DropCap = 3 | 5 | 10 | 'all'`. `normalizeDropCap` reads stored or decoded 4 as 5 and 99 as `'all'`.
- The 5.1 decoder accepts `CAP-10`.
- The Orient preset and the default use 5 (was 4).
- The existing codec tests were updated (the default code is now `CAP-5`), not deleted.

### Core store (`state/coreTuningStore.ts`)

- **Boot:** the store loads the localStorage mirror when it is valid. If there is no mirror, it imports the 5.1 tuning once and writes one "Imported your earlier tuning" entry. If the mirror cannot be read, it rebuilds from the 5.1 tuning and writes a ledger note.
- **Mirror validation (T-05-18-02):** the stored mirror is re-encoded and decoded through the code validator. Faucets and curtain are restored separately with validation. The device-only fields (`disclosureLevel`, `aiAutonomy`, `lockedKnobs`, `schedule`) and each ledger entry are validated, and malformed entries are dropped.
- **`update(patch, reason, actor?)`:** returns a new profile, writes one `makeLedgerEntry` row with the `diffProfiles` diffs, stamps `updatedAt` from the injected clock, clips the reason to 140 characters and notifies subscribers once. When nothing changed, it writes nothing.
- **`rollback(id)`:** runs `applyRollback` and appends a new entry, "Undid: …", whose `revertedByEntryId` names the reverted entry. The reverted entry is never edited.
- **`importCode` / `exportCode`:** dual-format import with the reason "Imported a tuning code". Export writes the core format.
- **Persistence order:** the localStorage mirror is written first and synchronously. The DB write follows when a DB is attached. A failure from either reaches `onPersistError`, and the in-memory change is kept.

### Board store, dialog and engine

- **`boardStore.tsx`** (779 lines):
  - It creates the store once (`useState`) over account-scoped `workspaceStorage`.
  - `coreTuning` comes from `useSyncExternalStore`.
  - `updateTuning` and `applyPreset` (actor `preset`) dual-write through `writeTuning`, which reads and advances the eager `stateRef` so that two changes in one event both reach the core.
  - `importTuningCode` goes through `coreTuningStore.importCode`.
  - An effect keeps the 5.1 view in step after core-side changes.
  - `useEffect(() => { if (isLivePort(engine)) engine.setProfile(coreTuning); }, [engine, coreTuning])`.
  - Drop Cap `'all'` keeps the 20-row rendering guard.
- **`TuneBoardDialog`:**
  - The drop-cap chips are now 3 / 5 / 10 / All.
  - The code block shows the core code, and the import placeholder names both formats.
  - History lists the newest 5 core ledger entries, each with an "Undo: <reason>" button; entries that were already reverted read "Undone".

### Actions (TUNE-03)

| Id | Writes | Ledger reason |
|---|---|---|
| `tune:depth-30s` / `-2m` / `-10m` | both sides (`updateTuning`) | "Reading depth: 30 seconds / 2 minutes / 10 minutes" |
| `tune:horizon-intraday` / `-30d` / `-long` | core `attention.horizonLens` | "Time lens: today vs past week / vs last month / last three months" |
| `tune:dropcap-3` / `-5` / `-10` / `-all` | both sides | "Show up to N items" / "Show every item" |
| `tune:faucet-toggle` (needsTarget) | core `gatedSourceIds` `desk:<desk>` | "Closed the X source" / "Opened the X source" |
| `tune:essential-toggle` | both sides | "Essential only: on / off" |

- A Watch with no desk (sample, weather-day, Hub, custom) shows the toast "This watch has no source to close" and changes nothing.
- `tune:export-code` now copies the core code.
- `pnpm check:actions` reports 49 actions across 8 groups.

## Task Commits

1. **Task 1: Bridge + dual-format codes:** `7cd0eb1` (test, RED), `74afc84` (feat, GREEN)
2. **Task 2: Core tuning store + engine push:** `e8f2509` (test), `81e5293` (feat)
3. **Task 3: Tune-group actions:** `aa8ebef` (feat)

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] The Tune dialog clipped its own bottom sections; `overview.css` was touched (not in files_modified)**
- **Found during:** Task 3 verification. A scratch e2e of the new Undo flow could not click "Undo: Cap: 10": "element is outside of the viewport".
- **Issue:** `.df-ws-dialog` is `overflow: visible` with no max height. In Advanced mode the modal is taller than a 720 to 900 px viewport and cannot scroll, so the code field and the history were unreachable. The same was true of the old "Restore".
- **Fix:** `.df-ws-dialog.df-tune-dialog { max-height: calc(100dvh - 32px); overflow-y: auto; }`. This is one rule that affects only the Tune dialog.
- **Commit:** `aa8ebef`

**2. [Rule 2 - Missing critical] Range clamps on decoded core codes**
- **Issue:** the core decoder checks types but not the ranges of `halfLifeHours`, `diversityFloorPct` or `indieBias`. A pasted `halfLifeHours: 9999` would have reached the engine.
- **Fix:** `sanitizeProfile` clamps them, and bounds the faucet list, for both codes and the mirror (T-05-18-01/02). Tested.

**3. [Scope note] New test file `apps/web/src/workspace/actions/handlers/tune.test.ts`** (not in files_modified): a unit test for the pure `toggleFaucet`.

**4. [Interpretation] `CoreTuningStore` additions**
- `update` takes an optional `actor` (presets log `preset`) and returns whether anything changed.
- `rollback` returns a boolean.
- `scopedTuningStorage` adapts the account-scoped `workspaceStorage` and throws on a refused write, so the failure is reported instead of being swallowed.

**5. [Interpretation] Ledger semantics**
- The plan says "rollback(entryId) → new ledger entry referencing the reverted one". This uses core's `revertedByEntryId` on the new entry, which is the convention documented in `ledger.ts`.

### Not done, by design

- **DB attach:** the live port exposes no `getDb()`, and `apps/web/src/workspace/engine/*` / `store-host/*` are owned by the parallel fix agent. `attachDb` is implemented and tested but not called, so localStorage is the persistence today (see Handoffs).
- **`WORKSPACE_ENGINE_PROFILE`** (`engine/workspaceProfile.ts`) still seeds the engine at boot because `WorkspaceApp.tsx` is outside this plan. The board's effect replaces it with the user's profile as soon as the live port mounts, which costs one extra tick at boot.

## Handoffs for later plans

- **Engine / DB owner (after the OPFS fix):** expose the leader's tuning DB on the live port (for example `tuningDb(): TuningDb | null`, or route `writeTuningProfile` / `appendTuningLedger` like `appendBoardAction`). Then call `coreTuningStore.attachDb(...)` from `boardStore`. Queued entries flush once, in the order they happened, and already-stored ids are skipped.
- **WorkspaceApp:** pass `coreTuningStore.getProfile()` (or the mirror) as `initialProfile` instead of `WORKSPACE_ENGINE_PROFILE`, so boot does not tick on the Orient constant first. `WORKSPACE_ENGINE_PROFILE` can then be deleted.
- **05-17 palette:** the 12 new tune ids are registered and handled, so they appear in ⌘K as soon as the palette lists the registry. `tune:faucet-toggle` needs a target (the focused Watch).
- **05-19 action cluster:** a per-card "Close this source" control should dispatch `tune:faucet-toggle` with `targetId`.
- **05-23:** `board:keep-still` still goes through `updateTuning` and so reaches the core profile as sensory `still`. Replacing its body with the layout latch must keep or deliberately drop that core write.
- **05-24 / 05-26:**
  - Lens and faucet state currently have no chips in Tune; they are reachable through actions only.
  - The history card now reads `coreTuningStore.getLedger()` with Undo via `rollback`. D-17's unified timeline should merge it with the board-action ledger.
  - The Tune import form and history Undo still call `importTuningCode` / `coreTuningStore.rollback` directly, because both need a payload. If they get registered later, add both to `FORBIDDEN_CALL`.
- **Alpha compatibility:** the 5.1 copy in `df_alpha_tuning_v1` now stores `dropCap` as 5, 10 or `'all'`. The alpha (`/alpha/`) reads unknown caps as its default, so nothing breaks, but `CAP-10` and `CAP-5` are values the alpha's own encoder never wrote.

## Issues Encountered / Deferred

- **Pre-existing, environment- or time-dependent e2e failure:** `workspace-orbit.a11y.spec.ts:279`, "drifting satellites never cover an interest node".
  - Base `32027f8`, in a scratch worktree on port 4398: it failed 8/8 (4 workers) and 3/3 (serial).
  - This branch, under the same conditions: it failed 3/3.
  - It passed in this branch's first two full runs, about 10 minutes earlier.
  - Nothing in this plan touches the orbit or satellites, so it was not fixed here.
- **Load-induced timeouts:** with load average above 50 (other agents' builds), the alpha Glance spec (`orbit-a11y.spec.ts:1708`) and `workspace-cutover` timed out once each in axe. Both pass on rerun (2/2 and 3/3).

## Known Stubs

None. Lens and faucet knobs are live in the engine and reachable through registered actions. They have no Tune chips yet, which is the scope of the 05-24/05-26 drawer and studio.

## Threat Model Coverage

- **T-05-18-01 (mitigate):** 4096-character cap, core schema validation, the 5.1 decoder plus `normalizeTuning`, offsets clamped to ±0.08, and intake ranges and the faucet list bounded. Tests cover garbage, unknown fields, oversized codes and hostile ranges.
- **T-05-18-02 (mitigate):** the mirror goes through the same validation. A tampered mirror is clamped and filtered (test). An unreadable mirror means 5.1 defaults plus the ledger note "Your saved tuning could not be read, so it was rebuilt".
- **T-05-18-03 (mitigate):** every change, import and rollback is a core ledger entry. Rollback appends and never edits.
- **T-05-18-04 (accept):** the export is the core allowlisted code. A test asserts that faucet ids and the curtain flag are absent.

## Self-Check: PASSED

- **Files exist:** tuningBridge.ts/.test.ts, coreTuningStore.ts/.test.ts, handlers/tune.test.ts.
- **Commits** 7cd0eb1, 74afc84, e8f2509, 81e5293 and aa8ebef are on the branch.
- **Deletions:** `git log 32027f8..HEAD --diff-filter=D --name-only` lists none.

| Command | Result |
|---|---|
| `pnpm install --frozen-lockfile` | OK |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | 140 files, 1420 passed, 1 skipped (baseline 1388 + 32 new) |
| `pnpm exec vitest run --project web apps/web/src/workspace/state` | 75 passed |
| `pnpm check:actions` | clean, 49 actions, 8 groups, 25 data-actions, 110 files |
| `pnpm test:core:coverage` | 36 files, 457 passed, thresholds met |
| `pnpm boundaries` | no violations (559 modules) |
| `pnpm boundaries:core-purity` | OK |
| `pnpm build` (fresh dist) | exit 0 |
| `pnpm test:perf` | pass. Main 90,735 B gzip (49.2%). Workspace chunk 44,879 B gzip (73%), up from 39.85 kB at base: +5.3 kB gzip for the core tuning modules (resolve/codec/ledger/types), the bridge and the store |
| `pnpm test:bundle` | clean, 33 assets |
| `pnpm exec biome check . --diagnostic-level=error` | only the 2 pre-existing errors (3 "×" lines: `public/alpha/orbit.js`, `world-atlas.js`) |
| Playwright a11y (scratch config on port 4397, deleted) | 79/80. The single failure is the pre-existing drift test above |
| Scratch e2e (deleted) | seeded 5.1 tuning → mirror holds focus/cap 5 plus the import entry → the code block is the core format → Cap 10 dual-writes → Undo restores cap 5 with `revertedByEntryId` → a 5.1 `CAP-ALL` code applies → reload adds no second import entry |

- **Acceptance greps:** all match.
  - `export const legacyToCore`, `export const decodeAnyTuningCode`, `3 | 5 | 10 | 'all'`, `export const createCoreTuningStore`, "Imported your earlier tuning", `makeLedgerEntry(` and `setProfile(` in boardStore all match.
  - `'tune:horizon-` returns 3. `'tune:faucet-toggle'` is in both files. `desk:` is in the handler.
  - `wc -l boardStore.tsx` is 779 (≤ 800).
