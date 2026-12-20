# Phase 5: Board UI & Control Surface - Research

**Researched:** 2026-12-20
**Domain:** Wiring the pure `@dayflow/core` salience engine into the 5.1 React 19 workspace (`apps/web/src/workspace/`) through `BoardEnginePort`, plus the board control surface (Why, overrides, undo, palette, calm shelf, tuning, Privacy Curtain, accessibility)
**Confidence:** HIGH for code-state findings (read directly, file:line cited). MEDIUM for the D-28 Watch→widget design (a design recommendation, grounded in core types, needing a [SU] checkpoint on three points). LOW only where flagged `[ASSUMED]`.

## Summary

The 5.1 workspace is engine-ready in shape, not in substance. `BoardEnginePort.rank()` is synchronous (`boardEnginePort.ts:47-49`) and is called inside a `useMemo` (`boardStore.tsx:536`) with no `now`, no focus state, and a candidate set that has already removed muted, paused and essential-hidden Watches (`boardStore.tsx:517-521`). That violates BOARD-06 ("nothing silently removed") before any engine is involved. The workspace imports `@dayflow/core` for **types only** (`boardEnginePort.ts:1`). It never touches `@dayflow/store`, `@dayflow/forms` or `store-host`. Its tuning model is a local copy with an incompatible `DF-TUNE-v1::TOKEN` codec (`tuningCodec.ts:184-203`) against core's `DF-TUNE-v1:{json}` (`core/src/tuning/codec.ts`). Half-life and diversity are stored but drive nothing. Watch cards render no Phase 3 forms. The only workspace E2E test is the single `workspace-cutover.a11y.spec.ts` test. All 16 `orbit-a11y.spec.ts` tests still drive `/alpha/index.html`, so the regression baseline D-25 assumes for the React surface barely exists.

**The D-28 answer (recommended):** a Watch becomes engine widget `watch:<id>`. Its primary signal is a new low-cadence stream `feed.story`: one scalar `n=1` signal per unique story, with dimensions `{desk, publisher}` and observedAt set to publish time. The `/alpha/news` desks land as signals through a new certified `news-desk` connector. Because the value is scalar rather than text, the signal falls in the 400-day low-cadence class rather than the 7-day text class (`retention.ts` `classFor`). That keeps baselines possible and keeps rebuilds byte-identical (SIG-01) without retaining headline text. A new pure core adapter turns hourly counts into the seven components: D from trailing-3 h volume against the same window-of-day over at most 28 days, with a MAD floor; N from `ingestedAt` freshness; Q from hours since the last new story over `halfLifeHours`; A = 0.4 for deep-link stories; F from `updateAffinity`. The Weather Watch and one NASA-backed Watch also bind to the existing keyless connectors (Open-Meteo, solar/lunar, holidays, NASA RSS). Their card spreads render all nine forms, which proves the M0 exit.

