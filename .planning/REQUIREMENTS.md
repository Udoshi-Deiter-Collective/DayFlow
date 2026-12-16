# Requirements — WidgetHub v1 (PRD M0+M1: Web Alpha)

Scope: foundations + the salience engine on web, exiting with an instrumented alpha (hero precision reporting). Normative source: `docs/WidgetHub-PRD.md` Appendix A — PRD WH-IDs cited per requirement. Research-driven additions cite `.planning/research/SUMMARY.md`.

## v1 Requirements

### FOUND — Foundations

- [ ] **FOUND-01**: Monorepo builds with enforced package boundaries — `core` has zero runtime deps, no DOM/network/I/O; violations fail CI (WH-013)
- [ ] **FOUND-02**: Lumen design tokens ship with the palette validator as a CI build gate — a failing palette fails the build (WH-023)
- [ ] **FOUND-03**: CI runs lint, typecheck, production bundle build, unit, visual regression, a11y, and performance suites on every PR (PRD §22.4)

### SIG — Signals & store

- [ ] **SIG-01**: Signals are append-only, immutable, and the sole source of truth; `metric_sample` and `baseline` rebuild byte-identically from `signal` (WH-001)
- [ ] **SIG-02**: Re-fetching a provider window creates no duplicate signals (idempotent upsert on `upstream_id` or content hash) (WH-061)
- [ ] **SIG-03**: Analytics and baselines read `observedAt`; "new since last seen" reads `ingestedAt` — a 48 h-late transaction lands on its true date without registering as a new anomaly (WH-003)
- [ ] **SIG-04**: SQLite store (wa-sqlite + OPFS on web) with forward-only migrations, pre-migration backup, and clean rollback on failure (WH-072)
- [ ] **SIG-05**: Retention and GC run per data class on idle; text/content class defaults to 7 days (WH-073)

### FORM — Visual grammar

- [x] **FORM-01**: All nine forms render per the mark specs, in both themes, at every size tier; no widget can emit arbitrary markup (WH-020, WH-026)
- [ ] **FORM-02**: Every quantitative widget declares a comparator; the linter and review reject omissions (WH-021)
- [ ] **FORM-03**: Pie, donut, and dual-axis charts are not implementable — absent from the form union (WH-022)
- [ ] **FORM-04**: Every form degrades down its declared ladder instead of rendering illegibly; terminal state is the stat tile at 2×1 (WH-027)
- [ ] **FORM-05**: Stale data is never rendered as current — age chip + reduced opacity beyond 2× expected cadence; forecasts visually distinct from measurements (WH-028, WH-029)
- [ ] **FORM-06**: Every form has a keyboard-reachable table-view twin (WH-030)
- [ ] **FORM-07**: User can switch between two light and two dark themes, each independently validated against its own surface (WH-024, WH-032 partial)

### ENG — Salience engine

- [ ] **ENG-01**: Engine scores widgets from the seven components with the v1 weight profile; decomposition sums to the score (WH-002)
- [ ] **ENG-02**: Baselines compute as rolling median + MAD per cycle segment; comparators from < 7 in-segment observations are labeled provisional (WH-010, §7.6)
- [ ] **ENG-03**: Damping holds: hysteresis δ=0.06, 2-tick dwell, move budget ≤ 3/board/hour, ≤ 1 hero change/15 min; T0 exempt (WH-005, WH-006)
- [ ] **ENG-04**: No reflow commits while the user's attention is on the board (pointer within, focus within, scroll < 400 ms, foreground < 1.5 s) (WH-004)
- [ ] **ENG-05**: Every board renders exactly one Hero, always (WH-007)
- [ ] **ENG-06**: Identical signal history + profile produces a byte-identical layout — clock and entropy are injected, never ambient (WH-014)
- [ ] **ENG-07**: Pins, mutes, and snoozes always override the engine (WH-015)
- [ ] **ENG-08**: Affinity cannot suppress a > 2.5σ anomaly or a T1+ alert (WH-012)
- [ ] **ENG-09**: Engine runs in a worker; full tick (score+damp+solve+commit) < 16 ms p95 for 60 widgets on reference hardware (WH-132, §7.8)
- [ ] **ENG-10**: Day-0 cold start renders a populated template board from keyless data — never an empty state (§7.6, §9.12)

