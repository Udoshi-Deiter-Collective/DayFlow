# Roadmap: DayFlow

## Overview

This milestone (GSD v1 = PRD **M0 + M1**, web alpha) builds the substrate, then the engine, then the surface, then the proof. It starts with build gates that enforce the project's own invariants before any feature code exists — `core` with zero runtime deps, the palette validator, the full CI suite. On that it lays the signal substrate (append-only, rebuildable, idempotent) and the first four keyless connectors, so every later phase is testable against real provider data rather than fixtures. Two independent branches then grow from that base: the nine-form visual grammar (depends only on tokens) and the deterministic salience engine (depends only on signals). They converge in the board UI — the first phase where a user can see, understand, and overrule a deviation-ranked board. Instrumentation lands next, deliberately not last: the hero-verdict loop, the replay corpus, and the alert pipeline all answer the same question — "did we earn this moment of the user's attention?" The final two phases widen the data surface (self-custody, crypto, manual platform exports) and then put twenty widgets behind a 120-second onboarding, which is the point at which 150 alpha users can be on an instrumented board and the thesis can be validated or killed.

**Milestone exit = PRD M0 exit + M1 exit:** a board rendering nine forms from live keyless connectors with the palette validator and perf harness green in CI (M0), then 150 alpha users, time-to-orient benchmark running, hero precision instrumented and reporting, onboarding completion ≥ 70% (M1). Kill criterion: hero precision < 0.55 after remediation (PRD §2.4).

**Calendar note (not effort-gated):** the replay-corpus consent collection and Gmail CASA assessment start on the *calendar* at the beginning of this milestone regardless of which phase owns their deliverable. Phase 2 is the earliest point consented signal histories can be captured; Phase 6 owns the runner and the compensated-collection program. Do not let the phase number delay the consent clock.

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 1: Foundation & Build Gates** - The monorepo enforces its own invariants before any feature code exists (completed 2026-12-15)
- [x] **Phase 2: Signals, Store & Keyless Data** - Real provider data lands as immutable signals that everything derived rebuilds from (completed 2026-12-16)
- [x] **Phase 3: The Nine Forms** - Every number on screen renders through the nine-form grammar, legibly and honestly (completed 2026-12-16)
- [x] **Phase 4: Salience Engine** - A deterministic engine ranks the board by deviation from the user's own baselines (completed 2026-12-16)
- [x] **Phase 5: Board UI & Control Surface** - The user can see, understand, and overrule the board (completed 2026-12-21)
- [x] **Phase 5.1: Alpha → React 19 + Vite Migration (INSERTED)** - Strangler migration of `apps/web/public/alpha/` into React 19 + Vite (`apps/web/src/workspace/`) with engine-stubbable contracts so Phase 5 salience wiring plugs in without rework (completed 2026-12-20)
- [x] **Phase 5.2: Business & School Application Access Suite (INSERTED)** - Lazy `/hub` 4-pillar suite with OAuth vault, salience promotion, and Glance commands (completed 2026-12-20)
- [ ] **Phase 6: Interruption & Measurement** - The product earns every interruption and measures whether the board was right
- [ ] **Phase 7: Money & Import Connectors** - The user watches their own money and brings their own platform exports, device-direct
- [ ] **Phase 8: Widget Catalog & First Run** - Twenty widgets across life areas, reachable in 120 seconds, none of which advise or flatter

## Phase Details

### Phase 1: Foundation & Build Gates
**Goal**: The repository refuses violations of its own architecture before a single widget exists — boundaries, palette, and the full check suite are gates, not guidelines
**Depends on**: Nothing (first phase)
**Requirements**: FOUND-01, FOUND-02, FOUND-03
**Success Criteria** (what must be TRUE):
  1. A PR that adds a runtime dependency to `core`, or references DOM/network/filesystem from it, fails CI with a named boundary violation
  2. A PR introducing a raw color value, a non-token reference, or a contrast-failing pair fails the build via the palette validator — on all four theme surfaces independently
  3. Every PR runs lint, typecheck, production bundle build, unit, visual-regression, a11y, and performance suites, and a performance-budget breach on reference hardware fails the build rather than warning
**Plans**: 6 plans in 4 waves

Plans:
- [x] 01-01-PLAN.md — Workspace root, pinned toolchain, package skeleton, `core` purity tsconfig, Biome + GritQL plugin (wave 1)
- [x] 01-02-PLAN.md — Nine named `dependency-cruiser` boundary rules plus a deliberately broken fixture tree proving each one fires (wave 2)
- [x] 01-03-PLAN.md — Lumen tokens: four theme surfaces, typed source of truth, CSS custom-property codegen with a drift check (wave 2)
- [x] 01-04-PLAN.md — Palette validator build gate: eleven rules, four surfaces validated independently, exemptions plus ratchet (wave 3, has checkpoint)
- [x] 01-05-PLAN.md — Sentinel web app plus visual-regression, a11y and hard bundle-ceiling harness (wave 3)
- [x] 01-06-PLAN.md — CI workflow: ten named required jobs plus supply-chain and secret hardening (wave 4)

**Parallelizable**: Wave 2 runs 01-02 and 01-03 concurrently (boundary harness alongside Lumen tokens, as this roadmap anticipated); wave 3 runs 01-04 and 01-05 concurrently. Plan 01-01 deliberately installs the entire Phase-1 dependency set and declares the complete `package.json` script surface up front, so no later plan touches `pnpm-lock.yaml`, `package.json`, `vitest.config.ts` or `.gitignore`. That single-writer rule is what makes the parallel waves conflict-free.

