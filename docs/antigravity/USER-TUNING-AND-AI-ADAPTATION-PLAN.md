# WidgetHub — User Tuning & AI Background Adaptation Plan

> **Document location:** `docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md`
> **Source studied:** `docs/antigravity/` (`HANDOFF.md`, `index.html` v4 25-Knob OS)
> **Governing specs retained:** `DESIGN.md` (alpha orbit surface), `docs/DESIGN_SYSTEM.md` (Lumen nine-form grammar), `docs/WidgetHub-PRD.md` (ACUM-PRD-WH-001 v1.1), `docs/ENGINE.md`, `docs/adr/README.md` (ADRs 0001–0012)
> **Visual exclusion rule:** All color palettes, accent dots, surface swatches, typography, glassmorphism, glows, shadows, and looping animations in `docs/antigravity/` are **explicitly ignored**. This plan extracts and adapts **only** user-tuning mechanics and pairs them with a bounded, explainable **AI Background Tuning** architecture aligned to WidgetHub's ethos.

---

## 1. Executive Summary & Architectural Ethos

`docs/antigravity/` demonstrates a compelling thesis for personal attention sovereignty: instead of forcing users to accept a black-box feed or manually maintain a static grid, the user gets tactile, real-time **tuning controls** over *what enters their attention, how fast it moves, how deeply it summarizes, when it may interrupt, and how it degrades under cognitive fatigue*.

However, transplanting a 25-knob control wall directly onto WidgetHub would violate two core WidgetHub principles:
- **P6 (*Calm by default, dense on demand*) & `ONB-03`:** New users must never confront a wall of sliders, thresholds, or telemetry readouts.
- **P4 (*Explainable before clever*) & `WH-014`:** Every tuning control and every background adjustment must map deterministically into the pure-TS engine (`@widgethub/core`), explain itself in plain language, respect focus locks, and never fabricate metrics.

This plan reconciles both worlds through a **Dual-Loop Tuning Architecture**:

1. **Explicit User Tuning (Progressive Disclosure L0 → L1 → L2 → L3):** Every adopted tuning capability from `docs/antigravity/` is triaged, refined to remove anti-patterns (no gamification, no fake SNR, no vanity metrics, no email-client creep), and placed on PRD §12.2's four-tier progressive disclosure ladder so novices get 1-click calm controls while operators get full sovereignty.
2. **Bounded Background Tuning (Deterministic Local Calibrator + Propose-Only AI Tuner):**
   - **Loop 1 (M1/M2 — Always-On, Offline, Zero-LLM):** Pure-TS local adaptation in `packages/core` learns from dwell, dismissals, saves, hero verdicts (👍/👎), and time-of-day usage to tune `Affinity` (21-day half-life) and propose bounded salience weight offsets (`±0.08` max), guarded by the anti-filter-bubble floor (`> 2.5σ` and `T1+` alerts are never suppressed).
   - **Loop 2 (M3 — Optional, Async, Grounded AI Background Tuner):** Periodically inspects aggregated local behavioral patterns (never raw message bodies or secrets) and emits schema-validated, evidence-cited **`TuningProposal`** cards. Users choose between three explicit autonomy modes: **`Off`**, **`Suggest` (default)**, or **`Auto-Tune Within Guardrails`**. Every change — manual, scheduled, deterministic, or AI-proposed — writes to an immutable, 1-click-reversible **`TuningLedger`**.

### Non-Negotiable Ethos Guardrails (Retained From `DESIGN.md` & PRD)

| Guardrail | What It Prohibits From `docs/antigravity/` | What WidgetHub Uses Instead |
|---|---|---|
| **Visual identity (`DESIGN.md` + `DESIGN_SYSTEM.md`)** | Obsidian/OLED/Slate surface toggles, Lime/Amber/Cyan/Violet accent dots, Instrument Serif / JetBrains Mono, `backdrop-blur`, neon `box-shadow` glows, looping EQ bars, CSS `filter: grayscale()` E-Ink hack | `DESIGN.md` Midnight `#101521` / Paper `#EDECE2` / reserved Crimson-Orange `#FF5036` / Source Sans 3 (alpha surface); four validated Lumen themes + Rule 5 directional 45°/135° texture channel (product board). Zero glows, zero gradients, zero looping motion. |
| **Voice & anti-gamification (PRD §3.4, §21.4)** | "Dopamine Gate" framing, streaks, synthetic "91% SNR", congratulatory receipt copy | Plain, unexcited, factual instrumentation copy; real computed precision/budget telemetry; "Intentional Source Gate" and factual recap. |
| **Honesty & determinism (`WH-014`, `DESIGN.md` §7)** | Random `setInterval` market ticks, hardcoded fake SNR arithmetic, fabricated deltas | Injected `Clock` & `Rng`, real connector refresh cadence, real local store metrics, explicit `as of` age chips. |
| **Product boundaries (PRD §4.3, `WDG-03`)** | Multiplayer Study Room social presence, built-in email reply composer, follower/like-based trend filters | Single-user local-first sovereignty; deep-link handoff to mail/task apps; source-tier / publisher-class filters never using vanity counts. |
| **Accessibility (`A11Y-01..04`, `WH-120..124`)** | CSS-only `filter: blur()` privacy mask (still leaks text to screen readers), icon-only status badges | Structural text redaction (`••••`) + ARIA masking for Privacy Curtain; paired icon + text label on every state; every tuning action registered in `⌘K` and 100% keyboard operable. |

---

## 2. Complete Disposition Matrix: `docs/antigravity/` 25-Knob OS

Every control in `docs/antigravity/HANDOFF.md` and `index.html` has been audited against WidgetHub's PRD, ADRs, and `DESIGN.md`.

### Legend
- **ADOPT:** Clean strategic and architectural fit; incorporate with `DESIGN.md`/Lumen styling.
- **ADAPT:** Valuable user-tuning job, reframed to obey WidgetHub's determinism, ethics, or product-boundary rules.
- **DEFER:** Architecturally valid, belongs in a later milestone (M2 desktop / M3 AI & mobile).
- **REJECT / IGNORE:** Violates PRD non-goals, `DESIGN.md` visual rules, or ethical refusals.

