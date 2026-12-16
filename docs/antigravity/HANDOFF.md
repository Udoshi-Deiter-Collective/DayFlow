# Dark Editorial Terminal — VS Code Agent Handoff (v4 // 25-Knob OS)

## 1. Project Overview
**Dark Editorial Terminal (`TERM//07`)** is a desktop-first, responsive **Digital Waterfall Aggregator & Focus OS** built for Gen Z and Gen Alpha workflows. It unifies 7 domains—weather, calendar, activity rings, critical email triage, portfolio heatmap, youth culture, and macro news—around a **5-tab, 25-knob Live Tuning Studio**, a **Web Audio Focus Synth**, and a **Cross-Domain Linking Engine**.

This bundle contains the full zero-build HTML/Tailwind/JS prototype (`index.html`), a standalone single-file offline-friendly preview (`standalone-preview.html`), machine-readable design tokens (`design-tokens.json`), and the hero editorial visual (`assets/hero-creator-studio.jpg`).

---

## 2. Directory & File Map
```text
dark-editorial-terminal/
├── HANDOFF.md                    # Complete 25-knob UX/architecture handoff
├── README.md                     # Quick-start commands for local preview
├── index.html                    # Clean editable v4 prototype (./assets/hero-creator-studio.jpg)
├── standalone-preview.html       # Single-file version with base64-inlined image
├── design-tokens.json            # Surface palettes, semantic accents, fonts & grid tokens
└── assets/
    └── hero-creator-studio.jpg   # Bespoke editorial hero image (4:3, obsidian + lime)
```

---

## 3. Complete 25-Knob UX & Feature Architecture
All 25 controls are live in `index.html`, organized into **5 category tabs** inside the **Bias Dials / Tuning Studio** plus contextual micro-controls across the 12-column Bento grid:

### Category 1 — Waterfall Intake & Anti-Brainrot (Knobs 1–5)
1. **Dopamine-Earned Waterfall Unlocks (`state.earnGate`):** Locks high-stim faucets (`TikTok`, `YouTube`) until a Focus Sprint completes (or 1-click unlock).
2. **Signal Half-Life Knob (`state.halfLife`):** Continuous slider from `Live Now` (breaking pulses) to `Evergreen` (long-shelf-life essays).
3. **Echo-Breaker / Perspective Dial (`state.echoBreaker`):** Injects 0%–50% steelman `COUNTER-TAKE` perspectives into the waterfall.
4. **Indie vs. Institutional Fader (`state.indieFader`):** Weights solo creators/micro-zines against legacy institutional press.
5. **Trend Lifecycle Filter (`state.lifecycle`):** Filters signals by maturity (`All`, `<5K Indie Underground`, `Mainstream`).
   - *Plus:* Live **Source Faucets** (`TikTok`, `Zines/Discord`, `YouTube`, `Dev/AI`, `Markets`), **Anti-Doomscroll Drop Cap** (`3 / 5 / ALL`), and **De-Hype Shield** (`state.deHype`).

### Category 2 — Focus, Flow & Attention Protection (Knobs 6–10)
6. **Multiplayer Study Room Presence Bar (`state.studyRoomJoined`):** Silent body-doubling presence inside the Lock-In banner showing peer intentions with zero chat feed.
7. **Energy-Synced Chronotype Auto-Scheduling (`state.chronotype`):** `Morning`, `Midday`, and `Night Owl` profiles auto-apply matching presets and surfaces.
8. **Interruptibility & Friction Dial (`state.interruptibility`):** `Zero-Ping` batches non-VIP toasts into a silent `N HELD` pill in the Horizon Bar; `VIP Only` and `Live` tune alert passthrough.
9. **Sensory & Motion Governor (`state.sensory`):** Switches `data-sensory` on `<body>` between `kinetic` (live ticks), `calm` (zero animation), and `eink` (monochrome E-Ink Paper mode).
10. **Context-Aware "Doorway" Triggers:** One-click context triggers (`Café Wi-Fi` → Privacy Curtain ON, `8+ Tabs` → Lock-In Mode, `10pm Wind-Down` → True OLED + 4pm Rain synth).