**Planning note:** 01-04 carries a blocking `checkpoint:decision`. The planner measured the shipped Lumen palette and found that `DESIGN.md`'s normative adjacent-pair CVD rule (ΔE ≥ 8, OKLab ×100) is violated by that document's own normative slot table at slots 4–5 under tritanopia — 7.5 light, 6.1 dark. Protanopia and deuteranopia pass on every pair in all four themes (minimum 8.9). The user must rule on accepting a named, dated exemption versus revising the slot values.

### Phase 2: Signals, Store & Keyless Data
**Goal**: Signals become the sole source of truth — append-only, idempotent, time-honest, durable — and four keyless providers are already filling it with real data
**Depends on**: Phase 1
**Requirements**: SIG-01, SIG-02, SIG-03, SIG-04, SIG-05, CONN-01, CONN-02
**Success Criteria** (what must be TRUE):
  1. Open-Meteo, ICS calendar, RSS/Atom, and solar/lunar connectors fetch device-direct with conditional requests and backoff, and their output is visible as signals in the store
  2. Deleting and rebuilding `metric_sample` and `baseline` from `signal` alone produces byte-identical tables
  3. Re-fetching the same provider window twice adds zero new signal rows (idempotent on `upstream_id` or content hash)
  4. A transaction ingested 48 hours late lands on its true observed date, is picked up by baselines there, and does not register as a new anomaly
  5. Each connector passes the certification checklist including the full failure matrix (401/403/429/5xx/malformed/empty/clock-skew), and a forced migration failure rolls back cleanly from the pre-migration backup
**Plans**: 5 plans in 4 waves

Plans:
- [x] 02-01-PLAN.md — Foundation single-writer: zero-dep core (envelope, guards, hash, ULID, cycle segments, ephemeris, metrics, baseline math D-01/D-02), store+connectors package scaffolds, deps+tsconfig refs, CI integration job, ADR-0012 (wave 1)
- [x] 02-02-PLAN.md — Signal store: schema v1 (PRD §14.1), migrations with backup+rollback, idempotent ingest, byte-identical rebuild, retention+rollup+GC, JSON export (wave 2)
- [x] 02-03-PLAN.md — Four keyless connectors (Open-Meteo, RSS/Atom, ICS, solar/lunar) + nager.date holiday default, six-fixture matrix + certification (wave 2)
- [x] 02-04-PLAN.md — Host transport: opfs-sahpool DB worker, conditional-request fetch + backoff breaker + https URL guard, cadence scheduler, source registry, curated day-0 defaults (wave 3)
- [x] 02-05-PLAN.md — Signals inspector + source management UI, hash-match verdict, GC trigger, JSON export, Playwright opfs/axe spec, human UAT checkpoint (wave 4)

**Parallelizable**: Wave 2 runs 02-02 (store) and 02-03 (connectors) concurrently — zero shared-file overlap because 02-01 owns every shared-file write (deps, root tsconfig references, pnpm-workspace, ci.yml integration job). Waves 3 and 4 are single-plan (the host wires store+connectors; the inspector wires the host).

### Phase 3: The Nine Forms
**Goal**: Every quantitative claim the product makes renders through a closed visual grammar that cannot be bypassed, cannot show a pie chart, cannot hide staleness, and always has a table twin
**Depends on**: Phase 1 (tokens + palette validator; independent of Phase 2)
**Requirements**: FORM-01, FORM-02, FORM-03, FORM-04, FORM-05, FORM-06, FORM-07, A11Y-01
**Success Criteria** (what must be TRUE):
  1. All nine forms render per their mark specs at every size tier in all six themes, and the visual-regression matrix (tiers × themes × CVD simulations × reduced-motion) is green
  2. A pie, donut, or dual-axis form cannot be expressed — it is absent from the form union and fails typecheck; a quantitative widget that declares no comparator fails the linter
  3. Shrinking any form below its legibility floor steps it down its declared degradation ladder, terminating at the 2×1 stat tile, instead of rendering illegibly
  4. Data older than 2× its expected cadence renders with an age chip and reduced opacity, and forecast marks are visually distinct from measurements at a glance
  5. Every form exposes a keyboard-reachable table-view twin, the user can switch between two light and two dark themes, and axe reports zero serious/critical issues across the form gallery
**Plans**: 13 plans in 7 waves (5 original + 8 gap-closure; round-4 03-12/03-13 land the render-truth producers then re-bless all 343 baselines per the [SU] Option-A ruling, superseding the halted 03-11; round-3 03-10 landed the hero cascade fix; 03-09 superseded)

