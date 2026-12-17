 # Phase 4: Salience Engine — Context

**Gathered:** 2026-12-16
**Status:** Pre-seeded (ready for `/gsd-plan-phase 4` once Phase 3 verification gaps close)

<domain>
## Phase Boundary

The pure, deterministic salience & tuning engine in `packages/core` (zero runtime deps, no DOM, no network, no I/O) plus the engine worker host contract and SQLite store persistence for layouts, verdicts, and tuning state. Deliverables:

1. **Seven-term salience scorer** (`ENG-01`, `WH-002`) — pure `scoreWidgets(inputs, profile, tuning, clock)` producing a score in `[0, 1]` plus an exact 7-term decomposition (`Deviation`, `Horizon`, `Actionability`, `Volatility`, `Affinity`, `Novelty`, `−Quietude`) whose terms sum to the pre-clamped score and drive Phase 5's plain-language Why overlay.
2. **Baseline & provisional integration** (`ENG-02`, `WH-010`) — builds on Phase 2's `packages/core/src/baseline/` (rolling median + MAD per cycle segment, provisional flag when `< 7` in-segment observations).
3. **Damping pipeline** (`ENG-03`, `ENG-04`, `WH-004..006`) — hysteresis `δ = 0.06`, 2-tick dwell (10 ticks when `sensory === 'still'` or `essentialOnlyActive`), move budget `≤ 3` moves/board/hour, `≤ 1` hero change/15 min (T0 exempt and uncharged), and Focus Lock gating (pointer within, focus within, scroll `< 400 ms`, foreground `< 1.5 s`, expanded widget, focused input).
4. **Constraint layout solver** (`ENG-05`, `WH-007`, `PRD §7.5`) — greedy bin-packer across five size tiers (`hero`, `primary`, `standard`, `compact`, `shelved`) and five breakpoints (`12 / 8 / 4 / 2 / 1` col) enforcing constraints C1–C6 (exactly one hero always, DOM/a11y order == salience order, no orphan rows, pinned coordinates preserved, cluster adjacency, legibility-floor ladder degradation via `@widgethub/forms` `ladder()`).
5. **Determinism & user overrides** (`ENG-06`, `ENG-07`, `ENG-08`, `WH-012`, `WH-014`, `WH-015`) — injected `Clock` & `Rng` (GritQL `no-ambient-clock` enforced); byte-identical layout on replay; pins/mutes/snoozes override unconditionally; **Anti-Filter-Bubble Guard** floors negative Affinity at `0` whenever `Deviation > 2.5σ` or `T1+` alert is attached.
6. **Worker runtime & cold start** (`ENG-09`, `ENG-10`, `WH-132`) — runs in a dedicated worker (`< 16 ms` p95 full tick for 60 widgets; degrades by extending tick interval, never skipping damping); Day-0..14+ cold-start progression from keyless data (never empty).
7. **User tuning contracts & resolution (`TUNE-01`)** — pure-TS `packages/core/src/tuning/`: `TuningProfile`, `SalienceWeightOffsets` (strictly clamped `±0.08`, PRD §7.2), L1 plain-language slider compiler (*Surprises ↔ Deadlines*, *Breaking ↔ Evergreen* half-life `24–168 h`, *Quiet ↔ Complete*), deterministic plain-language explainer (`describeTuningProfile(profile)`) powering the Simple/Advanced Tune Board, per-knob user locks (`lockedKnobs`), immutable `TuningLedger` diff/rollback reducer, PII-stripped `WH-TUNE-v1` profile codec, and store migration v3 (`tuning_profile`, `tuning_ledger`, `tuning_proposal`, `muted_topic`, `action_recipe`, `attention_session`).
8. **Loop 1 deterministic local calibrator & cross-domain recipes (`TUNE-02`)** — offline Affinity EWMA (21-day half-life), post-Day-14 local-replay-gated weight calibration (`≥ +0.03` hero precision gain, zero T0/T1 regression, `lockedKnobs` immune), chronotype open-hour window detector, and declarative cross-domain IF/THEN recipes (`CrossDomainRecipe`, `ContextDoorwayTrigger`).
9. **Verification rigor (`QUAL-03`, `WH-130`)** — `≥ 95%` branch coverage on `salience`, `layout`, `baseline`, `rules`, `tuning`; property-based tests (`fast-check`); cross-platform golden-layout determinism test.