### BOARD — Board UI & control

- [ ] **BOARD-01**: User sees widgets laid out on a responsive grid in five size tiers, packed per salience order per breakpoint (§7.5)
- [ ] **BOARD-02**: DOM and accessibility-tree order equal salience order, independent of visual position (WH-008)
- [ ] **BOARD-03**: User can open "Why is this here?" on any widget and see the top contributing terms in plain language, sourced from the engine decomposition — never the LLM (WH-009)
- [ ] **BOARD-04**: User can hold `?` for the board-wide Why overlay (rank, score, dominant term per widget) and latch it with `W` (WH-042)
- [ ] **BOARD-05**: User can pin, mute, snooze, and shelve any widget; every such action and every layout change is undoable (30 s toast + layout history) (WH-047)
- [ ] **BOARD-06**: Quiet widgets collapse into a visible calm shelf with a count; nothing is ever silently removed (§6.2)
- [ ] **BOARD-07**: Every action is reachable from the command palette (`⌘K`); CI fails on orphaned actions (WH-046)
- [ ] **BOARD-08**: All motion respects `prefers-reduced-motion`; "Keep my layout still" preference extends dwell to 10 ticks (WH-123, §7.4)
- [ ] **BOARD-09**: The first reflow is narrated in place with `[Why?]` and `[Keep it still]` affordances (§12.3)

### CONN — Connectors (web-feasible set)

- [ ] **CONN-01**: Open-Meteo, ICS calendar, RSS/Atom, and solar/lunar connectors deliver signals device-direct with conditional requests and backoff (§15.3 Tier A keyless)
- [ ] **CONN-02**: Connectors are pure normalizers passing the certification checklist, including the failure matrix (401/403/429/5xx/malformed/empty/skew) (WH-060, WH-062)
- [ ] **CONN-03**: User can watch self-custody wallet addresses (BTC/ETH/SOL) via keyless public chain APIs — balances and activity as signals (research: FINTECH §self-custody, Tier A 🟢)
- [ ] **CONN-04**: Crypto spot prices arrive from keyless public feeds with licensing recorded in DATA_SOURCES.md (research: FINTECH §market-data)
- [ ] **CONN-05**: User can connect Gemini with a self-supplied read-only API key, device-direct; key held in local encrypted storage, never transmitted elsewhere (research: FINTECH — the one CORS-passable exchange)
- [ ] **CONN-06**: Device-direct connectors to keyed sources accept BYO keys only; the certification checklist enforces "keyed + device-direct ⇒ BYO-key" (research: FINTECH pitfall)
- [ ] **CONN-07**: Broker/exchange-sourced prices carry `ttlSeconds` honoring provider storage terms; expiry renders the staleness treatment (research: FINTECH pitfall; WH-028)
- [ ] **CONN-08**: User can import a platform data-export file (TikTok export, Google Takeout) through one manual-import connector with per-platform normalizers, producing `fetchedVia: 'manual'` signals (research: YOUTH-MEDIA §export-fallbacks)

### WDG — Widget catalog (first 20)

- [ ] **WDG-01**: 20 first-party widgets ship across ≥ 5 life areas, each passing the manifest gates (comparator, a11y summary, table columns, scopes, privacy) (WH-080 partial)
- [ ] **WDG-02**: Catalog includes self-custody and crypto widgets — balance vs 90-day sparkband, holdings allocation flow, unusual-volatility baseline band — all descriptive with comparators, never advisory (research: FINTECH §widgets; WH-143-adjacent, §18.4)
- [ ] **WDG-03**: No widget surfaces follower, subscriber, or like counts as a primary metric; manifest review rejects social-validation metrics (research: YOUTH-MEDIA decision; PRD §21.4)
- [ ] **WDG-04**: Health-area widget copy is descriptive, never interpretive (WH-143)

### ALERT — Alert pipeline

