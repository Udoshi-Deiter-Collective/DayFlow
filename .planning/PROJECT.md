# DayFlow

## What This Is

A self-organizing, cross-platform dashboard (web PWA → Tauri desktop → React Native mobile) that replaces recency-ordered feeds with state-ordered surfaces: a living board of widgets that each answer *where does this stand, what changed, and does it need me?* The board reorganizes itself by deviation from the user's own learned baselines. No target demographic — built for universal usability, from a 14-year-old to a 79-year-old, under one control surface with progressive disclosure.

**The authoritative specification is `docs/DayFlow-PRD.md` (ACUM-PRD-DF-001, v1.0)** — 28 sections, 96 requirements (DF-###), 38 release gates. This file summarizes; the PRD governs. The 16-document suite in `docs/` (ENGINE, DESIGN_SYSTEM, ARCHITECTURE, DATA_SOURCES, TESTING, …) carries the normative detail per subsystem, and `docs/DayFlow-Visual-Spec.html` holds the 17 wireframe/diagram plates.

## Core Value

**A user opens DayFlow, looks at it for eleven seconds, learns something they did not know, closes it, and does not feel they missed anything.** Operationalized: hero-widget precision ≥ 0.70 (the top of the board is the right thing ≥ 7 times out of 10). Everything else is downstream of this number.

## Current Milestone: v1 = PRD M0 + M1 (Web Alpha)

Scope decided 2026-12-14: foundations + the salience engine on web. Exits when 150 alpha users are on an instrumented board — the first point where the thesis (deviation-ranked boards beat feeds) can be validated or killed (kill criterion: hero precision < 0.55 after remediation, PRD §2.4).

**In this milestone (PRD M0 + M1):**
- Monorepo + CI + enforced package boundaries (`core` has zero runtime deps)
- Lumen tokens + palette validator as a build gate
- Signal envelope, SQLite store (wa-sqlite/OPFS on web), migrations, retention/GC
- The nine forms with full visual-regression matrix (tiers × themes × CVD × reduced-motion)
- Three keyless connectors (Open-Meteo, ICS, RSS) → then the device-direct set
- Salience engine: scoring (7 terms), damping (5 mechanisms), layout solver, warming/cold-start
- Why overlay, pin/mute/snooze, universal undo
- Alert pipeline T0–T3 with token-bucket budgets enforced in code
- 120-second onboarding (life areas → self-building board → one connector → alert contract)
- First 20 widgets; hero-verdict feedback loop
- Replay-corpus collection program (starts now — months of calendar time, cannot compress)

**Deferred to later GSD milestones:** M2 (Tauri desktop, relay, E2EE sync, Chronoscope, Lens, self-host), M3 (mobile + OS widgets, Plaid/Google, AI layer, GA), M4 (SDK + marketplace), M5 (adaptive weights, watch/e-ink).

## Parallel Workstream: Messenger (PRD track MX)

Started 2026-12-24. Private chat, files, calls and video conferences between DayFlow users (PRD §15.5, Amendment A2; ADR-0015, proposed). It has its own roadmap, requirements and state in `.planning/workstreams/messenger/`, ships behind a flag, and does not gate this milestone. Use `--ws messenger` with GSD commands.

## Requirements

### Validated

- Foundation & build gates (FOUND-01..03) — Validated in Phase 1: boundaries (9 named dependency-cruiser rules + core purity), palette validator (11 rules × 4 surfaces, exemptions + ratchet), and the full 12-gate check suite wired as named, SHA-pinned, non-bypassable CI jobs with visual/a11y/perf as hard gates. Residual: branch protection awaits a GitHub remote (01-HUMAN-UAT.md); 6 advisory review warnings in 01-REVIEW.md (headline: culori in prod bundle).
- Signals, store & keyless data (SIG-01..05, CONN-01..02) — Validated in Phase 2: append-only SQLite signal store (opfs-sahpool in browser, node:sqlite in tests) with idempotent ingest, byte-identical derived rebuild, forward-only migrations with backup/rollback, per-class retention + 35d→hourly rollup; five keyless connectors (Open-Meteo, RSS/Atom, ICS, nager.date holidays, solar/lunar) as pure normalizers with six-fixture matrices + self-certification; store-host transport (https-only, conditional requests, circuit breaker, 2 MB cap, no relay); signals inspector UI, human-UAT-approved. Post-review hardening: 12/12 Critical+Warning findings fixed (02-REVIEW-FIX.md); re-verification passed 5/5. Residual: 11 Info findings unfixed by design; SECURITY.md gate still pending (/gsd-secure-phase 2).
- Salience engine (ENG-01..10, QUAL-03, TUNE-01..02) — Validated in Phase 4: pure deterministic seven-term scorer with exact decomposition, pin/mute/snooze override layer (anomaly never hidden), five-mechanism damping (hysteresis δ=0.06, 2-tick dwell, move budgets, focus lock with frozen `lastLayout`), one-hero constraint solver across five tiers × five breakpoints, `tick()` orchestrator with byte-identical replay + golden fixture, Day-0 cold start (never-empty board), 60-widget p95 benchmark + op-count CI gate, tuning substrate (bounded ±0.08 offsets, L1 sliders, immutable ledger + rollback, DF-TUNE-v1 codec, SQLite v3 migration), Loop-1 local calibrator + chronotype detector + IF/THEN recipe evaluator; 95% branch coverage gate live on five core directories. Re-verified 6/6 after gap closure (CR-01/CR-02/WR-01). Residual: 3 advisory review warnings in 04-REVIEW.md (headline: hero move-budget bypassable by pure reorder — cheap fix via `lastLayout.heroId`).

- The nine forms (FORM-01..07, A11Y-01) — Validated in Phase 3: pure `@dayflow/forms` builders for the nine Lumen forms + hero as serializable token-colored SVG trees; closed 10-member `FormId` union (pie/donut/dual-axis structurally inexpressible); comparator required by type + GritQL backstop; deterministic degradation ladder terminating at the 2×1 stat tile; staleness (age chip + reduced opacity past 2× cadence) and forecast distinction; lossless keyboard-reachable table twins (D-08, incl. status-list Action column); `/gallery` specimen sheet with six-theme switcher; 343 container-pinned visual baselines + axe zero serious/critical across six themes; A11Y-01 manual screen-reader pass recorded. Took four gap-closure rounds (hero cascade defeat, arc-meter anchor, twin disconnection, half-landed HEAD) — closed per the [SU] Option-A ruling by landing the render-truth producers (b4f3aba) and re-blessing all 343 baselines in-container (bd5b861); re-verified 5/5. Residual: 4 advisory review warnings in 03-REVIEW.md (headline: `df-badge--*` classes unstyled at HEAD — styling lives in the uncommitted Phase-5 ui tree, so Phase 5 will force another full-matrix re-bless); the uncommitted Phase-5/relay working-tree body still needs its own disposition before Phase 5.

### Active

High-level; the full normative register is PRD Appendix A, and `.planning/REQUIREMENTS.md` maps the M0+M1 subset to GSD REQ-IDs.

- [x] Signals are append-only, immutable, sole source of truth; all derived tables rebuildable byte-identically (DF-001) — Validated in Phase 2
- [x] Deterministic salience engine — 7 scored terms, damping, solver; identical layout across platforms for identical input (DF-002..016) — Validated in Phase 4 (engine core; board UI consumption lands in Phase 5)
- [x] The nine-form grammar with comparator gate, degradation ladder, palette validator in CI (DF-020..032) — Validated in Phase 3
- [ ] Why overlay: every placement explains itself from the real decomposition (DF-009, DF-042)
- [ ] Alert tiers with budgets enforced in code; demotion logged, never silent (DF-100..105)
- [ ] 120-second onboarding; never a blank board (§12)
- [ ] First 20 widgets across life areas, each with comparator + a11y table twin
- [ ] Hero-verdict feedback loop + replay-corpus program instrumented (DF-131)
- [ ] User tuning & bounded background adaptation (`TUNE-01..06`): progressive disclosure (`L0`–`L3`), plain-language sliders clamped `±0.08`, per-knob locks, Loop 1 local calibrator, cross-domain IF/THEN recipes, Privacy Curtain (`P`), immutable `TuningLedger`, PII-stripped `DF-TUNE-v1` codec — retaining `DESIGN.md` & Lumen ethos (`docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md`)
- [ ] WCAG 2.2 AA from the start — salience-ordered traversal, table twins, reduced motion (DF-120..124)
- [ ] Performance budgets in CI on reference hardware (DF-132)
- [ ] **NEW 2026-12-14 — youth-media & fintech attention research:** determine which Gen Z/Millennial/Gen Alpha attention platforms (Instagram, TikTok, YouTube, Facebook, Snapchat) and investing/crypto platforms are feasible, ToS-clean connector/widget areas; fold findings into requirements and amend PRD §15.3 accordingly

### Out of Scope (this milestone)

- Desktop/mobile clients, relay, sync, Chronoscope, Lens — M2/M3 by roadmap; web must prove the thesis first
- AI narration layer — M3; engine is fully functional without it by design (PRD §7.1)
- Marketplace/SDK publishing — M4; SDK *interfaces* are designed now so widgets are manifest-shaped from day one
- Payment initiation, anywhere, ever — DF-144, regulatory boundary
- Clinical/FHIR integration — separate product, separate regulatory program (PRD §18.4)
- Engagement mechanics (streaks, re-engagement notifications, infinite scroll) — PRD §21.4, load-bearing refusals

## Context

- Phase 1 complete (2026-12-15): pnpm/turbo monorepo, Lumen tokens + palette gate, boundary gate, sentinel app with visual/a11y/perf gates, 10-job CI. PRD + 16-doc suite + visual spec remain the normative source.
- Phase 2 complete (2026-12-16): signal store + five keyless connectors + store-host transport + inspector, 336 tests, verification passed 5/5 after a 12-finding review-fix pass. Real provider data flows device-direct into the append-only store; Phase 3 (nine forms) renders from it.
- Phase 4 complete (2026-12-16): the full salience engine in `packages/core` — scorer, overrides, damping, solver, `tick()` orchestrator, cold start, tuning substrate, calibrator, recipes — 742 monorepo tests green, byte-identical replay proven against a golden fixture, QUAL-03 95% branch gate enforcing in CI. Verification 6/6 after one gap-closure round (8 plans total). Phase 5 (Board UI) can now render `tick()` output directly.
- Monorepo layout, stack choices, and 10 ADRs are already decided (PRD §13, `docs/adr/`). Planning should *consume* these, not re-derive them. Deviating from an ADR requires a new ADR.
- House standards apply (user CLAUDE.md): TypeScript strict, no `any`, named exports, immutability, conventional commits.
- Two instrumentation threads start at M1 regardless of phase order: the replay corpus (consented signal histories) and hero-precision telemetry. Both are calendar-gated, not effort-gated.
- **Youth-media/fintech mandate (2026-12-14):** product owner directed that Millennial/Gen Z/Gen Alpha media attention (Instagram, TikTok, YouTube, Facebook, Snapchat) and investing/crypto platforms be researched as first-class widget areas. This supersedes the PRD's Tier C "do not revisit" posture for those platforms pending research outcome. Research must answer: official-API feasibility per platform (post-2024 Instagram Basic Display shutdown, TikTok Display API approval process, YouTube Data API, Snap Kit limits), what attention/consumption data is actually accessible to a personal dashboard ToS-cleanly, and which investing/crypto surfaces (Plaid Investments, exchange APIs, keyless price feeds) fit the connector fabric. Boundary that still holds: no credential scraping, no engagement mechanics in our own product (CONTRIBUTING §1 is unchanged).

## Constraints

- **Tech stack**: Pure-TS `core` with zero runtime deps; React 19 + Vite PWA; custom form renderer (no charting lib); SQLite everywhere — ADRs 0001/0006, consumed not re-decided
- **Visual grammar**: Nine forms only; no pie/donut/dual-axis — ADR-0009; palette validator is a build gate
- **Privacy**: Local-first; signals never leave the device in this milestone (no relay exists yet); telemetry opt-in + DP
- **Quality gates**: ≥ 95% branch coverage on `salience`/`layout`/`baseline`/`rules`; axe zero serious/critical; perf budgets fail the build; replay corpus gates engine changes once seeded
- **Determinism**: engine is a pure function; no `Date.now()`/`Math.random()` inside — clock and entropy injected
- **Calendar**: replay-corpus consent collection and Gmail CASA start now even though their consumers land later

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Hybrid local-first + connector relay | Capability without warehousing; relay deferred to M2 | — Pending |
| Rules-floor salience + LLM narration on top | Explainable placement; AI never gates | — Pending |
| Open-core Apache 2.0 + paid operation | Matches org posture; self-host parity (ADR-0010) | — Pending |
| Shared TS core → web → Tauri → RN | One engine, three clients; web proves thesis first | — Pending |
| GSD milestone 1 = PRD M0+M1 | Smallest scope that can validate/kill the thesis | — Pending |
| Youth-media + fintech research mandate (2026-12-14) | Product owner: Gen Z/Alpha attention areas and investing/crypto are candidate widget domains; PRD Tier C posture reopened for research | — Pending |
| Quality model profile for planning agents | Engine phases have subtle correctness (robust stats, damping, determinism) | — Pending |
| User tuning & dual-loop AI adaptation (2026-12-16) | Adopt behavioral tuning mechanics from `docs/antigravity/` onto PRD §12.2 `L0`–`L3` ladder + Loop 1 deterministic calibrator (Phases 4/6) + Loop 2 grounded AI tuner (M3); ignore all antigravity visual/color/font chrome and retain `DESIGN.md` & Lumen ethos | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-12-16 after Phase 3 completion (executed after Phase 4; phases 1–4 now all complete)*