Not in this phase: Board UI / Tuning Drawer / Privacy Curtain UI (Phase 5), Alert token-bucket delivery & replay-corpus collection program (Phase 6), Loop 2 LLM AI Background Tuner (M3), OS-level Tauri doorway triggers & Yjs E2EE sync (M2).

</domain>

<decisions>
## Implementation Decisions

### Core salience & damping (consumed from `docs/ENGINE.md` & PRD §7)
- **D-01: Pure functional pipeline in `packages/core`.** Modules `salience/`, `layout/`, `rules/`, and `tuning/` have zero runtime dependencies, zero DOM/Node/I/O, and receive `Clock`/`Rng` explicitly. Existing GritQL rule `tools/grit/no-ambient-clock.grit` covers all of `packages/core/**`.
- **D-02: Global v1 weights are configuration (`SalienceProfile`), not magic constants.** Global defaults: `wD=0.30, wH=0.26, wA=0.14, wV=0.10, wF=0.12, wN=0.08, wQ=0.18`. Every effective weight is `base + clamp(offset, -0.08, +0.08)`.
- **D-03: Anti-filter-bubble floor is a hard invariant.** When `|z| > 2.5` OR `alertTier ∈ {'T0', 'T1'}`, `Affinity` negative contribution is floored at `0`. Enforced by both unit and `fast-check` property tests.
- **D-04: Never skip damping on tick overrun.** If tick duration exceeds 16 ms budget, the scheduler increases the tick interval rather than bypassing hysteresis/dwell/move budgets.

### User tuning & Loop 1 background adaptation (from `docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md`)
- **D-05: Behavior & engine tuning only — zero antigravity visual leakage.** All visual chrome from `docs/antigravity/` (accent dots, OLED/slate surfaces, neon glows, blur overlays, looping motion, fake SNR, random ticker) is excluded. WidgetHub applies root `DESIGN.md` to all surfaces (ADR-0013).
- **D-06: L1 plain-language sliders compile deterministically to bounded offsets.**
  - *Surprises ↔ Deadlines* (`s ∈ [-1, +1]`): `ΔwD = -0.06·s`, `ΔwH = +0.06·s` (clamped `±0.08`).
  - *Breaking ↔ Evergreen* (`halfLifeHours ∈ [24, 168]`, default `72`): sets Quietude denominator `Q = min(1, hoursSinceChange / halfLifeHours)` and nudges `ΔwN = clamp(+0.04·(72 - h)/48, -0.04, +0.04)`.
  - *Quiet ↔ Complete* (`q ∈ [-1, +1]`): `ΔwQ = -0.06·q` (clamped `±0.08`) and display floor `0.16 - 0.04·q` (clamped `[0.12, 0.22]`).