**Primary recommendation:** Start with a "Wave 0" of five core corrections (the Phase 4 open review warnings WR-01 and WR-02, order/position damping, the resolver's `moveBudgetPerHour` that is never consumed, user-intent bypass) and a workspace E2E harness. Then add a store v4 migration, a leader-elected store host inside the workspace, an engine worker behind an **extended** `BoardEnginePort` (`subscribe`/`getSnapshot` + `intent`, with `rank()` kept as a synchronous projection), and only then the UI waves.

<user_constraints>
## User Constraints (from CONTEXT.md)

Revision R2 takes precedence over R1, and R1 over the original text, wherever they conflict. Copied verbatim.

### Locked Decisions

**Revision R2 (2026-12-20): retarget Phase 5 onto the 5.1 React workspace**
- **D-25: The product surface is `apps/web/src/workspace/`.** All Phase 5 UI work lands there (and in `packages/ui` where D-13/D-18 call for shared components). `apps/web/public/alpha/**` is the frozen `DAYFLOW_LEGACY_ALPHA=1` rollback path awaiting 5.1 Wave 8B deletion: **do not modify it**. D-21 now reads "the 5.1 workspace is the product surface"; the shipped-behaviour regression baseline is the 5.1 workspace plus its Playwright suite (52 tests) and unit suites.
- **D-26 (resolves OD-2): Watches are the unit of salience.** The engine ranks Watches (the interest topics shown as orbs and in the "In orbit" list), the candidates `boardStore.tsx` already feeds to `BoardEnginePort`. Hero, tier, calm shelf, pin/mute/snooze/shelve, Why, J/K/S/X and the `?`/`W` overlay all operate on Watches in both the Orbit and the Overview. The Overview bento panels (weather, briefing, etc.) stay fixed chrome and are not ranked in Phase 5.
- **D-27: `BoardEnginePort` is the seam.** Phase 5 adds a `salience-engine` implementation of the existing `BoardEnginePort` (`apps/web/src/workspace/state/boardEnginePort.ts`; `RankedBoardSnapshot.source` already reserves `'salience-engine'`) backed by the D-22 engine worker running `@dayflow/core` `tick()` over `@dayflow/store` data via `apps/web/src/store-host/`. `alphaStubBoardEngine` stays as the fallback and test double. Components already consume `RankedBoardItem` (rank, tier, isHero, whySummary, decomposition, firedRecipes), so the expectation is little component rework. If the port's synchronous `rank()` signature cannot carry an async worker result, extend the port (for example a subscribe/snapshot API); do not bypass it.
- **D-28: The research question this creates.** Watches are user-chosen topics fed by RSS stories, while the engine scores widgets over signal baselines from the Phase 2 keyless connectors. Research must specify how a Watch becomes an engine widget: which signals and baselines (for example story volume or velocity per topic against its own history, plus any connector signals attached to the topic), how `coldStartBoard` covers a brand-new user's Watches on Day 0, and how this still proves the M0 exit (nine forms from live keyless connectors). If this mapping is genuinely ambiguous, the planner raises it as a checkpoint rather than guessing.
- **D-29: The guest telemetry privacy issue is closed** by 5.1-08 (guest privacy fix). It is not Phase 5 scope; the full opt-in consent work stays with Phase 6 / QUAL-04.
- **UI-SPEC:** [SU] chose to plan without a separate UI-SPEC (2026-12-20). `DESIGN.md` plus the 5.1 workspace components (`workspace.css`, `workspace/ui/`) are the design contract; plans specify the new surfaces (⌘K palette, calm shelf, Why popover/overlay, 30 s Undo toast, Keep-still, first-reflow narration) inline.

**Revision R1 (2026-12-20)**
- **D-21: The alpha is the product surface; Phase 5 completes it and does not replace it.** (Re-read by D-25 as "the 5.1 workspace is the product surface".) Everything the alpha ships stays: bento Overview, the Spatial Orbit globe and interest orbs, Watches, Saved, Scenarios, Satellites, Briefing, Glance, onboarding/auth, the ticker and the Liquid Glass styling. Phase 5 adds the missing engine and control layer to it. Any regression in shipped alpha behaviour is a defect.
- **D-22: Wire in the real engine before any UI work, and keep that layer stack-agnostic.** A worker hosts `packages/core` `tick()` fed by `packages/store` signals through the existing DB worker (`apps/web/src/store-host/`), with `coldStartBoard` for Day-0 (ENG-10, the M0 exit). It exposes `TickResult` (layout, decompositions, hero) over a small typed message protocol that any UI layer consumes. This is the first wave in every stack option.
- **D-23: Keep the parts of SC6 that already work, and verify them; do not rebuild them.** Presets, depth, Drop Cap, digest export, DF-TUNE-v1 and tuning history are already present. Phase 5 rewires them to the core tuning model (`packages/core/src/tuning`, store v3 `tuning_profile`/`tuning_ledger`) in place of the alpha's localStorage copy, then adds the missing pieces: Source Faucets, a real Time-Horizon Lens, the L2 Studio with Chronotype, and code-splitting.
- **D-24: The gap list is the scope.** Each row marked Absent, Partial or Nominal above is a Phase 5 deliverable. Rows marked Present must keep passing.
- **Carried forward unchanged, adapted to the alpha:** D-01 (orbit primary, grid secondary, DOM order equals salience order in both), D-02 (named, dated motion-exemption record; the alpha already loops drift, so this record is now overdue), D-03 (hero docked front-center), D-05 (satellites are bookmarks only), D-12 (action cluster), D-14/D-15 (Why popover and `?`/`W` overlay in both views), D-16 (view-native calm shelf and header count chip), D-17 (30 s reasoned undo and one unified History card), D-18 (typed action registry as the single source for ⌘K and the orphaned-action gate), D-19 (J/K/S/X), D-20 (mindful paging; the alpha already has this).
- OD-1 RESOLVED: option (b), migrate to React 19 + Vite (done as Phase 5.1); plans target the migrated React components, revive `packages/ui` per D-13/D-18.
- OD-2 RESOLVED: Watches only (D-26).

**Original decisions (2026-12-16), where not overridden above**
- **D-01:** The Orbit is the primary/central surface; the grid is the secondary view. BOARD-02 (DOM + a11y-tree order = salience order) applies to BOTH views.
- **D-02:** Orbit motion = slow ambient rotation with freeze switches; freezes under `prefers-reduced-motion`, Sensory Governor *Still*, and focus/privacy states. Requires a named, dated exemption/amendment decision record against DESIGN.md's no-looping-motion rule.
- **D-03:** Salience manifests in the orbit as hero-docked-center-front + rank-scaled nodes; remaining nodes map tier → node size and rank → orbital proximity. One-hero invariant visibly true in both views.
- **D-04:** Focusing/tapping a node opens the card spread; nodes stay light (name, status, small stat).
- **D-05:** Satellites ship with the production orbit; pure new-tab bookmarks, no data fetched, no engagement metrics; keyboard reachable, reduced-motion freezing, Lumen token compliance.
- **D-06:** A minimal brief shell ships in Phase 5 (navigation slot + empty shell); Phase 6 fills the content.
- **D-07:** Live store + cold-start data; the M0 exit is proven by this phase. No fixture-first detour.
- **D-08:** Orbit at root; sentinel/inspector/gallery reachable via `?view=` behind a dev/settings affordance. *(See Open Question 1: 5.1 shipped `/` = Overview bento with an Orbit card; D-21/D-25 make that shipped surface the baseline.)*
- **D-09:** One minimal header strip: wordmark, orbit/grid view toggle, Tune entry, `⌘K` hint, theme switcher + Privacy Curtain toggles.
- **D-10:** L0 quick controls in a compact popover off the header Tune entry (presets Orient/Focus/Essential-Only, bandwidth 30s/2m/10m, Time-Horizon Lens, Source Faucets, Drop Cap); the full Simple/Advanced Tune Board (Phase 4 D-11, locked) opens from there.
- **D-11:** Grid view renders in a centered max-width canvas (~1280–1440 px), not full-bleed.
- **D-12:** Hover/focus-reveal action cluster on cards: pin · snooze · why · `⋯` overflow (mute, shelve); keyboard-reachable via focus-visible; same cluster in the spread.
- **D-13:** One shared widget-spread component serves both views (full form, larger lossless table, Why section, action cluster, history).
- **D-14:** Per-widget Why = anchored popover + spread section, sourced from `TickResult.decompositions` (never the LLM): top terms, active tuning offsets, muted topics, fired recipes.
- **D-15:** Board-wide Why overlay renders badges per widget in BOTH views; hold `?`, `W` latches.
- **D-16:** Calm shelf is view-native: grid → labeled collapsible bottom strip ("Calm shelf · N"); orbit → dimmed outermost quiet ring; shared header count chip in both views.
- **D-17:** Reasoned undo + one unified History card: 30 s toast with plain-language reason; history in ONE place (Advanced Tune Board's history card) as a unified reasoned timeline of tuning ledger + layout/action ledger, each entry revertible.
- **D-18:** `⌘K` palette built in-house on the typed action registry in `packages/ui`; fuzzy matching; zero new runtime dependency (no cmdk); registry is SSOT for the CI orphaned-action gate.
- **D-19:** `J`/`K` step focus down/up the salience order, `S` snoozes, `X` shelves (both undoable); `P` Privacy Curtain; `?`/`W` Why overlay.
- **D-20:** Mindful paging in long lists (shelf expansion, spread feeds); anti-infinite-scroll.
- **Execution blocker (domain section):** Phase 3's 03-09 round-3 gap (inert hero fontSize fix) must close before Phase 5 executes. *(Research finding: CLOSED. See Risks §R3.)*

### Claude's Discretion
- Engine worker host wiring (main thread ↔ engine worker ↔ DB worker, per PRD Appendix C.2), focus-lock flag collection (pointer/focus/scroll/foreground listeners), and tick cadence scheduling.
- Orbit rendering technology (canvas 2D projection as in the alpha vs SVG/DOM nodes), node layout math, ring assignment, and how `TIER_SPECS` maps to node sizes.
- Spread open/close mechanics and animation (within DESIGN.md motion tiers); popover positioning; toast stacking behavior.
- `React.lazy()` split points for the L1 Drawer / L2 Studio — the ~0 KB main-bundle impact on `web-main-bundle-gzip` is a hard gate (TUNE-03).
- Grid CSS mechanics deriving the template from `BREAKPOINTS`/`TIER_SPECS`.
- Privacy Curtain implementation details (structural `••••` redaction + ARIA masking across SVG forms and table twins, never CSS blur alone) per the antigravity plan (TUNE-04).
- First-reflow narration copy/placement per PRD §12.3 (BOARD-09).
- How the dev affordance exposing sentinel/inspector/gallery looks.

### Deferred Ideas (OUT OF SCOPE)
- **Mixed appearance mode** (dark chrome + light reading surfaces, from the alpha): theme-system scope; backlog, possibly alongside FORM-07 follow-up work
- **Briefing/recap content** (honest Daily/Weekly Recap): Phase 6 (TUNE-05); Phase 5 ships only the shell slot
- **Onboarding wizard** (the alpha's 5-step flow with sign-in, bundles, alert contract): Phase 8 (ONB-01..03); the alpha implementation is the design reference
- **Chronoscope, Lens, Glance/ambient surface family**: M2 per roadmap (the orbit becoming primary does not pull these forward)
- No pending todos existed for this phase (todo match-phase returned zero).
- (R2/D-29) Guest telemetry consent work: Phase 6 / QUAL-04.
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| BOARD-01 | Widgets on a responsive grid in five size tiers, packed per salience order per breakpoint | Engine `Layout.byBreakpoint` from `solveLayout` (`core/src/layout/types.ts:82-86`); grid is ABSENT in the workspace; use container-width `colsForWidth`, §Pattern 6 |
| BOARD-02 | DOM/a11y order = salience order | `Layout.order` (C2). Orbit DOM puts 17–23 satellite links before the nodes (`OrbitStageIsland.tsx` sat layer before `<fieldset>`); hero ≠ centered node (`placedNodes` centers the *focused* node). Scenario post-filter can drop the hero (`scenariosStore.tsx:429-443`). §Pitfalls 6, 7 |
| BOARD-03 | Why from engine decomposition, plain language | `WidgetScore.decomposition` + `SALIENCE_TERM_ORDER`; `describePlacement` (ui) is new. WR-02 (no `overrideApplied` marker) must be fixed first, §Wave 0 |
| BOARD-04 | Hold `?` overlay, `W` latch | Absent; shortcut resolver handles only T/P/G// (`shortcuts.ts:44-48`) |
| BOARD-05 | Pin/mute/snooze/shelve + 30 s undo + layout history | Pin + 24 h mute exist; snooze/shelve setters absent (`BoardContextValue` `boardStore.tsx:317-353`); single-slot toast (`Toast.tsx:24-45`); no action ledger. §Store v4 |
| BOARD-06 | Calm shelf with count; nothing silently removed | Muted/paused/essential Watches are *removed before ranking* (`boardStore.tsx:517-521`); must instead flow into the engine as muted/shelved. §Pitfall 2 |
| BOARD-07 | Every action in ⌘K; CI fails on orphans | No registry, no palette; Ctrl/⌘ chords ignored (`shortcuts.ts:40`). Registry `satisfies Record<ActionId, Handler>` + `scripts/check-orphaned-actions.mjs`, §Pattern 5 |
| BOARD-08 | Reduced-motion; Keep-still → dwell 10 ticks | Core dwell 10 OK (`damping/dwell.ts`); Keep-still must also set budget 1/h (ENGINE.md:90), but `applyMoveBudget` uses constant `MOVE_BUDGET_PER_HOUR` (`damping/budget.ts:17,48`) while the resolver's `moveBudgetPerHour` is never consumed. §Wave 0 |
| BOARD-09 | First reflow narrated with `[Why?]` `[Keep it still]` | Absent. Needs a `reason` on the worker `layout` message + persisted "first reflow seen" flag. §Pattern 8 |
| A11Y-02 | 100% keyboard operable; 200% text zoom | No zoom test exists; px fonts in workspace CSS are few (tokens via `var()`), so root-font 200% + 640 px viewport are viable tests. §Validation |
| TUNE-03 | L0 Quick Modes, depth, Horizon Lens, 24 h mute + undo, Faucets, Drop Cap, J/K/S/X, lazy L1/L2 | Presets/depth/cap/ledger exist on a LOCAL model; halfLife/diversity inert; Faucets, Horizon Lens, L1 Drawer, L2 Studio, Chronotype absent. Simple/Advanced switch writes a ledger entry (`TuneBoardDialog.tsx:110,118`), against locked D-11. §SC6 inventory |
| TUNE-04 | Privacy Curtain structural `••••` + ARIA across SVG forms + twins | Partial: Market pulse only (`OverviewDeck.tsx:276`). Forms are not rendered in the workspace yet; redaction must live in the shared FormView/TwinView. §Pattern 9 |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

Extracted from `./CLAUDE.md` and global instructions; these have locked-decision authority.

- **Pure-TS `core` with zero runtime deps; no DOM, network or I/O; no `Date.now()`/`Math.random()` in core.** Clock and entropy are injected (GritQL `tools/grit/no-ambient-clock.grit`; `pnpm boundaries:core-purity`). All new engine math (Watch components, `describeTuningProfile`, order damping) lands in core under this rule.
- **ADR-0006 / ADR-0009:** custom form renderer, no charting library (`no-charting-library` dep-cruiser rule + `scripts/check-bundle-composition.mjs`); nine forms only, no pie/donut/dual-axis.
- **`DESIGN.md` governs every visual surface (ADR-0013).** Token edits go in `packages/tokens/src`, then `pnpm typecheck && pnpm tokens:emit`, then check drift + `pnpm validate:palette`. DESIGN.md's token block (lines 29–250) is generated; the motion prose (lines 337, 352) is hand-authored.
- **Quality gates:** ≥ 95% branch coverage on `salience`/`layout`/`baseline`/`rules`/`tuning` (root `vitest.config.ts` thresholds); axe zero serious/critical; perf budgets fail the build; replay corpus gates engine changes once seeded.
- **Determinism:** engine is a pure function; byte-identical golden `core/src/engine/__golden__/layout-60.json`. Any `tick`/`scoreBoard` change requires a conscious golden regeneration (precedent: 04-08).
- **Privacy:** local-first; signals never leave the device in this milestone; telemetry opt-in + DP (Phase 6).
- **TypeScript:** strict, no `any`, named exports only (Biome `noDefaultExport`), `exactOptionalPropertyTypes` (optional fields by conditional spread). `tsc -b` **and** `npx vite build` both required (vite is stricter).
- **Package boundaries** (`tools/boundary-rules.cjs`): `ui` may import `core`, `forms`, `tokens`, never an app; `forms` never imports `ui`; no app imports another app.
- **GSD workflow:** edits only through GSD commands. Single-writer rule for `package.json`/lockfile/CI/barrels per wave.
- **Global:** immutable updates; files ≤ 800 lines (`boardStore.tsx` is already 970, so extract rather than grow it); no new dependency when an existing one covers the need; never delete data without confirmation (soft-delete: unmute = upsert `expires_at = now`, never DELETE); `--legacy-peer-deps` for npm (the project uses pnpm 10.28.2).

## Standard Stack

No new runtime dependencies are needed. Every capability below is already in the repo (versions read from `package.json` / `apps/web/package.json` on 2026-12-20 [VERIFIED: local package.json]).

### Core
| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@dayflow/core` | workspace | `tick`, `scoreBoard`, `coldStartBoard`, `solveLayout`, damping, tuning resolver/ledger/codec, `evaluateRecipes`, `updateAffinity`, `robustZ`/`median`/`mad` | The engine of record (Phase 4, verified) |
| `@dayflow/store` | workspace | sqlite-wasm schema v1–v3, `insertSignals`, tuning repo | ADR-0012; v4 migration appends here |
| `@dayflow/forms` | workspace | nine builders + `hero`, `ladder()`, `TWIN_PROJECTORS` (gallery), `computeDisplayState` | ADR-0006 renderer |
| `@dayflow/connectors` | workspace | Open-Meteo, RSS, ICS, holidays, solar/lunar normalizers | Phase 2 certified keyless set |
| React / react-dom | 19.3.1 | UI; `useSyncExternalStore` for the engine snapshot | Already the workspace stack |
| Vite | 8.4.3 | `new Worker(new URL(...), {type:'module'})` worker chunks; `worker.format: 'es'` already set (`vite.config.ts`) | Same pattern as `db-worker.ts` |
| `@sqlite.org/sqlite-wasm` | 3.55.0-build1 | opfs-sahpool VFS (DB worker) | ADR-0012; ≥ 3.50 has `pauseVfs`/`unpauseVfs` [CITED: sqlite.org/wasm/doc/trunk/persistence.md] |

### Supporting (test/gate)
| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| vitest | 5.1.2 | Node-env unit tests (`apps/web` project is `environment: 'node'`, `*.test.ts` only) | All pure logic: adapter, registry, fuzzy match, describePlacement, projection, worker protocol reducers |
| fast-check | 4.3.0 | Property tests (already used in core) | Watch-component bounds [0,1], order-stability invariants, one-hero under scenario filter |
| @playwright/test | 1.66.0 | E2E; `page.clock` for deterministic tick cadence; `page.route` for `/alpha/news` + connector fixtures | All React component behaviour (no jsdom in repo) |
| @axe-core/playwright | 4.14.1 | WCAG 2.2 AA gate | Every new surface, both views, 200% zoom |
| @vitest/coverage-v8 | 5.1.2 | QUAL-03 gate | New core files in the five gated dirs |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| In-house fuzzy matcher (D-18) | cmdk / fuse.js | Locked out by D-18 (zero new runtime dep); a 40-line subsequence scorer is sufficient for < 100 actions |
| jsdom + Testing Library for components | Playwright only | Adding jsdom is a new devDep plus a second web test env; Playwright already runs in CI (`a11y` job) and is the established 5.1 pattern. Recommend: pure logic in `.ts` (vitest), components in Playwright |
| Main-thread engine | Engine worker | ENG-09 requires a worker; D-22 locks it |

**Installation:** none. (`packages/ui` revival adds a `package.json` with workspace deps only: `@dayflow/core`, `@dayflow/forms`, `@dayflow/tokens`, peer `react`.)

## Code-State Inventory: SC1–SC6 against `apps/web/src/workspace/` (re-derived R1 audit)

| SC / Req | Workspace today | Status | Evidence |
|---|---|---|---|
| SC1 BOARD-01 five-tier responsive grid | No grid view exists. Overview is a fixed 3-column bento; ranked Watches appear only as a flat "In orbit" list and orbit nodes | **Absent** | `OverviewDeck.tsx:522-553`; `OrbitStageIsland.tsx` `placedNodes` |
| SC1 BOARD-02 DOM order = salience | List and nodes iterate `entries` in rank order (good), but in the orbit the satellite `<a>` layer precedes the nodes `<fieldset>` in DOM; the *focused* node, not the hero, is centered; scenario filter runs **after** ranking and can drop the hero | **Partial** | `OrbitStageIsland.tsx` (sat layer then `fieldset.df-orbit-nodes`; `placedNodes` `isFocused` → 50%/50%); `scenariosStore.tsx:429-443` |
| SC1 engine order source | `alphaStubBoardEngine` (pin 10, urgent 2, updates/20) | **Stub** | `boardEnginePort.ts:74-126` |
| SC2 BOARD-03 Why | `whySummary` template string ("N recent updates"); shown in Inspector as `tier · score` + text | **Nominal** | `boardEnginePort.ts:51-60`; `OverviewDeck.tsx:466-473` |
| SC2 BOARD-04 `?`/`W` | none | **Absent** | `shortcuts.ts:44-48` |
| SC3 BOARD-05 pin | `togglePinWatch` + 30 s Undo toast | **Present (local)** | `boardStore.tsx:662-683` |
| SC3 mute 24 h topic | `muteTopic24h` + Undo; stored in local `tuning.mutedTopics` | **Present (local)**, but muted Watches vanish from the board | `boardStore.tsx:703-721`, `517` |
| SC3 snooze / shelve | type field `snoozedUntil` exists; no setter, no UI, no `shelved` field on `WorkspaceWatch` | **Absent** | `boardStore.tsx:43-55`, `317-353` |
| SC3 30 s undo | Toast supports 30 s action, but single-slot: a new toast destroys the pending undo | **Partial** | `Toast.tsx:24-45` |
| SC3 layout/action history | Tuning ledger only (20 entries, localStorage); no layout/action ledger | **Partial** | `boardStore.tsx:685-701` |
| SC4 BOARD-06 calm shelf | "N muted" / essential-hidden counts passed to shell; no shelf, no engine `shelved` tier rendering | **Nominal** | `WorkspaceApp.tsx:309-310` |
| SC4 BOARD-07 ⌘K + orphan gate | none; NavMenu callbacks are ad hoc | **Absent** | `shortcuts.ts:40` (modifiers ignored) |
| SC5 reduced motion | Orbit RAF checks `prefers-reduced-motion` + `stillMotion`; ticker CSS has a reduce fallback; LoginSwirl pauses on reduce | **Partial** | `OrbitStageIsland.tsx:131-142`; `shell-workspace.css:151,327`; `auth.css:41-49,679` |
| SC5 Keep-still dwell 10 / Sensory Governor | `stillMotion` boolean only freezes RAF; no engine dwell (no engine) | **Absent** | `WorkspaceApp.tsx:333` |
| SC5 first-reflow narration | none | **Absent** | |
| SC5 J/K/S/X | Prev/Next transport buttons call `stepFocus(±1)`; no keys | **Partial** | `OrbitCard.tsx:83,94`; `boardStore.tsx:598-609` |
| SC5 `P` Privacy Curtain | key works; `••••` on Market pulse only | **Partial** | `shortcuts.ts:46`; `OverviewDeck.tsx:276` |
| SC5 A11Y-02 200% zoom | untested | **Absent** | |
| SC6 presets Orient/Focus/Essential | present on LOCAL `TUNING_PRESETS` (UI knobs only, no salience offsets) | **Present (local)** | `tuningCodec.ts:48-85` |
| SC6 bandwidth 30s/2m/10m | `depth` orient/brief/deep stored; drives nothing | **Nominal** | `TuneBoardDialog.tsx:262-280` |
| SC6 Drop Cap | drives `allStories` slice | **Present** | `boardStore.tsx:570-576` |
| SC6 half-life / diversity | sliders write state; no consumer anywhere | **Nominal (inert)** | grep: only `TuneBoardDialog`/`tuningCodec` reference them |
| SC6 Time-Horizon Lens | none | **Absent** | |
| SC6 Source Faucets | ticker stream toggles only | **Absent** | `tuningCodec.ts:46` |
| SC6 L1 Drawer / L2 Studio / Chronotype | one lazy `TuneBoardDialog` (2.4 KB gz) with Simple/Advanced; no Studio, no schedules, no knob locks | **Partial** | `WorkspaceApp.tsx:40`; build: `chunk-TuneBoardDialog` 2,439 B gz |
| SC6 Simple/Advanced never mutates (locked D-11) | switch calls `updateTuning(...)`, appending a ledger entry | **Violates D-11** | `TuneBoardDialog.tsx:110,118` |
| SC6 Saved Digest export | `.md` export in SavedView | **Present** | 05.1-04 summary |
| SC6 DF-TUNE-v1 | LOCAL `::`-token codec, incompatible with core `DF-TUNE-v1:{json}` | **Present (wrong model)** | `tuningCodec.ts:184-294`; `core/src/tuning/codec.ts` header |
| SC6 tuning history | ledger rows "Restore" by re-importing a code (not a ledger rollback) | **Present (local)** | `TuneBoardDialog.tsx:402-420` |
| SC6 code-split / ~0 KB main | `WorkspaceApp` itself is lazy, so `main-*.js` is 90,339 B gz (49%) and unaffected by any workspace code | **Present (trivially)**; the real risk is the `chunk-WorkspaceApp` (32,903 B gz) | measured `apps/web/dist/assets` 2026-12-20 |
| SC6 `--df-*` tokens | workspace CSS uses `var(--df-*)`; palette gate green | **Present** | 05.1 summaries |
| D-23 core tuning usage | workspace never imports core tuning; store v3 tables unused by the app | **Absent** | `grep "from '@dayflow" apps/web/src/workspace` → types only |
| Phase 3 forms in Watch cards | none; `FormRenderer`/`TWIN_PROJECTORS` live in `apps/web/src/gallery/` | **Absent** | `gallery/FormRenderer.tsx:163`, `gallery/builders.ts:99-150` |

## Architecture Patterns

### Recommended Project Structure
```
packages/core/src/
├── salience/watch-inputs.ts       # NEW pure adapter: hourly counts + context → WidgetScoringInput (under 95% gate)
├── tuning/describe.ts             # NEW describeTuningProfile (D-11 known gap; under gate)
├── engine/tick.ts                 # FIX WR-01 (board-level hero change), order stability, intentIds, budget param
└── signals/stream-keys.ts         # ADD feedStory: 'feed.story'
packages/connectors/src/news-desk/ # NEW certified normalizer: /alpha/news JSON → feed.story signals
packages/store/src/schema/v4.ts    # NEW: board_action_ledger, board_override?, interaction_event (see §Store v4)
packages/store/src/repo/board.ts   # NEW typed repo + topic-volume GROUP BY query
packages/ui/                       # REVIVED (D-13/D-18): package.json, tsconfig(+test), vitest project
├── src/actions/registry.ts        # ActionId union + ALL_ACTIONS (SSOT)
├── src/actions/fuzzy.ts           # in-house subsequence matcher
├── src/why/describe-placement.ts  # decomposition → 9th-grade sentence
└── src/forms/FormView.tsx, TableTwinView.tsx, forms.css  # MOVED from apps/web/src/gallery (carries :not([font-size]) fix)
apps/web/src/engine-host/          # NEW (sibling of store-host)
├── engine-worker.ts               # tick() host, EngineState per board
├── engine-client.ts               # typed RPC (mirrors db-client.ts pattern)
├── protocol.ts                    # message union (C.2-derived)
├── focus-lock.ts                  # DOM listeners → FocusLockFlags
└── salienceBoardEngine.ts         # BoardEnginePort impl (source: 'salience-engine')
apps/web/src/workspace/
├── board/   GridBoard, WidgetCard, WidgetSpread, CalmShelf, WhyPopover, WhyOverlay
├── actions/ dispatcher (Record<ActionId, Handler>), CommandPalette (lazy)
├── tune/    L0 QuickPopover, TuneDrawer (lazy L1), TuneStudio (lazy L2)
└── state/   boardStore.tsx (shrink: extract engine + actions), tuningBridge.ts (core profile ⇄ legacy)
```

### Pattern 1: D-28 Watch → engine widget mapping (THE key design)

**Identity.** `widgetId = watch.id` (keep the raw id; `RankedBoardItem.id` already equals the watch id, so components need no rework). One engine "board" per active scenario key (see Pattern 4).

**Signals (what is persisted).**

| Watch kind | Stream(s) | Source | Class / retention |
|---|---|---|---|
| Desk-backed (`watch.desk` ∈ local/world/culture/fintech/social/tech) | NEW `feed.story`: scalar `n:1`, `unit:'count'`, `dimensions:{desk, publisher}`, `observedAt` = publish time, `upstreamId` = item guid or `contentHash([desk,url,title,date])`, `provenance.fetchedVia:'relay'` (honest: the app server aggregates) | NEW `news-desk` connector polling same-origin `/alpha/news?city=…` every 600 s (matches the server's 10 min cache, `alpha-news.ts:143`) | `low-cadence` (scalar ≠ text, `retention.ts` `classFor`) → 400 days; **no headline text persisted** |
| Weather (`id:'weather'`) | existing `weather.temperature`, `weather.code`, `air.pm2_5` + `sky.daylight`, `sky.moonPhase` + `calendar.holiday` | existing Open-Meteo / solar-lunar / holidays keyless sources | existing |
| NASA-backed (`id:'4'` "Space & science", today a SAMPLE) | existing `feed.items` from default NASA RSS (`default-sources.ts:166-173`, dims `{feed: sourceId}`) **plus** a derived `feed.story` marker per item so volume survives the 7-day text GC | existing device-direct keyless RSS source | marker low-cadence; title text stays 7 days |
| Custom/non-desk Watches (catalog adds, `'0'`, `'1'`, `'2'`, `'3'`, `solana`) | none in Phase 5 (Open Question 3) | n/a | n/a |

Why `feed.story` markers and not counting `feed.items`: text signals expire at 7 days (`retention.ts` RETENTION_DAYS.text = 7), and `rebuildDerived` drops and recomputes derived caches **from `signal` alone** (`rebuild.ts:88-128`), so any baseline older than 7 days computed from text items is lost and breaks SIG-01. Why not one aggregated "count per hour" signal: `insertSignals` is idempotent on `upstream_id`, so the first count written for an hour would win and a later poll that found more stories could not correct it. Per-story markers are idempotent, late-arrival-correct (SIG-03, observedAt = publish time) and privacy-minimal.

**Baseline (how volume becomes Deviation).** Core `MetricDef`/`computeBaselines` have no aggregation step (one sample per signal, `derive.ts:74-112`), so a marker stream's raw samples are all `1`. The adapter therefore works on **hourly bucket counts** produced by a store query (`SELECT json_extract(dimensions,'$.desk') AS desk, observed_at/3600000 AS hour, COUNT(*) … WHERE stream_key='feed.story' AND observed_at >= now-28d GROUP BY desk, hour`; at most 6 desks × 672 h of rows) and reuses core's `median`, `mad`, `robustZ`, `deviationFromZ`:

```
x        = Σ counts over trailing 3 h (window W = 3 h)
history  = for d in 1..28: Σ counts over the same 3-h window-of-day, d days ago   (n = days with any data in the window ≥ 1)
med, m   = median(history), mad(history, med)
mFloor   = max(m, 1 / 1.4826)          // MAD floor = one story; see Pitfall 4 — robustZ returns 0 when MAD = 0
z        = robustZ(x, med, mFloor)
D        = n >= 7 ? deviationFromZ(z) : 0          // ENG-02 provisional rule
V        = clamp01(|x − x_prev3h| / max(1, 3 · median(|Δ3h| over history)))
N        = clamp01(1 − (now − lastNewIngestedAt) / (3 · tickIntervalMs))   // "1 on new state, decaying over 3 ticks"
Q        = min(1, hoursSince(lastNewIngestedAt) / profile.intake.halfLifeHours)  // Breaking↔Evergreen slider now real
A        = hasDeepLinkStory ? 0.4 : 0                // ENGINE.md: deep link only = 0.4
H        = 0 for news desks; weather: 1 − min(1, hoursToPrecipCode / 6); holidays: 1 − min(1, daysToHoliday / 5)
F        = updateAffinity(prior, interactionEvents, now).get(id) ?? 0   // events recorded by Phase 5 actions
deviationSigma = z;  alertTier = absent (Phase 6)
pinned / muted / snoozedUntil from Watch + store muted_topic; shelve → muted:true (see Pattern 3)
```
All of this is a pure function `watchScoringInput(ctx): WidgetScoringInput` in `core/src/salience/watch-inputs.ts` (inside the 95% gate), so replays stay byte-identical. The window W, the 28-day span, the MAD floor and A = 0.4 are **[ASSUMED]** tuning choices; they are named constants and must pass the replay gate once QUAL-02 exists.

**Day 0 (`coldStartBoard`).** Compute the day index as `floor((now − firstLaunchAt) / 86_400_000)`, where `firstLaunchAt = MIN(source.created_at)`. The default sources are seeded on first store-host boot (`seedDefaultSources`), so no new storage key is needed. The engine worker calls `tick()` with `scoreBoard(inputs, coldStartWeights(day, resolvedProfile), now)` for every day below 14 (`cold-start.ts:50-75`). `coldStartBoard` itself is only a score+solve convenience without damping, so use it solely for the very first frame before any `EngineState` exists. On Day 0, wD and wQ are 0 and H/A are boosted. With H = 0 and A = 0.4 for every desk, desks **tie**, and `scoreBoard` breaks ties by `widgetId.localeCompare` (`score.ts:115-129`). The Day-0 hero would then be Watch `'0'` ("Live music") by string order, which is arbitrary. **Recommendation:** add an optional `templateRank?: number` to `WidgetScoringInput`, used as the secondary sort key before `widgetId` (absent keeps the golden byte-identical). The template order comes from the chosen life areas (ENGINE.md cold-start row "Template layout from chosen life areas"). Weather wins honestly whenever precipitation or a holiday is near (H > 0). **Checkpoint item.**

**M0 exit proof (nine forms from live keyless connectors).** Watch cards render the Phase 3 forms through a per-Watch **card binding**: a pure `(watch, data, tier) → {formId, input}` table in the workspace, with the hero tier using the `hero` builder. Spreads (D-13) render the full form plus the larger lossless twin.

| Form | Watch | Live data |
|---|---|---|
| hero | salience-top Watch | its primary figure + comparator |
| baseline-band | Weather | `weather.temperature` 24 h vs per-hour p25–p75 envelope (store `baseline`, segment `hour`) |
| bullet | Weather | now vs today's forecast min–max bands |
| horizon-strip | Weather (spread) | `sky.daylight` interval + next `calendar.holiday` |
| arc-meter | Weather (spread) | daylight elapsed / daylight length (`sky.daylightSeconds`) |
| status-list | Weather (spread) | upcoming public holidays (≤ 5 rows) |
| sparkline | any desk / NASA | 48 h hourly `feed.story` counts |
| heat-grid | any desk / NASA (spread) | 7 × 24 hourly volume |
| flow | any desk (spread) | publisher mix (`dimensions.publisher`), ≤ 7 classes + Other |
| stat-tile | every compact/shelved card (ladder terminal) | count today vs usual |

The M0 E2E opens the spreads and collects the set of `data-form-svg` values, asserting it contains all nine form ids plus hero. CI fulfils connector fetches from the Phase 2 fixtures via `page.route`. A human-verify step confirms the same against live endpoints.

### Pattern 2: Extended `BoardEnginePort` (port shape)

`rank()` cannot carry a worker result synchronously, and it is called inside `useMemo` (`boardStore.tsx:536`). Keep it, and redefine its semantics as a **pure synchronous projection of the last committed worker snapshot onto the current candidates**. Add an external-store surface:

```ts
// apps/web/src/workspace/state/boardEnginePort.ts (additive; alphaStubBoardEngine still satisfies BoardEnginePort)
export interface BoardRankOptions {
  readonly now?: number;
  readonly focusedId?: string | null;
  readonly boardKey?: string;            // scenario board (Pattern 4)
}
export interface RankedBoardItem {
  /* existing fields … */
  readonly overrideApplied?: 'snooze' | 'mute' | 'pin' | 'shelve';   // WR-02, for Why copy
  readonly whyTerms?: readonly WhyTerm[];                              // top terms, pre-rendered by describePlacement inputs
}
export interface RankedBoardSnapshot {
  /* existing … */
  readonly version: number;
  readonly order: readonly string[];        // Layout.order (C2) incl. shelved
  readonly shelvedIds: readonly string[];   // BOARD-06
  readonly byBreakpoint: Layout['byBreakpoint'];
  readonly reason: 'cold-start' | 'tick' | 'intent' | 'locked' | 'stub';
  readonly pendingReflow: boolean;          // "Board updated" affordance (ENGINE.md:86)
}
export interface LiveBoardEnginePort extends BoardEnginePort {
  subscribe(listener: () => void): () => void;       // useSyncExternalStore
  getVersion(): number;
  submit(candidates: readonly BoardRankCandidate[], opts: BoardRankOptions): void;  // non-blocking → worker
  intent(op: 'pin' | 'unpin' | 'mute' | 'unmute' | 'snooze' | 'shelve' | 'unshelve', id: string, until?: number): void;
}
```
`BoardProvider` reads `useSyncExternalStore(port.subscribe, port.getVersion)` and keeps calling `rank()` in its memo, so `OverviewDeck`, `OrbitCard`, `OrbitFullscreenView` and `WatchesView` need no signature change. For any candidate the worker has not scored yet (a Watch added a moment ago), `rank()` falls back to the stub's ordering appended **after** scored items. The board is never blank, which satisfies ENG-10.

**Worker protocol** (derived from PRD Appendix C.2, `DayFlow-PRD.md:2490`, trimmed to Phase 5):
```ts
type EngineRequest =
  | { t: 'init'; profile: TuningProfile; firstLaunchAt: number; boards: readonly string[] }
  | { t: 'inputs'; boardKey: string; inputs: readonly WatchInputContext[] }   // counts, baselines, overrides (structured-clone safe)
  | { t: 'tick'; now: number; focusLocked: boolean; sensoryStill: boolean; essentialOnly: boolean; intentIds: readonly string[] }
  | { t: 'profile'; profile: TuningProfile }
  | { t: 'explain'; boardKey: string; widgetId: string };
type EngineResponse =
  | { t: 'layout'; boardKey: string; version: number; snapshot: RankedBoardSnapshot; reason: ReflowReason }
  | { t: 'why'; widgetId: string; score: WidgetScore; firedRecipes: readonly FiredRecipe[] }
  | { t: 'health'; tickMs: number; intervalMs: number };
```
Route the data through the **main thread**: the main thread asks the DB worker for counts and baselines via new typed `DbClient` ops, never raw SQL (`source-sql-guard.ts` only permits the `source` table), then posts `inputs` to the engine worker. Payloads are small (≤ 60 Watches). This mirrors the existing `db-client.ts` pending-map RPC, including `onerror`/`onmessageerror` rejection of all pending requests (`db-client.ts:63-78`). `EngineState` contains `Map`s, which structured clone handles, but it never needs to leave the worker. `Rng` is a function and stays worker-local.

**Tick cadence** (ENGINE.md:88): 60 s default, 30 s when `document.visibilityState === 'visible'`, 300 s when hidden. Extra ticks fire on new-signal ingest (debounced to 2 s) and on user intent. On overrun (> 16 ms) the worker **lengthens the interval and never skips damping** (ENGINE.md:156).

**Focus-lock inputs** (main thread, `engine-host/focus-lock.ts`; feeds core `isFocusLocked`, `damping/focus-lock.ts`):
| Flag | Source |
|---|---|
| `pointerWithin` | `pointerenter`/`pointerleave` on the board root (grid canvas, orbit stage, "In orbit" list) |
| `focusWithin` | `focusin`/`focusout` on the same roots |
| `scrollAgeMs` | `now − lastScrollAt` (passive `scroll` listener, capture) |
| `foregroundAgeMs` | `now − lastVisibleAt` (`visibilitychange` → visible) |
| `widgetExpanded` | spread / Why popover / palette / Tune open (from workspace UI state) |
| `inputFocused` | `document.activeElement` is input/textarea/select/contenteditable |

### Pattern 3: User intents bypass damping for the touched widget only

A user's pin, snooze or shelve must show immediately: the user asked for it, so it is not "moving behind their back". Today it would not. The click puts the pointer inside the board, so `focusLocked` is true and `tick` returns `lastLayout` (`engine/tick.ts:124-133`). Even when unlocked, dwell needs two 60 s ticks. **Recommended core change:** add `TickInputs.intentIds?: ReadonlySet<string>`. For those widgets, skip the focus-lock freeze, dwell and budget (like T0, uncharged), and keep every other widget frozen. This means a locked tick must rebuild from `lastLayout` with only the intent widgets re-placed. The non-preferred alternative is a UI-only optimistic overlay in the projection. **Shelve** has no core input (`WidgetScoringInput` has only pinned/muted/snoozedUntil, `salience/types.ts:89-106`). Map it to `muted: true` at the adapter: a ceiling of 0.16 lands it in the shelved band, and the T0 carve-out still protects real alerts. Report `overrideApplied: 'shelve'` from the adapter so the Why copy and ledger distinguish it from a mute.

### Pattern 4: Scenarios are boards

`filterEntriesByScenario` runs after ranking, can remove the hero, and silently hides everything outside the scenario (`scenariosStore.tsx:429-443`). Instead, keep one `EngineState` per board key (`'all'`, `'personal'`, `'work'`, `'school'`, …) in the worker. Pre-filter the candidates per scenario so each board has exactly one hero and its own damping. Show "N outside this scenario" as a visible chip. This matches PRD §9.7 "`1`–`9` jump to board *n*".

### Pattern 5: Typed action registry → palette → orphan gate (D-18, BOARD-07)

```ts
// packages/ui/src/actions/registry.ts
export type ActionId =
  | 'widget:pin' | 'widget:unpin' | 'widget:snooze' | 'widget:shelve' | 'widget:unshelve'
  | 'widget:mute' | 'topic:mute24h' | 'topic:unmute' | 'widget:why' | 'widget:open'
  | 'board:why-overlay' | 'board:why-latch' | 'board:focus-next' | 'board:focus-prev'
  | 'board:keep-still' | 'view:orbit' | 'view:grid' | 'view:overview' | 'view:watches' | 'view:saved'
  | 'privacy:curtain' | 'tune:open' | 'tune:preset-orient' | 'tune:preset-focus' | 'tune:preset-essential'
  | 'tune:bandwidth-30s' | 'tune:bandwidth-2m' | 'tune:bandwidth-10m' | 'tune:horizon-today' | 'tune:horizon-30d'
  | 'tune:horizon-long' | 'tune:faucets' | 'tune:dropcap' | 'tune:drawer' | 'tune:studio' | 'tune:undo-last'
  | 'tune:export-code' | 'tune:import-code' | 'digest:export' | 'history:open' | 'glance:toggle' | 'search:open'
  | 'kiosk:toggle' | 'shelf:open' | 'palette:open' /* … every NavMenu item */;
export interface ActionDescriptor { readonly id: ActionId; readonly label: string; readonly group: ActionGroup; readonly keys?: string; readonly needsTarget?: boolean }
export const ALL_ACTIONS: readonly ActionDescriptor[] = [ /* one per id */ ];
// apps/web/src/workspace/actions/dispatcher.ts
export const handlers = { /* … */ } satisfies Record<ActionId, ActionHandler>;   // tsc = gate #1 (no unhandled id)
```
Gate #2 is `scripts/check-orphaned-actions.mjs`. It (a) parses `ALL_ACTIONS` ids, (b) scans `apps/web/src/workspace` + `packages/ui/src` for `data-action="…"` literals and fails on unregistered ids, and (c) fails if any workspace TSX calls a board mutator (`togglePinWatch(`, `muteTopic24h(`, `updateTuning(`, `togglePrivacy(`, …) outside `actions/dispatcher.ts`. Check (c) is what catches the real orphan, a control that acts without a registry entry. Gate #3 is an E2E test: ⌘K lists exactly `ALL_ACTIONS.length` commands (target-needing actions resolve against the focused Watch). Add `palette:open` on `metaKey||ctrlKey + 'k'`, which needs a resolver branch *before* the modifier bail-out at `shortcuts.ts:40`.

### Pattern 6: Grid view from the engine layout (BOARD-01)

Use container width, not viewport. Measure the grid canvas with `ResizeObserver` → `colsForWidth(px)` (core). Render `snapshot.byBreakpoint.find(b => b.cols === cols)` as CSS grid (`grid-template-columns: repeat(cols, 1fr)`, `grid-column: col+1 / span colSpan`, `grid-row: row+1 / span rowSpan`), and **emit children in `snapshot.order`** (C2). Visual placement comes from explicit lines, so DOM order never follows raster position. Shelved ids render in the calm shelf strip (D-16), not the grid. Centered max-width canvas per D-11. At 200% zoom the CSS px width halves, so fewer columns appear naturally (ACCESSIBILITY.md:32).

### Pattern 7: Orbit = engine-ranked (D-03, BOARD-02)

- Dock the **hero** (`snapshot.heroId`) front-center, not the focused node. Focus highlights a node without moving it, which also satisfies DESIGN.md:352 "never move a target under the pointer".
- Node size from tier (`TIER_SPECS` order → CSS size step); ring proximity from rank; shelved → dimmed outermost quiet ring (D-16).
- DOM order: render the ranked nodes `<fieldset>` **before** the satellite `<a>` layer (CSS stacking keeps the visuals). Satellites stay bookmarks (D-5).
- Freeze switches (ADR-0014, Pattern 10) gate the existing RAF auto-yaw `0.055 * dt` and satellite drift (`OrbitStageIsland.tsx:131-142, 179`).

### Pattern 8: First-reflow narration and "Board updated" (BOARD-09, ENGINE.md:86)

The worker's `layout` response carries `reason` and the diff (ids whose tier or position changed). The UI persists `firstReflowSeenAt` (account-scoped storage, or a v4 key-value row). On the first `reason: 'tick'` with a non-empty diff, it renders one in-place sentence anchored to the moved Watch, built from `describePlacement` ("I moved *World news* up: it has 3× its usual stories for this time of day"), with `[Why?]` (opens the Why popover) and `[Keep it still]` (dispatches `board:keep-still`, which sets `attention.sensory = 'still'` → dwell 10 + budget 1/h). Pending reflows held by focus lock show a non-modal "Board updated" chip. Reflow is **silent** to screen readers (DF-122 / ACCESSIBILITY.md:63); only hero changes announce, and that is Phase 6 A11Y-03. Do not put the narration in an `aria-live` region.

### Pattern 9: Privacy Curtain structural redaction (TUNE-04)

Redact at the **data layer** before rendering: `redactFormInput(formId, input)` replaces label/value text with `'••••'` and numeric series with a flat placeholder. The visual figure must not leak magnitude, so sparklines render as a dashed line with no values. `TableTwinView` cells become `••••`, and the SVG `aria-label`/`<title>` are rewritten to "Value hidden by Privacy Curtain". Never use `filter: blur()` alone. Also cover `title=` attributes, Why copy that interpolates values, palette result text, `document.title`, Glance summaries and the toast text. Flagged Watches: `kind` ∈ {Fintech, Markets} and any Watch the user marks private (new `private?: boolean` on `WorkspaceWatch`, additive to `df-alpha-v1`). The E2E asserts no digits matching the unmasked values appear in `page.content()` or the accessibility snapshot.

### Pattern 10: ADR-0014 motion exemption (D-02)

No ADR-0014 exists; the index ends at 0013 (`docs/adr/README.md:21`). DESIGN.md says "keep the sphere calm while unattended" (`DESIGN.md:337`) and "Avoid unprompted continuous spinning" (`DESIGN.md:352`). The shipped workspace auto-yaws the globe and drifts satellites continuously, and also loops `LoginSwirl` (`auth.css:41-49`) and the opt-in ticker marquee (`shell-workspace.css:151`). ADR-0014 must enumerate **every** looping surface, scope the exemption, and list freeze triggers: `prefers-reduced-motion`, Sensory Governor `still`, pointer/focus within the orbit, any open spread/popover/palette/dialog, Privacy Curtain active, tab hidden, and Why overlay active. The ticker is user-prompted (opt-in), so it is arguably not "unprompted", but record it anyway. Annotate DESIGN.md:352 with a pointer to ADR-0014; that line is outside the generated token block, so it is safe to hand-edit. Add a Playwright motion audit: with `reducedMotion: 'reduce'`, sample node and satellite transforms twice 500 ms apart and assert they are equal; assert `document.getAnimations()` has no infinite animation outside the ADR allow-list.

### Anti-Patterns to Avoid
- **Removing Watches before ranking** (mute/paused/essential, `boardStore.tsx:517-521`). Pass them to the engine with `muted: true`/shelve so they land in the calm shelf with a count.
- **Post-rank filtering** (scenarios). It breaks C1 one-hero and hides items without a count.
- **Two tuning models.** Do not extend `tuningCodec.ts`; bridge it (Pitfall 3).
- **Bypassing the port** (components calling the engine client directly). D-27 forbids it.
- **Raw SQL over `DbClient`.** Add typed ops; the worker's SQL guard is deliberate.
- **Growing `boardStore.tsx`** (970 lines): extract `engine`, `actions`, `overrides`.
- **Putting `Date.now()` in the adapter.** The adapter lives in core; `now` comes from the tick.

## Store v4 (additive, forward-only)

| Table | Purpose | Notes |
|---|---|---|
| `board_action_ledger` | Append-only pin/unpin/mute/snooze/shelve/layout-keep-still entries: `id` ULID, `created_at`, `actor`, `reason` (≤ 140), `widget_id`, `op`, `before_json`, `after_json`, `reverted_by_entry_id` | Mirrors `tuning_ledger` (v3); D-17 merges both in the History card; DF-047 "indefinite layout history" (the local ledger caps at 20, `boardStore.tsx:693`) |
| `interaction_event` | `widget_id`, `kind` (`InteractionKind`), `at_ms`, `dwell_ms` | Feeds `updateAffinity` (F term) and later Phase 6 verdicts; local only |
| (optional) `kv` | `first_reflow_seen_at`, per-account flags | Or keep these in account-scoped localStorage |

Overrides (pinned / snoozedUntil / shelved / private) stay on `WorkspaceWatch` in `df-alpha-v1`. That is the existing account-scoped contract, and additive fields keep 5.1's byte-compat promise and the `DAYFLOW_LEGACY_ALPHA` rollback. Mutes move to `muted_topic` (scope = account or `'guest'`). Unmute = upsert with `expires_at = now`: soft, and the repo has no delete (`repo/tuning.ts`). Every new `DbClient` op is typed (`readTuningProfile`, `upsertTuningProfile`, `appendLedger`, `readLedger`, `upsertMute`, `readActiveMutes`, `appendBoardAction`, `readBoardActions`, `topicVolume(fromMs)`, `baselines(metrics)`, `firstLaunchAt()`).

## Runtime State Inventory (persistence migration from localStorage to store v3/v4)

| Category | Items Found | Action Required |
|----------|-------------|------------------|
| Stored data | `localStorage df-alpha-v1` (`w`, `tuning`, saved) and `df_alpha_tuning_v1` (`boardStore.tsx:375-378`), account-scoped `${key}:${accountId}`; OPFS store (`dayflow` VFS) with v1–v3, whose tuning tables are empty for every user | **Data migration:** on first salience-engine boot, compile the legacy `TuningConfig` into a core `TuningProfile` + one ledger entry "Imported your earlier tuning"; copy `mutedTopics` into `muted_topic`. **Code edit:** dual-write the legacy keys during the 8B soak (Pitfall 3) |
| Live service config | Relay (`services/relay`) holds no board/tuning state; `/alpha/news` publisher list in `apps/web/public/alpha/publishers.json` (alpha tree is frozen per D-25) | None for Phase 5. Do not move `publishers.json` (8B owns that) |
| OS-registered state | systemd `dayflow-web`, `dayflow-relay` active (verified) | None; a redeploy is needed for the new connector endpoint only if it changes the server (it does not, `/alpha/news` already exists) |
| Secrets/env vars | `DAYFLOW_LEGACY_ALPHA` rollback switch | None. Phase 5 must keep the legacy keys readable so rollback works |
| Build artifacts | `apps/web/dist` (rebuilt each deploy); `packages/ui` has README only (no `package.json`, not in root `tsconfig.json` references, not in vitest projects) | Scaffold `packages/ui` in one single-writer wave (package.json, tsconfig + test tsconfig, root refs, lockfile) |

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Robust baseline stats | new median/MAD/z | core `median`, `mad`, `robustZ`, `deviationFromZ`, `quantile` | Already property-tested; determinism |
| Tier bands / damping / one-hero | UI-side tier logic (like the stub's `tierForRank`) | core `tick` + `solveLayout` | C1–C6 and ENG-03/04 proven in Phase 4 |
| Tuning offsets / presets / ledger / codec | extend `workspace/state/tuningCodec.ts` | core `resolveSalienceWeights`, `BUILT_IN_PRESETS`, `compile*` sliders, `makeLedgerEntry`, `applyRollback`, `encode/decodeTuningCode` | D-23; ±0.08 clamp authority; PII-strip allowlist |
| Focus-lock thresholds | inline 400/1500 ms | core `isFocusLocked`, `SCROLL_LOCK_MS`, `FOREGROUND_LOCK_MS` | Tested at exact boundaries |
| Form rendering | new SVG components | `@dayflow/forms` builders + the existing gallery `FormRenderer`/`TableTwinView`/`TWIN_PROJECTORS`, moved to `packages/ui` | ADR-0006; the hero cascade fix lives in that CSS |
| Affinity | click counters | core `updateAffinity` (21-day half-life) | ENGINE.md F definition |
| Worker RPC | ad-hoc postMessage | the `db-client.ts` pending-map pattern | Crash → reject-all already solved (WR-07) |
| OPFS multi-tab | hope | `navigator.locks.request('dayflow-store', …)` leader election (already used for auth refresh: `authStore.tsx` `dayflow-auth-refresh`) | opfs-sahpool fails in a second tab |
| Command palette | cmdk/fuse | in-house registry + subsequence matcher | D-18 locked |

**Key insight:** every hard problem in this phase (stats, damping, layout, tuning bounds, codec) is already solved and tested in core. The UI's job is to feed core honest inputs and render its outputs verbatim. Each "simplification" in the UI layer re-opens a Phase 4 guarantee.

## Common Pitfalls

### Pitfall 1: Rendered hero and order are not damped (open Phase 4 review warnings)
**What goes wrong:** `Layout.order` and `heroId` are always the raw salience order (`solve.ts` `const order = scored.map(...)`, `heroId = scored[0]`, about lines 235–237). Damping applies to **tiers** only. So within-tier position swaps, and hero swaps caused purely by reordering, happen on every unlocked tick. That breaks ENGINE.md:89 "≤ 3 *position* changes per hour; ≤ 1 hero change / 15 min", and with it the phase goal "nothing ever moving behind their back". 04-REVIEW **WR-01** (hero budget detection uses `findCommittedHero`, `tick.ts:84`) is still open in code.
**How to avoid:** Wave-0 core fix. Detect a hero change at board level against `state.lastLayout?.heroId`; hold the prior order for widgets whose committed tier did not change; charge an order change to the move budget. Regenerate the golden consciously, as in 04-08.
**Warning signs:** E2E sees the "In orbit" list reorder across two `page.clock.fastForward(60_000)` ticks with unchanged tiers.

### Pitfall 2: "Nothing silently removed" is violated before the engine
**What goes wrong:** muted, paused and essential-only Watches are `continue`d out of the candidate list (`boardStore.tsx:517-521`), so they never reach the shelf.
**How to avoid:** always pass every Watch. Mute and shelve go in as `muted: true`; paused and essential-only become shelved with a reason label. Essential-only also sets the tick's `essentialOnly` flag. The header count chip = `snapshot.shelvedIds.length`.

### Pitfall 3: Two DF-TUNE-v1 formats and two tuning models
**What goes wrong:** the workspace emits `DF-TUNE-v1::PRE-ORIENT::DEP-…` (`tuningCodec.ts:184-203`); core expects `DF-TUNE-v1:` + canonical JSON. Codes users have already shared would stop importing. `dropCap` domains differ: workspace `3|4|5|99` vs core `3|5|10|'all'` (`core/src/tuning/types.ts:58`). `uiMode` and ticker prefs are not tuning at all.
**How to avoid:** a `tuningBridge.ts` with `legacyToProfile`/`profileToLegacy`. The decoder dispatches on the `DF-TUNE-v1::` prefix (legacy, adapted) versus `DF-TUNE-v1:{` (core). Map dropCap 4 → 5 with a ledger note (`[ASSUMED]`; or widen core's union, a core change). Keep `uiMode` and ticker settings as UI prefs in localStorage. Dual-write legacy keys so a `DAYFLOW_LEGACY_ALPHA=1` rollback still reads current tuning. Fix the D-11 violation: the Simple/Advanced switch must not write the ledger.

### Pitfall 4: MAD = 0 kills Deviation on sparse count data
**What goes wrong:** `robustZ` returns 0 when MAD is 0 (`baseline/mad.ts:31-32`). Hourly story counts are often mostly-zero or constant, so a spike scores D = 0.
**How to avoid:** use a 3 h window (fewer zeros) and a MAD floor of one story (`1/1.4826`) in the adapter. Property-test that a 5× spike over a flat history yields D > 0.

### Pitfall 5: opfs-sahpool fails in a second tab
**What goes wrong:** "initializing it twice, e.g. via two tabs to the same origin, will fail for the second and subsequent instances" [CITED: sqlite.org/wasm/doc/trunk/persistence.md]. Today only the inspector opens the store. After Phase 5 every product tab does.
**How to avoid:** use a Web Locks leader. Only the lock holder creates the store host and engine worker. Other tabs run `alphaStubBoardEngine` over the shared localStorage Watches with a visible "Live ranking is active in another tab" chip, or receive snapshots via `BroadcastChannel` (recommended; cheap). Load the store host lazily (dynamic import) after first paint: the current `useStoreHost` chunk is 53,693 B gz.

### Pitfall 6: Orbit DOM order and hero docking
**What goes wrong:** satellites (up to 23 links) precede nodes in tab order. The centered node is the focused one, so "hero docked front-center" is false whenever the user steps focus (`OrbitStageIsland.tsx` `placedNodes`).
**How to avoid:** Pattern 7. Add an E2E check that the first focusable inside the orbit stage after the satellite toggle is the hero node, and that node DOM order equals `snapshot.order`.

### Pitfall 7: Scenario filter breaks one-hero
See Pattern 4. Add a property test: for every scenario subset, the rendered board has exactly one `isHero`.

### Pitfall 8: Single-slot toast loses undo
**What goes wrong:** `showToast` replaces `currentToast` and clears its timer (`Toast.tsx:28-33`). Snoozing two Watches in a row (S, S) destroys the first undo.
**How to avoid:** a toast queue (max 3 visible, each with its own 30 s timer) whose Undo performs a ledger rollback (`reverted_by_entry_id`), not a hand-written inverse closure. Every undo is also reachable from History (D-17) and ⌘K `tune:undo-last`.

### Pitfall 9: Hero cascade regression when forms move into the workspace
**What goes wrong:** the 03-10 fix is CSS scoped in `apps/web/src/gallery/gallery.css:242-254` (`.df-form-text--value:not([font-size])`). Reusing `FormRenderer` in the workspace without that CSS brings back 18 px heroes.
**How to avoid:** move the form CSS with the renderer into `packages/ui` (or a shared `forms.css`) imported by both gallery and workspace. Extend `gallery-render-size.a11y.spec.ts` to a workspace hero card.

### Pitfall 10: `?` hold semantics and key collisions
**What goes wrong:** `?` is Shift+/ and `/` opens search (`shortcuts.ts:48`). Hold needs keydown plus keyup plus window `blur` reset, and auto-repeat must be ignored. PRD §9.7 maps `P` = Pin and `M` = Mute, but TUNE-04/D-19 lock `P` = Privacy Curtain. `G` is Glance in the workspace, while the PRD uses `G` then B/W/A.
**How to avoid:** match `event.key === '?'` before `/`; Pin stays in the action cluster plus ⌘K (no key); add `M` = mute focused Watch; record the deviations from PRD §9.7 in the registry docs.

### Pitfall 11: `/alpha/news` is a server aggregator, not device-direct
**What goes wrong:** the desk feeds are fetched server-side (`alpha-news.ts:192-203`), unlike the Phase 2 rule "never routed through an intermediary" (`default-sources.ts` header). Labeling those signals device-direct would be dishonest provenance.
**How to avoid:** `fetchedVia: 'relay'` on `feed.story` from the `news-desk` connector. The M0 proof leans on the genuinely device-direct sources (Open-Meteo, holidays, NASA RSS, solar/lunar).

### Pitfall 12: Location mismatch between workspace and store host
**What goes wrong:** default sources seed London weather and GB holidays (`default-sources.ts:115-116`), while the workspace defaults to NYC (`boardStore.tsx:263`).
**How to avoid:** when the workspace locale changes, update the Open-Meteo, solar/lunar and holidays sources through the registry (`buildWeatherSource` exists in `ingest.ts`).

## Code Examples

### Projection `rank()` over the last worker snapshot (sync contract preserved)
```ts
// apps/web/src/engine-host/salienceBoardEngine.ts — sketch; pure projection, no I/O
rank(candidates, opts = {}) {
  const snap = latestByBoard.get(opts.boardKey ?? 'all');
  if (!snap) return { ...alphaStubBoardEngine.rank(candidates, opts), reason: 'stub' };
  const known = new Map(snap.items.map((i) => [i.id, i]));
  const scored = snap.order.flatMap((id) => (known.has(id) && candidates.some((c) => c.id === id) ? [known.get(id)!] : []));
  const fresh = candidates.filter((c) => !known.has(c.id));          // added since last tick
  const tail = alphaStubBoardEngine.rank(fresh, opts).items.map((i, k) => ({ ...i, rank: scored.length + k, isHero: false, tier: 'compact' as const }));
  return { ...snap, items: [...scored, ...tail] };
}
```
(The non-null assertion above is illustrative. Real code narrows with a guard to satisfy `noUncheckedIndexedAccess`.)

### Hold-`?` / latch-`W` reducer (pure, vitest-testable)
```ts
export type WhyOverlayState = { readonly held: boolean; readonly latched: boolean };
export const whyOverlayReducer = (s: WhyOverlayState, e: { type: 'keydown' | 'keyup'; key: string; repeat: boolean } | { type: 'blur' }): WhyOverlayState => {
  if (e.type === 'blur') return { held: false, latched: s.latched };
  if (e.key === '?') return e.type === 'keydown' ? (e.repeat ? s : { ...s, held: true }) : { ...s, held: false };
  if (e.key.toLowerCase() === 'w' && e.type === 'keydown' && !e.repeat) return { ...s, latched: !s.latched };
  return s;
};
export const overlayVisible = (s: WhyOverlayState): boolean => s.held || s.latched;
```

### Watch-input adapter signature (core, pure)
```ts
// packages/core/src/salience/watch-inputs.ts
export interface WatchInputContext {
  readonly widgetId: string;
  readonly hourlyCounts: ReadonlyMap<number, number>;   // epoch-hour → count, trailing ≤ 28 d (observedAt)
  readonly lastNewIngestedAt: number | null;            // ingestedAt of the newest new story
  readonly hasDeepLink: boolean;
  readonly horizon: number;                             // precomputed H in [0,1] (weather/holiday), 0 for desks
  readonly affinity: number;                            // from updateAffinity
  readonly pinned: boolean; readonly muted: boolean; readonly snoozedUntil?: number;
  readonly templateRank?: number;
}
export const watchScoringInput = (ctx: WatchInputContext, now: number, tickIntervalMs: number, halfLifeHours: number): WidgetScoringInput => { /* Pattern 1 math */ };
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Vanilla alpha `public/alpha/**` at `/` | React 19 workspace at `/`, alpha frozen as rollback | 5.1-08, 2026-12-20 | All Phase 5 UI targets `apps/web/src/workspace/` |
| Superseded plans: `packages/ui` hosts the whole board | `packages/ui` hosts only the SSOT pieces (registry, fuzzy, describePlacement, FormView/TwinView); board surfaces live in the workspace beside the 5.1 primitives | this research | Smaller scaffold; D-13/D-18 honored |
| `orbit-a11y.spec.ts` as the regression gate | Those 16 tests still target `/alpha/index.html`; the workspace has one E2E test | discovered 2026-12-20 | Wave 0 must build `workspace-*.a11y.spec.ts` coverage |
| opfs-sahpool single-instance only | `pauseVfs`/`unpauseVfs` (3.50+) for cooperative handoff | sqlite 3.50 [CITED] | Leader election plus optional handoff |

**Deprecated/outdated:**
- `alphaStubBoardEngine` as the production engine: keep it as fallback and test double only (D-27).
- `workspace/state/tuningCodec.ts` as the tuning authority: becomes a legacy adapter.
- Superseded plans' file paths (`packages/ui/src/board/*`, `apps/web/src/board/*`): do not use.

## Shared Components: `packages/ui` vs `workspace/ui` (research question 4)

**Recommendation: revive `packages/ui` narrowly**, as locked D-18 requires ("registry in `packages/ui`"). It contains only: (1) `actions/registry.ts` + `fuzzy.ts` (pure, node-testable, read by the CI gate script); (2) `why/describe-placement.ts` (pure); (3) `forms/FormView.tsx`, `TableTwinView.tsx`, `buildersRegistry.ts`, `forms.css`, **moved** from `apps/web/src/gallery/`, which then imports them back. Everything workspace-specific (palette dialog, grid, spread, shelf, Why popover/overlay, toast queue, Tune drawer/studio) stays in `apps/web/src/workspace/`. It reuses the 5.1 `Popover`/`Dialog`/`Icon` primitives and `workspace.css` tokens. Rationale:
- **Bundle:** a workspace package is bundled exactly like app code (Vite tree-shakes), so the location has no size effect. What matters is **lazy boundaries**. `main-*.js` is unaffected by anything under `WorkspaceApp` (lazy, `App.tsx:12-14`): measured 90,339 B gz against the 184,320 B ceiling. The meaningful budget is the **`chunk-WorkspaceApp`** (32,903 B gz today, up from 10–19 KB during 5.1). Add a perf row `web-workspace-chunk-gzip` (suggest 60 KB, `[ASSUMED]`) plus a `test:bundle` assertion that `TuneDrawer`/`TuneStudio`/`CommandPalette` code is absent from `chunk-WorkspaceApp` (marker strings), so the TUNE-03 "~0 KB" intent is enforced where it actually bites. `check-perf-budgets.mjs` enforces doc parity: add the row to both `perf-budgets.json` and the PERFORMANCE.md Budgets table.
- **Boundaries:** `ui` may import core/forms/tokens and never an app (dep-cruiser `no-package-imports-app`). That stops the registry and forms from depending on workspace state.
- **Cost:** one single-writer wave for the scaffold (package.json, tsconfig, root refs, `packages/ui/vitest.config.ts`, lockfile).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | 3 h window, 28-day history, MAD floor 1/1.4826, A = 0.4 for deep-link Watches are reasonable defaults | Pattern 1 | Mis-ranked desks; must be replay-tuned in Phase 6 |
| A2 | `fetchedVia: 'relay'` is the honest provenance for `/alpha/news` items and acceptable for M0 | Pattern 1, Pitfall 11 | If [SU] reads M0 as "device-direct only", desks don't count toward the proof (the Weather/NASA bindings still carry it) |
| A3 | Weather Watch may bind solar/lunar + holidays ("Weather & day") to reach arc-meter / horizon-strip / status-list | Pattern 1 | Needs [SU] OK or a new default "Today" Watch |
| A4 | `templateRank` tiebreak is an acceptable core addition for Day 0 | Pattern 1 | Without it, Day-0 hero is alphabetical |
| A5 | dropCap 4 → 5 mapping when importing legacy tuning | Pitfall 3 | Small behaviour change for users on cap 4 |
| A6 | `web-workspace-chunk-gzip` ceiling ~60 KB | Shared Components | Too tight or loose; set from measurement |
| A7 | News-desk connector can use a same-origin endpoint (url-guard only validates *user-supplied* URLs as https) | Pattern 1 | May need a registry/transport tweak for relative URLs |
| A8 | BroadcastChannel snapshot fan-out to non-leader tabs is in scope | Pitfall 5 | Otherwise secondary tabs show the stub ranking |

## Open Questions (RESOLVED)

> All five resolved by [SU] on 2026-12-20; see `05-CONTEXT.md` Revision R3.

1. **Root route and the grid toggle (D-08 vs shipped 5.1).**
   - Known: D-08 says `/` = orbit; 5.1 shipped `/` = Overview bento with an Orbit card and `/orbit` fullscreen, and D-21/D-25 make shipped behaviour the baseline.
   - Unclear: where the BOARD-01 grid lives.
   - Recommendation: keep `/` as the Overview. Add a persistent **Orbit ⇄ Grid** toggle on both orbit surfaces (OrbitCard and `/orbit`); the grid replaces the stage in place, centered max-width in fullscreen (D-11). Confirm with [SU] (checkpoint).
   - **RESOLVED (D-30):** `/` stays the Overview; Orbit ⇄ Grid toggle in the lower-right corner of the Overview center panel, also on `/orbit`.
2. **D-28 checkpoint items** (planner must raise them, not guess): (a) A2 provenance and M0 reading, (b) A3 Weather/day binding versus a new default Watch, (c) A4 `templateRank`.
   - **RESOLVED (D-31, D-32, D-33):** desk stories `fetchedVia: 'relay'` with M0 proven by device-direct sources; Weather becomes "Weather & day"; `templateRank` added to core.
3. **Custom Watches without a desk** (catalog adds; `'0'`–`'3'`, `solana` today show `SAMPLE_STORIES`, `boardStore.tsx:210-250`).
   - Recommendation: in Phase 5 they score from H/A/N/F only (no D), are labeled "Sample" (DESIGN.md copy rule), and land low or shelved. Keyword matching of Watch names against desk titles at ingest is a follow-up (needs `dimensions.watch`, and low cardinality must hold).
   - **RESOLVED (R3 adopted default):** H/A/N/F only, no D term, labelled "Sample"; keyword matching deferred.
4. **Recipe boost application.** `evaluateRecipes` returns a `boost` (≤ 0.15), but `scoreBoard` has no input for it. Phase 5 names fired recipes in Why (BOARD-03) but should not invent a scoring path. Recommend: Why-only in Phase 5, with boost wiring as a separate core decision.
   - **RESOLVED (R3 adopted default):** fired recipes in Why only; no boost wiring in Phase 5.
5. **Affinity in Phase 5 or 6?** The `interaction_event` table + `updateAffinity` is cheap and makes Why honest ("You opened this 6 times"). Recommend Phase 5; F = 0 is an acceptable fallback.
   - **RESOLVED (R3 adopted default):** affinity ships in Phase 5, with F = 0 as the fallback.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | build/test | ✓ | v22.22.1 | — |
| pnpm | workspace | ✓ | 10.28.2 | — |
| Playwright Chromium | E2E/a11y | ✓ | builds 1208–1259 cached | — |
| Docker | pinned `playwright:v1.66.0-noble` visual baselines | ✓ | 29.2.0 | image not cached locally: `docker pull` needed for any visual re-bless |
| OPFS in headless Chromium | engine E2E | ✓ (Phase 2 `a11y.spec.ts` live OPFS test passes in CI) | — | — |
| `dayflow-web` / `dayflow-relay` systemd | deploy | ✓ active | — | — |
| Unit suites baseline | regression | ✓ `vitest --project web --project core`: 59 files / 485 tests green (2026-12-20) | — | — |

**Missing dependencies with no fallback:** none.
**Missing with fallback:** Playwright Docker image (pull on demand).

## Validation Architecture

### Test Framework
| Property | Value |
|----------|-------|
| Framework | vitest 5.1.2 (projects: `packages/*`, `apps/*`, …); Playwright 1.66.0 (`visual`, `a11y` projects) |
| Config file | `vitest.config.ts` (root, coverage thresholds), `apps/web/vitest.config.ts` (node env, `src/**/*.test.ts`), `playwright.config.ts` (`a11y` matches `/a11y\.spec\.ts/`, webServer `vite preview` :4173) |
| Quick run command | `pnpm exec vitest run --project web --project core --project ui` |
| Full suite command | `pnpm typecheck && pnpm lint && pnpm test && pnpm test:core:coverage && pnpm build && pnpm test:perf && pnpm test:bundle && pnpm check:actions && pnpm test:a11y && pnpm validate:palette && pnpm tokens:check && pnpm boundaries` |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| BOARD-01 | Grid renders `byBreakpoint` for 12/8/4/2/1 at container widths; tiers → spans | unit (projection→CSS lines) + e2e (viewport sweep 1440/900/600/400) | `vitest run apps/web/src/workspace/board/gridLayout.test.ts`; `playwright test workspace-board.a11y` | ❌ Wave 0 |
| BOARD-02 | DOM order of cards and orbit nodes === `snapshot.order` in both views; first node is hero | e2e | `playwright test workspace-board.a11y -g "salience order"` | ❌ |
| BOARD-03 | Why names top terms, offsets, mutes, recipes; matches decomposition; `overrideApplied` explained | unit (`describePlacement`, fixture decompositions) + e2e (popover text vs worker `why`) | `vitest run packages/ui/src/why`; `playwright test workspace-why.a11y` | ❌ |
| BOARD-04 | hold `?` shows rank·score·term badges on every widget in both views; release hides; `W` latches; SR descriptions | unit (reducer) + e2e | `vitest run …/whyOverlay.test.ts`; `playwright test workspace-why.a11y -g overlay` | ❌ |
| BOARD-05 | pin/mute/snooze/shelve each produce a reasoned toast; Undo within 30 s restores (incl. two consecutive actions); History lists and reverts | unit (ledger repo, toast queue) + e2e with `page.clock` | `vitest run packages/store/src/repo/board.test.ts`; `playwright test workspace-controls.a11y` | ❌ |
| BOARD-06 | muted/snoozed/shelved/paused appear in the shelf; header chip count == shelf size; zero Watches unaccounted (`ranked + shelved + outside-scenario == total`) | unit (projection invariant, fast-check) + e2e | `vitest run …/projection.test.ts`; `playwright test workspace-controls.a11y -g shelf` | ❌ |
| BOARD-07 | ⌘K lists every `ALL_ACTIONS` entry and executes each; no unregistered `data-action`; no direct mutator calls | tsc (`satisfies`), script, e2e | `pnpm typecheck && node scripts/check-orphaned-actions.mjs && playwright test workspace-palette.a11y` | ❌ |
| BOARD-08 | `reducedMotion:'reduce'` freezes orbit/satellites; Keep-still → worker uses dwell 10 + budget 1/h; no infinite animations outside the ADR-0014 allow-list | unit (core tick with sensory still; budget param) + e2e motion audit | `vitest run packages/core/src/engine/tick.test.ts`; `playwright test workspace-motion.a11y` | ❌ |
| BOARD-09 | first tick with a diff shows narration with `[Why?]` + `[Keep it still]` once; never again after dismiss/reload; not in a live region | e2e (`page.clock.fastForward`) | `playwright test workspace-reflow.a11y` | ❌ |
| A11Y-02 | every registry action reachable by keyboard; Tab order follows salience; at root font-size 200% and at 640 px viewport: no horizontal scroll, all controls visible/operable, axe clean | e2e | `playwright test workspace-zoom.a11y` | ❌ |
| TUNE-03 | L0 popover controls change the core profile (ledger entry each); Drawer/Studio lazy (network shows chunk on open); Simple/Advanced switch writes NO ledger; legacy `::` codes import; chunk markers absent from WorkspaceApp | unit (tuningBridge, describeTuningProfile ≥ 95%) + e2e + bundle | `pnpm test:core:coverage`; `playwright test workspace-tune.a11y`; `pnpm build && pnpm test:bundle && pnpm test:perf` | ❌ |
| TUNE-04 | `P` masks values in SVG text, aria-label, twins, Why, palette, toast; no unmasked digits in DOM or a11y snapshot | unit (`redactFormInput`) + e2e | `vitest run packages/ui/src/forms/redact.test.ts`; `playwright test workspace-privacy.a11y` | ❌ |
| M0 exit (D-07/D-28) | spreads render all nine forms + hero from store data (CI fixtures) | e2e | `playwright test workspace-m0.a11y` | ❌ |
| Engine wiring | worker protocol round-trip; projection keeps sync contract; cold start never blank; leader election fallback | unit + e2e (two pages) | `vitest run apps/web/src/engine-host`; `playwright test workspace-engine.a11y` | ❌ |
| Regression | 5.1 shipped behaviour (Tune Simple/Advanced, presets, P, T, scenarios, Glance) on the **workspace** | e2e port of the relevant `orbit-a11y` assertions | `playwright test workspace-regression.a11y` | ❌ |

New spec files must end in `a11y.spec.ts` to join the `a11y` project (`playwright.config.ts` testMatch). Every spec stubs `**/alpha/news**`, Open-Meteo, nager.date and NASA with Phase 2 fixtures via `page.route`, and drives ticks with `page.clock.install()` + `fastForward` (Playwright ≥ 1.45 clock API) [ASSUMED: available in 1.66; verify in Wave 0].

### Sampling Rate
- **Per task commit:** `pnpm exec vitest run --project web --project core --project ui` + `pnpm typecheck`
- **Per wave merge:** full suite above (including `npx vite build`, which is stricter than tsc)
- **Phase gate:** full suite green + human-verify against live endpoints before `/gsd-verify-work`

### Wave 0 Gaps
- [ ] Core fixes + tests: WR-01 board-level hero change; order/position damping; `applyMoveBudget` takes `moveBudgetPerHour`; `TickInputs.intentIds`; WR-02 `WidgetScore.overrideApplied`; `templateRank` tiebreak; conscious golden regeneration (`core/src/engine/__golden__/layout-60.json`)
- [ ] `packages/core/src/tuning/describe.ts` + tests (`describeTuningProfile`, known gap, ≥ 95% gate)
- [ ] `packages/core/src/salience/watch-inputs.ts` + property tests (bounds, MAD floor, provisional n < 7)
- [ ] `STREAM_KEYS.feedStory` + `packages/connectors/src/news-desk/` with the certification fixture matrix (401/403/429/5xx/malformed/empty/skew)
- [ ] `packages/store/src/schema/v4.ts` + migration + rollback test (mirrors `__tests__/migration.test.ts`)
- [ ] `packages/ui` scaffold + `vitest.config.ts` (node env)
- [ ] `apps/web/e2e/fixtures/` route helpers (news, connectors) + `page.clock` helper; port the 5.1 regression assertions to `workspace-regression.a11y.spec.ts`
- [ ] `scripts/check-orphaned-actions.mjs` + root `check:actions` + CI job `orphaned-actions` + `docs/TESTING.md` row
- [ ] `perf-budgets.json` + `docs/PERFORMANCE.md` row `web-workspace-chunk-gzip`; `check-bundle-composition.mjs` lazy-marker assertion
- [ ] ADR-0014 + DESIGN.md:352 annotation

## Security Domain

`security_enforcement` is absent from `.planning/config.json`, so it is treated as enabled.

### Applicable ASVS Categories
| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no (no auth changes; relay auth untouched) | — |
| V3 Session Management | no | — |
| V4 Access Control | partial: account-scoped profile/mutes in a shared-origin OPFS DB | profileId / mute scope = account id or `'guest'` |
| V5 Input Validation | yes | core `decodeTuningCode` (length cap, allowlist, clamp, never throws) + legacy adapter with the same caps; palette query treated as plain text; Watch names and headlines rendered as React text nodes only; `news-desk` normalizer validates JSON shape and caps items (mirror RSS `MAX_ITEMS`) |
| V6 Cryptography | no (no crypto; `contentHash` is for idempotency, not security) | — |
| V8 Data Protection | yes | Privacy Curtain structural redaction; `feed.story` stores no headline text; DF-TUNE-v1 export strips source ids and the curtain flag (core allowlist) |
| V14 Configuration | yes | no secrets in the bundle (`test:bundle` localhost/sourcemap checks); new perf/bundle gates |

### Known Threat Patterns for this stack
| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| Malicious pasted DF-TUNE-v1 code (oversized, NaN offsets, extra keys) | Tampering / DoS | core decoder clamps ±0.08, rejects unknown keys; legacy `::` decoder keeps its 280-char cap (`tuningCodec.ts:212`) |
| Privacy Curtain leak via aria-label/title/twin/Why/palette/toast/`document.title` | Information disclosure | redact at the data layer; E2E DOM + a11y-snapshot digit scan |
| XSS via feed headline or Watch name in Why copy / narration | Tampering | `describePlacement` returns plain strings composed from a fixed phrase map; rendered as text nodes; never `dangerouslySetInnerHTML` |
| Unregistered action reaching a handler | Elevation | dispatcher narrows through `isRegisteredAction`; orphan gate |
| Second-tab OPFS lock failure leaving a dead board | DoS | Web Locks leader + stub/BroadcastChannel fallback |
| Engine worker crash hanging the UI | DoS | reject-all-pending on `onerror` (db-client pattern) + fall back to stub engine with a visible state |
| Cross-account data bleed in one browser | Info disclosure | account-scoped profile/mute keys; guest scope separate |

## Risks (research question 6)

- **R1 Motion (D-02):** the exemption record is overdue; the workspace already loops (Pattern 10). ADR-0014 must come before the orbit work merges. Severity: process gate.
- **R2 Determinism:** every new engine computation (adapter, order damping, intent bypass, templateRank) goes in core under GritQL `no-ambient-clock` and the coverage gate. The host supplies `now` from `Date.now()` (allowed in apps). The golden must be regenerated **once, consciously**, with the diff reviewed (04-08 precedent). Replay-corpus gating is Phase 6, so Phase 5 engine changes are protected only by the golden and the property tests.
- **R3 Phase 3 03-09 hero fontSize execution blocker:** **CLOSED.** `03-VERIFICATION.md` status `passed`, 5/5, `gaps_remaining: []` (03-10 `:not([font-size])` fix + render-size spec; 03-12/03-13 re-bless). The residual risk is Pitfall 9 (the fix's CSS is gallery-scoped).
- **R4 Phase 4 open review items** (WR-01 hero budget, WR-02 override marker, WR-03 op-count gate honesty, IN-04 budget-denied dwell restart) are still in code and become user-visible in Phase 5. WR-01 and WR-02 are must-fix (Wave 0). WR-03/IN-04 are should-fix or document.
- **R5 Thin workspace E2E baseline:** the D-25 "52 tests" baseline is mostly gallery/alpha; only one test drives the workspace. A regression port is a Wave-0 prerequisite.
- **R6 OPFS multi-tab** (Pitfall 5) becomes a production issue the moment the store host runs in the product surface.

## Sources

### Primary (HIGH confidence)
- Codebase (read 2026-12-20): `apps/web/src/workspace/**` (boardEnginePort, boardStore, tuningCodec, Toast, shortcuts, OrbitStageIsland, OverviewDeck, TuneBoardDialog, scenariosStore, WorkspaceApp), `apps/web/src/store-host/**`, `apps/web/src/gallery/{FormRenderer,FormCard,builders}.tsx|ts`, `apps/web/alpha-news.ts`, `apps/web/vite.config.ts`, `packages/core/src/{engine,salience,layout,damping,tuning,rules,metrics,baseline,signals,time}/**`, `packages/store/src/{schema,migrations,repo}/**`, `packages/connectors/src/rss/**`, `packages/forms/src/{index,degrade/ladder,forms/types}.ts`, `vitest.config.ts`, `apps/web/vitest.config.ts`, `playwright.config.ts`, `perf-budgets.json`, `scripts/check-perf-budgets.mjs`, `scripts/check-bundle-composition.mjs`, `tools/boundary-rules.cjs`, `apps/web/e2e/*.spec.ts`
- Docs: `docs/ENGINE.md` (Stages 3–5, cold start, perf), `docs/DayFlow-PRD.md` §6.2, §9.3, §9.7, §12.3, Appendix A (DF-008/009/042/046/047/048/120–124), Appendix C.2; `docs/ACCESSIBILITY.md`; `DESIGN.md` §6–7; `docs/adr/README.md`; `docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md`
- Planning: `05-CONTEXT.md` (R2/R1), 05.1-01..08 SUMMARY, 04-CONTEXT, 04-0x SUMMARY, `04-REVIEW.md` (WR-01..03, IN-01..06), `03-VERIFICATION.md`, `superseded/05-01, 05-06`
- Measured: `apps/web/dist/assets` gzip sizes; `vitest --project web --project core` green (485 tests)

### Secondary (MEDIUM confidence)
- SQLite WASM persistence doc (opfs-sahpool concurrency, pauseVfs/unpauseVfs): https://sqlite.org/wasm/doc/trunk/persistence.md

### Tertiary (LOW confidence)
- Playwright `page.clock` API availability in 1.66 (training knowledge; introduced around 1.45) [ASSUMED]: verify in Wave 0.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH (no new deps; versions read locally)
- Code-state inventory: HIGH (file:line evidence; build measured; tests run)
- D-28 mapping: MEDIUM (grounded in core types/retention/rebuild semantics; constants and three product choices need [SU])
- Port/worker architecture: HIGH for constraints, MEDIUM for exact protocol shape (discretion area)
- Pitfalls: HIGH (each traced to code or a cited doc)

**Research date:** 2026-12-20
**Valid until:** 2027-01-03 (fast-moving: the workspace changes daily; re-check `boardStore.tsx` and the 8B alpha deletion status before execution)