Plans:
- [x] 03-01-PLAN.md — Scaffold @dayflow/forms: form-tree schema, closed FormId union (pie/donut/dual-axis absent), comparator-required types, degradation ladder, staleness display-state, compact formatter, comparator GritQL backstop (wave 1)
- [x] 03-02-PLAN.md — The ten renderables: nine form builders + hero, mark-spec invariants (arc track not gray, forecast distinct, stale 60% opacity), lossless table twins (wave 2)
- [x] 03-03-PLAN.md — /gallery route: thin React->SVG renderer, full-enumeration specimen sheet, keyboard flip-to-twin toggle, app-level four-theme switcher, additive live-preview section (wave 2)
- [x] 03-04-PLAN.md — Structured visual-regression matrix + CVD capture filter + matrix-policy doc + axe gallery gate + keyboard flip reachability, container-generated baselines (wave 3)
- [x] 03-05-PLAN.md — Alpha orbit demo restyle to DESIGN.md (four-color flat palette, Barlow/Source Sans), raw-color-gate reconciliation; scoped to apps/web/public/alpha/**, no REQ-IDs (wave 1, has checkpoint)
- [x] 03-06-PLAN.md — GAP: text-anchor cluster (CR-01) + compact float corruption (WR-01) + arc-meter track/fill collision (WR-04) in packages/forms (wave 1, FORM-01)
- [x] 03-07-PLAN.md — GAP: wire gallery/LivePreview to the lossless tableTwin via TWIN_PROJECTORS + delete lossy twin-fallback.ts (WR-03) + thread real forecast confidence (WR-02) (wave 1, FORM-06)
- [x] 03-08-PLAN.md — GAP: regenerate the 229 visual baselines in the pinned container after 06+07, re-verify all SC-1 gates + human-verify corrected renders (wave 2, FORM-01/FORM-06, has checkpoint)
- [~] 03-09-PLAN.md — GAP (round 2, HALTED/SUPERSEDED): attempted to regenerate hero+arc-meter baselines, but halted on its own STOP condition — the committed hero fontSize fix `0f60210` proved inert (React emits fontSize as an SVG presentation attribute that loses the CSS cascade). No commits, no SUMMARY. Superseded by 03-10/03-11.
- [x] 03-10-PLAN.md — GAP (round 3): make the hero figure WIN the cascade (scoped `:not([font-size])` CSS + `data-form-svg` hook) so it paints at 48/64px, add a rendered-size regression test that measures painted font-size (catches the 0f60210 inert-fix class), add the status-list flip-to-twin DOM assertion (D-08 Action column), commit in isolation + discard the untrustworthy host-generated PNGs (wave 1, FORM-01/A11Y-01)
- [~] 03-11-PLAN.md — GAP (round 3, HALTED/SUPERSEDED): tried to re-capture baselines on 03-10's HEAD but fired three STOP conditions — HEAD did not typecheck in isolation (roundedEnd consumer committed without its node.ts producer), the regen changed ALL 343 baselines (not the expected ~60), and committed baselines were Emberline-era uniform ~255x286 vs HEAD's content-sized cards. No commits, no SUMMARY. Superseded by the round-4 pair 03-12/03-13 under the [SU] Option-A ruling.
- [x] 03-12-PLAN.md — GAP (round 4): triage the ~24 co-mingled working-tree files and commit the render-truth PRODUCER subset (17 files: node.ts roundedEnd, display.ts displayFooterHeight, the content-sized/rounded forms builders, the container-max token, the gallery FormCard state-badge render) HEAD needs to typecheck + render; revert Gallery.tsx/App.tsx (they import the excluded ../ui/Shell); PROVE isolation on a pristine worktree (pnpm typecheck + vitest); leave the non-render Phase-5/relay body for its own disposition (wave 1, FORM-01/FORM-06/A11Y-01)
- [x] 03-13-PLAN.md — GAP (round 4): re-bless ALL 343 gallery baselines in the pinned container on 03-12's coherent HEAD (global dimension re-bless — every PNG changes, sentinels unchanged, count stays 343), re-run the full in-container gate suite at HEAD (test:forms + test:a11y incl. rendered-size + status-list twin), reconcile matrix-policy (content-sized note) + verify ROADMAP SC-1 'all six themes', human-verify + A11Y-01 screen-reader pass (wave 2, depends on 03-12, FORM-01/FORM-06/A11Y-01, has checkpoint)

**Parallelizable**: Wave 1 runs 03-01 (forms foundation + shared-config single-writer: root tsconfig refs, biome.json plugin) and 03-05 (alpha restyle — disjoint files: apps/web/public/alpha/**, scripts/scan-raw-colors.mjs) concurrently. Wave 2 runs 03-02 (form builders + twins) and 03-03 (gallery + renderer + theme switcher) concurrently — both consume the Plan-01 contracts, no shared-file overlap (02 owns packages/forms/src/forms+twin; 03 owns apps/web/src/gallery+theme and App.tsx). Wave 3 is single-plan 03-04 (the matrix + axe gates need both the builders and the gallery present). The round-3 gap pair is sequential: 03-10 (wave 1) commits the source fix + the rendered-size test on a clean, isolated scope; 03-11 (wave 2) depends on 03-10 because it re-captures baselines against the source state 03-10 committed and because it runs the render-size test 03-10 authored.

**Scope update (ADR-0013).** Root `DESIGN.md` governs the product and the standalone demo. Shared tokens are generated at build time. The palette gate now includes alpha.
**UI hint**: yes

### Phase 4: Salience Engine
**Goal**: A pure, deterministic engine turns signal history and user tuning profiles into a stable, explainable, one-hero board ordered by deviation from the user's own baselines — and proves it by replay
**Depends on**: Phase 2
**Requirements**: ENG-01, ENG-02, ENG-03, ENG-04, ENG-05, ENG-06, ENG-07, ENG-08, ENG-09, ENG-10, QUAL-03, TUNE-01, TUNE-02
**Success Criteria** (what must be TRUE):
  1. Scoring any fixture board yields a seven-term decomposition that sums exactly to the score, with baselines computed as rolling median + MAD per cycle segment and comparators from fewer than 7 in-segment observations labeled provisional
  2. Replaying an identical signal history and profile twice produces a byte-identical layout, and the engine source contains no ambient `Date.now()` or `Math.random()` — clock and entropy are injected, enforced by lint
  3. Under a synthetic churn storm the damping holds: hysteresis δ=0.06, 2-tick dwell, ≤ 3 moves/board/hour, ≤ 1 hero change/15 min with T0 exempt — and no reflow commits while the pointer is within the board, focus is within, scroll is under 400 ms old, or the tab has been foregrounded under 1.5 s
  4. Every board state in the corpus has exactly one hero; pins, mutes, and snoozes override the engine unconditionally; and affinity never suppresses a > 2.5σ anomaly or a T1+ alert
  5. A full tick (score + damp + solve + commit) completes in a worker under 16 ms p95 for 60 widgets on reference hardware, day-0 cold start renders a populated template board from keyless data, and branch coverage on `salience`/`layout`/`baseline`/`rules`/`tuning` is ≥ 95% with the cross-platform golden-layout test green
  6. `packages/core/src/tuning/` compiles plain-language L1 sliders and presets into `±0.08`-clamped salience weight offsets, persists `TuningProfile`/`TuningLedger`/`muted_topic`/`action_recipe` via store migration v3, runs the Loop 1 deterministic local calibrator (respecting `lockedKnobs`, post-Day-14 replay non-regression, and `> 2.5σ`/`T1+` immunity), evaluates declarative cross-domain IF/THEN recipes, and round-trips PII-stripped `DF-TUNE-v1` profile codes
**Plans**: 8 plans in 5 waves (6 original + 2 gap-closure; 04-07/04-08 close the 3 round-1 composition-seam blockers CR-01/CR-02/WR-01 found at verification — ENG-03/04/07 were blocked)

Plans:
- [x] 04-01-PLAN.md — Contracts foundation: salience/layout/engine type contracts, seeded 60-widget + churn-storm fixtures, QUAL-03 branch-coverage gate wiring (wave 1, single-writer for vitest config + core barrel + fixtures)
- [x] 04-02-PLAN.md — Seven-term scorer (fixed-order f64 sum, 1e-9 decomposition) + pin/mute/snooze overrides + anti-filter-bubble floor (wave 2, ENG-01/07/08)
- [x] 04-03-PLAN.md — Tuning contracts, resolver (±0.08 clamp), L1 sliders, immutable ledger, DF-TUNE-v1 PII-strip codec + store migration v3 (wave 2, TUNE-01)
- [x] 04-04-PLAN.md — Damping reducer (hysteresis δ=0.06, 2/10-tick dwell, ≤3 moves/hr + ≤1 hero/15min, focus lock) + constraint solver C1–C6 one-hero (wave 3, ENG-03/04/05)
- [x] 04-05-PLAN.md — Loop 1 replay-gated calibrator + 21-day Affinity EWMA + chronotype detector + declarative cross-domain recipes (wave 3, TUNE-02)
- [x] 04-06-PLAN.md — Pure tick orchestrator + byte-identical replay/golden + day-0 cold start + ENG-09 bench artifact & op-count proxy gate + full five-dir QUAL-03 gate (wave 4, ENG-02/06/09/10, QUAL-03)
- [x] 04-07-PLAN.md — GAP: CR-01 (solveLayout.assignTiers honors committed w.tier) + CR-02 (EngineState.lastLayout freezes the prior layout under focus lock) + dead-band & changed-board regression tests (wave 1, ENG-03/04)
- [x] 04-08-PLAN.md — GAP: WR-01 (wire applyOverrides into scoreBoard(now), thread now through cold-start/calibrator/bench, fix the dead snooze fixture + false tick comment) + regenerate the golden once + re-assert byte-identical replay (wave 2, ENG-07/06)

**Parallelizable**: Wave 1 is single-plan 04-01, which owns every shared-file write (`packages/core/vitest.config.ts`, the core index barrel's initial contract/fixture lines, `__fixtures__/`), so no later plan touches shared config. Wave 2 runs 04-02 (salience, owns `salience/` impl) and 04-03 (tuning + store v3, owns `tuning/` + all of `packages/store`) concurrently — disjoint files. Wave 3 runs 04-04 (damping + layout) and 04-05 (calibrator + rules) concurrently — 04-05 deliberately does NOT touch the core barrel so Wave 3 is conflict-free; 04-06 publishes the top-level `rules/` export. Wave 4 is single-plan 04-06 (the convergence plan: it composes the tick, asserts the golden fixture, and flips on the coverage gate once all five directories exist).

**Planning note:** Incorporates Track B (engine & store layer) from `docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md` (behavior/tuning only — retains `DESIGN.md` & Lumen ethos). Pre-seeded context lives in `.planning/phases/04-salience-engine/04-CONTEXT.md`.
**Perf posture (resolved):** no self-hosted R1 runner exists this milestone — the <16ms p95 tick ships as a reported seeded benchmark artifact + an enforced hardware-independent op-count proxy gate; the deferred `engine-tick-60-widgets-r1` wall-time budget row is preserved and activates only when an R1 runner exists. Loop 1 calibrator ships against fixture verdict data; the live verdict feed + `pnpm test:replay` CI gate remain Phase 6.

### Phase 5: Board UI & Control Surface
**Goal**: The deviation-ranked board becomes a surface a person can read in eleven seconds, interrogate, tune at their chosen disclosure level, and overrule — with nothing ever moving behind their back or disappearing without a trace
**Depends on**: Phase 3, Phase 4
**Requirements**: BOARD-01, BOARD-02, BOARD-03, BOARD-04, BOARD-05, BOARD-06, BOARD-07, BOARD-08, BOARD-09, A11Y-02, TUNE-03, TUNE-04
**Success Criteria** (what must be TRUE):
  1. Widgets pack onto a responsive grid across five size tiers in salience order at every breakpoint, and DOM plus accessibility-tree order equals salience order regardless of visual position
  2. Opening "Why is this here?" on any widget names its top contributing terms (plus active tuning offsets, muted topics, and triggered cross-domain recipes) in plain language sourced from the real engine decomposition; holding `?` shows the board-wide overlay (rank, score, dominant term per widget) and `W` latches it
  3. The user can pin, mute (widget or 24 h topic), snooze, and shelve any widget, and every such action plus every layout or tuning change is undoable via a 30-second toast and layout/tuning ledger history
  4. Quiet widgets collapse into a visible calm shelf with a count — nothing is ever silently removed — and every action in the product (including all tuning actions and Privacy Curtain `P`) is reachable from the `⌘K` palette, with CI failing on any orphaned action
  5. All motion respects `prefers-reduced-motion`, "Keep my layout still" / Sensory Governor extends dwell to 10 ticks, the first reflow a user ever sees is narrated in place with `[Why?]` and `[Keep it still]`, and the whole board is 100% keyboard operable (`J/K/S/X` rapid triage + `P` Privacy Curtain structural redaction) at 200% text zoom with no loss of content or function
  6. L0 quick tuning controls (Presets *Orient/Focus/Essential-Only*, Bandwidth *30s/2m/10m*, Time-Horizon Lens, Source Faucets, Drop Cap) and `React.lazy()` code-split L1 Tuning Drawer / L2 Tuning Studio (plain sliders, Chronotype schedules, Saved Digest export, `DF-TUNE-v1` codec) render strictly in Lumen `--df-*` tokens with ~0 KB main-bundle impact on `web-main-bundle-gzip`
**Plans**: 27 plans in 14 waves
**UI hint**: yes
**Audit (2026-12-20)**: The UI that shipped is the vanilla-JS alpha (`apps/web/public/alpha/`, served at `/`), built outside these plans in d77c4a8..7f701b8. It does not run `packages/core`, so there is no salience order, no Why built from engine scores and no ENG-10 cold start. SC6 tuning is largely present: presets, depth, half-life, Drop Cap, DF-TUNE-v1, digest, history. SC1–SC5 are absent or partial. The 05-0x plans target a React `@dayflow/ui` that was never built. How to complete the phase is still to be decided.

**Replan (2026-12-20)**: Plans rewritten against the 5.1 React workspace (`apps/web/src/workspace/`, CONTEXT R2/R3). The six earlier 05-0x plans are superseded (see `superseded/`). `apps/web/public/alpha/**` stays frozen as the rollback path.

Plans:
- [x] 05-01-PLAN.md — Core corrections: override resolution (WR-01/02), templateRank tiebreak (D-33), Keep-still move budget, intent bypass, board-level hero clamp, one deliberate golden regeneration (wave 1)
- [x] 05-02-PLAN.md — @dayflow/ui scaffold: grouped typed action registry + fuzzy matcher (D-18), form renderer/twin/builders moved from the gallery; single writer of shared config (wave 1)
- [x] 05-03-PLAN.md — Store v4: board_action_ledger, interaction_event, app_kv + typed repo (topic volume, publisher mix, first launch) (wave 1)
- [x] 05-04-PLAN.md — feed.story stream key, certified news-desk normalizer (fetchedVia 'relay', D-31), RSS story markers (wave 1)
- [x] 05-05-PLAN.md — Wave-0 safety net: Playwright fixtures, workspace regression spec, ADR-0014 motion exemption + DESIGN.md note, workspace chunk budget (wave 1)
- [x] 05-06-PLAN.md — TDD: Watch → WidgetScoringInput adapter with Time-Horizon Lens and faucets (D-28), describeTuningProfile (wave 2)
- [x] 05-07-PLAN.md — TDD: describePlacement Why copy, ?/W overlay reducer, structural redaction (wave 2)
- [x] 05-08-PLAN.md — Store host: typed board/tuning worker ops, news-desk ingest without a second poll, NASA markers, locale sync (wave 2)
- [x] 05-09-PLAN.md — TDD: Watch bindings (kinds, desks, template ranks, Weather & day) and card/hero/spread form bindings covering all ten forms (wave 2)
- [x] 05-10-PLAN.md — Engine worker: pure engine core (scenario boards, layout restore), typed protocol, never-hanging client (wave 3)
- [x] 05-11-PLAN.md — Engine inputs: store-built tick requests with affinity, focus-lock tracker, tick cadence, debounced feed bridge (wave 3)
- [x] 05-12-PLAN.md — Live BoardEnginePort: sync projection, Web Locks single owner + BroadcastChannel, lazy orchestrator with stub fallback (wave 4)
- [x] 05-13-PLAN.md — Mount the engine in the workspace: every Watch accounted for, scenarios as boards, status chip, Weather & day rename, Sample label (wave 5)
- [x] 05-14-PLAN.md — Overrides: pin/mute/snooze/shelve/private with ledger, dual-write and a 3-deep 30 s undo toast queue (wave 6)
- [x] 05-15-PLAN.md — Orbit as an engine view: hero docked, nodes before satellites in DOM, tier sizes, calm-shelf ring, ADR-0014 freeze store + motion audit (wave 6)
- [x] 05-16-PLAN.md — Action pipeline: handler groups, typed dispatcher, all call sites rewired, orphaned-action CI gate (wave 7)
- [x] 05-17-PLAN.md — ⌘K command palette (lazy) + J/K/S/X/M/Z triage with a single-key toggle (wave 8)
- [x] 05-18-PLAN.md — Tuning bridge: 5.1 tuning onto the core TuningProfile, one-time import, dual-format codes, depth/lens/drop-cap/faucet actions (wave 8)
- [x] 05-19-PLAN.md — Salience grid with real forms + Orbit ⇄ Grid toggle on the Orbit card and /orbit, centered canvas (D-30, D-11) (wave 9)
- [x] 05-20-PLAN.md — Action cluster on cards, Calm shelf strip with mindful paging, one shelf count chip (wave 10)
- [x] 05-21-PLAN.md — Shared widget spread with Why, larger twin, history and provenance; M0 device-direct proof (wave 11)
- [x] 05-22-PLAN.md — Why popover + ? hold / W latch overlay in both views (wave 12)
- [x] 05-23-PLAN.md — First-reflow narration, Board updated chip with layout undo, reflow ledger, real Keep-still (wave 12)
- [x] 05-24-PLAN.md — L0 quick-tune popover, lazy L1 Drawer / L2 Studio split, Simple/Advanced switch side-effect free (wave 12)
- [x] 05-25-PLAN.md — Privacy Curtain: structural + ARIA redaction across forms, twins and every text surface; blur-only masking removed (wave 13)
- [x] 05-26-PLAN.md — L2 Studio: chronotype, Sensory Governor, sliders, codes, digest, triage switch, unified History card; lazy-chunk CI check (wave 13)
- [x] 05-27-PLAN.md — Convergence: 200% zoom / 640 px / keyboard reachability, multi-tab ownership, full gate suite, validation map, live cutover & verification (wave 14, checkpoint)

**Parallelizable**: Wave 1 runs five independent plans; 05-02 is the only writer of shared config (root tsconfig, apps/web package and tsconfig, lockfile). The action registry is split into eight group files, and each later plan edits only its own group and handler file, so plans in the same wave never touch the same file. Waves 2, 3, 6, 8, 12 and 13 run two to four plans in parallel; no file appears in two plans of the same wave.

### Phase 5.1: Alpha → React 19 + Vite Migration (INSERTED)
**Goal**: Incrementally migrate the 27,592-line vanilla Alpha UI (`apps/web/public/alpha/`) into the existing React 19.3.1 + Vite 8.4.3 app (`apps/web/src/workspace/`) behind dual-run `/next/*` routes — preserving byte-identical storage/auth, 60fps imperative animation islands, `web-main-bundle-gzip ≤ 180 KB`, `orbit-a11y.spec.ts` tested behaviour (tuning, presets, `P` masking, `T` shortcut), and engine-stubbable `BoardEnginePort` contracts so Phase 5's `@dayflow/core` salience engine plugs in without component rework.
**Depends on**: Phase 1, Phase 3, Phase 4 (prepares React surface for Phase 5 engine convergence)
**Success Criteria**:
  1. Every wave passes `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm tokens:check`, `pnpm validate:palette`, `pnpm boundaries`, `pnpm build`, `pnpm test:perf` (`main-*.js ≤ 180 KB` gzip), `pnpm test:bundle`, and `apps/web/e2e/orbit-a11y.spec.ts` regression coverage
  2. Board views consume `RankedBoardSnapshot` (ranked order, `heroId`, `whySummary`, optional `ScoreDecomposition` + `FiredRecipe[]`, pin/snooze/shelve) via `BoardEnginePort` — never hardcoded catalog order
  3. All 9 Alpha storage keys and 35 `/v1/*` Relay endpoints preserve zero-loss session and data compatibility
  4. `globe-earth.js`, `satellites.js`, and `login-video.js` remain isolated `useRef` + `useEffect` 60fps imperative islands

**Plans**: 8 plans in 8 waves
- [x] 05.1-01-PLAN.md — Waves 0–1: Dual-run `/next/*` routing, lazy `WorkspaceApp` root, byte-identical `WorkspaceStorage`, `appearanceBridge`, single-flight `RelayClient`, `TelemetryClient`, portal UI primitives (`Icon`, `BrandWordmark`, `Popover`, `Dialog`, `Toast`), and engine-stubbable `BoardEnginePort`
- [x] 05.1-02-PLAN.md — Wave 2 (Pilot Cutover): Auth, Login Showcase (`LoginSwirl` island), Request Account, Onboarding Wizard, Passkeys/TOTP/Devices (`onboarding.js`)
- [x] 05.1-03-PLAN.md — Wave 3: Full Workspace Shell, Decluttered Topbar, Portal NavMenu, Kiosk Fullscreen Mode, Ticker & Keyboard Shortcuts (`orbit.js`)
- [x] 05.1-04-PLAN.md — Wave 4: Board Store (`board.js`), Overview Bento Deck, Inspector, Headlines, Watches, Saved, Search, Tune Dialog (consuming `BoardEnginePort`)
- [x] 05.1-05-PLAN.md — Wave 5: Spatial Orbit (`OrbitCard`, `OrbitFullscreenView`) + Imperative `GlobeEarthIsland` & `SatelliteLinksIsland` (`globe-earth.js`, `satellites.js`, lazy `world-atlas`)
- [x] 05.1-06-PLAN.md — Wave 6: Catalog (`catalog.js` + TS data generator), Scenarios (`scenarios.js`), Daily Briefing (`briefing.js`)
- [x] 05.1-07-PLAN.md — Wave 7: Glance AI Assistant lazy chunk (Streaming Chat, Safe Markdown, Voice/TTS, Google Calendar/Gmail integrations)
- [x] 05.1-08-PLAN.md — Wave 8A: Production Cutover (`/` → React 19 SPA with `DAYFLOW_LEGACY_ALPHA=1` rollback, Relay landing path switch, guest telemetry privacy fix, `/sentinel` E2E migration & `workspace-cutover.a11y.spec.ts`; evidence-gated Alpha deletion tracked as post-soak Wave 8B)

### Phase 5.2: Business & School Application Access Suite (INSERTED)
**Goal**: Provide a cohesive, privacy-preserving application access suite for Business (Work) and Education (School)—covering Email, Calendar, Messaging, and Collaborative Corp/Edu tools—inside DayFlow's lazy `/hub` surface backed by Relay's envelope-encrypted `account_oauth_tokens` vault, zero server-side message storage, and Privacy Curtain (`P`) redaction.
**Depends on**: Phase 5.1
**Plans**: 4 plans in 4 waves
- [x] 05.2-01-PLAN.md — Wave S1: Lazy `/hub` 4-pillar suite, extended Google Workspace (Calendar + meeting URLs, Gmail metadata, Drive recent, Classroom upcoming), SSRF-safe `.ics` calendar feeds, and Corp/Edu App Dock
- [x] 05.2-02-PLAN.md — Wave S2: Microsoft 365 Graph Suite (Outlook Mail, Outlook Calendar + Teams Join, OneDrive recent files, optional Teams triage)
- [x] 05.2-03-PLAN.md — Wave S3: Canvas LMS REST API, Slack mentions triage, GitHub PR/reviews activity & Admin provider health cards
- [x] 05.2-04-PLAN.md — Wave S4: Salience promotion into `BoardEnginePort` (imminent meetings, due assignments, urgent reviews) & Glance `/inbox` `/next` `/due` `/prs` commands

### Phase 6: Interruption & Measurement
**Goal**: The product interrupts rarely and only for things that survive a budget — and every interruption, hero placement, and background tuning proposal reports back whether it was worth it
**Depends on**: Phase 4, Phase 5
**Requirements**: ALERT-01, ALERT-02, ALERT-03, ALERT-04, ALERT-05, A11Y-03, QUAL-01, QUAL-02, QUAL-04, TUNE-05
**Success Criteria** (what must be TRUE):
  1. Four tiers deliver under token-bucket budgets enforced in code with T0 capped at 2/month; budget overflow demotes to T1 and writes a log record — never a silent drop — and the T0 qualifying set is a frozen code constant whose extension requires a documented decision
  2. T1 alerts arriving inside a 20-minute window bundle into a single delivery, quiet hours suppress everything below T0 with a visible `N held` quiet-queue chip, and no alert above T2 can fire from a provisional baseline or a confidence below 0.8
  3. Every delivered alert carries a worth-it control whose responses compute alert precision, hero-verdict feedback (👍/👎, at most once per day) computes and reports hero precision against the 0.70 target, and local Attention Budget (`15m/30m/60m`) plus plain factual Daily/Weekly Recap render honest local metrics (never synthetic SNR or flattery)
  4. Screen-reader announcements are tiered and rate-limited — reflow and background calibration are silent, only T0/T1 alerts and hero changes announce
  5. The replay-corpus program is operational end to end — consent flow, compensated collection, and a replay runner that fails an engine change on a hero-precision regression greater than 3 points — the Tuning Proposal gate (`Off` / `Suggest` ≤ 1/day / `Auto-Tune Within Guardrails` L2 opt-in) logs every change to `TuningLedger`, and telemetry is opt-in, off by default, aggregate-only, with the literal last payload inspectable in settings
**Plans**: TBD (est. 5)

### Phase 7: Money & Import Connectors
**Goal**: The user can watch their own money and import their own platform history without a credential, a key, or a byte of personal data leaving the device
**Depends on**: Phase 2
**Requirements**: CONN-03, CONN-04, CONN-05, CONN-06, CONN-07, CONN-08
**Success Criteria** (what must be TRUE):
  1. The user can add a BTC, ETH, or SOL watch address and see balances and activity arrive as signals from keyless public chain APIs, with private keys and seed phrases refused at the input layer
  2. Crypto spot prices arrive from keyless public feeds, and every source carries a recorded licence class in `DATA_SOURCES.md` with a release gate failing on a non-commercial licence behind a shipped first-party connector
  3. The user can connect Gemini with a self-supplied read-only key held in the device keystore — never in the signals DB, `localStorage`, or any sync payload — and certification rejects any keyed device-direct connector that ships a DayFlow-owned key
  4. Broker and exchange-sourced price fields carry a non-null `ttlSeconds` honoring provider storage terms, and expiry renders the Phase 3 staleness treatment rather than showing stale numbers as current
  5. The user can import a TikTok export or Google Takeout archive through one manual-import connector with per-platform normalizers, producing `fetchedVia: 'manual'` signals, and a weeks-deep backfill raises zero phantom "new since last looked" alerts
**Plans**: TBD (est. 4)

**Scope guard** (carried from research, do not relax under deadline pressure): Coinbase, Kraken, Binance.US, and Robinhood-crypto are CORS-blocked from a browser and are **M2/M3 Tauri/RN connectors**, not web-alpha work. Do not "fix" the CORS wall with a relay proxy — it converts a zero-custody design into credential handling and pulls GLBA Safeguards forward a milestone for no capability gain. SnapTrade and Plaid Investments are likewise out of this milestone (confidential OAuth client, relay required).

### Phase 8: Widget Catalog & First Run
**Goal**: Twenty widgets exist across the life areas, none of them can advise or flatter, and a new user reaches a populated personal board built from them in under two minutes
**Depends on**: Phase 3, Phase 5, Phase 6, Phase 7
**Requirements**: WDG-01, WDG-02, WDG-03, WDG-04, A11Y-04, ONB-01, ONB-02, ONB-03, TUNE-06
**Success Criteria** (what must be TRUE):
  1. Twenty first-party widgets ship across at least five life areas, each passing its manifest gates — comparator, a11y summary, table columns, scopes, privacy
  2. Self-custody and crypto widgets (balance vs 90-day sparkband, holdings allocation flow, unusual-volatility baseline band) are descriptive with comparators, and the finance linter denylist rejects directive verbs, projections, and prescriptive band labels; health-area copy is descriptive, never interpretive
  3. A widget declaring a follower, subscriber, or like count as a primary metric is rejected at manifest review by a denylist rule, not a style note; source-diversity / Indie-vs-Institutional / publisher-tier filters read verified source metadata only
  4. A new user reaches a populated, personalized board in ≤ 120 seconds from life-area selection with no account required, never seeing a blank board, and sets the alert contract from three plain-language presets before any alert can fire
  5. Simple mode (`L0`) exposes no grid editing, no thresholds, and no 25-knob wall while every L2 outcome remains reachable at L0 by other means (`L1` unlocks Day 7 or first pin; `L2/L3` opt-in), default copy reads at a 9th-grade level (7th for alerts), and every number on the board states its unit, period, and comparator
**Plans**: TBD (est. 5)
**UI hint**: yes

## Requirement Coverage

All 68 v1 requirements are mapped to exactly one phase. No orphans, no duplicates.

| Category | Count | Phase(s) |
|----------|-------|----------|
| FOUND (3) | 3 | Phase 1 |
| SIG (5) | 5 | Phase 2 |
| CONN (8) | 2 / 6 | Phase 2 (CONN-01, 02) · Phase 7 (CONN-03..08) |
| FORM (7) | 7 | Phase 3 |
| ENG (10) | 10 | Phase 4 |
| BOARD (9) | 9 | Phase 5 |
| ALERT (5) | 5 | Phase 6 |
| QUAL (4) | 1 / 3 | Phase 4 (QUAL-03) · Phase 6 (QUAL-01, 02, 04) |
| A11Y (4) | 1 each | Phase 3 (A11Y-01) · Phase 5 (A11Y-02) · Phase 6 (A11Y-03) · Phase 8 (A11Y-04) |
| WDG (4) | 4 | Phase 8 |
| ONB (3) | 3 | Phase 8 |
| TUNE (6) | 2 / 2 / 1 / 1 | Phase 4 (TUNE-01, 02) · Phase 5 (TUNE-03, 04) · Phase 6 (TUNE-05) · Phase 8 (TUNE-06) |
| **Total** | **68** | **8 phases** |

Accessibility is deliberately distributed rather than deferred to a terminal phase — WCAG 2.2 AA is a from-the-start constraint (PRD DF-120..124), so each a11y requirement is assigned to the earliest phase in which it is end-to-end verifiable.

## PRD Milestone Rollup

| GSD Phase | PRD Milestone | Contribution to the PRD exit gate |
|-----------|---------------|------------------------------------|
| 1, 2, 3 | M0 | Monorepo, CI, tokens + palette validator, Signal envelope, SQLite store and migrations, nine forms with the full visual-regression matrix, keyless connectors |
| 4, 5 | M0 → M1 | A board rendering nine forms from live keyless connectors (M0 exit) once Phase 5 lands; salience engine, Why overlay, pin/mute/snooze/undo (M1) |
| 6 | M1 | Alert pipeline with tiers and budgets, hero-verdict feedback loop, replay-corpus collection program |
| 7, 8 | M1 | Device-direct connectors, first 20 widgets, 120-second onboarding — the instrumented-alpha exit |

**M0 exit is satisfied at the end of Phase 5**, not Phase 3: the PRD's M0 gate requires a board rendering real data, which needs the layout surface. **M1 exit is satisfied at the end of Phase 8** plus the calendar-gated alpha recruitment (150 users) that Phase 8 enables but does not itself complete.

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Foundation & Build Gates | 6/6 | Complete | 2026-12-15 |
| 2. Signals, Store & Keyless Data | 5/5 | Complete | 2026-12-16 |
| 3. The Nine Forms | 13/13 | Complete | 2026-12-16 |
| 4. Salience Engine | 8/8 | Complete | 2026-12-16 |
| 5. Board UI & Control Surface | 27/27 | Complete | 2026-12-21 |
| 5.1. Alpha → React 19 + Vite Migration | 8/8 | Complete (Wave 8A live on `/`) | 2026-12-20 |
| 5.2. Business & School Application Access Suite | 4/4 | Complete | 2026-12-20 |
| 6. Interruption & Measurement | 0/5 | Not started | - |
| 7. Money & Import Connectors | 0/4 | Not started | - |
| 8. Widget Catalog & First Run | 0/5 | Not started | - |

Plan counts are estimates until `/gsd-plan-phase` refines each phase.