- **D-07: User-locked knobs & immutable `TuningLedger`.** Any knob in `profile.lockedKnobs` is immune to Loop 1 deterministic calibration (and M3 Loop 2 AI proposals). Every tuning change (manual, preset, chronotype schedule, doorway trigger, calibrator, accepted proposal) writes an immutable `TuningLedgerEntry` with exact diffs and 1-click rollback.
- **D-08: Loop 1 calibrator is replay-gated and offline.** Runs post-Day-14 (`≥ 10` hero verdicts) inside the worker on idle boundaries; proposes a bounded weight nudge (`≤ ±0.03` per step, cumulative `≤ ±0.08`) ONLY when local replay improves hero precision by `≥ +0.03` with zero T0/T1 anomaly recall regression. Also detects repeated manual preset switches (`≥ 4` times in 7 days at similar local hours) to suggest chronotype windows.
- **D-09: Declarative cross-domain recipes (`packages/core/src/rules/`).** Solves PRD §2.1 F2 (*no cross-domain synthesis*) via pure rule evaluation (e.g., weather precip overlap with outdoor calendar event, asset volatility `> 2.5σ` promoting linked news tag). Priority boosts are bounded (`≤ 0.15`), named in the Why decomposition, and never mutate external systems without confirmation.
- **D-10: Strict allowlist `WH-TUNE-v1` codec & store migration v3.** `encodeTuningCode`/`decodeTuningCode` serializes ONLY tuning preferences and clamped offsets — stripping source IDs, URLs, keys, and signals. Store migration v3 (`packages/store/src/schema/v3.ts`) adds `tuning_profile`, `tuning_ledger`, `tuning_proposal`, `muted_topic`, `action_recipe`, and `attention_session` with pre-migration backup + rollback (SIG-04).
- **D-11: Two-mode Tune Board (`Simple` / `Advanced`) with wide category layout & deterministic plain-language explanation.** User-facing Tune Board surfaces open in a wide, category-organized panel (up to `1360px` on desktop: 2×2 Simple cards, 3×2 Advanced cards at `≥ 1280px` collapsing to 2-col and 1-col), default to **Simple** mode (mapped to `L0`), and offer a persistent **Simple / Advanced** segmented switch (`Advanced` maps to `L1`/`L2`; `L3` Developer stays gated in Settings/Inspector).
  - **Simple** applies and explains the active preset (`Orient` default, `Focus`, `Essential only`) or active `custom` configuration per tuning category (*Reading & pacing*, *Ranking & freshness*, *Scope & motion*, *Protection & mutes*) in plain, 9th-grade-readable language without exposing raw sliders, ranking dials, or `WH-TUNE-v1` strings, while retaining essential everyday L0 controls (presets, Privacy Curtain `P`, active muted-topic unmute chips, and one-click undo/reset).
  - **Advanced** exposes the full control surface organized into parallel category cards (*Reading & pacing*, *Ranking & freshness*, *Protection & motion*, *Muted topics*, *Digest & profile code*, *Tuning history*, plus—in Phase 5—salience offsets, knob locks, cross-domain recipes, and AI autonomy controls).
  - Switching between `Simple` and `Advanced` changes only the control surface: it **never** resets or mutates active tuning settings and does not append a diff to `TuningLedger`. If custom tweaks from `Advanced` are active, `Simple` truthfully summarizes the active custom settings rather than overwriting them.
  - `packages/core/src/tuning/` exports a pure, deterministic, zero-LLM `describeTuningProfile(profile)` helper returning structured category explanations so both the `Simple` mode cards and Phase 5's Why/Tuning Drawer render truthful copy directly from state (P4, P6, P8).
- **D-11: Two-mode Tune Board (`Simple` / `Advanced`) with wide category layout & deterministic plain-language explanation.** User-facing Tune Board surfaces open in a wide, category-organized panel (up to `1360px` on desktop: 2×2 Simple cards, 3×2 Advanced cards at `≥ 1280px` collapsing to 2-col and 1-col), default to **Simple** mode (mapped to `L0`), and offer a persistent **Simple / Advanced** segmented switch (`Advanced` maps to `L1`/`L2`; `L3` Developer stays gated in Settings/Inspector).
  - **Simple** applies and explains the active preset (`Orient` default, `Focus`, `Essential only`) or active `custom` configuration per tuning category (*Reading & pacing*, *Ranking & freshness*, *Scope & motion*, *Protection & mutes*) in plain, 9th-grade-readable language without exposing raw sliders, ranking dials, or `WH-TUNE-v1` strings, while retaining essential everyday L0 controls (presets, Privacy Curtain `P`, active muted-topic unmute chips, and one-click undo/reset).
  - **Advanced** exposes the full control surface organized into parallel category cards (*Reading & pacing*, *Ranking & freshness*, *Protection & motion*, *Muted topics*, *Digest & profile code*, *Tuning history*, plus—in Phase 5—salience offsets, knob locks, cross-domain recipes, and AI autonomy controls).
  - Switching between `Simple` and `Advanced` changes only the control surface: it **never** resets or mutates active tuning settings and does not append a diff to `TuningLedger`. If custom tweaks from `Advanced` are active, `Simple` truthfully summarizes the active custom settings rather than overwriting them.
  - `packages/core/src/tuning/` exports a pure, deterministic, zero-LLM `describeTuningProfile(profile)` helper returning structured category explanations so both the `Simple` mode cards and Phase 5's Why/Tuning Drawer render truthful copy directly from state (P4, P6, P8).