| # | Antigravity Control | Disposition | Target Tier | Target Phase | WidgetHub Mapping & Rationale |
|---|---|---|---|---|---|
| **—** | Accent Dots (`lime/amber/cyan/violet`) & Surface Swatches (`OBS/OLED/SLATE`) | **IGNORE** | — | — | Excluded per user directive. Replaced by `DESIGN.md` palette (alpha) and 4 validated Lumen themes (`FORM-07`). |
| **—** | Synthetic Live Market Ticker (`Math.random` interval) | **REJECT** | — | — | Violates `WH-014` determinism & `DESIGN.md` §7 ("never fabricate a delta"). |
| **1** | Dopamine-Earned Waterfall Unlocks (`earnGate`) | **ADAPT** | L2 Studio | Phase 5 / M2 | Reframed as **Intentional Source Gate**: holds user-selected non-essential streams on the calm shelf until a focus block completes or user unlocks. Zero gamification; never gates T0/T1 or `> 2.5σ` anomalies. |
| **2** | Signal Half-Life (`halfLife`: Breaking ↔ Evergreen) | **ADOPT** | L1 Tuned | Phase 4 / 5 | Maps cleanly to `SalienceProfile` Quietude decay horizon (`24h`–`168h`, default `72h`) and Novelty vs. Durability weighting for news/RSS streams. |
| **3** | Echo-Breaker / Perspective Dial (`echoBreaker`: 0–50%) | **ADAPT** | L1 Tuned | Phase 5 / 8 | Reframed as **Source Diversity & Counter-Perspective Floor**: reserves up to 50% of multi-item topic clusters for distinct publishers / tagged counter-perspectives from user's subscribed sources (`DESIGN.md` §5: "favoring distinct sources"). |
| **4** | Indie vs. Institutional Fader (`indieFader`) | **ADOPT** | L2 Studio | Phase 5 / 8 | Deterministic weighting over explicit `Source` metadata (`publisherClass: 'independent' \| 'institutional' \| 'community'`). No ML guessing required. |
| **5** | Trend Lifecycle Filter (`lifecycle`: `<5K Indie` / `Mainstream`) | **ADAPT** | L2 Studio | Phase 8 | Allowed **only** on publisher-tier / editorial metadata — **never** on follower, subscriber, or like counts (`WDG-03` hard ban). |
| **1A** | Source Faucets (`faucets` per-source toggle) | **ADOPT** | L0 Simple | Phase 5 | Instant pause/resume per connected `Source` or `Stream` (maps to Source Registry + Calm Shelf). |
| **1B** | Anti-Doomscroll Drop Cap (`dropCap`: 3 / 5 / All) | **ADOPT** | L0 Simple | Phase 5 | Caps visible items per list/collection widget (default ≤ 5 per `DESIGN_SYSTEM.md`; ≤ 4 related items in `DESIGN.md`). Remainder shown as plain count. |
| **1C** | De-Hype Shield (`deHype`) | **ADAPT** | L1 Tuned | Phase 5 (heuristic) / M3 (AI) | M1: deterministic cleanup (sentence-case normalization, strip clickbait punctuation, prefer factual deck/metadata). M3: optional grounded AI calm-rewrite obeying PRD §20.2 (no new numbers, "AI-written" tag, `Show original` toggle). |
| **1D** | Domain Mix Dial (`dialMix`: Youth ↔ Macro) | **ADAPT** | L1 Tuned | Phase 4 / 5 | Generalized to **Life-Area Emphasis** & PRD §12.2 L1 plain-language sliders (*Surprises ↔ Deadlines*, *Calm ↔ Complete*), bounded inside `SalienceProfile`. |
| **6** | Multiplayer Study Room Presence Bar | **REJECT** | — | v2+ only | Violates PRD §4.3 (v1 Non-Goal: no social features or network presence). |
| **7** | Chronotype Auto-Scheduling (`Morning / Midday / Night Owl`) | **ADOPT** | L1 Tuned | Phase 5 | Maps to DST-safe IANA time-window schedules switching active `TuningPreset` / `SalienceProfile` between *Morning Orient*, *Focus Workday*, and *Evening Wind-Down* (queued via Focus Lock, never mid-glance). |
| **8** | Interruptibility Dial (`Zero-Ping / VIP Only / Live` + `N HELD`) | **ADOPT** | L0 Simple | Phase 6 | Maps 1:1 to PRD §12.1 alert presets (*Only emergencies* [T0] / *Important* [T0–T1] / *Keep me posted* [T0–T2]) + visible **`N held` quiet-queue indicator** (never silent drop, `WH-100`). |
| **9** | Sensory & Motion Governor (`Kinetic / Calm / E-Ink`) | **ADOPT** | L0 / L1 | Phase 5 | Maps to `BOARD-08`: *Standard* (150/220/320 ms, zero loops) · *Still / Calm* ("Keep my layout still": 10-tick dwell, 1 move/hr, cross-fade only) · *Texture-First / Low-Stim* (Lumen Rule 5 directional 45°/135° texture + restrained motion, passing contrast gates). |
| **10** | Context-Aware "Doorway" Triggers (`cafe`, `tabs`, `night`) | **ADAPT** | L2 Studio | Phase 5 (time/idle) / M2 (OS/Wi-Fi) | Local-only declarative triggers: time-of-day wind-down and idle-window switches in M1 web; Wi-Fi SSID / OS Focus Mode / active-app context in M2 Tauri desktop. Logged in `TuningLedger`, 30 s undo. |
| **2A** | Refresh Velocity Dial (`Calm ↔ Live`) | **ADOPT** | L1 / L2 | Phase 4 / 5 | Adjusts connector poll cadence multiplier (e.g., `0.5×` / `1×` / `2×` / `Manual`) and worker tick interval within connector `RateBudget` & battery budgets. |
| **2B** | Privacy Curtain (`privacyMode`, key `P`) | **ADOPT** | L0 Simple | Phase 5 | One-key (`P`) masking of balances, holdings, account names, and private calendar/message text using **structural text redaction + ARIA masking** (never CSS blur alone). |
| **2C** | Lock-In / Focus Mode (`focusZen`) | **ADOPT** | L0 Simple | Phase 5 | Temporarily shelves non-focus life areas to the Calm Shelf while keeping the current Horizon item and T0/T1 safety net visible. |
| **11** | 2-Minute "Morning Drop" Audio Digest | **ADAPT** | L1 Tuned | M2 / M3 | Audio playback (`speechSynthesis` locally or M3 TTS) strictly reading the verified PRD §20.2 Brief (or deterministic fact template when AI is off). Zero invented numbers; user-initiated only. |
| **12** | Bandwidth / Reading-Depth Cap (`30s Skim / 2m Brief / 10m Deep`) | **ADOPT** | L0 Simple | Phase 5 (and Alpha) | Maps to progressive text disclosure across board & reading views: *30s Orient* (headline + figure + comparator + age) · *2m Brief* (+ 1-sentence factual delta & related sources) · *10m Deep* (full reading view + table twin). |
| **13** | Auto-Compiled "Sunday Zine" Vault (`savedStories` → Markdown) | **ADOPT** | L1 Tuned | Phase 5 / 8 | Local-first **Saved Digest** compiling items bookmarked with `S` into a clean dated reading view + 1-click Markdown / Board Snapshot export (PRD §9.9). |
| **14** | Vibe Cards Import/Export (`TERM07::...`) | **ADOPT** | L2 Studio | Phase 5 | Hardened into **`WH-TUNE-v1:...` Shareable Profile Codec**: serializes only schema-validated tuning preferences, bounded weight offsets, and preset structure — **strictly strips all personal signals, URLs, keys, and identifiers**. |
| **15** | Time-Horizon Lens (`Intraday` ↔ `5-Year Thesis` / `30d Consistency`) | **ADOPT** | L0 Simple | Phase 5 / 7 | Switches quantitative comparator window (`1D` / `30D baseline` / `90D` / `1Y+`) across compatible widgets. Strictly descriptive (no advisory "conviction" projections — obeys `WDG-02` finance denylist). |
| **16** | Brain-Dump Scratchpad Trap (`N` shortcut) | **ADAPT** | L2 Studio | M2 | Lightweight ephemeral capture tray that emits a local `note.capture` signal or deep-links into the user's connected task/calendar app — never becomes a full task manager (PRD §4.3). |
| **17** | 1-Click Mute Topic for 24h (`mutedTopics`) | **ADOPT** | L0 Simple | Phase 5 | Extends `BOARD-05` mute/snooze from widget-level to **topic / tag / entity snooze** (`24h` / `7d` / `Until unmuted`) with visible unmute chips in the Calm Shelf and Tuning Drawer + 30 s undo. |
| **18** | Triage Batch Decision + AI Email Reply Tone | **ADAPT** | L0 Simple | Phase 5 / 6 | **Adopt** batch-snooze / batch-acknowledge on WidgetHub's own alert/status-list cards. **Reject** built-in email reply composer & tone picker (PRD §4.3: deep-link out to mail client instead). |
| **19** | Intentional Scroll Friction (`Mindful Gate`) | **ADOPT** | L1 Tuned | Phase 5 (and Alpha) | Replaces infinite scroll in expanded topic collections with finite batches + deliberate `Load N more` control (`DESIGN.md` §7 & P1). |
| **20** | Cross-Domain IF/THEN Action Recipes | **ADOPT** | L2 Studio | Phase 5 / 6 | Declarative deterministic rules in `packages/core/src/rules` solving PRD §2.1 **F2** (cross-domain synthesis): e.g., *Rain during outdoor event → promote combined alert*; *Asset > 2.5σ → surface linked news*. External write actions always require user confirmation. |
| **4A** | Density Selector (`Editorial / Compact / Headlines`) | **ADOPT** | L0 Simple | Phase 5 | Maps directly to `DESIGN_SYSTEM.md` Density tiers: **Comfortable** (default) · **Compact** (−25% padding, −1 step) · **Ambient** (Hero + 2). |
| **4B** | Module Visibility Toggles | **ADOPT** | L0 Simple | Phase 5 | Maps to per-board Life-Area scope filters and widget shelving. |
| **4C** | Cross-Domain Overlap Highlighting | **ADOPT** | L1 / L2 | Phase 5 / M2 | Highlights cross-source causal/temporal overlaps (feeds PRD S3 Lens & Why overlay) using flat hairlines / double rims per `DESIGN.md` (zero neon glows). |
| **21** | Attention Budget Meter (`15m / 30m / 60m`) | **ADOPT** | L0 / L1 | Phase 6 | Operationalizes **P1** (session ceiling guardrail). Tracks local on-device dwell time, renders via Lumen Bullet/Arc Meter with user's daily cap as comparator, and gently shelves non-essential streams when cap is reached. |
| **22** | Signal-to-Noise Ratio (SNR) Readout | **ADAPT** | L1 / L2 | Phase 6 | **Fake formula rejected.** Replaced with real, auditable local telemetry: **Hero Precision** (`👍 / total`, target ≥ 70%), **Alert Worth-It Rate**, and **Calm-Shelf Filtration Ratio**. |
| **23** | Rapid Keyboard Triage (`J / K / S / X`) | **ADOPT** | L0 / L2 | Phase 5 | Unifies keyboard navigation with existing shortcuts (`?`/`W` Why, `⌘K` Palette, `P` Privacy, `J`/`K` or Arrows step, `S` save, `M` mute/snooze, `Enter` open, `Esc` close). |
| **24** | Focus-to-Impact Daily Receipt | **ADAPT** | L1 Tuned | Phase 6 / 8 | Reframed as a plain, unexcited **Daily / Weekly Factual Recap** (time spent vs. budget, anomalies surfaced, alerts resolved, items saved) exportable as snapshot/Markdown. Zero flattery, zero streaks. |
| **25** | Low-Battery / Burnout Recovery Switch | **ADOPT** | L0 Simple | Phase 5 | Reframed as **Quiet / Essential-Only Mode**: 1-click collapse to Ambient density (Hero + next deadline + T0 alerts), 10-tick dwell, `30s Orient` bandwidth, T1–T3 held, single `Restore board` action. |
| **5A** | Web Audio Focus Synth (Brown Noise / Rain / Drone) | **DEFER** | L2 Studio | M2 (lazy plugin) | Pure Web Audio, zero external files, strictly user-initiated (never autoplay). Kept out of M1 web-alpha main bundle so it adds **0 B** to the 180 KB gzip ceiling. |