- [ ] **ALERT-01**: Four tiers with token-bucket budgets enforced in code; T0 ≤ 2/month; overflow demotes to T1 and logs — never silently dropped (WH-100)
- [ ] **ALERT-02**: The T0 qualifying set is a frozen code constant; extension requires a documented decision (WH-101)
- [ ] **ALERT-03**: T1 alerts bundle within a 20-minute window; quiet hours suppress below T0 (WH-102, WH-103)
- [ ] **ALERT-04**: Every delivered alert carries worth-it feedback feeding the precision metric (WH-104)
- [ ] **ALERT-05**: No alert above T2 fires from a provisional baseline or confidence < 0.8 (WH-011)

### ONB — Onboarding

- [ ] **ONB-01**: User reaches a populated, personalized board in ≤ 120 s via life-area selection — no account required for first value (§12.1)
- [ ] **ONB-02**: User sets the alert contract (three plain-language presets) before any alert can fire (§12.1 step 4)
- [ ] **ONB-03**: Progressive disclosure: Simple mode exposes no grid editing or thresholds; every L2 outcome is reachable at L0 by other means (§12.2)

### A11Y — Accessibility

- [ ] **A11Y-01**: WCAG 2.2 AA on the web client: axe zero serious/critical in CI plus a manual screen-reader pass per release (WH-120)
- [ ] **A11Y-02**: 100% keyboard operable; 200% text zoom without loss of content or function (WH-121, WH-048)
- [ ] **A11Y-03**: Screen-reader announcements are tiered and rate-limited — reflow is silent, only T0/T1 and hero changes announce (WH-122)
- [ ] **A11Y-04**: Default copy at a 9th-grade reading level, 7th for alerts; every number states unit, period, and comparator (WH-124, §19.2)

### QUAL — Instrumentation & quality

- [ ] **QUAL-01**: Hero-verdict feedback (👍/👎, ≤ 1/day) is live and hero precision is computed and reported (§7.7, §23.3)
- [ ] **QUAL-02**: The replay-corpus program is operational: consent flow, compensated collection, and the replay runner gating engine changes at ≤ 3-point hero-precision regression (WH-131, §22.2)
- [ ] **QUAL-03**: ≥ 95% branch coverage on `salience`, `layout`, `baseline`, `rules`, `tuning`; cross-platform golden-layout test green (WH-130, WH-014)
- [ ] **QUAL-04**: Telemetry is opt-in, off by default, aggregate-only, with the literal last payload inspectable in settings (WH-134)

### TUNE — User tuning & background adaptation

Normative design plan: `docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md` (behavior & engine tuning only — retains `DESIGN.md` and Lumen visual ethos; discards all antigravity color/font/glow suggestions).

