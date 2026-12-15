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

- [ ] **FORM-01**: All nine forms render per the mark specs, in both themes, at every size tier; no widget can emit arbitrary markup (WH-020, WH-026)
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
- [ ] **QUAL-03**: ≥ 95% branch coverage on `salience`, `layout`, `baseline`, `rules`; cross-platform golden-layout test green (WH-130, WH-014)
- [ ] **QUAL-04**: Telemetry is opt-in, off by default, aggregate-only, with the literal last payload inspectable in settings (WH-134)

## v2 Requirements (deferred to later GSD milestones)

- Tauri desktop: tray Glance, global hotkey, mini-board, Ambient fullscreen — PRD M2
- Relay service, OAuth connectors (Google, Strava, Todoist), E2EE sync, self-host distribution — PRD M2
- Chronoscope time scrub and Lens entity scoping — PRD M2
- Exchange connectors beyond Gemini (Coinbase, Kraken, Binance.US) — CORS-blocked on web; desktop/mobile clients required (research: FINTECH)
- SnapTrade brokerage aggregation; Plaid Investments — relay + compliance program required (research: FINTECH)
- YouTube and TikTok live connectors — Tier B with caveats; YouTube 30-day-retention ToS question needs counsel first (research: YOUTH-MEDIA)
- Android UsageStatsManager screen-time connector — mobile client required, M3 (research: YOUTH-MEDIA)
- Mobile apps, OS widgets, AI narration layer, Plus tier — PRD M3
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

## Traceability

(Filled by roadmap creation.)