---

## 3. Progressive Disclosure Architecture (L0 → L3)

WidgetHub serves a 14-year-old, a busy operator, and a 79-year-old from one artifact (PRD §5.1, §12.2). Therefore, tuning controls are **never dumped as a 25-knob panel by default**. Every outcome reachable at L2 remains reachable at L0 through simpler affordances (`ONB-03`).

```text
L0 Simple (Day 0 — Default)
├── Quick Modes:      [Orient] [Focus] [Essential Only]
├── Protection:       Privacy Curtain (P) · Alert Contract (Emergencies / Important / All)
├── Reading Comfort:  Bandwidth (30s / 2m / 10m) · Density (Comfortable / Compact / Ambient)
├── Horizon Lens:     Today ↔ 30-Day Baseline ↔ Long-Horizon
├── Direct Agency:    Pin · Mute 24h (widget or topic) · Snooze · Source On/Off · Save (S) · Undo (30s)
└── Feedback:         Hero Verdict (👍 / 👎, ≤ 1/day) · Alert Worth-It

L1 Tuned (Unlocked at Day 7 or first manual pin — "Adjust what matters" Drawer)
├── Plain Sliders:    Surprises ↔ Deadlines · Breaking ↔ Evergreen · Quiet ↔ Complete
├── Diet Hygiene:     Source Diversity / Counter-Perspective Floor · Drop Cap · Calm Headlines · Mindful Gate
├── Rhythm:           Chronotype Schedule (Morning / Midday / Evening presets)
├── Motion & Sight:   Sensory Governor (Standard / Still / Texture-First) · Attention Budget Cap
├── Output:           Saved Digest (Markdown / Snapshot) · Factual Weekly Recap
└── AI Background:    Autonomy Selector (Off / Suggest) · Daily Proposal Card (≤ 1/day) · Tuning Ledger

L2 Studio (Explicit opt-in or ⌘\ — Full Tuning Studio, 5 Tabs)
├── Engine Weights:   7-Term Salience Inspector (wD..wQ clamped ±0.08) + Per-Knob User Lock 🔒
├── Intake Fine-Tune: Indie vs. Institutional Fader · Source Tier Filter · Intentional Source Gate
├── Automation:       Cross-Domain IF/THEN Recipes · Local Context Doorway Triggers · Refresh Cadence
├── Sovereignty:      WH-TUNE-v1 Profile Import/Export · Rapid Keyboard Triage (J/K/S/X) · Latched Why (W)
└── AI Background:    Auto-Tune Within Guardrails (explicit opt-in) · Full Ledger Diff & Rollback

L3 Developer (Explicit opt-in)
├── Replay Sandbox:   "Simulate last 30 days with these dials" (shows hero-precision diff before apply)
├── Raw Contracts:    SalienceProfile + TuningProfile JSON inspector · Raw Signal Inspector (?view=inspector)
└── Custom Rules:     Declarative rule & metric derivation expressions
```

### L0-to-L2 Outcome Equivalence Guarantee (`ONB-03`)
| L2 Studio Control | Equivalent L0 Simple Path |
|---|---|
| Adjust `wD` / `wH` / `wQ` salience weights | Tap 👍 / 👎 on Hero or pick a preset (*Orient* / *Focus*) |
| Configure Cross-Domain Recipe | Accept a 1-tap suggested cross-domain link on the relevant card |
| Edit Chronotype Schedule | Switch mode manually once; L1 suggests saving the time window after 3 repeats |
| Adjust Drop Cap / Mindful Gate | Tap "Show fewer" or switch Bandwidth to `30s Orient` |
| Edit Refresh Velocity | Toggle "Keep my layout still" from the first reflow narration (`BOARD-09`) |