- [ ] **TUNE-01**: Pure-TS `packages/core/src/tuning/` defines `TuningProfile`, bounded `SalienceWeightOffsets` (strictly clamped `±0.08`, PRD §7.2), plain-language L1 slider compilation (*Surprises ↔ Deadlines*, *Breaking ↔ Evergreen* half-life 24–168 h, *Quiet ↔ Complete*), per-knob user locks (`lockedKnobs`), immutable `TuningLedger` with 1-click rollback, and PII-stripped `WH-TUNE-v1` shareable profile codec — persisted via SQLite migration v3
- [ ] **TUNE-02**: Loop 1 deterministic local background calibrator & cross-domain rules run offline in `packages/core`: 21-day half-life `Affinity` EWMA, post-Day-14 local-replay-gated weight calibration (`≥ +0.03` hero precision gain, zero T0/T1 regression), chronotype open-hour window detection, declarative cross-domain IF/THEN recipes (solving PRD F2), and hard immunity for `lockedKnobs` plus `> 2.5σ` / `T1+` anomalies (WH-012)
- [ ] **TUNE-03**: Progressive-disclosure tuning UI exposes `L0` Quick Modes (*Orient / Focus / Essential-Only*), Reading Depth (*30s / 2m / 10m*), Time-Horizon Lens, 24 h Topic Mute + 30 s undo, Per-Source Faucets, Drop Cap, and Rapid Keyboard Triage (`J/K/S/X`), plus `React.lazy()` code-split `L1` Tuning Drawer & `L2` Tuning Studio (plain sliders, Chronotype schedules, Sensory Governor *Standard / Still / Texture-First*, Saved Digest export, `WH-TUNE-v1` import/export, `TuningLedger`) in 100% Lumen `--wh-*` tokens with 100% `⌘K` parity and ~0 KB main-bundle impact
- [ ] **TUNE-04**: Privacy Curtain (`P`) masks financial balances, private text, and flagged streams via structural text redaction (`••••`) and ARIA masking across both SVG forms and table twins — never CSS `filter: blur()` alone
- [ ] **TUNE-05**: Honest attention telemetry & proposal gate: local Attention Budget meter (`15m / 30m / 60m`) rendered via Lumen Bullet/Arc Meter (gently shelving non-essential streams at cap), visible `N held` quiet-queue chip for suppressed/bundled alerts, real Hero Precision / Alert Worth-It / Calm-Shelf ratios (never synthetic SNR), plain factual Daily/Weekly Recap (zero flattery/streaks), and Tuning Proposal gate (`Off` / `Suggest` ≤ 1/day / `Auto-Tune Within Guardrails` L2 opt-in) writing every change to `TuningLedger`
- [ ] **TUNE-06**: Progressive-disclosure & metadata hygiene enforced at first run: Day 0 starts strictly at `L0 Simple` (zero 25-knob wall, zero thresholds; `L1` unlocks Day 7 or first pin; `L2/L3` explicit opt-in; every L2 outcome reachable at L0); source-diversity / Indie-vs-Institutional / publisher-tier filters operate strictly on verified source metadata and never on follower/like/subscriber counts (WDG-03)

## v2 Requirements (deferred to later GSD milestones)

- Tauri desktop: tray Glance, global hotkey, mini-board, Ambient fullscreen — PRD M2
- Relay service, OAuth connectors (Google, Strava, Todoist), E2EE sync, self-host distribution — PRD M2
- Chronoscope time scrub and Lens entity scoping — PRD M2
- Exchange connectors beyond Gemini (Coinbase, Kraken, Binance.US) — CORS-blocked on web; desktop/mobile clients required (research: FINTECH)
- SnapTrade brokerage aggregation; Plaid Investments — relay + compliance program required (research: FINTECH)
- YouTube and TikTok live connectors — Tier B with caveats; YouTube 30-day-retention ToS question needs counsel first (research: YOUTH-MEDIA)
- Android UsageStatsManager screen-time connector — mobile client required, M3 (research: YOUTH-MEDIA)
- Mobile apps, OS widgets, AI narration layer, Plus tier — PRD M3
- Loop 2 Grounded AI Background Tuner (`TuningObservationPacket` → schema-validated `TuningProposal` JSON with 6-rule post-validator, zero hallucinated numbers, `±0.08` clamp, user-lock immunity, prompt-injection defense), grounded Morning Audio Digest, and optional Calm Headlines rewrite — PRD M3 (`docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md`)
- OS Context Doorway Triggers (Wi-Fi SSID / OS Focus Mode via Tauri), Yjs E2EE sync of `TuningProfile` + `TuningLedger`, optional lazy-loaded Web Audio Focus Synth plugin, and ephemeral deep-link Capture Tray (`N`) — PRD M2
- Widget SDK publishing + marketplace — PRD M4

## Out of Scope

