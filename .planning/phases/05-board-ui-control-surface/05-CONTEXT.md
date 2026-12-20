# Phase 5: Board UI & Control Surface - Context

**Gathered:** 2026-12-16
**Revised:** 2026-12-20 (replan after alpha audit). See the **Revision R1** block below, which takes precedence over earlier text wherever they conflict.
**Status:** Ready for planning (2026-12-20). Phase 5.1 (React 19 + Vite migration) is complete and live on `/`. OD-1 and OD-2 are resolved; see **Revisions R3 and R2**, which take precedence (R3 first) over R1 and the original text wherever they conflict.

<revision id="R3" date="2026-12-20">
## Revision R3: rulings on the research open questions

[SU] ruled on 2026-12-20 after `05-RESEARCH.md`. Where R3 conflicts with R2, R1 or the original text, R3 governs.

- **D-30: Grid placement (supersedes D-08's "orbit at root").** `/` stays the 5.1 Overview bento. The BOARD-01 salience grid is an **Orbit ⇄ Grid toggle**, placed in the **lower-right corner of the Overview's center panel** (the Orbit card). The toggle persists, and `/orbit` fullscreen offers the same toggle. The grid replaces the globe in place; in fullscreen it renders in a centered max-width canvas (D-11).
- **D-31: Provenance and the M0 proof.** News-desk stories arrive through the server aggregator `/alpha/news`, so their `feed.story` signals carry `fetchedVia: 'relay'` and are never labelled device-direct. The M0 exit ("a board renders the nine forms from live keyless connectors") is proven by the device-direct sources bound to Watches: Open-Meteo, NASA RSS, solar/lunar and holidays.
- **D-32: The Weather Watch becomes "Weather & day".** It carries sunrise/sunset, moon phase and holidays in addition to weather, supplying the arc-meter, horizon-strip and status-list forms. No new default Watch is added.
- **D-33: Add `templateRank` to `@dayflow/core`.** It is a pure, deterministic tiebreak taken from the cold-start template's order, so the Day-0 hero and order are intentional rather than alphabetical. It must keep the core determinism rules and branch-coverage gates.
- **Research recommendations adopted as defaults** (the planner may follow them without asking):
  - Custom and sample Watches with no desk feed score from H/A/N/F only, with no D term. They are labelled "Sample" and land low or on the shelf. Keyword matching of Watches to desks is deferred.
  - Fired cross-domain recipes appear in Why only. No recipe boost is wired into scoring in Phase 5.
  - Affinity (`interaction_event` + `updateAffinity`) ships in Phase 5, with F = 0 as the fallback.
  - The Phase 4 review warnings WR-01 (order and hero damping) and WR-02 (`overrideApplied`) and the Keep-still budget fix land in core as Wave 0 prerequisites. The 8-layout golden file is regenerated once, deliberately.
  - The regression E2E (`orbit-a11y`) is ported to drive the workspace before control-layer work starts.
</revision>

<revision id="R2" date="2026-12-20">
## Revision R2: retarget Phase 5 onto the 5.1 React workspace

### Why this revision exists
Phase 5.1 (`.planning/phases/05.1-alpha-react-migration/`, commits 19e5ab9..57e8ef1) migrated the vanilla alpha into a React 19 + Vite 8 SPA under `apps/web/src/workspace/`, which is now the production default on `/`. The R1 audit table still describes the *behaviour gaps* correctly, but its file:line evidence points at the legacy alpha. Re-derive evidence against the workspace code.

### Decisions (R2)
- **D-25: The product surface is `apps/web/src/workspace/`.** All Phase 5 UI work lands there (and in `packages/ui` where D-13/D-18 call for shared components). `apps/web/public/alpha/**` is the frozen `DAYFLOW_LEGACY_ALPHA=1` rollback path awaiting 5.1 Wave 8B deletion: **do not modify it**. D-21 now reads "the 5.1 workspace is the product surface"; the shipped-behaviour regression baseline is the 5.1 workspace plus its Playwright suite (52 tests) and unit suites.
- **D-26 (resolves OD-2): Watches are the unit of salience.** The engine ranks Watches (the interest topics shown as orbs and in the "In orbit" list), the candidates `boardStore.tsx` already feeds to `BoardEnginePort`. Hero, tier, calm shelf, pin/mute/snooze/shelve, Why, J/K/S/X and the `?`/`W` overlay all operate on Watches in both the Orbit and the Overview. The Overview bento panels (weather, briefing, etc.) stay fixed chrome and are not ranked in Phase 5.
- **D-27: `BoardEnginePort` is the seam.** Phase 5 adds a `salience-engine` implementation of the existing `BoardEnginePort` (`apps/web/src/workspace/state/boardEnginePort.ts`; `RankedBoardSnapshot.source` already reserves `'salience-engine'`) backed by the D-22 engine worker running `@dayflow/core` `tick()` over `@dayflow/store` data via `apps/web/src/store-host/`. `alphaStubBoardEngine` stays as the fallback and test double. Components already consume `RankedBoardItem` (rank, tier, isHero, whySummary, decomposition, firedRecipes), so the expectation is little component rework. If the port's synchronous `rank()` signature cannot carry an async worker result, extend the port (for example a subscribe/snapshot API); do not bypass it.
- **D-28: The research question this creates.** Watches are user-chosen topics fed by RSS stories, while the engine scores widgets over signal baselines from the Phase 2 keyless connectors. Research must specify how a Watch becomes an engine widget: which signals and baselines (for example story volume or velocity per topic against its own history, plus any connector signals attached to the topic), how `coldStartBoard` covers a brand-new user's Watches on Day 0, and how this still proves the M0 exit (nine forms from live keyless connectors). If this mapping is genuinely ambiguous, the planner raises it as a checkpoint rather than guessing.
- **D-29: The guest telemetry privacy issue is closed** by 5.1-08 (guest privacy fix). It is not Phase 5 scope; the full opt-in consent work stays with Phase 6 / QUAL-04.
- **UI-SPEC:** [SU] chose to plan without a separate UI-SPEC (2026-12-20). `DESIGN.md` plus the 5.1 workspace components (`workspace.css`, `workspace/ui/`) are the design contract; plans specify the new surfaces (⌘K palette, calm shelf, Why popover/overlay, 30 s Undo toast, Keep-still, first-reflow narration) inline.
</revision>

<revision id="R1" date="2026-12-20">
## Revision R1: replan Phase 5 on the shipped alpha

### Why this revision exists
Between 2026-12-16 and 2026-12-20 the product surface was built outside GSD as the vanilla-JS **web alpha** in `apps/web/public/alpha/`, in commits d77c4a8..7f701b8. `server.mjs` serves it at `/`, which redirects to `/alpha/index.html`. None of the 05-0x plans were executed. They targeted a React `packages/ui` that does not exist, and they now compete with the alpha, so they are **superseded** and kept in `superseded/` for reference. [SU] ruled on 2026-12-20: **replan Phase 5 around the alpha.**

### Audit findings (2026-12-20, code read plus a live guest walkthrough of www.dayflow.my)
The alpha **never imports `packages/core` or `packages/store`**. Its data comes from hand-written catalogs (`catalog-data.js`, `scenarios.js`), live public APIs (Open-Meteo, RSS via `/alpha/news`) and localStorage.

| Success criterion | Alpha today | Evidence |
|---|---|---|
| SC1 BOARD-01/02 salience order, five tiers, DOM order equals salience | **Absent.** Fixed 3-column bento, topic order is a hard-coded `priority` sort, tablet CSS reorders the center column | `orbit.js:323-340`, `orbit.js:1217-1250`, `orbit.css:1086-1091` |
| SC2 BOARD-03 Why from decomposition | **Nominal.** Template sentence on sample stories only | `board.js:1543` |
| SC2 BOARD-04 `?` overlay / `W` latch | **Absent** | keys handled are Esc/T/P/G/1-4/arrows (`orbit.js:1874-1914`) |
| SC3 BOARD-05 pin/mute/snooze/shelve and 30 s undo | **Partial.** 24 h topic mute only. Tuning ledger of 20 entries with "Undo last change" inside Tune. Toast clears after 3.2 s with no Undo button | `board.js:618-713`, `board.js:799-803` |
| SC4 BOARD-06 calm shelf with count | **Nominal.** "Essential (N) · Restore" pill and "N muted" pill. No browsable shelf | `orbit.js:342-348`, `orbit.js:1599-1608` |
| SC4 BOARD-07 ⌘K palette and orphaned-action CI | **Absent.** Glance has a `/` slash menu, and Cmd/Ctrl are explicitly ignored | `glance.js:38-68`, `orbit.js:1883` |
| SC5 reduced motion | **Partial.** Globe, satellites, Glance and login check it. CSS `reduce` coverage is incomplete | `orbit.js:23`, `orbit.css:3336` |
| SC5 Keep-still / Sensory Governor 10-tick dwell / first-reflow narration | **Absent.** Only a "Still motion" checkbox that zeroes transitions | `board.js:1369` |
| SC5 J/K/S/X triage | **Absent** | |
| SC5 P Privacy Curtain | **Partial.** Real `••••` and ARIA masking, but only on market figures and satellites | `orbit.js:1891-1895`, `board.js:904` |
| SC5 / A11Y-02 200% text zoom | **Absent / untested** | |
| SC6 L0 presets / bandwidth / Drop Cap | **Present** | `board.js:116-147`, `board.js:1165-1175` |
| SC6 Time-Horizon Lens | **Partial.** Half-life slider re-ranks within a topic and is not a horizon window | `board.js:1350` |
| SC6 Source Faucets | **Absent** (ticker stream toggles only) | `board.js:149-153` |
| SC6 L1 drawer / L2 Studio / Chronotype | **Partial / absent.** Tune modal with Simple/Advanced and native sliders. No Studio, no schedules | `board.js:1151-1529` |
| SC6 Saved Digest, DF-TUNE-v1, tuning history | **Present** | `board.js:351-453`, `board.js:1086-1143` |
| SC6 code-split / ~0 KB main impact | **Absent.** All scripts are eager classic scripts | `index.html` |
| SC6 `--df-*` tokens | **Present** (about 714 `var(--df-` references in `orbit.css`) | |

E2E coverage: `apps/web/e2e/orbit-a11y.spec.ts` covers Tune Simple/Advanced, presets, sliders, `P` masking and the `T` shortcut. Nothing tests mute, undo, ledger round-trip, digest, Why, shelf count or zoom.

### Decisions (R1)
- **D-21: The alpha is the product surface; Phase 5 completes it and does not replace it.** This supersedes D-08's "the alpha stays untouched" and the code_context line "The alpha stays at `apps/web/public/alpha/**` untouched". Everything the alpha ships stays: bento Overview, the Spatial Orbit globe and interest orbs, Watches, Saved, Scenarios, Satellites, Briefing, Glance, onboarding/auth, the ticker and the Liquid Glass styling. Phase 5 adds the missing engine and control layer to it. Any regression in shipped alpha behaviour is a defect.
- **D-22: Wire in the real engine before any UI work, and keep that layer stack-agnostic.** A worker hosts `packages/core` `tick()` fed by `packages/store` signals through the existing DB worker (`apps/web/src/store-host/`), with `coldStartBoard` for Day-0 (ENG-10, the M0 exit). It exposes `TickResult` (layout, decompositions, hero) over a small typed message protocol that any UI layer consumes. This is the first wave in every stack option.
- **D-23: Keep the parts of SC6 that already work, and verify them; do not rebuild them.** Presets, depth, Drop Cap, digest export, DF-TUNE-v1 and tuning history are already present. Phase 5 rewires them to the core tuning model (`packages/core/src/tuning`, store v3 `tuning_profile`/`tuning_ledger`) in place of the alpha's localStorage copy, then adds the missing pieces: Source Faucets, a real Time-Horizon Lens, the L2 Studio with Chronotype, and code-splitting.
- **D-24: The gap list is the scope.** Each row marked Absent, Partial or Nominal above is a Phase 5 deliverable. Rows marked Present must keep passing.
- **Carried forward unchanged, adapted to the alpha:** D-01 (orbit primary, grid secondary, DOM order equals salience order in both), D-02 (named, dated motion-exemption record; the alpha already loops drift, so this record is now overdue), D-03 (hero docked front-center), D-05 (satellites are bookmarks only), D-12 (action cluster), D-14/D-15 (Why popover and `?`/`W` overlay in both views), D-16 (view-native calm shelf and header count chip), D-17 (30 s reasoned undo and one unified History card), D-18 (typed action registry as the single source for ⌘K and the orphaned-action gate), D-19 (J/K/S/X), D-20 (mindful paging; the alpha already has this).

### Open decisions (block planning)
- **OD-1: UI stack. RESOLVED 2026-12-20 by [SU]: option (b).** A separate session is running a phased migration of the alpha to React 19 + Vite. Phase 5 planning starts after it lands. Plans must target the migrated React components, revive `packages/ui` per D-13/D-18, and treat the alpha's shipped behaviour as the regression baseline. *(Original options, kept for the record:)* Option (a): keep the alpha as vanilla JS and record a new ADR that amends the React 19 + Vite product-UI stack for the alpha surface; the engine bridge ships as a bundled ES module. Option (b): migrate the alpha to React 19 + Vite first, preserving every shipped behaviour, then build the control layer as React components. Under (b), D-13/D-18 `packages/ui` revives and the migration becomes its own wave or an inserted decimal phase (5.1). **The planner must not pick this.**
- **OD-2: Unit of salience in the alpha. RESOLVED 2026-12-20 by [SU]: Watches only (see D-26).** What does the engine rank: interest topics (the orbs and the "In orbit" list), the bento cards, or both? This decides what "hero", "tier" and "shelf" mean on screen. It needs a [SU] ruling, which can come during planning.

### Related issue found during the audit (outside Phase 5 scope; tracked in STATE.md)
In guest mode, `alpha/telemetry.js` sends usage events to `/v1/telemetry/events` every 15 s with no opt-in. It stops only if the admin `clientTelemetryEnabled` switch is off. Guest onboarding meanwhile says "zero data leaves your browser". This contradicts that copy and QUAL-04 / DF-134. A fix is pending [SU] direction.
</revision>

<domain>
## Phase Boundary

The deviation-ranked board becomes the user-facing product surface. Phase 5 delivers, in `packages/ui` + `apps/web`:

1. **The Orbit — the primary surface** at `/`: the 3D sphere/orbital view from the alpha prototype, productionized — widget nodes ranked by the real engine (hero docked center-front), satellite link rings, card spreads on focus.
2. **The grid board — the secondary view**, one persistent toggle away: responsive grid across five size tiers × five breakpoints packed per salience order (BOARD-01), and the keyboard/screen-reader-first surface.
3. **Explainability**: per-widget "Why is this here?" from the real `tick()` decomposition (BOARD-03) and the board-wide `?`/`W` overlay (BOARD-04) — in both views.
4. **Control surface**: pin/mute/snooze/shelve with reasoned 30 s undo toasts and ledger history (BOARD-05), calm shelf (BOARD-06), `⌘K` palette on a typed action registry with the orphaned-action CI gate (BOARD-07).
5. **Calm guarantees**: `prefers-reduced-motion` + "Keep my layout still" dwell extension (BOARD-08), first-reflow narration (BOARD-09), 100% keyboard operability at 200% zoom (A11Y-02).
6. **Tuning UI**: L0 quick controls + lazy-loaded L1 Tuning Drawer / L2 Tuning Studio per Phase 4 D-11's two-mode Tune Board (TUNE-03), Privacy Curtain `P` structural redaction (TUNE-04).
7. **Live data**: the board renders real signals from the five Phase 2 keyless connectors through the engine worker, with `coldStartBoard` guaranteeing Day-0 — this phase proves the PRD M0 exit gate.

Requirements: BOARD-01..09, A11Y-02, TUNE-03, TUNE-04.

Not in this phase: alert delivery/recap content (Phase 6), onboarding wizard (Phase 8), widget catalog (Phase 8), AI narration (M3), Chronoscope/Lens/Glance ambient family (M2).

**Execution blocker (not a planning blocker):** Phase 3 is deferred-incomplete — the 03-09 round-3 gap (inert hero fontSize fix; see `03-VERIFICATION.md` Execution Addendum) must close before Phase 5 executes, since Phase 5 places the hero figure.

</domain>

<decisions>
## Implementation Decisions

### Primary surface & views ([SU] ruling 2026-12-16 — supersedes the roadmap's grid-only assumption)
- **D-01: The Orbit is the primary/central surface; the grid is the secondary view.** Significant effort has gone into the 3D sphere interface and it becomes the product's identity. The grid remains requirement-bearing for BOARD-01 and is the keyboard/screen-reader-first surface. **BOARD-02 (DOM + a11y-tree order = salience order) applies to BOTH views** — the orbit's DOM order is salience order regardless of 3D position.
- **D-02: Orbit motion = slow ambient rotation with freeze switches.** Continuous gentle orbital drift is the signature aesthetic; it freezes under `prefers-reduced-motion`, Sensory Governor *Still*, and focus/privacy states. **This breaks DESIGN.md's "no motion ever loops" rule and requires a named, dated exemption/amendment as its own decision record** (same discipline as palette exemptions). Planning MUST include this artifact; without it the motion gate posture is violated.
- **D-03: Salience manifests in the orbit as hero-docked-center-front + rank-scaled nodes.** The salience-top widget docks front-and-center rendering its actual hero figure (Phase 3's tenth renderable); remaining nodes map tier → node size and rank → orbital proximity. The one-hero invariant is visibly true in both views.
- **D-04: Focusing/tapping a node opens the card spread** (see D-13). Nodes themselves stay light (name, status, small stat).
- **D-05: Satellites ship with the production orbit.** Customizable external-link pills (X, PayPal, Chase, Coinbase, …) in themed rings carry over as part of the orbit's identity — pure new-tab bookmarks, no data fetched, no engagement metrics. They must meet keyboard reachability, reduced-motion freezing, and Lumen token compliance.
- **D-06: A minimal brief shell ships in Phase 5** — navigation slot + empty shell only; Phase 6 fills the Daily/Weekly Recap content (TUNE-05). The alpha briefing modal is the design reference.
- **D-07: Live store + cold-start data.** The board renders real signals from the five keyless connectors through the engine; ENG-10's `coldStartBoard` guarantees a populated Day-0 template. No fixture-first detour — the M0 exit ("a board rendering nine forms from live keyless connectors") is proven by this phase.

### Chrome & navigation
- **D-08: Orbit at root.** `/` renders the orbit. Sentinel, inspector, and gallery remain reachable via the existing `?view=` mechanism behind a small dev/settings affordance — they are build infrastructure, not product surfaces.
- **D-09: One minimal header strip:** wordmark, orbit/grid view toggle, Tune entry, `⌘K` hint, theme switcher + Privacy Curtain toggles. Everything else lives in the palette, the Tune Board, and the card spreads.
- **D-10: L0 quick controls live in a compact popover** off the header Tune entry (presets *Orient/Focus/Essential-Only*, bandwidth 30s/2m/10m, Time-Horizon Lens, Source Faucets, Drop Cap); the full Simple/Advanced Tune Board (Phase 4 D-11, locked) opens from there. L0 → L1 progressive disclosure in one click.
- **D-11: Grid view renders in a centered max-width canvas** (~1280–1440 px), consistent with the Tune Board's 1360 px panel. Not full-bleed.

### Cards, spread & Why
- **D-12: Hover/focus-reveal action cluster on cards** — pin · snooze · why · `⋯` overflow (mute, shelve). Calm at rest, one gesture to act, fully keyboard-reachable via focus-visible. Same cluster appears in the spread.
- **D-13: One shared widget-spread component serves both views.** Orbit node focus and grid card activation open the identical spread: full form, the larger lossless table (the Phase 3 D-07 deferred item lands here), Why section, action cluster, history. One implementation, consistent muscle memory.
- **D-14: Per-widget Why = anchored popover + spread section.** A "Why?" affordance in the action cluster opens a compact anchored popover — top contributing terms in plain language, active tuning offsets, muted topics, triggered cross-domain recipes — sourced from the real decomposition carried in `TickResult.decompositions` (never the LLM). The spread carries the same content as a full section.
- **D-15: Board-wide Why overlay renders badges per widget in BOTH views.** Holding `?` overlays rank · score · dominant-term chips on grid card corners and orbit nodes alike, board dimmed behind; `W` latches while navigating.

### Controls, shelf, undo, palette
- **D-16: Calm shelf is view-native:** grid → labeled collapsible bottom strip ("Calm shelf · N"); orbit → dimmed outermost quiet ring. A shared header count chip appears in both views — nothing is ever silently removed.
- **D-17: Reasoned undo + one unified History card.** Every undoable action shows a 30 s toast carrying a plain-language reason (the alpha's `undoLastTuning()` pattern, e.g. "Unmuted: Markets — muted 24 h ago"). History lives in ONE place: the Advanced Tune Board's history card (extending Phase 4 D-11's "Tuning history") as a unified reasoned timeline of tuning ledger + layout/action ledger, each entry revertible.
- **D-18: `⌘K` palette is built in-house on the typed action registry.** The alpha's `data-action="verb:noun"` dispatcher becomes a typed action registry in `packages/ui`; the palette renders it with fuzzy matching. Zero new runtime dependency (no cmdk), and the registry is the single source of truth for the CI orphaned-action gate — the gate falls out of the architecture.
- **D-19: Rapid-triage keys:** `J`/`K` step focus down/up the salience order (works in both views because DOM order = salience order), `S` snoozes the focused widget, `X` shelves it — both undoable via reasoned toast. `P` Privacy Curtain, `?`/`W` Why overlay per requirements.
- **D-20: Mindful paging** in long lists (shelf expansion, spread feeds): load a small batch at a time, deliberate continuation — the anti-infinite-scroll posture made concrete.

### Claude's Discretion
- Engine worker host wiring (main thread ↔ engine worker ↔ DB worker, per PRD Appendix C.2), focus-lock flag collection (pointer/focus/scroll/foreground listeners), and tick cadence scheduling.
- Orbit rendering technology (canvas 2D projection as in the alpha vs SVG/DOM nodes), node layout math, ring assignment, and how `TIER_SPECS` maps to node sizes.
- Spread open/close mechanics and animation (within DESIGN.md motion tiers); popover positioning; toast stacking behavior.
- `React.lazy()` split points for the L1 Drawer / L2 Studio — the ~0 KB main-bundle impact on `web-main-bundle-gzip` is a hard gate (TUNE-03).
- Grid CSS mechanics deriving the template from `BREAKPOINTS`/`TIER_SPECS`.
- Privacy Curtain implementation details (structural `••••` redaction + ARIA masking across SVG forms and table twins, never CSS blur alone) per the antigravity plan (TUNE-04).
- First-reflow narration copy/placement per PRD §12.3 (BOARD-09).
- How the dev affordance exposing sentinel/inspector/gallery looks.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Product & interaction spec
- `docs/DayFlow-PRD.md` §6.2 (calm shelf definition), §7.3 (explainability — Why from decomposition), §7.4–7.5 (damping the UI must respect; five tiers + solver constraints the grid renders), §9.3 (Why overlay), §9.7 (command surface), §9.10 (view modes), §9.12 (empty/loading/error states), §12.2–12.3 (L0–L3 disclosure ladder; first-reflow narration), Appendix A (DF-008, DF-009, DF-042, DF-046, DF-047, DF-048, DF-120..124), Appendix C.2 (worker protocol)
- `DESIGN.md` (repo root) — governs every visual surface (ADR-0013); **the no-looping-motion rule that D-02 exempts lives here — the exemption record must amend/annotate it**
- `docs/ACCESSIBILITY.md` — salience-ordered traversal, table-twin rule, keyboard requirements
- `docs/ENGINE.md` — focus-lock inputs the UI supplies, damping contract, tick interface
- `docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md` — normative for TUNE-03 UI surfaces (L0 Quick Modes, L1 Drawer, L2 Studio, J/K/S/X triage) and TUNE-04 Privacy Curtain
- `docs/DayFlow-Visual-Spec.html` — wireframe/diagram plates

### Gates & budgets
- `docs/PERFORMANCE.md` — 180 KB gzip `web-main-bundle` ceiling; L1/L2 must be ~0 KB on it via code-split
- `docs/TESTING.md` — CI job table; visual/a11y subjects grow to the board surfaces
- `docs/adr/README.md` — ADR-0001 (core purity), ADR-0006 (custom renderer), ADR-0013 (DESIGN.md governs all surfaces)

### Prior phase decisions (locked)
- `.planning/phases/04-salience-engine/04-CONTEXT.md` — **D-11 two-mode Tune Board (Simple/Advanced, wide category cards, never mutates on switch) is locked**; D-01..D-10 engine contracts
- `.planning/phases/03-the-nine-forms/03-CONTEXT.md` — D-07 flip twin (spread's larger table is additive), D-09 theme switcher, D-13 hero renderable

### The prototype (normative interaction reference for this phase)
- `apps/web/public/alpha/orbit.js` — sphere projection, drag/coast, node focus, explore spread
- `apps/web/public/alpha/satellites.js` + `satellites.css` — satellite ring math, pill rendering, custom-link validation
- `apps/web/public/alpha/board.js` — action dispatcher (`runAction`), reasoned undo ledger (`undoLastTuning`), Privacy Curtain masking, topic mutes with expiry
- `apps/web/public/alpha/onboarding.js` — preset/bandwidth/half-life control sketches (reference for L0/L1 surfaces; wizard itself is Phase 8)
- `apps/web/public/alpha/briefing.js` — brief-shell design reference (content is Phase 6)

### Package charters
- `packages/ui/README.md` — `ui` may import `core`, `forms`, `tokens`; never an app

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/core` engine: `tick(state, inputs, t0) → {state, layout, decompositions}`, `EMPTY_ENGINE_STATE`, `coldStartBoard`/`coldStartWeights`, `selectRollingWindow` — the board consumes this verbatim; `decompositions` carries the Why data
- `packages/core` layout: `solveLayout`, `BREAKPOINTS`, `TIER_SPECS`, `Layout`/`PlacedWidget`/`BreakpointLayout` types — the grid renders these; the orbit maps them to node size/proximity
- `packages/core` salience/tuning/rules: `scoreBoard`, `applyOverrides`, `SALIENCE_TERM_ORDER` (term naming for Why copy), `resolveSalienceWeights`, `BUILT_IN_PRESETS`, ledger + `DF-TUNE-v1` codec, `evaluateRecipes`/`FiredRecipe` (recipes named in Why)
- `packages/forms`: nine builders + hero renderable, `TWIN_PROJECTORS` lossless twins, `ladder()` degradation, in-place flip twin — cards and spreads compose these
- `apps/web/src/store-host/db-client.ts` — worker RPC pattern (pending-request map, onerror rejection) to mirror for the engine worker host
- `apps/web/src/ui/Shell.tsx`, `theme/ThemeProvider` + `sentinel/ThemeSwitcher` — chrome and theming to build the header strip on
- `apps/web/src/inspector/`, `gallery/` — route patterns; `format.ts` utilities

### Known Gap (must land in this phase)
- **`describeTuningProfile(profile)` does NOT exist in `packages/core/src/tuning/`** despite Phase 4 D-11 specifying it as a core export. Phase 5 must add it as pure-core work (it feeds the Simple tune cards and Why/tuning copy). Zero-dep, deterministic, zero-LLM.

### Established Patterns
- `?view=` query-param routing in `App.tsx` — no router dependency exists; D-08 extends this mechanism rather than introducing one
- Named, SHA-pinned CI jobs whose subjects grow per phase (visual/a11y gates expand from gallery to board surfaces); orphaned-action gate joins as a new named job
- Single-writer rule for parallel plan waves (one plan owns `package.json`/lockfile/CI/barrel writes)
- `tsc -b` + `npx vite build` both required (vite is stricter); Biome + GritQL plugins for lint backstops
- 95% branch-coverage gate (QUAL-03) covers core dirs — new core code (`describeTuningProfile`) falls under it

### Integration Points
- Engine worker: UI collects focus-lock flags (pointer/focus/scroll/foreground) → `TickInputs`; store data → scored board via `scoreBoard` + `applyOverrides` → `tick()` in a dedicated worker → `Layout` to React
- Overrides & tuning persist via `packages/store` migration-v3 tables (`tuning_profile`, `tuning_ledger`, `muted_topic`, …) through the existing DB worker
- Theme via `ThemeProvider`; all new surfaces in Lumen `--df-*` tokens under the palette gate
- The alpha stays at `apps/web/public/alpha/**` untouched (static assets, outside the React bundle)

</code_context>

<specifics>
## Specific Ideas

- **The orbit is the product's identity** — the user has invested significant effort in the 3D sphere interface and ruled it the primary surface. Treat the alpha's orbit interaction feel (drag-to-spin, momentum coasting, node focus) as the reference to preserve, re-skinned to full DESIGN.md/Lumen compliance (the 03-05 restyle already moved it to the flat palette).
- Reasoned undo copy pattern from the alpha: toast text names the action AND the reason/provenance — "Undid: Muted 'Markets' — muted 24 h ago".
- The action registry's `verb:noun` naming (`pin:widgetId`, `snooze:widgetId`) carries from the alpha dispatcher.
- The orbit motion exemption must be a **named, dated decision record** with freeze-switch semantics spelled out — same discipline as palette exemptions and ADR-0011.
- Why copy uses the plain-language term names seeded by `SALIENCE_TERM_ORDER` and must name active tuning offsets, muted topics, and fired recipes — the full BOARD-03 sentence, 9th-grade readable.
- Satellites are bookmarks, not data: no fetching, no favicons-from-network without consent posture review, no engagement metrics — ever.

</specifics>

<deferred>
## Deferred Ideas

- **Mixed appearance mode** (dark chrome + light reading surfaces, from the alpha) — theme-system scope; backlog, possibly alongside FORM-07 follow-up work
- **Briefing/recap content** (honest Daily/Weekly Recap) — Phase 6 (TUNE-05); Phase 5 ships only the shell slot
- **Onboarding wizard** (the alpha's 5-step flow with sign-in, bundles, alert contract) — Phase 8 (ONB-01..03); the alpha implementation is the design reference
- **Chronoscope, Lens, Glance/ambient surface family** — M2 per roadmap (the orbit becoming primary does not pull these forward)
- No pending todos existed for this phase (todo match-phase returned zero).

</deferred>

---

*Phase: 05-board-ui-control-surface*
*Context gathered: 2026-12-16*