---

## 4. Canonical Data Model & Pure-TS Core Contracts

All tuning types and resolution logic live in a new pure-TS module **`packages/core/src/tuning/`** (zero runtime deps, no DOM/I/O, strict `exactOptionalPropertyTypes`, injected `Clock`).

### 4.1 `TuningProfile` (Serializable, Sync-Ready via Yjs CRDT in M2)

```typescript
// packages/core/src/tuning/types.ts

export type DisclosureLevel = 'L0' | 'L1' | 'L2' | 'L3';
export type TuningPresetId = 'orient' | 'focus' | 'markets' | 'culture' | 'essential' | 'custom';
export type BandwidthDepth = 'orient_30s' | 'brief_2m' | 'deep_10m';
export type DensityMode = 'comfortable' | 'compact' | 'ambient';
export type HorizonLens = 'intraday' | 'baseline_30d' | 'long_horizon';
export type SensoryMode = 'standard' | 'still' | 'texture_first';
export type InterruptPreset = 'emergencies_only' | 'important' | 'keep_me_posted';
export type ScrollFrictionMode = 'finite' | 'mindful_gate';
export type AiAutonomyMode = 'off' | 'suggest' | 'auto_guarded';
export type ChronotypeId = 'early' | 'midday' | 'late' | 'manual';

/** Bounded salience weight offsets — PRD §7.2 enforces |delta| <= 0.08 on every term. */
export interface SalienceWeightOffsets {
  readonly wD: number; // Deviation     (global 0.30, clamped [-0.08, +0.08])
  readonly wH: number; // Horizon       (global 0.26, clamped [-0.08, +0.08])
  readonly wA: number; // Actionability (global 0.14, clamped [-0.08, +0.08])
  readonly wV: number; // Volatility    (global 0.10, clamped [-0.08, +0.08])
  readonly wF: number; // Affinity      (global 0.12, clamped [-0.08, +0.08])
  readonly wN: number; // Novelty       (global 0.08, clamped [-0.08, +0.08])
  readonly wQ: number; // Quietude      (global 0.18, clamped [-0.08, +0.08])
}

/** Knobs explicitly locked by the user — background tuning (Loop 1 & Loop 2) MUST NEVER mutate these. */
export type LockableKnobKey =
  | 'salienceOffsets'
  | 'bandwidth'
  | 'density'
  | 'sensory'
  | 'interruptPreset'
  | 'halfLifeHours'
  | 'diversityFloorPct'
  | 'indieBias'
  | 'dropCap'
  | 'attentionBudgetMin'
  | 'horizonLens'
  | 'chronotype';

export interface IntakeTuning {
  readonly halfLifeHours: number;           // 24..168 (default 72 — feeds Quietude denominator)
  readonly diversityFloorPct: number;       // 0..50   (distinct publisher / counter-perspective share)
  readonly indieBias: number;               // 0..100  (0 = institutional, 50 = balanced, 100 = independent)
  readonly dropCap: 3 | 5 | 10 | 'all';     // max visible rows per collection/list widget
  readonly calmHeadlines: boolean;          // deterministic cleanup (M1) / grounded AI rewrite (M3)
  readonly scrollFriction: ScrollFrictionMode;
  readonly intentionalGate: {
    readonly enabled: boolean;
    readonly gatedSourceIds: readonly string[];
    readonly releaseCondition: 'focus_block_end' | 'manual_release';
  };
}

export interface AttentionTuning {
  readonly density: DensityMode;
  readonly bandwidth: BandwidthDepth;
  readonly horizonLens: HorizonLens;
  readonly sensory: SensoryMode;
  readonly interruptPreset: InterruptPreset;
  readonly refreshMultiplier: 0.5 | 1 | 2 | 'manual';
  readonly attentionBudgetMin: 15 | 30 | 60 | null; // null = no daily cap
  readonly privacyCurtainActive: boolean;
  readonly essentialOnlyActive: boolean;
  readonly rapidKeyboardTriage: boolean;
}

export interface ChronotypeWindow {
  readonly id: string;
  readonly label: string;
  readonly startHourLocal: number;          // 0..23 in user's IANA timezone
  readonly endHourLocal: number;            // 0..23
  readonly presetId: TuningPresetId;
}

export interface TuningProfile {
  readonly schemaVersion: 1;
  readonly profileId: string;
  readonly disclosureLevel: DisclosureLevel;
  readonly activePreset: TuningPresetId;
  readonly salienceOffsets: SalienceWeightOffsets;
  readonly intake: IntakeTuning;
  readonly attention: AttentionTuning;
  readonly chronotype: ChronotypeId;
  readonly schedule: readonly ChronotypeWindow[];
  readonly aiAutonomy: AiAutonomyMode;
  readonly lockedKnobs: readonly LockableKnobKey[];
  readonly updatedAt: string;               // ISO 8601 from injected Clock
}
```

### 4.2 Cross-Domain Recipes & Context Doorway Triggers

```typescript
// packages/core/src/tuning/recipes.ts

export type RecipeCondition =
  | { readonly kind: 'weather_calendar_overlap'; readonly precipProbMin: number; readonly windowHours: number }
  | { readonly kind: 'metric_anomaly_cross_link'; readonly streamKey: string; readonly minSigma: number; readonly promoteTag: string }
  | { readonly kind: 'focus_window_active'; readonly calendarKeyword?: string };

export type RecipeAction =
  | { readonly kind: 'promote_synthesis_card'; readonly targetStreamKeys: readonly string[]; readonly priorityBoost: number } // bounded <= 0.15
  | { readonly kind: 'apply_tuning_overlay'; readonly overlay: Partial<Pick<AttentionTuning, 'density' | 'bandwidth' | 'interruptPreset' | 'privacyCurtainActive'>> }
  | { readonly kind: 'shelve_source_group'; readonly sourceIds: readonly string[] };

export interface CrossDomainRecipe {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly condition: RecipeCondition;
  readonly action: RecipeAction;
  readonly requiresConfirmation: boolean;   // MUST be true for any external deep-link / calendar suggestion
}

export type ContextTriggerKind =
  | 'time_of_day'           // M1 Web — e.g. 22:00 Wind-Down
  | 'attention_budget_hit'  // M1 Web — daily browsing budget reached
  | 'idle_return'           // M1 Web — returning after > 4h away
  | 'os_focus_mode'         // M2 Desktop / M3 Mobile
  | 'network_ssid';         // M2 Desktop (e.g. public Wi-Fi -> Privacy Curtain ON)

export interface ContextDoorwayTrigger {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly triggerKind: ContextTriggerKind;
  readonly params: Readonly<Record<string, string | number | boolean>>;
  readonly action: RecipeAction;
}
```

### 4.3 Immutable `TuningLedger` & Shareable Profile Codec (`WH-TUNE-v1`)