### Claude's Discretion
- Exact greedy bin-packing heuristic details for C3 (no orphan rows) across 12/8/4/2/1 breakpoints while preserving C1/C2/C4/C5/C6.
- Worker message envelope ergonomics between main thread, DB worker, and engine worker (aligned with PRD Appendix C.2).
- Exact coordinate-search step schedule and tie-breaking inside `calibrator.ts` (must remain strictly deterministic under fixed `Clock`/`Rng`).
- Exact SQLite column indexing and JSON serialization conventions in `packages/store/src/schema/v3.ts`.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing Phase 4.**

- `docs/ENGINE.md` — Normative 6-stage pipeline, 7-term score formula, default weights, anti-filter-bubble guard, 5 damping mechanisms, 5 size tiers + constraints C1–C6, cold start (Days 0–14+), performance budget (`< 16 ms` p95).
- `docs/WidgetHub-PRD.md` §7.1–7.8, §12.2, Appendix A (`WH-002..016`, `WH-130`, `WH-132`), Appendix C.2 (engine worker protocol).
- `docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md` — Normative specification for `packages/core/src/tuning/` (`TuningProfile`, `SalienceWeightOffsets`, `CrossDomainRecipe`, `ContextDoorwayTrigger`, `TuningLedgerEntry`, `TuningProposal`, `WH-TUNE-v1` codec, Loop 1 calibrator math, store migration v3).
- `docs/adr/README.md` — ADR-0001 (zero-dep pure TS core), ADR-0012 (`@sqlite.org/sqlite-wasm` + `opfs-sahpool` + `node:sqlite` tests).
- `packages/core/src/index.ts` — Existing Phase 2 exports (`signals/`, `metrics/`, `baseline/`, `time/`).
- `packages/store/src/migrations/list.ts` & `schema/v1.ts`, `v2.ts` — Existing migration + rollback pattern to extend for v3.
- `tools/boundary-rules.cjs` & `tools/grit/no-ambient-clock.grit` — Enforced purity & determinism gates.

</canonical_refs>

<deferred>
## Deferred Ideas (Explicitly Out of Phase 4 Scope)

- **Board UI, Two-Mode Tuning Drawer (`Simple` / `Advanced`, `React.lazy`), Privacy Curtain UI, Why Overlay UI** → Phase 5 (`TUNE-03`, `TUNE-04`, `BOARD-01..09`).
- **Alert token-bucket delivery, `N held` quiet-queue chip, Attention Budget UI, Replay-Corpus collection & CI regression runner** → Phase 6 (`ALERT-01..05`, `QUAL-01..04`, `TUNE-05`).
- **Loop 2 Grounded AI Background Tuner (`services/ai`), Morning Audio Digest, Calm Headlines AI rewrite** → M3.
- **OS Context Doorway Triggers (Wi-Fi SSID / OS Focus Mode), Yjs E2EE sync of tuning state, Lazy Web Audio Focus Synth, Ephemeral Capture Tray (`N`)** → M2.

</deferred>

---

*Phase: 04-salience-engine*
*Pre-seeded: 2026-12-16*