- Instagram, Facebook, Snapchat connectors — **no personal-account read API exists** (verified 2026-12; supersedes the PRD's "hostile terms" reasoning — PRD §15.3 amendment pending) (research: YOUTH-MEDIA)
- Follower/subscriber/like-count widgets — social-validation metrics violate P1/§21.4 regardless of API feasibility (research: YOUTH-MEDIA)
- Paper trading / simulated investing — a different product, not an engagement surface (research: FINTECH)
- Portfolio-vs-index comparison widgets — crosses the descriptive/advisory line §18.4 holds (research: FINTECH)
- Payment or trade initiation, anywhere — WH-144, regulatory boundary
- iOS Screen Time as a signal source — DeviceActivityReport sandbox cannot export data; only threshold booleans are reachable (research: YOUTH-MEDIA)
- Scraping or credential-automation of any platform — CONTRIBUTING §1
- Engagement mechanics: streaks, re-engagement notifications, infinite scroll — PRD §21.4
- Multiplayer Study Room / social presence bars and built-in email reply composer / AI reply-tone drafting — PRD §4.3 (non-goals: no social network, no replacement mail client)
- Synthetic/fabricated SNR arithmetic, random fake market tickers, and all `docs/antigravity/` visual styling (accent dots, OLED/slate swatches, neon glows, blur overlays, looping animations) — `WH-014`, `DESIGN.md` §7, `DESIGN_SYSTEM.md`

## Traceability

All 68 v1 requirements map to exactly one phase. No orphans, no duplicates.
Phase structure: `.planning/ROADMAP.md`.

| Requirement | Phase | Status |
|-------------|-------|--------|
| FOUND-01 | Phase 1 — Foundation & Build Gates | Pending |
| FOUND-02 | Phase 1 — Foundation & Build Gates | Pending |
| FOUND-03 | Phase 1 — Foundation & Build Gates | Pending |
| SIG-01 | Phase 2 — Signals, Store & Keyless Data | Pending |
| SIG-02 | Phase 2 — Signals, Store & Keyless Data | Pending |
| SIG-03 | Phase 2 — Signals, Store & Keyless Data | Pending |
| SIG-04 | Phase 2 — Signals, Store & Keyless Data | Pending |
| SIG-05 | Phase 2 — Signals, Store & Keyless Data | Pending |
| CONN-01 | Phase 2 — Signals, Store & Keyless Data | Pending |
| CONN-02 | Phase 2 — Signals, Store & Keyless Data | Pending |
| FORM-01 | Phase 3 — The Nine Forms | Complete |
| FORM-02 | Phase 3 — The Nine Forms | Pending |
| FORM-03 | Phase 3 — The Nine Forms | Pending |
| FORM-04 | Phase 3 — The Nine Forms | Pending |
| FORM-05 | Phase 3 — The Nine Forms | Pending |
| FORM-06 | Phase 3 — The Nine Forms | Pending |
| FORM-07 | Phase 3 — The Nine Forms | Pending |
| A11Y-01 | Phase 3 — The Nine Forms | Pending |
| ENG-01 | Phase 4 — Salience Engine | Pending |
| ENG-02 | Phase 4 — Salience Engine | Pending |
| ENG-03 | Phase 4 — Salience Engine | Pending |
| ENG-04 | Phase 4 — Salience Engine | Pending |
| ENG-05 | Phase 4 — Salience Engine | Pending |
| ENG-06 | Phase 4 — Salience Engine | Pending |
| ENG-07 | Phase 4 — Salience Engine | Pending |
| ENG-08 | Phase 4 — Salience Engine | Pending |
| ENG-09 | Phase 4 — Salience Engine | Pending |
| ENG-10 | Phase 4 — Salience Engine | Pending |
| QUAL-03 | Phase 4 — Salience Engine | Pending |
| TUNE-01 | Phase 4 — Salience Engine | Pending |
| TUNE-02 | Phase 4 — Salience Engine | Pending |
| BOARD-01 | Phase 5 — Board UI & Control Surface | Pending |
| BOARD-02 | Phase 5 — Board UI & Control Surface | Pending |
| BOARD-03 | Phase 5 — Board UI & Control Surface | Pending |
| BOARD-04 | Phase 5 — Board UI & Control Surface | Pending |
| BOARD-05 | Phase 5 — Board UI & Control Surface | Pending |
| BOARD-06 | Phase 5 — Board UI & Control Surface | Pending |
| BOARD-07 | Phase 5 — Board UI & Control Surface | Pending |
| BOARD-08 | Phase 5 — Board UI & Control Surface | Pending |
| BOARD-09 | Phase 5 — Board UI & Control Surface | Pending |
| A11Y-02 | Phase 5 — Board UI & Control Surface | Pending |
| TUNE-03 | Phase 5 — Board UI & Control Surface | Pending |
| TUNE-04 | Phase 5 — Board UI & Control Surface | Pending |
| ALERT-01 | Phase 6 — Interruption & Measurement | Pending |
| ALERT-02 | Phase 6 — Interruption & Measurement | Pending |
| ALERT-03 | Phase 6 — Interruption & Measurement | Pending |
| ALERT-04 | Phase 6 — Interruption & Measurement | Pending |
| ALERT-05 | Phase 6 — Interruption & Measurement | Pending |
| A11Y-03 | Phase 6 — Interruption & Measurement | Pending |
| QUAL-01 | Phase 6 — Interruption & Measurement | Pending |
| QUAL-02 | Phase 6 — Interruption & Measurement | Pending |
| QUAL-04 | Phase 6 — Interruption & Measurement | Pending |
| TUNE-05 | Phase 6 — Interruption & Measurement | Pending |
| CONN-03 | Phase 7 — Money & Import Connectors | Pending |
| CONN-04 | Phase 7 — Money & Import Connectors | Pending |
| CONN-05 | Phase 7 — Money & Import Connectors | Pending |
| CONN-06 | Phase 7 — Money & Import Connectors | Pending |
| CONN-07 | Phase 7 — Money & Import Connectors | Pending |
| CONN-08 | Phase 7 — Money & Import Connectors | Pending |
| WDG-01 | Phase 8 — Widget Catalog & First Run | Pending |
| WDG-02 | Phase 8 — Widget Catalog & First Run | Pending |
| WDG-03 | Phase 8 — Widget Catalog & First Run | Pending |
| WDG-04 | Phase 8 — Widget Catalog & First Run | Pending |
| A11Y-04 | Phase 8 — Widget Catalog & First Run | Pending |
| ONB-01 | Phase 8 — Widget Catalog & First Run | Pending |
| ONB-02 | Phase 8 — Widget Catalog & First Run | Pending |
| ONB-03 | Phase 8 — Widget Catalog & First Run | Pending |
| TUNE-06 | Phase 8 — Widget Catalog & First Run | Pending |

### Coverage by phase

| Phase | Requirements | Count |
|-------|--------------|-------|
| 1. Foundation & Build Gates | FOUND-01, FOUND-02, FOUND-03 | 3 |
| 2. Signals, Store & Keyless Data | SIG-01, SIG-02, SIG-03, SIG-04, SIG-05, CONN-01, CONN-02 | 7 |
| 3. The Nine Forms | FORM-01, FORM-02, FORM-03, FORM-04, FORM-05, FORM-06, FORM-07, A11Y-01 | 8 |
| 4. Salience Engine | ENG-01, ENG-02, ENG-03, ENG-04, ENG-05, ENG-06, ENG-07, ENG-08, ENG-09, ENG-10, QUAL-03, TUNE-01, TUNE-02 | 13 |
| 5. Board UI & Control Surface | BOARD-01, BOARD-02, BOARD-03, BOARD-04, BOARD-05, BOARD-06, BOARD-07, BOARD-08, BOARD-09, A11Y-02, TUNE-03, TUNE-04 | 12 |
| 6. Interruption & Measurement | ALERT-01, ALERT-02, ALERT-03, ALERT-04, ALERT-05, A11Y-03, QUAL-01, QUAL-02, QUAL-04, TUNE-05 | 10 |
| 7. Money & Import Connectors | CONN-03, CONN-04, CONN-05, CONN-06, CONN-07, CONN-08 | 6 |
| 8. Widget Catalog & First Run | WDG-01, WDG-02, WDG-03, WDG-04, A11Y-04, ONB-01, ONB-02, ONB-03, TUNE-06 | 9 |
| **Total** | | **68** |

**Note on the accessibility split:** A11Y-01..04 are deliberately distributed (P3, P5, P6, P8) rather than collected into a terminal accessibility phase. WCAG 2.2 AA is a from-the-start constraint (WH-120..124), so each requirement is assigned to the earliest phase in which it is end-to-end verifiable.

**Note on instrumentation ordering:** QUAL-01/02/04 land in Phase 6 of 8, not last. The replay-corpus consent collection is calendar-gated and its clock starts at the beginning of the milestone regardless of which phase owns the deliverable; Phase 2 is the earliest point consented signal histories can be captured.