```typescript
// packages/core/src/tuning/ledger.ts

export type TuningActor =
  | 'user'
  | 'preset'
  | 'chronotype_schedule'
  | 'doorway_trigger'
  | 'deterministic_calibrator'
  | 'ai_proposal_accepted'
  | 'ai_auto_guarded';

export interface TuningChangeDiff {
  readonly path: string;           // e.g. "salienceOffsets.wH" or "attention.bandwidth"
  readonly before: unknown;
  readonly after: unknown;
}

export interface TuningLedgerEntry {
  readonly id: string;             // ULID via injected Clock/Rng
  readonly createdAt: string;      // ISO 8601
  readonly actor: TuningActor;
  readonly reason: string;         // plain language, <= 140 chars
  readonly evidenceSummary?: string;
  readonly proposalId?: string;
  readonly diffs: readonly TuningChangeDiff[];
  readonly revertedByEntryId?: string;
}
```

- **Shareable Profile Codec (`WH-TUNE-v1:...`):** Encodes a strict allowlisted subset (`activePreset`, `salienceOffsets` clamped `±0.08`, `intake` minus `gatedSourceIds`, `attention` minus `privacyCurtainActive`, `chronotype`). On import, a hand-rolled validator in `packages/core/src/tuning/codec.ts` clamps every number, rejects unknown fields, previews the exact diff to the user before applying, and records a reversible `TuningLedgerEntry`. Zero personal data, zero source URLs, zero credentials ever enter the string.

---

## 5. Mathematical & Engine Integration (`packages/core`)

To honor **P4 (*Explainable before clever*)**, every user-facing slider maps cleanly and transparently onto the deterministic salience pipeline (`docs/ENGINE.md`):

### 5.1 Plain-Language L1 Sliders → Bounded Salience Offsets

L1 users never see raw weight names (`wD`, `wH`, `wQ`). Three plain-language sliders (`-100 .. +100`, default `0`) compile deterministically via a pure function `resolveSalienceWeights(baseProfile, tuningProfile)`:

| L1 Plain-Language Slider | Underlying Engine Mapping | Hard Clamp |
|---|---|---|
| **Surprises ↔ Deadlines** (`s ∈ [-1, +1]`) | `ΔwD = -0.06 · s`, `ΔwH = +0.06 · s` (negative = favor anomalies/deviations; positive = favor upcoming deadlines) | Each weight delta strictly clamped to `[-0.08, +0.08]` |
| **Breaking ↔ Evergreen** (`h ∈ [24h, 168h]`, default `72h`) | Replaces Quietude decay denominator `72` with `h` (`Q = min(1, hoursSinceChange / h)`) and nudges `ΔwN = +0.04 · (72 - h) / 48` (clamped `±0.04`) | `h ∈ [24, 168]`, `ΔwN ∈ [-0.04, +0.04]` |
| **Quiet ↔ Complete** (`q ∈ [-1, +1]`) | Adjusts Quietude weight `ΔwQ = -0.06 · q` (more negative `q` = widgets recede faster to calm shelf) and adjusts display-floor threshold `0.16 - 0.04 · q` | `ΔwQ ∈ [-0.08, +0.08]`, floor ∈ `[0.12, 0.22]` |

### 5.2 Attention & Protection Knobs → Damping, Solver, Forms, Alerts