### Category 3 — Synthesis, Reading & Creative Output (Knobs 11–15)
11. **2-Minute "Morning Drop" Audio Digest (`toggleMorningDrop`):** Synthesizes a spoken briefing of weather, portfolio, next event, and top signals via `window.speechSynthesis`.
12. **Bandwidth / Reading-Depth Cap (`state.bandwidth`):** Dynamically swaps waterfall card copy between `30s Skim`, `2m Brief`, and `10m Deep`.
13. **Auto-Compiled "Sunday Zine" Vault (`openSundayZine`):** Compiles all bookmarked waterfall items into a clean editorial issue with 1-click Markdown export.
14. **Algorithmic "Vibe Cards" Import/Export (`copyVibeCode` / `importVibeCode`):** Serializes and imports `TERM07::...` config strings to share or remix complete terminal setups.
15. **Time-Horizon Lens (`state.horizonLens`):** Flips Portfolio Heatmap and Activity Rings between `Intraday (1D)` and `5-Year Thesis` / `30-Day Consistency`.

### Category 4 — Cognitive Offload & Micro-Workflows (Knobs 16–20)
16. **Brain-Dump "Scratchpad Trap" (`N` shortcut):** Instant 1-line thought capture in the Temporal Rail with 1-click `+Day` promotion to the Unified Day Ribbon.
17. **1-Click "Mute Topic for 24h" Kill Switch (`state.mutedTopics`):** Per-card mute icon hides topic tags for 24h with live unmute chips in the Studio.
18. **Triage "Batch Decision" Bar (`#batch-snooze-btn`):** Single-click `Snooze All` sweep on Critical Email Triage (plus per-email AI tone switcher `Crisp / Warm / Exec`).
19. **Intentional "Scroll Friction" Speedbump (`state.scrollFriction`):** `Mindful Gate` pauses the feed every 2 items behind a deliberate `Load +2 Signals` button.
20. **Cross-Domain "Action Recipe" Builder (`state.recipes`):** Live IF/THEN toggles (`Rain + Run → Auto-Move`, `Sprint Start → Brown Noise`, `NVDA >3% → Pin AI News`).

### Category 5 — Personal Telemetry, Social Signal & Sovereignty (Knobs 21–25)
21. **Attention Budget Meter (`state.budgetUsedMin / budgetMaxMin`):** Horizon Bar telemetry pill (`BUDGET 12/30m`) with `15m / 30m / 60m` allowance cap.
22. **Signal-to-Noise Ratio (SNR) Live Readout (`computeSNR`):** Real-time cleanliness score (`91%`) reacting to Drop Cap, De-Hype, Echo-Breaker, and muted topics.
23. **Keyboard-First "Vim / Rapid Triage" Mode (`state.vimMode`):** `J` / `K` steps through waterfall cards, `S` saves to Sunday Zine, `X` dismisses.
24. **Focus-to-Impact "Receipt" (`openDailyReceipt`):** Thermal zine receipt modal summarizing sprints, deep work, triage cleared, SNR, and attention saved—with 1-click copy.
25. **Adaptive "Low-Battery / Burnout" Recovery Switch (`state.burnoutMode`):** Strips UI to bare essentials (current `NOW` block, Focus Synth on Lo-Fi Drone, and 1 calm evergreen read).

---

## 4. Built-In Audio, Shortcuts & Persistence
- **Focus Synth (Pure Web Audio API, zero external files):** `Brown Noise`, `4pm Rain`, `40Hz Gamma`, and `Lo-Fi Drone` with live volume control.
- **Keyboard Shortcuts:** `⌘K / Ctrl+K` (Command Palette), `P` (Privacy Curtain), `N` (Brain-Dump Trap), `J / K / S / X` (Waterfall Rapid Triage), `Esc` (Close modals).
- **Persistence:** Saved under `localStorage['dark_editorial_tuning_v4']`.

---

## 5. Recommended Next Steps for the VS Code Agent
1. **Componentize into Vite + React + TypeScript + Tailwind:**
   - Extract `HorizonBar`, `TuningStudio` (5 tabs), `DayRibbon`, `ScratchpadTrap`, `ActivityRings`, `FocusSynth`, `EmailTriage`, `PortfolioHeatmap`, `WaterfallMatrix`, and modals (`SundayZineModal`, `DailyReceiptModal`, `BreatherModal`, `CommandPalette`).
2. **State Store:** Move `state` into a typed Zustand store with `persist` middleware; wire `design-tokens.json` into `tailwind.config.ts`.
3. **Real Data Adapters:** Connect Open-Meteo/WeatherKit (weather overlap), Google Calendar + Gmail API (max 3 triage), Polygon/Coinbase (throttled by `velocity`), and RSS/News/Social feeds scored by `dialMix`, `halfLife`, `indieFader`, and `echoBreaker`.
4. **Multiplayer & Triggers:** Back the Study Room presence bar with a lightweight Supabase Realtime or PartyKit channel, and wire real browser tab-count / time-of-day listeners to the Doorway Triggers.