| Tuning Knob | Exact Pipeline Stage Affected | Deterministic Behavior |
|---|---|---|
| `sensory === 'still'` | **Stage 4 Damping** | Extends dwell from `2 → 10` ticks, reduces move budget `3/hr → 1/hr`, forces cross-fade (exact PRD §7.4 #5 contract). |
| `essentialOnlyActive === true` | **Stage 4 + Stage 5 + Alerts** | Forces `density: 'ambient'` (Hero + next time-bound widget only), `bandwidth: 'orient_30s'`, dwell `10` ticks, holds T1–T3 alerts in quiet queue; T0 remains live. |
| `density` | **Stage 5 Solver + Forms** | Sets widget padding & tier caps (`comfortable` default; `compact` −25% padding; `ambient` max 3 visible). Drives `ladder(formId, tier)` cleanly — never illegible. |
| `horizonLens` | **Stage 1/2 Metrics & Forms** | Selects active `ComparatorSpec` period (`1D` prior period vs. `30D` segmented baseline vs. `90D+` long-horizon baseline) passed into `@widgethub/forms`. |
| `interruptPreset` | **Phase 6 Alert Pipeline** | `emergencies_only` → T0 only; `important` → T0 + T1 (20-min bundle); `keep_me_posted` → T0 + T1 + T2. Held alerts increment the visible `N held` quiet-queue chip and write an audit log (never silent drop). |
| `privacyCurtainActive` | **Phase 5 UI & Forms Renderer** | Masks `SignalValue` kinds `money`, `text`, `ref`, and flagged private streams via structural redaction (`••••`) in both SVG `FormTree` text nodes and `TableTwinView` cells + `aria-label`. |
| `mutedTopics` | **Stage 3 Score Override** | Any widget/item tagged with an active muted topic receives `S := min(S, SHELF_CEILING)` until `expiresAt` (24h/7d/indefinite) — **except** when a T0 alert is attached. |
| `attentionBudgetMin` | **Phase 6 Local Dwell Tracker** | Counts active foreground dwell on non-essential reading streams. At 100%, gently transitions non-critical streams to the calm shelf with a neutral note (`Daily reading budget reached (30/30m) — [Extend 15m]`). |

### 5.3 Explainability Integration ("Why Is This Here?")
Whenever a tuning control or recipe influences a widget's placement, the Phase 5 **Why Overlay (`?` / `W`)** explicitly names it from the real decomposition:
- *"Surfaced because your **Deadlines** slider boosted an event in 35 minutes."*
- *"Shelved because **Tech news** is muted until tomorrow at 09:00 (`[Unmute]`)."*
- *"Promoted by your **Rain + Outdoor Run** recipe (`[Inspect rule]`)."*

---

## 6. AI Background Tuning Architecture

WidgetHub's AI Background Tuning is engineered as a **two-tier system** so the product gets smarter from Week 2 even with **zero cloud AI** (M1/M2), and gains high-level behavioral synthesis in M3 without ever sacrificing determinism, privacy, or user sovereignty.

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                     LOCAL SIGNAL & INTERACTION STORE                       │
│  signals · metric_sample · baseline · hero_verdicts · alert_verdicts ·     │
│  dwell_sessions · mutes/snoozes · tuning_ledger                            │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │
          ┌─────────────────────┴─────────────────────┐
          ▼                                           ▼
┌─────────────────────────────────────┐ ┌────────────────────────────────────┐
│ LOOP 1: DETERMINISTIC CALIBRATOR    │ │ LOOP 2: AI BACKGROUND TUNER (M3)   │
│ (packages/core — M1/M2, Offline)    │ │ (services/ai — Optional, Async)    │
│ • Affinity EWMA (21-day half-life)  │ │ • Input: aggregated local stats    │
│ • Hero-verdict weight calibration   │ │   ONLY (zero raw PII/message text) │
│   (grid/coordinate search over      │ │ • Emits schema-validated           │
│   last 30d local replay, ±0.08 max) │ │   TuningProposal JSON              │
│ • Chronotype open-hour clustering   │ │ • Post-validator checks:           │
│ • Anti-filter-bubble floor (>2.5σ)  │ │   - zero hallucinated numbers      │
│ • Replay non-regression check       │ │   - target knob NOT user-locked    │
└─────────────────┬───────────────────┘ │   - delta within hard bounds       │
                  │                     │   - zero tool/write permissions    │
                  │                     └─────────────────┬──────────────────┘
                  └───────────────────┬───────────────────┘
                                      ▼
                    ┌───────────────────────────────────┐
                    │       TUNING PROPOSAL GATE        │
                    │  Autonomy: Off | Suggest | Auto   │
                    │  • Off:     drop all proposals    │
                    │  • Suggest: ≤ 1 card/day, manual  │
                    │             [Apply] / [Dismiss]   │
                    │  • Auto:    ≤ ±0.03/wk, idle-only │
                    │             apply + next-open     │
                    │             narration + 1-click   │
                    │             undo                  │
                    └─────────────────┬─────────────────┘
                                      ▼
                    ┌───────────────────────────────────┐
                    │     IMMUTABLE TUNING LEDGER       │
                    │  SQLite table + 30s undo + full   │
                    │  diff history + lock-knob action  │
                    └───────────────────────────────────┘
```

### 6.1 Loop 1 — Deterministic Local Background Calibrator (Ships in Phase 4 & 6)
Runs inside the existing engine Web Worker on an idle/overnight cadence (strictly outside active focus windows). Zero network, zero LLM cost, 100% reproducible:

1. **Affinity Learning (`PRD §7.7`):**
   - Positive signals: viewport dwell `> 1.2 s`, widget expansion, deep-link follow, save (`S`), hero 👍.
   - Negative signals: rapid dismiss (`X`), repeated snooze, hero 👎.
   - Updates `Affinity(w)` via exponential moving average with a **21-day half-life**.
2. **Local Weight Calibration (Post-Day-14, Guarded by Local Replay):**
   - Once a user has accumulated `≥ 14` days of data and `≥ 10` hero verdicts (👍/👎), a tiny deterministic coordinate search evaluates bounded candidate offsets (`step = 0.01`, total `|offset| ≤ 0.08`) against the user's own local labeled history.
   - A candidate offset is **accepted as a proposal** ONLY if:
     - It improves local hero precision by `≥ +0.03` (3 percentage points) with **zero regression** on T0/T1 anomaly recall.
     - It touches zero knobs in `profile.lockedKnobs`.
3. **Chronotype Pattern Detector:**
   - Buckets local board-open timestamps into 3 windows (morning/midday/evening) over 14 days. If a user manually switches presets (`Orient` → `Focus` → `Quiet`) at a consistent hour `≥ 4` times in 7 days, Loop 1 emits a deterministic proposal: *"You switched to Focus around 09:00 four times this week. Schedule this window automatically?"*
4. **Hard Anti-Filter-Bubble Invariant (`ENG-08` / `WH-012`):**
   - Whenever `Deviation(w, t) > 2.5σ` OR an attached alert is `T1+`, Affinity's negative contribution is **hard-floored at `0`** inside `packages/core/src/salience`. Required property test in CI.

### 6.2 Loop 2 — Grounded AI Background Tuner (Ships in M3 AI Layer)
Extends PRD §20 strictly under the rule **"AI narrates and proposes; it never arranges and never gates."**

#### Structured Input Fact Packet (Privacy & Prompt-Injection Safe)
The AI tuner **never** sees raw email bodies, calendar titles, RSS headlines, wallet addresses, or transaction merchants. It receives **only** a pre-computed numeric/categorical behavioral summary (`TuningObservationPacket`):
- Per-life-area counts over the last 14 days: opens, median dwell seconds, mutes/snoozes, hero 👍/👎 counts, calm-shelf expansions.
- Alert statistics: delivered count by tier, worth-it rate by tier, quiet-hour dismissals.
- Attention budget overruns (days over cap vs. total days) and active preset distribution by hour bucket.
- Current `TuningProfile` values and `lockedKnobs` list.

#### Structured Output Contract (`TuningProposal`)
```typescript
// packages/core/src/tuning/proposal.ts

export type ProposalKind =
  | 'salience_weight_nudge'
  | 'chronotype_schedule'
  | 'interrupt_preset'
  | 'drop_cap_adjust'
  | 'bandwidth_default'
  | 'cross_domain_recipe_suggest'
  | 'topic_snooze_suggest';

export interface TuningProposal {
  readonly id: string;                       // ULID
  readonly createdAt: string;
  readonly source: 'deterministic_calibrator' | 'ai_tuner';
  readonly kind: ProposalKind;
  readonly targetKnob: LockableKnobKey;
  readonly diffs: readonly TuningChangeDiff[];
  readonly headline: string;                 // <= 60 chars, sentence case, plain tone
  readonly reason: string;                   // <= 140 chars, 9th-grade reading level
  readonly evidenceFacts: readonly string[]; // exact pre-computed facts from input packet
  readonly confidence: number;               // 0..1; proposals < 0.75 are dropped
  readonly status: 'pending' | 'applied' | 'auto_applied' | 'dismissed' | 'suppressed_forever';
}
```

#### Post-Generation Validator (Enforced in Code — Rejects Non-Compliant Output)
Mirroring PRD §20.2's Brief validator, every AI-generated `TuningProposal` passes 6 mandatory code checks before reaching the UI or ledger:
1. **Schema validity:** Strict JSON parse + field length caps (`headline ≤ 60`, `reason ≤ 140`).
2. **No hallucinated numbers:** Every numeral extracted from `headline`, `reason`, and `evidenceFacts` MUST appear in the input `TuningObservationPacket`. Any mismatch drops the proposal.
3. **Hard numeric bounds:** Any salience weight offset MUST satisfy `|offset| ≤ 0.08` (and `≤ ±0.03` per single proposal); no proposal may modify T0 alert rules, disable Privacy Curtain, or lower contrast/accessibility settings.
4. **User-lock immunity:** If `targetKnob ∈ profile.lockedKnobs` or `kind` was marked `suppressed_forever`, the proposal is rejected silently.
5. **Tone & advisory denylist:** Rejects directive/flattering phrasing ("Great job!", "You should invest…", "Don't miss out").
6. **Rate limit:** At most **1 pending proposal surfaced per day** (never a notification interrupt — shown calmly inside the Tuning Drawer badge or weekly check-in).

#### Three User-Selectable Autonomy Modes
| Mode | Default? | What Happens | User Control |
|---|---|---|---|
| **`Off`** | When AI is disabled | Zero AI proposals; only user manual tuning (+ optional local Affinity EWMA) runs. | Zero nagging to turn on (PRD §20.4). |
| **`Suggest`** | **Yes** (when AI enabled) | Up to 1 `TuningProposal` card/day inside Tuning Drawer with `[Show evidence]` `[Apply]` `[Dismiss]` `[Lock this knob]`. Always carries persistent **"AI-suggested"** label. | Nothing changes until user taps **Apply**. |
| **`Auto-Tune Within Guardrails`** | No (L2 explicit opt-in) | Bounded micro-nudges (`≤ ±0.03/week`, cumulative `≤ ±0.08`, non-safety knobs only) apply **only during idle/overnight boundary** (Focus Lock respected). Next morning shows a 1-line ledger note with `[Undo]` and `[Lock knob]`. | 1-click rollback via `TuningLedger`; disabling reverts or keeps per user choice. |

---

## 7. Visual & UX Integration (Strictly Retaining `DESIGN.md` & Lumen Ethos)

All visual tokens, typography, and motion rules from `docs/antigravity/` are discarded. Every tuning control is styled natively for the surface it lives on:

### 7.1 On the Alpha Orbit Surface (`apps/web/public/alpha/**`, Governed by `DESIGN.md`)
- **Palette:** Strictly Midnight `#101521` navigation plane, Oat `#EDECE2` text, Slate `#AAB9CF` supporting copy, Deep Slate `#303D53` 1px hairlines, Steel `#798BA8` 3px focus outline with 4px gap, Paper `#EDECE2` reading plane, and Crimson-Orange `#FF5036` reserved **exclusively** for primary CTA & verified change underline. Zero gradients, zero drop shadows, zero translucent blur overlays, zero looping animations.
- **Typography:** Source Sans 3 (400 regular explanations, 600 semibold facts & controls), sentence case, tabular figures on aligned numeric readouts.
- **Entry Point:** Add a single underlined secondary control **`Tune`** in the masthead beside `Choose interests` (and keyboard shortcut `T`), opening a flat, hairline-bordered **Tuning Drawer** (using the existing `<dialog id="sheet">` or side drawer pattern — square corners, 44px+ touch targets).
- **Alpha-Scoped Tuning Controls (no dead/fake knobs — every control works on real alpha state):**
  1. **Reading Depth (`30s Orient` / `2m Brief` / `10m Deep`)** — controls headline-only vs. summary vs. expanded context in the detail column.
  2. **Source Diversity Floor (`0%`–`50%`)** & **Half-Life (`Latest` ↔ `Durable`)** — deterministically re-ranks `briefing.js` stories while preserving spatial stability (queued until focus idle per `DESIGN.md` §5!).
  3. **Drop Cap (`3` / `5` / `All`)** & **Mindful Gate** — caps related items & expanded collections with finite paging.
  4. **Essential-Only / Quiet Switch** & **Privacy Curtain (`P`)** — hides secondary strips / masks sensitive figures cleanly.
  5. **24h Topic Mute** (button on story rows + unmute chips in drawer) & **Saved Digest Export** (Markdown download of saved stories).
  6. **Profile Code (`WH-TUNE-v1:...`)** — Copy & Paste import/export of alpha tuning settings.

### 7.2 On the Canonical Product Board (`apps/web/src/**`, Governed by `docs/DESIGN_SYSTEM.md`)
- **Color & Token Purity:** 100% `--wh-*` CSS custom properties across all 4 validated Lumen surfaces (`lumen-light`, `lumen-dark`, `paper-light`, `carbon-dark`). Passes `pnpm validate:palette` with zero raw-color hits and zero exemptions added.
- **Forms Reuse:** Telemetry controls render through `@widgethub/forms` rather than bespoke charts:
  - **Attention Budget** → Lumen `bullet` or `arc-meter` (lighter ramp step track, never gray; comparator = daily cap).
  - **Hero Precision & Alert Worth-It Rate** → Lumen `stat-tile` or `sparkline` (comparator = 70% target / prior 14d).
  - **Tuning Weight Offsets** → horizontal diverging bar around `0` (using `--wh-diverging-mid` neutral gray midpoint).
- **Motion & Stability:** Strictly Lumen `150 ms` state / `220 ms` layout / `320 ms` board with `cubic-bezier(0.2, 0, 0, 1)`. Zero looping animations; `prefers-reduced-motion` and `sensory: 'still'` collapse transitions to instant/cross-fade.
- **Keyboard & Command Palette Parity (`BOARD-07`, `A11Y-02`):**
  - Every tuning action (`Toggle Privacy Curtain`, `Switch Preset`, `Set Bandwidth`, `Toggle Essential-Only Mode`, `Open Tuning Drawer`, `Review AI Proposals`, `Undo Last Tuning Change`, `Mute Topic 24h`, `Export Profile Code`, `Open Saved Digest`) is registered in the central `CommandRegistry` powering `⌘K`. CI's zero-orphan-action gate verifies 100% parity.
  - Full WCAG 2.2 AA compliance (axe zero serious/critical, 200% text zoom, visible focus rings, screen-reader polite announcements only for explicit user actions — silent during background calibration).

---

## 8. Phased Implementation Roadmap & File Touchpoints

This plan slots cleanly into WidgetHub's existing GSD roadmap without breaking package boundaries (`tools/boundary-rules.cjs`) or the **180 KB gzip** web main-bundle ceiling (`perf-budgets.json`).

### Track A — Alpha Orbit Surface Enhancement (Standalone, Anytime After Phase 3)
*Files:* `apps/web/public/alpha/index.html`, `orbit.css`, `board.js`, `briefing.js` (zero `@widgethub/*` imports; stays isolated under `docs/alpha-demo-design.md`).
- Implement `localStorage['wh_alpha_tuning_v1']` state model (Reading Depth, Half-Life, Diversity Floor, Drop Cap, Mindful Gate, Essential-Only, Privacy Curtain `P`, 24h Muted Topics, Saved Digest Markdown export, `WH-TUNE-v1` code).
- Wire `Tune` masthead button + flat `DESIGN.md`-compliant drawer; apply Focus Lock so background refreshes never shift active reading targets.
- Verify against `DESIGN.md` §7 checklist (mouse, touch, keyboard, reduced-motion, 360px phone, zero gradients/shadows/loops).

### Track B — Product Core & Store Integration (Phases 4, 5, 6, 8 + M2/M3)

#### Phase 4 — Salience Engine (`packages/core` + `packages/store`)
- **New `packages/core/src/tuning/` module (zero runtime deps, 100% pure TS):**
  - `types.ts` — `TuningProfile`, `SalienceWeightOffsets`, `LockableKnobKey`, `TuningPresetId`, defaults & presets (`orient`, `focus`, `markets`, `culture`, `essential`).
  - `resolve.ts` — `resolveSalienceWeights(base, tuning)` with hard `±0.08` clamping, Quietude `halfLifeHours` injection, `mutedTopics` ceiling override, `essentialOnlyActive` / `still` damping overrides.
  - `recipes.ts` — pure deterministic evaluator for `CrossDomainRecipe[]` and `ContextDoorwayTrigger[]`.
  - `calibrator.ts` — **Loop 1 Deterministic Local Calibrator**: Affinity EWMA (21d half-life), anti-filter-bubble guard (`> 2.5σ` & `T1+` floor = `0`), chronotype window detector, bounded local-replay weight proposer.
  - `ledger.ts` — pure diff generator & rollback reducer for `TuningLedgerEntry`.
  - `codec.ts` — `encodeTuningCode` / `decodeTuningCode` (`WH-TUNE-v1:...`) with strict allowlist validation & clamping.
  - `*.test.ts` — ≥ 95% branch coverage (`QUAL-03`), `fast-check` property tests proving: (1) offsets never exceed `±0.08`, (2) locked knobs are never mutated by calibrator, (3) `> 2.5σ` anomaly is never suppressed by Affinity, (4) `WH-TUNE-v1` round-trip strips all PII/unknown fields, (5) zero `Date.now()`/`Math.random()` (enforced by existing GritQL rule).
- **Store migration v3 (`packages/store/src/schema/v3.ts` + `repo/tuning.ts`):**
  - Tables: `tuning_profile`, `tuning_ledger` (append-only with `reverted_by_entry_id`), `tuning_proposal`, `muted_topic` (`expires_at`), `action_recipe`, `attention_session`.
  - Pre-migration backup & rollback tested under `packages/store/src/__tests__/migration.test.ts`.

#### Phase 5 — Board UI & Control Surface (`apps/web/src/tuning/` + `apps/web/src/board/`)
- **L0 Controls (inline on board chrome — lightweight, main-bundle-safe):**
  - Quick Mode switcher (`Orient` / `Focus` / `Essential Only`), Privacy Curtain (`P`, structural redaction + ARIA masking), Bandwidth Depth (`30s` / `2m` / `10m`), Density, Time-Horizon Lens, Per-card 24h Topic Mute + 30 s Undo toast, Rapid Keyboard Triage (`J/K/S/X` + `?`/`W` + `⌘K`).
- **L1 Tuning Drawer & L2 Tuning Studio (`React.lazy()` code-split chunk!):**
  - **Critical bundle-budget rule:** Because `web-main-bundle-gzip` is already at 77.5% of the 180 KB ceiling, `TuningDrawer`, `TuningStudio` (5 tabs), `SavedDigestModal`, and `ProfileCodeModal` **MUST be dynamically imported (`React.lazy`)** so they add **~0 KB** to `main-*.js` until the user opens tuning.
  - Plain-language L1 sliders (*Surprises ↔ Deadlines*, *Breaking ↔ Evergreen*, *Quiet ↔ Complete*) + Chronotype Schedule + Sensory Governor + `TuningLedger` history with 1-click Undo & per-knob Lock (`🔒`).
  - Why Overlay integration: surfaces active tuning offsets, muted topics, and triggered cross-domain recipes in plain language.

#### Phase 6 — Interruption & Honest Measurement (`packages/core/src/rules` + `apps/web/src/alerts/`)
- Wire `interruptPreset` (`emergencies_only` / `important` / `keep_me_posted`) into token-bucket alert budgets (`ALERT-01..05`).
- Add visible **`N held` quiet-queue indicator** for suppressed/bundled alerts with 1-click inspection.
- Implement local **Attention Budget Tracker** (`15m` / `30m` / `60m`) rendered via `@widgethub/forms` `bullet` / `arc-meter`.
- Replace synthetic SNR with real **Hero Precision**, **Alert Worth-It Rate**, and **Calm-Shelf Ratio** cards + plain **Daily/Weekly Factual Recap**.
- Wire Loop 1 Deterministic Calibrator proposals into the Tuning Drawer and gate all weight changes through the replay-corpus runner (`≤ 3`-point hero-precision regression fails CI, `QUAL-02`).

#### Phase 8 — Onboarding & Progressive Disclosure (`apps/web/src/onboarding/`)
- Onboarding Step 4 sets `interruptPreset` (3 plain-language alert presets) before any alert can fire (`ONB-02`).
- Enforce `disclosureLevel` progression: Day 0 starts at `L0 Simple` (zero grid editing, zero thresholds, zero 25-knob wall); unlocks `L1 Tuned` at Day 7 or first pin; `L2 Studio` via explicit Settings opt-in or `⌘\`; `L3 Developer` via explicit opt-in (`ONB-03`).

#### M2 & M3 — Desktop Triggers, Sync & Loop 2 AI Background Tuner
- **M2 (Tauri Desktop + Yjs E2EE Sync):**
  - Sync `TuningProfile`, `muted_topic`, `action_recipe`, and `TuningLedger` inside the E2EE Yjs document (grow-only locks & pins; last-writer with device tiebreak for sliders; recoverable via ledger).
  - Real OS Doorway Triggers via Tauri Rust plugins (Wi-Fi SSID → Privacy Curtain, macOS/Windows Focus Mode → Essential-Only).
  - Optional lazy-loaded Web Audio Focus Synth plugin (strictly user-initiated, zero external files).
  - Optional ephemeral Capture Tray (`N`) handing off via deep-link to user's task/calendar app.
- **M3 (AI Layer — `services/ai`):**
  - Implement **Loop 2 Grounded AI Background Tuner** (`TuningObservationPacket` → `TuningProposal` JSON + 6-rule post-validator + red-team prompt-injection CI suite per PRD §20.5).
  - Wire **Morning Audio Digest** (spoken playback of the grounded §20.2 Brief).
  - Wire optional grounded **Calm Headlines** rewrite (labeled "AI-written", `Show original` toggle).

---

## 9. Security, Privacy & Quality Verification Matrix

| Risk / Threat | Mitigation & Automated Gate |
|---|---|
| **AI tuner silently hijacks the board or creates filter bubbles** | Hard `±0.08` weight clamp + `±0.03/wk` auto-step cap + `> 2.5σ` / `T1+` anti-filter-bubble floor + `lockedKnobs` immunity + default `Suggest` mode + immutable `TuningLedger` with 1-click rollback. Verified by unit & `fast-check` property tests. |
| **Prompt injection via malicious RSS/email text manipulates AI proposals** | Loop 2 receives **only aggregated numeric/categorical counts** — zero raw signal text; model has zero tool/write permissions; 6-rule post-validator rejects off-schema output or any numeral absent from the input packet (PRD §20.5). |
| **Privacy Curtain leaks sensitive numbers to screen readers or DOM** | Structural text redaction (`••••`) at render/twin layer + masked `aria-label`, never CSS `filter: blur()` alone. Verified by Playwright a11y/DOM assertion. |
| **Shareable `WH-TUNE-v1` code leaks personal data or crashes parser** | Strict allowlist encoder (excludes all source IDs, URLs, keys, signals); hand-rolled decoder rejects malformed/oversized strings and clamps all numeric fields. Property-tested with fuzz inputs. |
| **Tuning Studio bloats web main bundle past 180 KB gzip ceiling** | `TuningDrawer` and `TuningStudio` lazy-loaded via `React.lazy`; Focus Synth deferred to M2 optional chunk. Gated by `pnpm test:perf` & `pnpm test:bundle`. |
| **Tuning controls break Lumen palette or WCAG 2.2 AA** | 100% `--wh-*` tokens (or `DESIGN.md` tokens inside excluded `public/alpha/`); `pnpm validate:palette` + `pnpm test:a11y` (zero serious/critical across all 4 themes at 200% zoom) + CI `⌘K` zero-orphan-action gate. |
| **Reflow jitter when user drags a slider or schedule triggers** | Slider edits preview in place inside the drawer and commit on release or apply; chronotype/doorway/AI changes respect Focus Lock (queued until idle, narrated in place with 30 s Undo). |

---

## 10. Immediate Next Decision Points

Before executing Track A or Track B, confirm these three product preferences:
1. **Alpha Demo First vs. Product Phase 4/5 First:** Should we first add the lightweight `DESIGN.md`-styled `Tune` drawer to the live alpha orbit demo (`Track A`), or build `packages/core/src/tuning/` directly as part of Phase 4 (`Track B`)?
2. **Default AI Autonomy Mode (M3):** Plan recommends **`Suggest` (≤ 1 grounded proposal/day, explicit Apply)** as default when AI is enabled, keeping **`Auto-Tune Within Guardrails`** as an explicit L2 opt-in. Confirm if you want `Auto-Tune` reachable at L1 instead.
3. **Web Audio Focus Synth & Capture Tray (`N`):** Plan defers both to M2 so M1 stays laser-focused on the 11-second orient thesis and the 180 KB bundle ceiling. Confirm if either should be pulled into M1 as a lazy-loaded module.
