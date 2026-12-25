# DayFlow — Product Requirements Document

**A self-organizing, cross-platform dashboard that turns the waterfall of digital life into a glance.**

| Field | Value |
|---|---|
| Document ID | ACUM-PRD-DF-001 |
| Version | 1.3 (Draft for review — Amendments A1, A2, and A3 applied) |
| Status | Proposed — pending stakeholder sign-off |
| Date | 2026-12-14 |
| Author | Dr. Sanjay M. Udoshi, MD — Udoshi Deiter Collective |
| Organization | Udoshi Deiter Collective |
| Target platforms | Web (PWA), Desktop (macOS / Windows / Linux), Mobile (iOS / Android) |
| License posture | Open-core — Apache 2.0 core + commercial cloud tier |
| Supersedes | — |

### Revision history

| Ver | Date | Author | Change |
|---|---|---|---|
| 0.1 | 2026-12-14 | S. Udoshi | Initial vision capture |
| 1.0 | 2026-12-14 | S. Udoshi | Full PRD: architecture, engine spec, design system, roadmap |
| 1.1 | 2026-12-14 | S. Udoshi | **Amendment A1** — youth-media & fintech research incorporated (`.planning/research/`): §15.3 catalog rewritten on verified grounds (Instagram/Facebook/Snapchat: no personal-account API; TikTok/YouTube → Tier B with caveats), self-custody/crypto/Gemini/manual-import connectors added, SnapTrade added, two certification rules added (§15.4), social-validation metrics refusal added (§21.4), Money catalog extended (§10.2) |
| 1.2 | 2026-12-24 | S. Udoshi | **Amendment A2 (proposed)** — DayFlow Messenger: people on DayFlow can chat, call, hold video conferences and exchange files, end-to-end encrypted, on a DayFlow-run Matrix homeserver ([ADR-0015](adr/README.md#adr-0015)). Narrows two non-goals (§4.3); adds §15.5, threats T-13 to T-19 (§17.1), §18.6, retention classes (§13.8), risks R-19 to R-22, questions Q-11 to Q-15 and requirements DF-150 to DF-174 (A.7). WhatsApp, Messenger, Instagram and iMessage stay in Tier C; §18.1 is unchanged |
| 1.3 | 2026-12-25 | S. Udoshi | **Amendment A3 (pilot-scoped)** — Meta glasses Glance pilot ([ADR-0016](adr/README.md#adr-0016)): amends §15.5 and DF-172 to allow a documented, platform-authorized, opt-in isolated Glance command channel pilot for one paired wearer and one dedicated conversation; clarifies §18.1 that session-cookie collection, unauthorized scraping, and external credentials remain non-mergeable and outside this repository |

### Contents

**Part I — Thesis**
1. [Executive summary](#1-executive-summary) · 2. [Problem statement](#2-problem-statement) · 3. [Vision & product principles](#3-vision--product-principles) · 4. [Goals, non-goals, and scope](#4-goals-non-goals-and-scope) · 5. [Users, jobs, and market](#5-users-jobs-and-market)

**Part II — Specification**
6. [Domain model & core concepts](#6-domain-model--core-concepts) · 7. [The self-organizing engine](#7-the-self-organizing-engine) · 8. [The visual grammar](#8-the-visual-grammar) · 9. [Interaction model & advanced UX](#9-interaction-model--advanced-ux) · 10. [Widget system, catalog, and SDK](#10-widget-system-catalog-and-sdk) · 11. [Alerts & notifications](#11-alerts--notifications) · 12. [Onboarding & progressive disclosure](#12-onboarding--progressive-disclosure)

**Part III — Engineering**
13. [Technical architecture](#13-technical-architecture) · 14. [Data, storage, and sync](#14-data-storage-and-sync) · 15. [Connector fabric](#15-connector-fabric) · 16. [Rendering & performance engineering](#16-rendering--performance-engineering) · 17. [Security & privacy](#17-security--privacy) · 18. [Responsible use & data ethics](#18-responsible-use--data-ethics) · 19. [Accessibility, internationalization & inclusive design](#19-accessibility-internationalization--inclusive-design) · 20. [The AI layer](#20-the-ai-layer)

**Part IV — Execution**
21. [Engagement, retention & ethical stickiness](#21-engagement-retention--ethical-stickiness) · 22. [Quality, testing & documentation](#22-quality-testing--documentation) · 23. [Metrics & analytics](#23-metrics--analytics) · 24. [Business model & pricing](#24-business-model--pricing) · 25. [Go-to-market](#25-go-to-market) · 26. [Roadmap & release plan](#26-roadmap--release-plan) · 27. [Risks](#27-risks) · 28. [Open questions & decisions needed](#28-open-questions--decisions-needed)

**Appendices** — A. [Requirements register](#appendix-a--requirements-register) · B. [Glossary](#appendix-b--glossary) · C. [Interface sketches](#appendix-c--interface-sketches) · D. [GA launch checklist](#appendix-d--ga-launch-checklist)

### How to read this document

Sections 1–5 are the **product thesis** — read these if you are deciding whether to fund or join the project. Sections 6–11 are the **product specification** — read these if you are designing or building. Sections 12–17 are the **execution plan** — read these if you are scheduling, hiring, or shipping. Appendix A is the normative requirements register; every requirement carries a `DF-###` identifier, a MoSCoW priority, and acceptance criteria. Where this document says **MUST**, **SHOULD**, or **MAY**, the terms carry their RFC 2119 meanings.

---

## 1. Executive summary

### 1.1 The one-paragraph version

Every application a person uses presents its own reverse-chronological feed, sorted by recency, with every item rendered at equal visual weight. The user is left to act as the integration layer, the triage engine, and the analyst for their own life. **DayFlow inverts this.** It replaces recency-ordered streams with *state-ordered surfaces*: a living board of widgets that each answer three questions about one slice of your life — *where does this stand, what changed, and does it need me?* The board reorganizes itself as the day moves, promoting what deviates from your personal baseline and quietly demoting what does not. It ships as one product across web, desktop, and mobile, built on a shared TypeScript core, with a local-first data model, an Apache-2.0 widget SDK, and a commercial tier that funds encrypted sync, premium connectors, and AI narration.

### 1.2 What we are building, concretely

1. **A board**, not a feed. A responsive canvas of widgets that the system arranges by *salience*, not by recency or by the order the user happened to add things.
2. **A widget grammar.** A small, rigorously specified set of visual forms — stat tile, meter, bullet, sparkline, band, horizon strip, stream, ring, heat grid — that every widget composes from. No widget invents its own chart.
3. **A salience engine.** A deterministic, explainable scoring pipeline that converts raw signals into a ranked layout, with hysteresis so the board never shuffles under the user's hands.
4. **A narration layer.** An LLM that writes the morning Brief, explains anomalies in plain language, builds widgets from a sentence, and proposes layouts — but never silently moves anything.
5. **A connector fabric.** Local-first fetching wherever the platform allows, with a thin cloud relay for OAuth custody, webhook fan-in, and rate-limited APIs that cannot be called from a client.
6. **Three real clients.** A web PWA, a genuinely native-feeling Tauri desktop app with a tray Glance and global hotkey, and a React Native mobile app that ships true OS home-screen and Lock Screen widgets.

### 1.3 Why now

Four things are simultaneously true for the first time:

- **Local-first infrastructure matured.** CRDTs (Yjs, Automerge), WASM SQLite with OPFS, and SQLite-on-mobile make a genuinely offline, syncable, encrypted personal datastore a six-week problem rather than a two-year one.
- **The cost of narration collapsed.** Summarizing twelve signals into four sentences costs fractions of a cent. A daily Brief for a million users is an infrastructure line item, not a business model risk.
- **Cross-platform rendering converged.** Tauri 2 gives a 10–20 MB desktop binary with native webview and real OS integration; React Native + Expo is a mature mobile target; the same TypeScript core drives all three.
- **Notification fatigue reached its political moment.** Screen-time anxiety, Focus modes, and "digital minimalism" are mainstream consumer concerns. A product whose explicit success metric is *less time in app* has a market it would not have had in 2016.

### 1.4 Strategic bet

We are betting that **arrangement is the product**. Dashboards are a solved rendering problem and an unsolved curation problem. Every competitor — from Notion dashboards to Apple's Smart Stack to Grafana — either makes the user do the arranging or arranges by a single crude heuristic (time of day, usage frequency). DayFlow's defensibility is a salience model that learns one person's baselines well enough that the top of the board is right four times out of five. That is a data and feedback-loop advantage, not a feature.

### 1.5 Success in one sentence

**A user opens DayFlow, looks at it for eleven seconds, learns something they did not know, closes it, and does not feel they missed anything.**

---

## 2. Problem statement

### 2.1 The waterfall

A person with an ordinary digital life is subscribed, often involuntarily, to a dozen or more continuous event streams:

| Stream | Typical daily volume | Fraction that needs the user today |
|---|---|---|
| Email (primary + promotions) | 80–250 | 3–8 |
| Group chat / DMs (Slack, Discord, WhatsApp) | 150–600 messages | 5–20 |
| Calendar changes & invites | 2–15 | 2–15 |
| Financial transactions | 3–20 | 0–2 |
| Code review / ticket activity | 10–80 | 2–10 |
| Package & delivery events | 1–8 | 1–3 |
| Health & activity sensor readings | 1,000+ samples | 0–1 |
| News / RSS / social | 200–2,000 | 0–3 |
| Home automation & device telemetry | 50–500 | 0–2 |
| Travel, transit, weather | 5–40 | 0–5 |

Three structural failures follow, and they are failures of *presentation*, not of volume:

**F1 — Uniform weight.** Each stream presents its items at equal visual weight within its own app. A fraud alert and a newsletter occupy the same row height. The user performs triage that the system had enough information to perform for them.

**F2 — No cross-domain synthesis.** The streams never speak to each other. "Your 14:00 flight is delayed ninety minutes," "your connection is 55 minutes," and "your card was declined at the airline's rebooking page" are three notifications in three apps. The synthesis — *you will miss your connection and cannot currently pay to fix it* — exists nowhere.

**F3 — State is not recoverable from events.** Streams are append-only logs of what *happened*. Humans need to know where things *stand*. Recovering "am I on track for my savings goal" from a transaction log is work, and the user does it by hand, badly, or not at all.

### 2.2 The failure of the existing answer

The market's current answer is the **notification** and the **manually built dashboard**. Both fail predictably.

**Notifications fail on precision.** A notification is a binary interrupt applied to a continuous importance distribution. Because senders optimize for engagement, the interrupt threshold drifts toward zero, and the rational user response is global muting. Muting destroys the channel for genuinely critical events — the precision collapse becomes a recall collapse.

**Manual dashboards fail on maintenance.** Notion dashboards, Grafana boards, iOS widget stacks, and Windows Widgets all require the user to decide, in advance, what will matter. That decision is made once, when the user is enthusiastic, and then decays. Six weeks later the board shows what mattered six weeks ago. Grafana solves this for servers because servers have operators; nobody is the operator of their own life.

### 2.3 Problem statement, formally

> People cannot maintain situational awareness across their digital lives, because the information arrives as undifferentiated reverse-chronological events rather than as ranked, synthesized state — and every existing remedy either demands continuous manual curation or degrades into noise.

### 2.4 Evidence we should gather before committing (validation plan)

This PRD proceeds on the thesis above. Before M2 (Desktop Beta) we **MUST** have evidence for it. See §23.6 for the research plan. Specifically we need:

- **E1 — Diary study (n ≥ 24, mixed technical fluency):** count per-participant "missed-important" and "interrupted-for-nothing" events over 7 days. Hypothesis: ≥ 3 missed-important/week at median.
- **E2 — Alpha instrumented baseline:** median *time-to-orient* on a participant's existing tool set vs. DayFlow. Hypothesis: ≥ 40% reduction by week 4.
- **E3 — Salience precision:** fraction of sessions where the hero widget was the thing the user came for, self-reported via one-tap feedback. Hypothesis: ≥ 0.70 by week 8 of personalization.

If E3 lands below 0.55 after remediation, the self-organizing thesis is wrong and the product should pivot to assisted-manual curation. That is a stated kill criterion, not a risk.

---

## 3. Vision & product principles

### 3.1 Vision statement

> **DayFlow is the first screen you look at and the last thing you need to.**
> It holds the shape of your day in one view — not the firehose, but the state. It is beautiful enough that you want it open, calm enough that you forget it is there, and honest enough that when it does speak up, you believe it.

### 3.2 Product principles

These are decision rules, not slogans. Each is falsifiable and each has killed a feature.

**P1 — Seconds-to-clarity, never minutes-in-app.**
We optimize for the user leaving. Session length is a *guardrail metric with a ceiling*, not a goal. Any feature whose mechanism of action is "keeps the user looking longer" is rejected regardless of its effect on retention. *Killed by this principle: infinite activity feed, "related widgets" carousel, streaks.*

**P2 — Compared to what?**
No naked numbers. Every quantitative widget MUST present its value against a reference — a target, a personal baseline, a prior period, or a normative band. A number without a comparator is a trivia item, and trivia items are noise. *This is a hard review gate for every widget in the catalog and the SDK.*

**P3 — The board moves between glances, not during them.**
Reflow is forbidden while the user's attention is demonstrably on the board (pointer inside, focus within, scroll in the last 400 ms, or within 1.5 s of app foreground). Furniture does not move while someone is sitting on it. Violating this destroys spatial memory, which is the entire reason a board beats a feed.

**P4 — Explainable before clever.**
Every placement, promotion, alert, and AI statement MUST be able to answer "why am I seeing this?" in one sentence sourced from real inputs. A model that cannot explain itself does not get to arrange the board; it gets to narrate it.

**P5 — Interrupt is a scarce, budgeted resource.**
The product has a hard weekly budget of critical interrupts. Exceeding it is a bug with the same severity as a crash. Trust in the channel is the asset; each unnecessary interrupt spends it.

**P6 — Calm by default, dense on demand.**
The default board is sparse and quiet. Density is a deliberate, discoverable escalation (Studio mode), not the starting state. New users must never meet a wall of charts.

**P7 — Local by default, cloud by consent.**
Data lives on the device. Anything that leaves it does so because the user turned on a named feature, after being told in plain language what leaves and why. "Encrypted in transit" is not consent.

**P8 — Universal design, not an accessibility pass.**
There is no "accessible mode." The default experience meets WCAG 2.2 AA, works at 200% text zoom, is fully keyboard-operable, is comprehensible at a 9th-grade reading level, and never encodes meaning in color alone. We are building for a 14-year-old, a 79-year-old, and a screen-reader user with the same artifact.

**P9 — The user's model beats ours.**
A pin always wins. A mute always wins. A dismissal always teaches. The engine's job is to be right about the 90% the user has not expressed an opinion on, and to get out of the way instantly on the 10% they have.

**P10 — One grammar, many widgets.**
Widgets compose from a fixed visual vocabulary (§8). A third-party widget that invents a new chart type is rejected from the marketplace. Consistency of encoding is what makes a board scannable rather than a collage.

### 3.3 Experience pillars

| Pillar | What it means | How we know we have it |
|---|---|---|
| **Orient** | In under 12 seconds, the user knows the shape of their day | Time-to-orient p50 < 12 s |
| **Notice** | Deviations surface without being hunted for | Hero-widget precision ≥ 0.70 |
| **Act** | Anything that needs the user is one tap from being handled | ≥ 60% of T1 alerts resolved in-app |
| **Trust** | The user believes the quiet means quiet | False-interrupt rate < 1/user/week |
| **Delight** | The user shows it to someone | Organic board-share rate ≥ 8% MAU |

### 3.4 Brand & tone

DayFlow is **instrumentation, not decoration**. The reference points are a well-designed aircraft primary flight display, a Braun wall clock, and a good hospital bedside monitor: dense where density earns its place, silent otherwise, and absolutely unambiguous in an emergency. The voice is plain, specific, and unexcited. It never says "Great job!" It says "You are 1,400 steps short of your 14-day median, with 3 hours of daylight left."

---

## 4. Goals, non-goals, and scope

### 4.1 Business goals

| ID | Goal | Target | Horizon |
|---|---|---|---|
| BG-1 | Validate the salience thesis | Hero precision ≥ 0.70; E1–E3 met | M2 (Desktop Beta) |
| BG-2 | Reach product-market fit signal | D30 retention ≥ 32%; NPS ≥ 40 | M3 + 90 days |
| BG-3 | Establish the widget ecosystem | ≥ 120 community widgets; ≥ 25 with > 1k installs | M4 + 180 days |
| BG-4 | Reach contribution margin positive | Paid conversion ≥ 5.5% of MAU; CM ≥ 70% | GA + 12 months |
| BG-5 | Make self-hosting real | ≥ 500 verified self-hosted relay deployments | GA + 12 months |

### 4.2 User goals

| ID | Goal | Measured by |
|---|---|---|
| UG-1 | Know where my day stands without opening six apps | Time-to-orient; apps-opened-before-10am (self-report) |
| UG-2 | Stop missing the things that actually matter | Missed-important events/week (diary + self-report) |
| UG-3 | Stop being interrupted for things that don't | False-interrupt rate; mute rate |
| UG-4 | Have something that looks good enough to leave open | Board-share rate; always-on-top usage (desktop) |
| UG-5 | Set it up in under two minutes without reading anything | Onboarding completion ≥ 80%; TTFV p50 < 120 s |
| UG-6 | Trust it with my data | Permission-grant rate; sync opt-in rate; churn-on-privacy ≤ 2% |

### 4.3 Non-goals (v1)

Each of these is a deliberate exclusion with a reason. Re-opening one requires a documented decision.

| Non-goal | Why not |
|---|---|
| **Being a replacement client** (mail client, task manager, or a client for someone else's chat network) | DayFlow shows state and hands off. Becoming a client means competing on feature depth with mature apps and inheriting their maintenance surface. Deep-link out; do not re-implement. *(A2)* The one exception is DayFlow's own messenger (§15.5), which connects DayFlow users to each other and replaces no other client. |
| **Team / shared dashboards** | A fundamentally different product (permissions, roles, audit, SSO). It is the obvious v2 wedge into B2B; shipping it in v1 would compromise the local-first model. |
| **A general BI / analytics tool** | Grafana, Metabase, and Superset exist and are better at it. We are a personal situational-awareness product with a fixed visual grammar, which is the opposite design goal. |
| **Social features, feeds, comments, following** | Directly violates P1. Board *snapshots* are shareable as artifacts. *(A2)* Private messaging between people who both agreed to it is allowed (§15.5). Public profiles, people search, follower counts, public rooms and feeds remain excluded. |
| **Arbitrary third-party code with network access** | Marketplace widgets run sandboxed with declared capability scopes only (§9.4). An unsandboxed plugin model is a supply-chain breach waiting to happen in an app holding OAuth tokens. |
| **Ad-supported tier** | An ad inventory makes attention the product, which inverts P1 permanently. |
| **Smart-TV, watch, car, and e-ink clients** | Watch and e-ink are credible post-GA surfaces. Not v1. |
| **Full EHR / clinical integration** | Despite the author's domain, consumer health data in v1 is device-sourced only (Apple Health / Health Connect). FHIR-backed clinical widgets are a regulated, post-GA question (§18.4). |

### 4.4 In scope for v1.0 GA

- Boards, widgets, the salience engine, the layout solver, and the alert pipeline
- The nine-form visual grammar and the Lumen design system in light and dark
- Three clients (web PWA, Tauri desktop, React Native mobile incl. OS widgets)
- Tier-A connector catalog (18 connectors, §10.3)
- Local-first store with optional E2EE sync; connector relay
- The Brief, anomaly explanation, and natural-language widget authoring
- Widget SDK v1 and a reviewed marketplace
- Free and Plus tiers; self-host distribution
- *(A2)* DayFlow Messenger: private chat, files, calls and video conferences between DayFlow users (§15.5), behind a flag until its launch gates pass

---

## 5. Users, jobs, and market

### 5.1 Positioning on "no specific demographic"

The product has no demographic target, which is a **design constraint, not a marketing vacuum**. It means:

- **We cannot assume technical fluency.** No JSON, no query language, no cron syntax, no "API key" in the default path. Anything a power user can configure, a novice must be able to get a good default for.
- **We cannot assume a use case.** The onboarding must *discover* the use case rather than assume one, which is why onboarding is built around life-area selection rather than connector selection (§11.2).
- **We must serve the extremes simultaneously.** The mechanism is **progressive disclosure with a hard floor**: Simple mode exposes no grid editing, no thresholds, and no formulas; Studio mode exposes all of it. The same board renders in both. Nobody is on a lesser product; they are on a different control surface over the same product.
- **We design for the widest ability range by default** (P8), because "everyone" includes low-vision users, motor-impaired users, and users reading in a second language.

### 5.2 Usage archetypes

These are behavioral archetypes, not demographics. A single person may be two of them on different days, and the product must not force a choice.

**A1 — The Orienteer (primary, ~40% of expected base).**
Wants one morning read: calendar shape, weather, commute, a money glance, one health number, anything on fire. Opens 2–4 times a day for under 20 seconds. Will never edit a grid. **Success = the default board is right.** This archetype decides whether the product retains, and it is the one most existing dashboard products fail.

**A2 — The Tracker (~25%).**
Has two or three things they are actively trying to move — a savings target, a training block, a reading goal, a side-project metric. Wants trend, baseline, and pace-to-target, not raw values. Will configure thresholds if asked nicely once. **Success = pace-to-target widgets and the weekly recap.**

**A3 — The Operator (~20%).**
Runs something — a small business, a homelab, an on-call rotation, a household's logistics. Cares most about the alert tiering being correct and about always-on surfaces (tray Glance, always-on-top mini-board, second monitor). Technically fluent; will write a custom REST widget. **Success = alert precision and the desktop ambient surfaces.** This archetype is the marketplace's supply side.

**A4 — The Curator (~10%).**
Treats the board as an object. Cares about typography, theme, arrangement, and showing it to people. Drives organic acquisition almost entirely. **Success = theme depth, board snapshots, and Studio mode.**

**A5 — The Carer (~5%, strategically important).**
Tracks a household or a dependent — an aging parent's medication adherence, a child's school calendar, a shared budget. Needs shared-read boards, large type, and unambiguous alerting. Partly served in v1 (large type, simple mode, alerting); fully served when shared boards ship in v2. **Listed explicitly because it is the clearest path from consumer to a regulated/clinical adjacency.**

### 5.3 Jobs to be done

| JTBD | Trigger | Current workaround | What DayFlow does |
|---|---|---|---|
| "Tell me the shape of my day before I commit to it" | Waking; sitting down at the desk | Opening 4–6 apps in sequence | The Brief + the morning board state |
| "Tell me if anything changed while I was away" | Returning from a meeting, flight, weekend | Scrolling three inboxes | Change-since-last-seen diff on the board |
| "Tell me if I'm on pace" | Mid-week, mid-month | Mental arithmetic, usually wrong | Pace-to-target bullet widgets |
| "Tell me what's unusual, not what's new" | Vague unease | None — this job is entirely unserved | Baseline-deviation scoring, anomaly cards |
| "Interrupt me only if it's real" | Always on | Global mute + periodic anxious checking | Four-tier alert pipeline with a budget |
| "Let me show someone where things stand" | Standup; family logistics; a check-in | Screenshots | Board snapshot export |

### 5.4 Competitive landscape

| Product | What it does well | Where it leaves room | Our wedge |
|---|---|---|---|
| **Apple Smart Stack / iOS widgets** | Native, gorgeous, zero-friction, on-device intelligence | One crude heuristic (time + usage), siloed per app, no cross-source synthesis, no desktop/web parity | Cross-source synthesis + a real salience model + the same board everywhere |
| **Windows Widgets / Google Discover** | Default distribution | Content-feed economics; optimizes for engagement, not clarity; not user-configurable in any serious way | We optimize for the user leaving |
| **Notion / Obsidian dashboards** | Infinitely flexible, loved by power users | Pure manual curation; decays within weeks; no real-time signals; steep floor | Self-organizing, real-time, zero-floor |
| **Grafana / Datadog** | Best-in-class time-series rigor | Built for operators of systems, not of lives; no consumer connectors; hostile defaults | Consumer connectors + a fixed, humane grammar |
| **Rise / Sunsama / Motion** | Excellent at one domain (time) | Single-domain; prescriptive about process | Multi-domain and non-prescriptive |
| **Glance / Homepage / Dashy (self-hosted)** | Beloved by the homelab crowd, open source | YAML-configured, desktop-browser-only, no mobile, no intelligence | Same openness, but with mobile, polish, and a zero-config path |
| **Samsung/Google "At a Glance"** | Good ambient lock-screen presence | Shallow, uncustomizable, OS-locked | Depth + portability |

**The honest competitive read:** the incumbent threat is not another dashboard startup — it is Apple or Google extending their widget stack with cross-app intelligence. Our defense is (a) cross-ecosystem reach they will not pursue (a Google widget will never read iMessage), (b) an open widget SDK they cannot match for structural reasons, and (c) a personal-baseline model whose quality depends on a feedback loop we start building first. We should expect three years of head start, not ten.

### 5.5 Market sizing (order-of-magnitude, to be refined)

Deliberately coarse; this is a sanity check, not a forecast.

- **TAM:** ~1.1 B people in high-smartphone-penetration markets using ≥ 4 of the streams in §2.1 daily.
- **SAM:** ~85 M "productivity-tool-adopting" users — people who have paid for at least one productivity or quantified-self app. Proxy: combined paid user bases of the note-taking, time-blocking, and habit-tracking categories.
- **SOM (3 yr):** 1.2–2.5 M MAU, 5.5–8% paid → 70–200 k subscribers → **$5–14 M ARR**. This funds a 20–30 person team and is the threshold at which the connector catalog becomes self-sustaining.

The sizing is not the interesting number. The interesting number is **hero-widget precision**, because the entire business is a function of whether the top of the board is right.
---

## 6. Domain model & core concepts

The vocabulary below is normative. It is used identically in the UI copy, the SDK, the database schema, and the API. Divergence between these layers is a defect.

### 6.1 The object graph

```
Account
└── Profile (1..n)                 "Work", "Home" — isolation boundary for sources & boards
    ├── Source (0..n)              a connected account: "Google Calendar — personal"
    │   └── Stream (1..n)          a typed channel from that source: "events", "free_busy"
    │       └── Signal (0..n)      one normalized observation at a point in time
    ├── Board (1..n)               a canvas: "Morning", "Work", "Money"
    │   ├── Placement (0..n)       a widget instance's position/size/pin state on this board
    │   └── LayoutVersion (1..n)   immutable snapshot; every reflow writes one
    ├── Widget (0..n)              a configured instance of a WidgetType bound to Metrics
    │   ├── Metric (1..n)          a named, typed, derived series ("steps.daily")
    │   ├── Baseline (0..n)        a learned reference distribution for a Metric
    │   └── Rule (0..n)            a user- or system-authored threshold/condition
    ├── Alert (0..n)               a fired Rule with a tier and a lifecycle
    ├── Brief (0..n)               a generated narrative for a time window
    └── Preference                 weights, quiet hours, density, theme, a11y settings
```

### 6.2 Definitions

**Signal.** The atomic unit. A normalized observation with a timestamp, a value (scalar, enum, duration, money, geo, or document reference), a unit, a provenance chain, and a confidence. Signals are immutable and append-only. *Everything in DayFlow is derived from Signals; nothing else is a source of truth.*

**Metric.** A named, typed derivation over Signals — an aggregation, a rate, a ratio, a countdown, or a state machine. Metrics are what widgets bind to. `steps.daily`, `calendar.next_event_minutes`, `finance.discretionary_mtd`, `inbox.unread_from_vip`. A Metric declares its unit, its domain (bounded/unbounded), its "up is good" polarity, and its expected cadence.

**Baseline.** A learned reference distribution for a Metric — a rolling personal median with an interquartile envelope, segmented by the cycles that matter for that Metric (hour-of-day, day-of-week, month). The Baseline is what makes P2 ("compared to what?") answerable automatically, and it is what makes deviation scoring possible. **Baselines require a warm-up period** (§7.6); the product must behave gracefully before they exist.

**Widget.** A configured instance of a WidgetType, bound to one or more Metrics, with a visual form, thresholds, and a refresh cadence. A Widget is *not* a chart — it is a bounded claim about one slice of life, rendered using the grammar.

**WidgetType.** The template: a manifest, a schema for its configuration, its declared capability scopes, its default form, and its renderer. First-party or marketplace.

**Board.** A named canvas with a responsive grid, a density setting, a theme, a scope (which Sources it may read), and an arrangement policy (auto / assisted / manual).

**Placement.** A widget's position, span, size tier, pin state, and mute state *on a specific board*. The same Widget may be placed on several boards with different placements.

**LayoutVersion.** Every arrangement change writes an immutable version with the triggering reason, the scores at the time, and the diff. This is what powers "why did this move?", undo, and layout history. It is also the audit trail that makes P4 enforceable.

**Salience.** A scalar in [0, 1] per widget per tick, from the engine in §7. It determines size tier and position.

**Alert.** A fired Rule, with a tier (T0–T3), a dedupe key, a lifecycle (fired → acknowledged → resolved/expired), and a delivery record. Alerts are first-class objects, not notifications — a notification is one possible *delivery* of an alert.

**Brief.** A generated narrative covering a window, assembled from the highest-salience widgets, anomalies, and horizon items. Briefs are persisted and browsable; they are the product's memory.

**Calm shelf.** The collapsed region holding widgets whose salience fell below the display floor. Nothing is ever deleted by the engine — it is shelved, visibly, with a count. Users must always be able to see what the system decided not to show them.

### 6.3 The Signal envelope (normative)

Every connector, first-party or third-party, emits this shape. It is the single integration contract.

```ts
export interface Signal<T = SignalValue> {
  id: string;                      // ULID — monotonic, sortable
  sourceId: string;                // FK → Source
  streamKey: string;               // e.g. "calendar.events"
  observedAt: string;              // ISO 8601 with offset — when the fact was true
  ingestedAt: string;              // ISO 8601 — when we learned it
  value: T;
  unit: Unit | null;               // 'count' | 'step' | 'ms' | 'kcal' | ISO-4217 | …
  dimensions: Record<string, string>; // low-cardinality tags: account, category, calendar
  provenance: {
    connector: string;             // 'google-calendar'
    connectorVersion: string;
    fetchedVia: 'device' | 'relay' | 'webhook' | 'manual' | 'derived';
    upstreamId?: string;           // for idempotent upsert
  };
  confidence: number;              // 0..1 — estimates/forecasts are < 1
  ttlSeconds: number | null;       // retention hint; null = keep per policy
  schemaVersion: number;
}

export type SignalValue =
  | { kind: 'scalar';   n: number }
  | { kind: 'money';    minor: number; currency: string }  // integer minor units, never float
  | { kind: 'duration'; ms: number }
  | { kind: 'enum';     v: string; domain: string[] }
  | { kind: 'bool';     v: boolean }
  | { kind: 'interval'; startsAt: string; endsAt: string }
  | { kind: 'geo';      lat: number; lon: number; accuracyM?: number }
  | { kind: 'text';     v: string; truncated: boolean }
  | { kind: 'ref';      uri: string; title: string; mime?: string };
```

**Design notes that matter.**
- `observedAt` vs. `ingestedAt` is not pedantry. Late-arriving data is the norm (a bank posts a transaction two days after it occurred). Baselines computed on `ingestedAt` are wrong, and deltas computed on it produce phantom anomalies. **All analytics use `observedAt`; all "what's new since I last looked" uses `ingestedAt`.**
- `confidence < 1` is how forecasts, estimates, and stale caches enter the system honestly. The UI renders confidence as a visual property (§8.7), so a forecast never looks like a measurement.
- `value.money` is integer minor units. Floating-point currency is a defect class we are not going to have.
- `dimensions` is explicitly low-cardinality. High-cardinality content (message bodies, subject lines) goes in `value.text` or `value.ref` and is subject to stricter retention.

### 6.4 State machine: Widget lifecycle

```
                   ┌──────────┐
   created ──────► │ warming  │ ── baseline ready ──► ┌────────┐
                   └────┬─────┘                       │ active │ ◄──┐
                        │                             └───┬────┘    │
                   no data 72h                            │         │ source restored
                        ▼                        salience < floor   │
                   ┌──────────┐                           ▼         │
                   │  stalled │◄── source error ──── ┌──────────┐   │
                   └────┬─────┘                      │ shelved  │───┘
                        │                            └──────────┘
                  user removes
                        ▼
                   ┌──────────┐
                   │ archived │   (soft delete; recoverable 30 days)
                   └──────────┘
```

**`warming` is a required state, not an edge case.** For the first 7–14 days of a Metric's life there is no baseline, so deviation scoring is unavailable. During warming a widget renders its value with an explicit "learning your pattern" affordance and is scored on horizon pressure and actionability only. Shipping without a designed warming state is the single most common way "intelligent" dashboards feel broken on day one.

**`stalled` must be loud but not alarming.** A widget whose source has failed shows its last known value, dimmed, with the age ("as of 2 days ago") and a one-tap reconnect. It is *never* silently removed and it *never* shows a stale number as if it were current. Silent staleness is the most dangerous failure mode in the entire product: it causes confident wrong decisions.

---

## 7. The self-organizing engine

This is the differentiator. It is specified in more detail than anything else in this document because it is where the product succeeds or fails.

### 7.1 Architecture of the engine

The engine is a pure function pipeline, implemented in `@dayflow/core` with **no DOM, no network, and no I/O**, so it is exhaustively testable and runs identically on all three platforms.

```
Signals ──► [1. Derive]  ──► Metrics
Metrics ──► [2. Baseline] ──► Baselines + z-scores
        ──► [3. Score]    ──► Salience per widget  (deterministic, explainable)
        ──► [4. Damp]     ──► Stabilized salience  (hysteresis, rate limits, focus lock)
        ──► [5. Solve]    ──► Layout per breakpoint (constraint solver)
        ──► [6. Narrate]  ──► Brief / anomaly copy  (LLM — optional, never gates layout)
```

Stages 1–5 are deterministic and run offline. Stage 6 is optional, asynchronous, and failure-tolerant: **if narration is unavailable the product is fully functional.** This separation is what makes P4 ("explainable before clever") structurally true rather than aspirational.

### 7.2 Stage 3 — the salience score

For each widget *w* at tick *t*:

```
S(w,t) = clamp01(
      wD · Deviation(w,t)
    + wH · Horizon(w,t)
    + wA · Actionability(w,t)
    + wV · Volatility(w,t)
    + wF · Affinity(w)
    + wN · Novelty(w,t)
    − wQ · Quietude(w,t)
)
```

Then overridden by user intent:

```
if pinned(w):   S := max(S, PIN_FLOOR[tier])      // a pin guarantees a minimum
if muted(w):    S := min(S, SHELF_CEILING)        // a mute guarantees a maximum
if snoozed(w):  S := 0 until snoozeUntil
```

**The components, each bounded [0,1]:**

| Component | Definition | Why it is in the model |
|---|---|---|
| **Deviation** `D` | `min(1, |z| / Z_MAX)` where `z` is the robust z-score of the current value against its Baseline for the matching cycle segment (`z = (x − median) / (1.4826 · MAD)`), `Z_MAX = 3.5` | The core insight: *unusual* beats *new*. This is the component that no competitor has. |
| **Horizon** `H` | `1 − min(1, timeToEvent / horizonWindow)`, where `horizonWindow` is per-Metric (a flight: 6 h; a bill: 5 d; a meeting: 45 min) | Deadlines are salient in proportion to their proximity. Monotone and trivially explainable. |
| **Actionability** `A` | `1.0` if the widget currently exposes a resolving action; `0.4` if it exposes a deep link only; `0` otherwise | Things you can do something about outrank things you cannot. |
| **Volatility** `V` | Normalized rate of change over the last *k* samples relative to the Metric's own historical rate-of-change distribution | Distinguishes "moving fast" from "sitting at an unusual level". A falling battery at 40% matters more than a stable one at 30%. |
| **Affinity** `F` | Learned per-widget interest from dwell time, taps, expansions, and explicit feedback; EWMA with a 21-day half-life | Personalization that the user never has to configure. Half-life is deliberately long: attention is noisy day to day. |
| **Novelty** `N` | `1` for a widget's first appearance of a genuinely new state, decaying over 3 ticks | Prevents "fresh information" from being invisible just because it hasn't accrued deviation yet. Short decay prevents novelty-chasing. |
| **Quietude** `Q` | `min(1, hoursSinceLastMeaningfulChange / 72)` | An explicit *negative* term. A widget that has said the same thing for three days should recede. Without this, boards calcify. |

**Default weights (v1, globally tuned, per-user adaptive post-M3):**

| Weight | Value | Rationale |
|---|---|---|
| `wD` Deviation | 0.30 | The thesis. Largest single term. |
| `wH` Horizon | 0.26 | Nearly co-equal: a near deadline is reliably the right answer. |
| `wA` Actionability | 0.14 | Strong but must not let a chatty actionable widget dominate. |
| `wV` Volatility | 0.10 | Supporting signal; noisy on sparse metrics. |
| `wF` Affinity | 0.12 | Deliberately below Deviation — personalization must not create a filter bubble where the unusual gets hidden because the user usually ignores that widget. |
| `wN` Novelty | 0.08 | Small by design. |
| `wQ` Quietude | 0.18 | Large, because decay is what keeps the board alive. |

> **Tuning governance.** Weights are configuration, not code, and live in a versioned `SalienceProfile`. Every weight change ships behind a flag, is evaluated against a held-out replay corpus of consented user signal histories, and must not regress hero-precision. Per-user adaptation (post-M3) adjusts weights within **±0.08** of the global profile — bounded so that no user's engine can drift into a degenerate state.

### 7.3 Explainability (normative)

Every widget MUST be able to render its score decomposition on demand. "Why this?" shows the top three contributing terms in plain language, generated from the decomposition — not from the LLM.

> **Why is this at the top?**
> · Your spending in Dining is **2.4× your usual Tuesday** (biggest factor)
> · The month's budget window closes in **4 days**
> · You opened this widget 6 times in the last 2 weeks
> *Based on 61 days of your own data. [Adjust] [Mute] [Pin]*

This panel is a **release gate**, not a nice-to-have: a board that cannot explain itself is one the user stops trusting the first time it is wrong, and it *will* be wrong.

### 7.4 Stage 4 — damping (why the board feels calm)

Raw salience is far too jittery to drive a layout directly. Five mechanisms stabilize it. **These are the difference between "self-organizing" and "nauseating."**

**1. Focus lock (P3).** No reflow is committed while any of: pointer within the board bounds; keyboard focus within the board; scroll event in the last 400 ms; < 1.5 s since app foreground; a widget is expanded; a text input is focused. Pending reflows queue and apply on the next idle window, with a non-modal "Board updated" affordance that lets the user see the diff rather than discover it.

**2. Hysteresis band.** Promotion to tier *k* requires `S > threshold(k) + δ`; demotion requires `S < threshold(k) − δ`, with `δ = 0.06`. A widget oscillating around a boundary therefore stays put.

**3. Dwell requirement.** A tier change requires the condition to hold for **2 consecutive ticks** (default tick = 60 s; foreground-throttled to 30 s; background 300 s). **Exception:** T0-alert-bearing widgets promote immediately — safety overrides calm.

**4. Move budget.** At most **3 position changes per board per hour** under normal conditions, and at most **1 change to the hero slot per 15 minutes**. Budget exhaustion defers lower-ranked moves rather than dropping them. T0 promotions are exempt and are not charged against the budget.

**5. Reduced-motion and stability preferences.** `prefers-reduced-motion` forces cross-fade instead of FLIP translation. An explicit **"Keep my layout still"** preference extends the dwell requirement to 10 ticks and the move budget to 1/hour, effectively producing a near-static board that still re-sorts overnight. This setting must be reachable from the first time the board visibly moves.

### 7.5 Stage 5 — the layout solver

Salience produces an ordering; the solver turns an ordering into a layout. It is a greedy bin-packer with constraints, not an optimizer — predictability beats optimality here.

**Size tiers** (by salience band, thresholds are configuration):

| Tier | Band | Grid span (12-col desktop) | Max count | Content obligation |
|---|---|---|---|---|
| **Hero** | S ≥ 0.82 | 6 × 2 | 1 | Full form + context + primary action + narrative line |
| **Primary** | 0.58 ≤ S < 0.82 | 4 × 2 | 4 | Form + comparator + action |
| **Standard** | 0.34 ≤ S < 0.58 | 3 × 2 | 8 | Form + comparator |
| **Compact** | 0.16 ≤ S < 0.34 | 2 × 1 | 12 | Value + delta + sparkline |
| **Shelved** | S < 0.16 | Calm shelf (collapsed row) | ∞ | Label + value only |

**Solver constraints (hard):**
- C1 — Exactly one Hero per board, always. A board with no widget above 0.82 promotes its top-ranked widget to Hero anyway. *An empty hero slot is a bug; the board must always lead with something.*
- C2 — Reading order equals salience order in the DOM and in the accessibility tree, independent of visual position. Screen-reader and keyboard order is always the true priority order.
- C3 — No orphan rows: the solver may downsize a widget by one tier to close a gap, never upsize one.
- C4 — Pinned widgets hold their grid coordinates exactly; the solver packs around them.
- C5 — Grouped widgets (user- or system-defined "clusters", e.g. three finance widgets) stay adjacent and are promoted/demoted as a unit.
- C6 — Minimum legible size per form: a form that cannot render legibly at the assigned tier degrades to the next simpler form (band → sparkline → stat tile) rather than rendering illegibly. *The grammar has a defined degradation ladder (§8.6) precisely for this.*

**Breakpoints:** 12-col ≥ 1280 px · 8-col 768–1279 px · 4-col 480–767 px · 2-col < 480 px · 1-col for OS widgets. The solver runs per breakpoint from the same ordering, so the *priority* is identical across devices while the *packing* differs. This is what makes the board feel like the same object on phone and desktop — the thing at the top is the same thing.

**Animation:** FLIP-based transforms, 220 ms, `cubic-bezier(0.2, 0, 0, 1)`, with a staggered 20 ms cascade in salience order so the eye follows the promotion. Cross-fade only under reduced motion. No widget ever animates while its content is being read aloud by a screen reader.

### 7.6 Cold start, warm-up, and graceful degradation

| Day | Available signal | Engine behavior | UI behavior |
|---|---|---|---|
| 0 | None | Template-driven layout from the chosen life areas; Horizon + Actionability only | Fully populated board using public data (weather, date, world) + any instantly-available connector. **Never an empty state.** |
| 1–6 | Thin history | Deviation disabled (`wD` redistributed to `wH`, `wA`); Quietude disabled | Widgets show "learning your pattern" chip; comparators show peer/normative bands where defensible, otherwise absolute values only |
| 7–13 | Partial baselines | Deviation enabled for Metrics with ≥ 7 observations in the matching cycle segment, at reduced weight (0.5 ·`wD`) | First anomaly cards may appear; Brief becomes available |
| 14+ | Baselines established | Full model | Full behavior; "Adjust what matters" prompt surfaces once |

**Normative rule:** a comparator derived from fewer than 7 in-segment observations MUST be labeled as provisional and MUST NOT be used to fire an alert above T2. Firing a critical alert off a two-day baseline is how a product teaches a user to ignore it.

### 7.7 Learning from feedback

Four feedback channels, in increasing strength. All are local-first; aggregate telemetry is opt-in and differentially private (§23.5).

| Channel | Signal | Effect |
|---|---|---|
| **Implicit dwell** | Viewport time > 1.2 s, expansions, deep-link follows | `Affinity` EWMA, 21-day half-life |
| **One-tap verdict** | "Was this the right thing to show?" on the hero, max once/day | Strong Affinity update + labeled training example for the replay corpus |
| **Direct manipulation** | Pin, mute, snooze, resize, move | Hard constraint; never overridden by the engine (P9) |
| **Removal** | Widget archived | Suppresses the WidgetType's auto-suggestion for that profile for 90 days |

**Anti-filter-bubble guard.** Affinity may suppress a widget's *routine* appearances but MUST NOT suppress a genuine anomaly: when `Deviation > 2.5σ` or an alert of T1 or above is attached, Affinity's negative contribution is floored at zero. A user who normally ignores their bank balance still needs to see it when it is wrong. This guard is a required test case, not a guideline.

### 7.8 Performance budget for the engine

| Operation | Budget | Measured at |
|---|---|---|
| Full score pass, 60 widgets | < 8 ms | p95, mid-tier 2023 Android |
| Layout solve, 60 widgets, 1 breakpoint | < 4 ms | p95, same |
| Baseline recompute, 1 Metric, 90 days | < 15 ms | p95, same |
| Full tick (score + damp + solve + commit) | < 16 ms (one frame) | p95 |
| Background tick CPU | < 0.4% average | 24 h desktop idle |

The engine runs in a Web Worker on web, a dedicated thread on desktop, and a background-capable task on mobile, so a slow tick never blocks the UI thread. **If a tick exceeds budget the engine degrades by increasing the tick interval, never by skipping the damping stages** — dropping damping to save time produces exactly the jitter the damping exists to prevent.

---

## 8. The visual grammar

### 8.1 Why a fixed grammar

A board is scannable only if the same visual form always means the same kind of thing. If one widget shows a ratio as a donut and the next shows a ratio as a bar, the user re-learns the encoding at every widget and the board becomes a collage. **DayFlow therefore ships a closed set of nine forms. Widgets compose from them; they do not invent.** Marketplace submissions that introduce a new chart type are rejected (P10).

The grammar follows a discipline borrowed from analytical design practice: pick the form from the *job the reader must do*, then assign color by the *job the color does*, and validate the palette computationally rather than by eye.

### 8.2 The nine forms

| # | Form | The reader's job | Spec |
|---|---|---|---|
| 1 | **Stat tile** | "What is this value now, and is it moving?" | Label (sentence case) · value (semibold sans, proportional figures, auto-compact: `1,284` / `12.9K` / `$4.2M`) · signed delta vs. a *named* period · optional 12-point sparkline, de-emphasis hue with the current period in accent |
| 2 | **Bullet** | "Am I on pace against a target?" | Horizontal: actual bar, target tick, 2–3 qualitative background bands. **The default form for any goal.** Replaces speedometer gauges entirely. |
| 3 | **Arc meter** | "How full / how far through a bounded range?" | 180–270° arc; fill carries severity (accent → warning → critical); unfilled track is a *lighter step of the same ramp*, never gray. **Only for genuinely bounded 0–max quantities** (battery, storage, ring closure, budget consumed). |
| 4 | **Sparkline / sparkband** | "What's the shape of the recent past?" | 2px line, round caps, ≥ 8px end marker with a 2px surface ring. Sparkband adds the baseline IQR envelope as a 10%-opacity wash. |
| 5 | **Baseline band** | "Is today normal?" | Line vs. a shaded personal-baseline envelope. **The visual signature of the product** — it is the only widely-available form that answers P2 structurally. |
| 6 | **Horizon strip** | "What's coming, and when?" | Compressed timeline, now-marker, proportional event blocks, horizon-pressure shading. Calendars, flights, deadlines, medication windows. |
| 7 | **Flow / stream** | "Where did the quantity go?" | Sankey-lite or stacked-flow for allocation (income → categories, time → projects). Max 7 classes, then "Other". Strictly a *waterfall-clarifying* form. |
| 8 | **Heat grid** | "What's the pattern across a cycle?" | Day × hour or week × day cells. One hue, light→dark. Cells ≥ 10 px with a 2 px surface gap. |
| 9 | **Status list** | "What needs me?" | Up to 5 rows: status dot + icon + label + value + action chip. Never more than 5 — overflow goes to a count-and-expand. |

**Plus one non-chart form:** the **hero figure** — the single largest number on a board, ≥ 48 px, same sans as everything else, exactly one per view, always accompanied by a comparator.

### 8.3 Form-selection rules (normative, enforced in review and in the SDK linter)

- **A single current value is a stat tile, never a one-bar bar chart.**
- **A single ratio against a limit is a meter or a bullet, never a two-slice pie.** There are no pie or donut charts in DayFlow. None. For part-to-whole at a glance, a horizontal stacked bar; for comparing close values, a bar or the numbers.
- **Never a dual-axis chart.** Two measures of different scale become two forms, small multiples, or both indexed to a common base on one axis. This is the single most misleading chart construction in common use and it is banned outright.
- **More than ~7 meaningful classes is a table**, or a table beside a chart — not more colors.
- **When one series is the point, use emphasis** (one accent hue, the rest in de-emphasis gray) rather than a full categorical palette. This is the most underused and most frequently correct choice.
- **A value-ramp is never applied to nominal categories.** Colouring bars darker-where-bigger double-encodes length as hue and burns the only free channel.
- **Every quantitative form carries a comparator** (P2): target, baseline, prior period, or normative band.

### 8.4 Color system (Lumen)

Color is assigned by the *job it does*, and the palette is **validated computationally, never by eye**. Four jobs, four rules:

| Job | Rule |
|---|---|
| **Categorical** (identity) | Fixed slot order, assigned to the *entity*, never cycled and never reassigned by rank. A filter that removes a series must not repaint the survivors. |
| **Sequential** (magnitude) | One hue, light → dark. Never a rainbow. |
| **Diverging** (polarity) | Two hues that read as opposite (warm ↔ cool) with a **neutral gray** midpoint. Never a hue at the midpoint; never two cool poles. |
| **Status** (state) | Reserved tokens — good / warning / serious / critical. Never reused as "series 4", and always shipped with an icon **and** a text label so state never rides on hue alone. |

The [canonical design guide](../DESIGN.md#2-color-palette--roles) owns colors, mappings, contrast floors and the specific ADR-0011 exception. Validate each theme independently and keep the adjacent order stable.

### 8.5 Mark specs (fixed across every widget)

| Mark | Spec |
|---|---|
| Bar / column | ≤ 24 px thick (cap it; leave air in the band); 4 px rounded data-end, square at the baseline; grows from one baseline |
| Line | 2 px, round join and cap |
| Marker / end-dot | ≥ 8 px (r ≥ 4), filled with the series color, 2 px surface ring |
| Area fill | series hue at ~10% opacity — a wash, never a saturated block |
| Gridlines / axes | one step off surface, **solid hairline**, recessive. Never dashed. |
| Separation | a **2 px surface-color gap** between touching marks; a **2 px surface ring** on overlapping markers. Never a stroke drawn around a mark. |

**Labeling:** direct labels before gridlines; gridlines before a second axis (and there is never a second axis). Label *selectively* — the endpoint, the extreme, or the one series that matters; never a number on every point. A label that does not fit inside a mark moves outside it or drops to the tooltip — it is never clipped. Legends are always present for ≥ 2 series; a single series needs none because the title names it.

### 8.6 The degradation ladder

Because the solver resizes widgets, every form declares how it degrades. A form **never** renders below its legible minimum; it steps down instead.

```
Flow ──► Stacked bar ──► Top-3 status list ──► Stat tile
Baseline band ──► Sparkband ──► Sparkline ──► Stat tile
Heat grid ──► Row of 7 cells ──► Stat tile
Horizon strip ──► Next-event countdown ──► Stat tile
Arc meter ──► Bullet ──► Stat tile
Status list ──► Count + severity dot
```

Every form's terminal state is the stat tile. The stat tile has no terminal state below itself and must be legible at 2×1 grid cells (≈ 148 × 72 px) and in an OS widget's smallest size.

### 8.7 Encoding confidence and staleness

Because `confidence` and age are first-class (§6.3), they are first-class visually:

| Condition | Treatment |
|---|---|
| `confidence < 1` (forecast, estimate) | Mark rendered with the ordered texture fill or a dashed *data* line (dashing is permitted on data for forecasts — never on grid), plus an explicit "forecast" label |
| Data older than 2× expected cadence | Value at 60% opacity + relative age chip ("as of 2 h ago") |
| Source in error | Dimmed, "last updated" chip, inline reconnect action, **last known value still shown** |
| Provisional baseline (< 7 in-segment observations) | Comparator rendered with a dotted envelope + "provisional" label |

**A stale number MUST NEVER be rendered as if current.** This is the highest-severity visual defect class in the product.

### 8.8 Typography, spacing, motion

Apply [DESIGN.md](../DESIGN.md) §§3–8 across the product. Use Source Sans 3, proportional hero and stat values, tabular aligned data, visible keyboard focus, responsive density and reduced motion. Loops are prohibited.

### 8.9 Theming

Ship three light and three dark themes. Emberline is the default pair. Respect valid explicit and persisted choices. Data slot one carries the chart accent independently of the UI action color. Preserve status colors, marks, form grammar and minimum contrast across first-party and marketplace themes. See [ADR-0013](adr/README.md#adr-0013).

---

## 9. Interaction model & advanced UX

The grammar (§8) decides what a widget looks like. This section decides what the *board* can do. Five interactions here are the product's signature, and each one is specified to implementation depth because each is the kind of thing that is either built properly or not at all.

### 9.1 The five signature interactions

| # | Interaction | Key | One-line claim |
|---|---|---|---|
| S1 | **Chronoscope** — board-wide time scrub | `[` `]`, `Shift`+drag | The board is a time machine, not a snapshot |
| S2 | **The Why overlay** — hold to reveal reasoning | hold `?` / toggle `W` | Every arrangement explains itself in one keystroke |
| S3 | **Lens** — entity focus scoping | click entity / `L` | Click anything and the whole board re-scopes to it |
| S4 | **The Glance** — summoned ambient HUD | `⌥Space` global | Your state is one hotkey away from anywhere |
| S5 | **Diff ribbon** — change since last seen | `D` | "What happened while I was away" answered on arrival |

### 9.2 S1 — Chronoscope (board-wide time scrub)

**The claim.** Every other dashboard shows *now*. DayFlow shows *any time*, because every widget is a projection of an append-only Signal log and the engine is a pure function of that log.

**Behavior.**
- A hairline time rail sits at the board's bottom edge, collapsed to 3 px until hovered or focused. It is not chrome you look at; it is chrome you reach for.
- Dragging the handle, or pressing `[` / `]`, moves board time. Every widget re-renders its state **as of that instant**, using `observedAt` (never `ingestedAt`).
- Range: **−90 days to +14 days** by default (bounded by retention and by forecast availability). Steps snap to the natural granularity of the board's widgets — 15 min, hourly, daily.
- Future time renders only from connectors that actually forecast (weather, calendar, scheduled bills, projected balances, flight schedules). Widgets with no forecast render a **ghost state**: dimmed, hatched, labeled "no forecast." **A widget never extrapolates to fill a gap** — an invented future value is the most damaging possible output of this feature.
- Past time where a widget has no record renders an equivalent ghost labeled "not recorded" with the reason (connector added later, retention window, source gap). Honest absence beats interpolated fiction.

**Compare mode.** `Shift`+click a second point on the rail pins it. The board enters A↔B comparison: each widget shows both states with a diverging delta encoding (blue ↔ red, gray midpoint — the diverging rule from §8.4, applied at board scale). This is how a user answers "is this month actually worse than last month" without building anything.

**Replay.** `Space` plays board time forward at 60× / 300× / 1800×, with an easing ramp. The board reorganizes as it goes — salience is recomputed per replay frame — so a user watches their day reorganize itself. This is both a genuinely useful retrospective tool and the single best thing to put in a demo video. Replay honors `prefers-reduced-motion` by stepping discretely rather than animating.

**Implementation constraints.**
- Scrubbing MUST NOT issue network requests. It reads the local Signal store only. A scrub that spins a loader is a failed scrub.
- Re-render budget while scrubbing: **≤ 8 ms per frame for 60 widgets** (§16.1). Widgets exceeding budget drop to their degraded form (§8.6) for the duration of the scrub and restore on release.
- Salience recomputation during scrub uses the **same engine** as live, with focus-lock suspended (the user is deliberately driving the board, so motion is wanted, not intrusive).
- Scrub state is part of the serialized board state (§9.7) — a shared link can point at a moment.

**Why this matters strategically.** Temporal scrubbing converts the product from a *monitor* into an *instrument*. It is also nearly impossible for a feed-based competitor to copy, because feeds do not retain the state needed to reconstruct a past arrangement.

### 9.3 S2 — The Why overlay

**The claim.** P4 says "explainable before clever." The Why overlay makes explainability a *spatial, instant* property rather than a menu item three taps deep.

**Behavior.**
- **Hold `?`** (or two-finger long-press on touch, or the "Why" chip in the toolbar): the board dims to 40%, and every widget gains a translucent badge showing:
  - its rank (`#1`, `#2`, …) in a monospaced numeral,
  - its salience score to two decimals,
  - its single largest contributing term as an icon + two words ("↕ unusual", "⏱ due soon", "⚡ actionable", "💤 quiet"),
  - a 5-segment micro-bar decomposing the score by term, using the fixed categorical slots so the same term is always the same color.
- Releasing `?` restores the board. Pressing `W` latches the overlay on for inspection, with full keyboard traversal and screen-reader descriptions of each decomposition.
- Clicking any badge opens the full "Why is this here?" panel (§7.3) with the plain-language sentence form and the `[Adjust] [Mute] [Pin]` actions.

**Design intent.** This is the structural analogue of a detection-overlay HUD: a debug view promoted to a first-class user feature because the user genuinely needs it. It converts the engine from a black box into a glass box, and it is the fastest possible path to teaching a user *how to tune the board* — they see which term dominates, then adjust that term.

**Normative:** the overlay MUST be generated from the real score decomposition, never from the LLM. If the overlay and the engine can disagree, the overlay is worthless.

### 9.4 S3 — Lens (entity focus scoping)

**The claim.** Clicking an entity re-scopes the entire board to it. This is the one interaction that turns a dashboard into an investigative tool.

**Behavior.**
- Any entity rendered anywhere — a spending category, a project, a trip, a person, a calendar, a device, a merchant, a repository, a goal — is clickable.
- Clicking it applies a **Lens**. The board re-evaluates: every widget that can express itself in terms of that entity does so; every widget that cannot is shelved with a visible count ("7 widgets don't apply to this lens").
- A lens chip appears in the toolbar: `Lens: Dining ✕`. `Esc` clears it. Lenses stack up to two deep (`Dining` + `last 30 days`), and the chip row makes the stack explicit.

**Worked example.** A user clicks "Dining" in the spending flow widget. The board becomes: dining spend vs. baseline (hero) · merchant frequency heat grid · calendar events tagged at restaurants on the horizon strip · the grocery-vs-dining ratio bullet · sleep and resting-HR deltas on nights following late dining (shown with an explicit *correlation, not causation* label). Three taps of work in any other tool; one click here.

**Normative guards.**
- A lens MUST NOT fabricate a relationship. A widget participates in a lens only if its Metrics carry a dimension matching the lens entity, or a declared derivation path to one. The participation rule is data-driven and inspectable.
- Any cross-domain juxtaposition that *suggests* causality (dining → sleep) MUST carry an explicit correlational disclaimer and MUST NOT be stated causally by the narration layer. Health-adjacent inference is where a consumer product does real harm; the guard is a release gate.

### 9.5 S4 — The Glance (ambient HUD) and the ambient surface family

**The Glance** is a summoned, translucent, always-on-top overlay board: `⌥Space` from anywhere on desktop, a tray/menu-bar click, or a Dynamic Island / Live Activity tap on mobile. It renders Hero + 3 Primary widgets at Ambient density over a blurred backdrop, dismisses on `Esc` or focus loss, and never steals keyboard focus from the underlying app except while it is open.

The full ambient family — this is where "stylish and sticky" is actually earned, because a product you leave open is a product you do not churn from:

| Surface | Platform | Content | Notes |
|---|---|---|---|
| **Glance** | Desktop (all), mobile | Hero + 3 | Global hotkey; < 180 ms to first paint from hotkey (§16.1) |
| **Tray / menu-bar popover** | Desktop | Hero + 2 + alert count | Icon itself encodes the highest live alert tier as a colored dot |
| **Mini-board** | Desktop | Hero + 2, always-on-top | Resizable, snaps to screen edges, 28% opacity when unfocused, click-through option |
| **Ambient fullscreen** | Desktop, web, TV browser | Hero + 4, oversized type | Second monitor / kiosk; auto-dims on ambient light; no motion loops |
| **Screensaver** | Desktop | Rotating Hero | Rotates at 45 s; respects lock-screen privacy mode (§17.6) |
| **Home-screen widget** | iOS / Android | 1–4 widgets by size class | Native WidgetKit / Glance; see §13.4 for the refresh-budget constraint |
| **Lock Screen / Always-On** | iOS / Android | 1 widget, monochrome-safe | Must be legible at 1-bit; forms degrade to stat tile |
| **Live Activity / ongoing notification** | iOS / Android | 1 horizon-pressure widget | Only for widgets with a genuine countdown; auto-ends at horizon |
| **StandBy / desk mode** | iOS | Hero, Ambient density | Night-tint aware |

**The hard rule for all ambient surfaces:** they are **read-only and non-interactive except for a single primary action**. An ambient surface that invites fiddling becomes a time sink and violates P1.

### 9.6 S5 — The diff ribbon

On foreground after ≥ 45 minutes away, a dismissible ribbon states what changed, in priority order, with jump links:

> **Since 2:10 pm** · 2 things need you · 4 changed
> → Flight AA2291 delayed 95 min · → Rent cleared · 3 more

- Computed from `ingestedAt` (this is the one place `ingestedAt` is correct).
- Maximum 3 enumerated items plus a count. Never a list of everything.
- `D` reopens it for the current session. Dismissing marks the window seen.
- The ribbon is **not** a notification and never fires one; it is what the user finds when they arrive. This distinction is the whole point of §11.

### 9.7 Command surface

**Principle: if an action is not in the command palette, it does not exist.** This is a build gate — a CI check enumerates registered commands against the action registry and fails on orphans. It is what makes the product usable by keyboard-only and screen-reader users without a parallel implementation (P8).

**Command palette (`⌘K` / `Ctrl+K`)** is unified across: board navigation, widget creation in natural language, lens application, time scrub ("go to last Tuesday 3pm"), actions on alerts, settings, theme, connector management, and help. Results are grouped, fuzzy-matched, and show their keyboard shortcut inline so the palette teaches the shortcuts.

**Keyboard map (desktop & web, complete):**

| Key | Action | Key | Action |
|---|---|---|---|
| `⌘K` | Command palette | `1`–`9` | Jump to board *n* |
| `⌥Space` | Glance (global) | `Tab` / `⇧Tab` | Traverse widgets in salience order |
| `?` (hold) | Why overlay | `W` | Latch Why overlay |
| `W` ×2 | Why panel for focused widget | `L` | Apply lens from focused entity |
| `Esc` | Clear lens / close overlay / exit scrub | `D` | Diff ribbon |
| `[` `]` | Scrub time ±1 step | `⇧[` `⇧]` | Scrub ±1 large step |
| `Space` | Play / pause replay | `0` | Return to now |
| `P` | Pin focused widget | `M` | Mute focused widget |
| `S` | Snooze focused widget | `X` | Shelve focused widget |
| `E` | Expand focused widget | `↵` | Primary action on focused widget |
| `⌘Z` / `⌘⇧Z` | Undo / redo (layout, pin, mute, dismiss) | `G` then `B`/`W`/`A` | Go to Boards / Widgets / Alerts |
| `⌘\` | Toggle density | `⌘⇧D` | Toggle light/dark |
| `⌘⇧A` | Toggle Ambient fullscreen | `⌘/` | Shortcut cheatsheet |
| `/` | Filter widgets on this board | `.` | Quick-add widget |

**Gesture map (touch):**

| Gesture | Action |
|---|---|
| Tap widget | Expand |
| Long-press widget | Context menu (pin / mute / snooze / why) |
| Two-finger long-press | Why overlay |
| Horizontal two-finger drag | Scrub time |
| Swipe widget left | Snooze (with undo toast) |
| Swipe widget right | Pin |
| Pull down | Refresh + diff ribbon |
| Pinch | Density step |
| Long-press entity | Apply lens |

**Undo is universal.** Layout changes, pins, mutes, snoozes, shelvings, and dismissals are all undoable for 30 seconds via toast and indefinitely via layout history (§6.2 `LayoutVersion`). A self-organizing product that cannot be undone is a product users fight.

### 9.8 Voice & natural-language control

Voice is **optional, explicitly gated, and off by default.** Microphone access is the most sensitive permission the product requests and is never requested during onboarding.

**Three modes:**
1. **Push-to-talk** (desktop: hold `⌥Space` twice; mobile: a mic affordance in the Glance). No wake word, no passive listening, no always-on mic. A hardware-level recording indicator is always visible while active.
2. **Eyes-free mode** (mobile): a voice-first loop for driving, cooking, or vision-impaired use — the Brief is read aloud, and questions are answered by voice with the board following along visually. This is a genuine accessibility feature, not a gimmick.
3. **Dictation for authoring**: speaking a widget into existence ("track how much I spend on coffee against last year").

**Intent surface (v1 — 24 intents).** Navigate board · apply/clear lens · scrub to time · compare two periods · read the Brief · explain a widget · explain a placement · create widget from description · set a threshold · pin/mute/snooze · acknowledge or resolve an alert · list what needs me · summarize a domain · set quiet hours · change density/theme · add a connector · export a snapshot · search widgets · undo · help.

**Normative:**
- Audio is processed by the configured provider and **never retained** by DayFlow beyond the request; transcripts are stored locally only if the user enables history.
- Cloud voice is a **Plus** feature; a local on-device recognizer handles the navigation subset offline on platforms that provide one.
- Every voice intent has a keyboard and a pointer equivalent. Voice is never the only path to anything (P8).

### 9.9 Shareable state & snapshots

**State links.** The complete view state — board, lens stack, board time, density, theme, active widget set, and scroll position — serializes to a compact URL fragment and to a deep link (`dayflow://board/…`). Opening it on another device reconstructs the exact view. **State links carry no data** — they are a description of a view, and they resolve against the recipient's own data, which means sharing a link to a friend shows *their* numbers, not yours. This is both the privacy-correct behavior and a genuinely interesting product property.

**Snapshots.** An explicit export of the *rendered* board at a moment, as PNG (2× and 3×), SVG, or PDF, with:
- a **redaction pass** — per-widget toggles for absolute values, with the option to export shape-only (comparators and deltas, no absolute numbers),
- an embedded, visible timestamp and board name,
- optional embedded provenance (which connectors, as-of times) for a user who needs to show their work.

Snapshots are the organic-acquisition mechanism (§25.3) and the A4/Curator archetype's primary artifact. They also satisfy the "show someone where things stand" job (§5.3) without building any social surface (a stated non-goal).

### 9.10 View modes

Five modes over the same board. Switching is instant and non-destructive; the board object does not change, only its presentation contract.

| Mode | Purpose | What changes |
|---|---|---|
| **Glance** (default) | Orient in seconds | Hero + Primary + Standard; calm shelf collapsed; Simple controls |
| **Studio** | Build and tune | Grid visible, drag-resize, thresholds, formulas, salience weights, the Why overlay latched |
| **Ambient** | Leave it open | Hero + 4, oversized type, no interactive chrome, auto-dim, no motion |
| **Focus** | One thing only | Everything except the Hero desaturates to the de-emphasis ink; the rest of the board remains present but recessive — context without competition |
| **Presentation** | Show someone | 16:9 letterboxed, keyboard-driven widget-by-widget walkthrough, redaction applied, replay available |

**Normative:** the five modes render from one layout and one data path. There is no "presentation build" of a widget. A mode may change type scale, chrome, and interactivity — never the encoding, the comparator, or the numbers.

### 9.11 Spatial memory aids

Reflow costs spatial memory; three mechanisms pay it back.

1. **Life-area spine.** Every widget belongs to exactly one life area (Time, Money, Health, Work, Home, World, Growth, People). The area is encoded as a 2 px spine on the widget's leading edge, in a fixed hue per area — **and paired with an area glyph**, so the encoding never rides on color alone. After any reflow, the user can still find "the money ones" instantly.
2. **Stable identity.** A widget's accent, glyph, and title position never change with its tier. Only its size and content depth change. The widget is recognizably the same object at 2×1 and at 6×2.
3. **Move trails.** For 1.5 s after a reflow, moved widgets carry a hairline trail from their previous position (suppressed under reduced motion), so the eye can reconcile the change instead of re-scanning the board.

### 9.12 Empty, loading, and error states

These are specified because they are where "user friendly for all" is actually won or lost.

| State | Treatment | Hard rule |
|---|---|---|
| **Day 0, nothing connected** | Board pre-populated from life-area templates with keyless public data (weather, date, daylight, world) | **There is never a blank board.** An empty state is a product failure, not a screen to design. |
| **Widget loading, first ever** | Skeleton matched to the final form's geometry, ≤ 1 skeleton per widget | Skeletons appear only on *first* load |
| **Widget refetching** | Previous render held at reduced opacity | **Never a skeleton flash on refetch** and never a layout jump |
| **Connector auth expired** | Last value + age chip + inline reconnect | Last known value always still visible |
| **Connector hard-failed** | Dimmed widget, plain-language cause, one action | Never a raw error code in the default view; the code lives behind "Details" |
| **No data at scrubbed time** | Ghost state, hatched, labeled with the reason | **Never interpolate across a gap** |
| **Rate-limited** | Current value + "updates paused until 3:40 pm" | Explain the pause in human terms, never "429" |
| **Offline** | Full board from cache, global age chip in the toolbar | The product is fully usable offline; offline is a normal state, not an error |
---

## 10. Widget system, catalog, and SDK

### 10.1 What a widget must provide

A WidgetType is a manifest plus a renderer. The manifest is the contract; the renderer is replaceable per platform. Every widget — first-party and third-party — MUST declare:

```ts
export interface WidgetManifest {
  id: string;                        // reverse-DNS: 'com.dayflow.finance.spend-pace'
  version: string;                   // semver
  name: string;                      // sentence case, ≤ 28 chars
  summary: string;                   // one sentence, ≤ 90 chars, plain language, 9th-grade reading level
  lifeArea: LifeArea;                // exactly one — drives the spine (§9.11)
  forms: FormId[];                   // ordered degradation ladder; forms[0] is the default
  metrics: MetricBinding[];          // what it reads
  comparator: ComparatorSpec;        // REQUIRED for any quantitative widget (P2) — no exceptions
  cadence: { expected: Duration; min: Duration };  // how often the data genuinely changes
  horizonWindow?: Duration;          // enables the Horizon salience term
  actions?: ActionSpec[];            // resolving actions and deep links
  rules?: RuleTemplate[];            // default thresholds, with tiers
  scopes: CapabilityScope[];         // declared, least-privilege, user-visible at install
  lensDimensions?: string[];         // which lens entities this widget can express (§9.4)
  sizes: { min: GridSpan; preferred: GridSpan };
  a11y: { summaryTemplate: string; tableColumns: string[] };  // REQUIRED
  privacy: { dataClass: DataClass; leavesDevice: boolean; retention: Duration };
  i18n: { units: 'locale' | UnitSystem; rtlSafe: boolean };
}
```

**Five of these are release gates, not metadata.** A widget cannot ship without:
1. `comparator` — the P2 gate. A widget that shows a number with nothing to compare it to is rejected in review and blocked by the SDK linter.
2. `a11y.summaryTemplate` — a one-sentence spoken form that conveys the widget's entire meaning without sight. If the widget cannot be summarized in a sentence, it is doing too much.
3. `a11y.tableColumns` — every visual form has a table-view twin. No value is reachable only through a chart or only through a tooltip.
4. `scopes` — least-privilege, enumerated, shown to the user in plain language at install.
5. `privacy` — data class, whether anything leaves the device, and retention, surfaced in the widget's detail sheet before install.

### 10.2 Launch catalog (first-party, v1.0 GA)

48 widgets across 8 life areas. Every row's comparator column is the P2 compliance record.

**⏱ Time**

| Widget | Default form | Comparator | Source |
|---|---|---|---|
| Next up | Horizon strip | Time-to-start | Calendar |
| Day shape | Horizon strip | Booked vs. your 8-week median booked hours | Calendar |
| Focus runway | Stat tile | Longest uninterrupted block vs. median | Calendar |
| Meeting load | Bullet | Hours vs. self-set weekly cap | Calendar |
| Commute now | Stat tile | Minutes vs. this route's typical at this hour | Maps / transit |
| Next departure | Horizon strip | Countdown + walk time | GTFS-RT |
| Daylight remaining | Arc meter | Hours left vs. total today | Solar (keyless) |
| Travel horizon | Horizon strip | Days to departure; check-in window | Calendar / email parse |

**💰 Money**

| Widget | Default form | Comparator | Source |
|---|---|---|---|
| Spend pace | Bullet | MTD vs. pace-to-budget | Plaid / manual |
| Discretionary burn | Baseline band | Daily vs. 90-day personal baseline | Plaid |
| Where it went | Flow | Category allocation, this period vs. last | Plaid |
| Runway | Stat tile | Days of cover at current burn | Plaid |
| Bills ahead | Horizon strip | Days-to-due + amount vs. available | Plaid / manual |
| Subscriptions | Status list | Monthly total + change vs. last month | Plaid |
| Net worth trend | Sparkband | vs. 12-month trajectory | Plaid / manual |
| Unusual charge | Status list | Deviation from merchant/amount baseline | Plaid |
| Savings goal | Bullet | Actual vs. pace-to-target | Plaid / manual |
| Wallet watch *(A1)* | Sparkband | Self-custody balance vs. 90-day | Public chain APIs (keyless) |
| Holdings allocation *(A1)* | Flow | Allocation vs. self-set target mix | Gemini (BYO key) / SnapTrade |
| Unusual volatility *(A1)* | Baseline band | Your holdings' movement vs. their own 60-day band | Exchange / chain APIs |
| Portfolio vs. cost basis *(A1)* | Bullet | Market value vs. cost basis | Gemini / SnapTrade |

> **A1 finance guardrail restated:** the four A1 rows are descriptive only — no buy/sell signals, no recommendations, no portfolio-vs-index comparison (which crosses the §18.4 descriptive/advisory line). Broker- and exchange-sourced prices carry `ttlSeconds` honoring provider storage terms and expire into the §8.7 staleness treatment.

**❤️ Health**

| Widget | Default form | Comparator | Source |
|---|---|---|---|
| Steps | Baseline band | vs. 14-day median for this weekday | Health / Health Connect |
| Sleep debt | Bullet | Rolling 7-night deficit vs. personal need | Health |
| Resting HR | Baseline band | vs. 60-day baseline ± IQR | Health |
| HRV trend | Sparkband | vs. 30-day baseline | Health |
| Training load | Bullet | Acute:chronic ratio vs. safe band | Strava / Health |
| Active minutes | Arc meter | vs. daily target | Health |
| Hydration | Arc meter | vs. target | Manual |
| Medication window | Horizon strip | Time since last / next due | Manual |
| Weight trend | Sparkband | 7-day EMA vs. 90-day trajectory | Health / manual |
| Recovery readiness | Bullet | Composite vs. personal baseline | Health |

> **Health guardrail (normative).** No health widget diagnoses, screens, or advises treatment. Copy is strictly descriptive ("your resting HR is 8 bpm above your 60-day baseline"), never interpretive ("this may indicate illness"). Any widget whose copy crosses into interpretation is a regulatory and safety defect. See §18.4.

**💼 Work**

| Widget | Default form | Comparator | Source |
|---|---|---|---|
| Needs you | Status list | Count of blocking items vs. yesterday | GitHub / Linear / Jira |
| Review queue | Bullet | Open reviews vs. your median | GitHub |
| CI health | Status list | Pass rate vs. 14-day | GitHub Actions |
| Deploy horizon | Horizon strip | Time to window | GitHub / manual |
| Ticket flow | Flow | Created vs. closed, this week vs. last | Linear / Jira |
| VIP inbox | Status list | Unread from named senders vs. typical | Gmail metadata |
| Response debt | Stat tile | Awaiting-your-reply count vs. baseline | Gmail metadata |
| On-call | Status list | Incidents vs. rotation median | PagerDuty (post-GA) |

**🏠 Home**

| Widget | Default form | Comparator | Source |
|---|---|---|---|
| Energy today | Baseline band | kWh vs. same weekday baseline | Home Assistant / utility |
| Indoor climate | Baseline band | Temp/humidity vs. comfort band | Home Assistant |
| Air quality | Arc meter | AQI vs. health thresholds | Home Assistant / public |
| Deliveries | Horizon strip | ETA vs. promised | Carrier / email parse |
| Device health | Status list | Batteries/filters vs. service interval | Home Assistant |
| Water / gas | Baseline band | vs. baseline; leak deviation | Home Assistant |

**🌍 World**

| Widget | Default form | Comparator | Source |
|---|---|---|---|
| Weather now | Stat tile | vs. seasonal normal | Open-Meteo (keyless) |
| Rain horizon | Horizon strip | Minutes to onset | Open-Meteo |
| Severe alerts | Status list | Active warnings by severity | NWS / Meteoalarm (keyless) |
| Air & pollen | Bullet | vs. sensitivity threshold | Open-Meteo |
| Market pulse | Sparkband | Index vs. 50-day | Market API |
| Watchlist | Stat tile | Holdings vs. cost basis | Market API |

**📚 Growth**

| Widget | Default form | Comparator | Source |
|---|---|---|---|
| Habit streak-free | Heat grid | Completion rate vs. 8-week | Manual / Todoist |
| Reading pace | Bullet | Pages/week vs. target | Manual / Goodreads |
| Practice minutes | Baseline band | vs. weekly target | Manual / Strava |
| Course progress | Bullet | % vs. pace-to-deadline | Manual |

**👥 People**

| Widget | Default form | Comparator | Source |
|---|---|---|---|
| Touchpoints | Status list | Days since last contact vs. your intended cadence | Contacts + calendar |
| Shared calendar | Horizon strip | Household commitments ahead | Calendar |
| Birthdays & dates | Horizon strip | Days until | Contacts |

> **Streak-free, deliberately.** The habit widget shows completion *rate* over a rolling window, not a consecutive-day counter. Streaks manufacture loss aversion and punish a single missed day — a dark pattern this product does not ship (P1, §21.4).

### 10.3 Composite & derived widgets

The system's most differentiated widgets are cross-source, and they are the reason the Signal envelope is uniform:

| Widget | Synthesis | Why it cannot exist elsewhere |
|---|---|---|
| **Day risk** | Calendar density × commute volatility × sleep debt × weather | Needs four sources in one model |
| **Trip readiness** | Flight status × check-in window × weather at destination × card availability × packing list | The §2.1 F2 failure, solved |
| **Affordability check** | Upcoming bills × current balance × pace-to-budget → "can this month absorb $X?" | Requires horizon + balance + baseline together |
| **Recovery vs. load** | Sleep + HRV + resting HR vs. planned training on the calendar | Requires health × calendar |
| **Attention budget** | Meeting hours + focus-block fragmentation + notification volume | Requires calendar × device telemetry |

### 10.4 Natural-language widget authoring

A sentence becomes a widget. This is the primary creation path for non-technical users and the single largest reduction in setup friction.

**Pipeline:** utterance → intent parse → metric resolution against the user's *available* sources → form selection by the §8.3 rules → comparator selection → **a rendered preview with real data** → accept / adjust / discard.

> "show me how much I spend on coffee compared to last year"
> → Metric `finance.spend[category=coffee]`, daily · Form **Baseline band** (job: "is this normal?") · Comparator: same-period last year · Confidence: high (merchant category available) · **Preview rendered from 14 months of the user's own data.**

**Normative:**
- The LLM proposes; **it never writes a widget directly.** The output is a validated `WidgetManifest` checked against the same schema and linter as a first-party widget, including the P2 comparator gate.
- The preview is rendered from real data before acceptance. A widget is never created sight-unseen.
- If a required source is missing, the response is a specific, actionable gap ("I need your bank connected to answer this — connect it?"), never a silently empty widget.
- If the request is ambiguous between two forms, the preview shows both and the user picks. Ambiguity is surfaced, not guessed.

### 10.5 Widget SDK

**Distribution:** `@dayflow/sdk` (Apache 2.0) + `npx create-dayflow-widget`. The SDK provides a local harness that runs a widget against synthetic *and* (with consent) the developer's own real signals, at every size tier and in both themes, with CVD simulation and a screen-reader transcript view.

```ts
import { defineWidget, forms, compare } from '@dayflow/sdk';

export default defineWidget({
  manifest: { /* as §10.1 */ },

  // Pure: Signals → Metrics. No I/O, no DOM. Runs in the sandbox worker.
  derive({ signals, window, baseline }) {
    const spend = signals.sum('finance.transaction', { category: 'coffee', window });
    return {
      value: spend,
      comparator: compare.toSamePeriodLastYear(spend, baseline),
      confidence: 1,
    };
  },

  // Declarative: Metrics → a form from the fixed grammar. Cannot emit arbitrary markup.
  render({ metrics, tier }) {
    return forms.baselineBand({
      series: metrics.value.series,
      envelope: metrics.comparator.envelope,
      label: 'Coffee spend',
      tier,
    });
  },

  // Optional: declared capability-scoped actions only.
  actions: [{ id: 'open-transactions', kind: 'deeplink', scope: 'finance.read' }],
});
```

**The renderer is declarative on purpose.** A widget composes forms from the grammar; it cannot emit arbitrary DOM. This single decision delivers four things at once: the fixed visual grammar (P10) is structurally enforced rather than review-enforced; accessibility is inherited rather than re-implemented per widget; native rendering on iOS/Android widget extensions is possible from the same manifest; and the sandbox's attack surface is a serializable form tree instead of a DOM.

### 10.6 Sandbox & capability model

Third-party widget code runs in a **locked-down Web Worker** (desktop/web) or a **JS runtime isolate** (mobile), with:

- **No network access.** None. Data arrives only as Signals the host fetched under a scope the user granted. A widget cannot phone home, which means a widget cannot exfiltrate.
- **No DOM, no storage, no timers beyond a host-driven tick.** `derive` is a pure function with a 50 ms CPU ceiling and a 16 MB heap cap; exceeding either kills the widget and marks it `stalled` with a visible reason.
- **Structured-clone message boundary only.** No shared memory, no `SharedArrayBuffer`.
- **Declared capability scopes**, least-privilege, enumerated at install in plain language: `calendar.read`, `finance.read.aggregate`, `finance.read.transactions`, `health.read.<metric-family>`, `location.coarse`, `email.metadata`, `notify.t2`. Scopes are per-widget and revocable per-widget without uninstalling.
- **Aggregate-only by default.** `finance.read.aggregate` yields category sums; itemized transactions require the separate, more prominently consented `finance.read.transactions`.
- **No access to other widgets' data,** no enumeration of installed widgets, no access to the Signal store beyond the widget's own declared bindings.

**Why this is stricter than a normal plugin model:** DayFlow holds calendar, financial, health, and message-metadata signals simultaneously. That combination is among the most sensitive datasets a consumer app can assemble, and a conventional "plugins can fetch" model would make a single malicious widget a catastrophic breach. The restriction costs real capability; we are paying it deliberately.

### 10.7 Marketplace

| Dimension | Policy |
|---|---|
| **Review** | Automated gates (manifest schema, P2 comparator, a11y fields, palette validator, bundle size, scope minimality, static analysis) + human review for any widget requesting `finance.*`, `health.*`, `email.*`, or `location.*` |
| **Signing** | Every published bundle is content-addressed and signed; clients verify before execution |
| **Scope changes** | A version that widens scopes requires explicit re-consent; it does not auto-update |
| **Reproducible builds** | Required for verified publishers; the published bundle must be rebuildable from the tagged source |
| **Revenue** | Free and paid widgets; 85/15 developer split; Udoshi Deiter Collective takes 0% on widgets from registered nonprofits |
| **Kill switch** | A signed revocation list disables a malicious widget on next launch, with a clear user-facing explanation of what was disabled and why |
| **Curation** | Staff-reviewed collections by life area; ranked by *retained* installs (installed and still active at 30 days), never by raw installs or recency — ranking by installs rewards launch marketing, ranking by retention rewards usefulness |
| **Transparency** | Every listing shows: scopes, whether data leaves the device, retention, bundle size, median CPU per tick, publisher identity, and the full source link for open-source widgets |

---

## 11. Alerts & notifications

Alerting is where consumer dashboards most often destroy their own value (§2.2). It is specified here as a budgeted, auditable pipeline rather than a feature.

### 11.1 The four tiers

| Tier | Name | Meaning | Delivery | Budget |
|---|---|---|---|---|
| **T0** | Critical | Irreversible harm or loss is imminent and the user can still prevent it | Breaks through DND/Focus (platform permitting); full-screen on mobile; persistent until acknowledged; audible | **≤ 2 per user per month.** Exceeding is a Sev-2 incident. |
| **T1** | Needs you | Requires action today or an opportunity closes | Standard notification, bundled, respects quiet hours | ≤ 3/day, ≤ 12/week |
| **T2** | Noteworthy | A state change worth knowing, no action required | No push. Appears in the diff ribbon and on the board. | Unlimited (it costs nothing) |
| **T3** | Ambient | Logged for history and trend only | Board + history only | Unlimited |

**T0 is deliberately almost empty.** The qualifying set at GA: suspected card fraud · a flight/train cancellation within the travel window · a severe-weather warning for the user's current location · a critical home sensor (water, smoke, freeze) · a medication window expiring where the user explicitly opted into critical reminders · a security event on the DayFlow account itself. **Nothing else qualifies, and adding to this list requires a documented decision with a named owner.** Every tier inflation in the history of software happened one well-intentioned addition at a time.

### 11.2 Budget enforcement (normative)

The budget is enforced in code, not policy:
- A **token bucket per tier per user**. When T0's bucket is empty, a would-be T0 is **demoted to T1 and the demotion is logged** — it is never silently dropped and never delivered anyway.
- Bucket exhaustion raises a product-health alarm for the team, because a user hitting the T0 ceiling means our classification is broken, not that their life is.
- **Dedupe:** every alert carries a `dedupeKey`; re-firing within a cooldown updates the existing alert rather than creating a second one.
- **Bundling:** T1 alerts within a 20-minute window arrive as one notification with a count and the top item. Four separate buzzes for four tickets is a product that gets muted.
- **Quiet hours** are user-set with a sensible default (22:00–07:00 local) and suppress everything below T0.
- **Escalation requires evidence:** no alert above T2 may fire from a provisional baseline (< 7 in-segment observations, §7.6), and no alert above T2 may fire from a signal with `confidence < 0.8`.

### 11.3 Alert lifecycle & feedback

```
         ┌────────┐  user sees it   ┌──────────────┐  action taken   ┌──────────┐
 fire ──►│ active │ ───────────────►│ acknowledged │ ───────────────►│ resolved │
         └───┬────┘                 └──────┬───────┘                 └──────────┘
             │ condition clears                   │ horizon passes
             ▼                                    ▼
         ┌──────────┐                        ┌─────────┐
         │ obsolete │                        │ expired │
         └──────────┘                        └─────────┘
```

Every delivered alert carries **"Was this worth it? 👍 👎"**. A 👎 does three things: lowers that rule's tier for that user by one, suppresses the rule for 14 days, and contributes a labeled example to the precision metric. **Alert precision is a tracked guardrail metric with a release-blocking floor of 0.80** (§23.3). This feedback loop is the only reliable defense against tier drift.

### 11.4 Per-platform delivery

*(A2)* **Messages and calls use the existing tiers.** The T0 set does not grow.

- A new message is **T2** by default: board state, no push. A person can raise a conversation to **T1**, where the normal T1 budget, bundling and quiet hours apply.
- An incoming call is a **live ring**, a separate class because it is worthless a minute later. It rings only for an accepted contact, for at most 45 seconds, never during quiet hours or Do Not Disturb, and never uses Critical Alerts. A person can turn ringing off per contact or entirely. A missed call becomes T2.
- Push payloads carry no message text, sender name or conversation name. The device fetches and decrypts, then writes the notification locally.

| Platform | Mechanism | Constraint we must design around |
|---|---|---|
| iOS | APNs; Critical Alerts entitlement for T0 | Critical Alerts requires an Apple-granted entitlement with a justified use case; **assume it is not granted at launch** and design T0 to work as a Time Sensitive interruption, which is grantable, with Critical Alerts as an upgrade |
| Android | FCM; notification channels per tier | Per-channel user control means users can mute T2 without muting T0 — mirror our tiers onto channels exactly so this works |
| macOS | Native notification + tray badge + optional Glance auto-summon on T0 | Focus modes respected except T0 |
| Windows | Toast + taskbar badge | Quiet Hours respected except T0 |
| Linux | `libnotify`, urgency hints | Varies by DE; degrade gracefully, never assume |
| Web | Web Push (PWA) | iOS Safari requires home-screen install; onboarding must explain this honestly rather than silently failing |

---

## 12. Onboarding & progressive disclosure

Onboarding is the single highest-leverage surface in the product, because §5.1's "no demographic" constraint means the first 120 seconds must work for a 14-year-old and a 79-year-old with the same flow.

### 12.1 The 120-second path

| Step | Time | What happens | Why |
|---|---|---|---|
| 1. **What matters to you?** | 20 s | A visual grid of 8 life areas with glyphs and plain labels. Pick 3+. No accounts, no connectors, no account creation. | Starting from *life areas* rather than connectors means the user describes their life, not our integrations. This is the difference between "what do you want to track" and "do you use Plaid." |
| 2. **Board builds itself** | 10 s | An animated board assembles from templates for the chosen areas, populated with keyless public data (weather, daylight, date, world) plus anything the OS offers instantly (device calendar, step count, with a single permission prompt). | **First value before first login.** The user sees a real, populated, good-looking board before being asked for anything. |
| 3. **Connect one thing** | 40 s | One suggested connector, chosen as the highest-value-per-friction for the selected areas. Skippable without penalty. | One, not six. A connector wall at step 3 is where dashboards lose half their signups. |
| 4. **When should I speak up?** | 20 s | Three plain-language presets — *Only emergencies* / *Important things* / *Keep me posted* — mapping to T0-only / T0–T1 / T0–T2, with an example of what each means in practice. | Sets the alert contract *before* the first alert, which is the only time the user will ever think carefully about it. |
| 5. **Done** | 10 s | Board, with a single coach mark on the hero widget: "This is what I think matters most right now. Tap 👍 or 👎 to teach me." | The feedback loop (§7.7) starts at second 100. |

**Account creation is deferred** until the user wants sync, the marketplace, or a second device — it is never a gate on first value. Target: TTFV p50 < 120 s, onboarding completion ≥ 80%.

### 12.2 Progressive disclosure ladder

| Level | Unlocked by | Exposes |
|---|---|---|
| **L0 Simple** (default) | — | Pin, mute, snooze, 👍👎, board switching, density. No grid. No thresholds. No numbers-about-numbers. |
| **L1 Tuned** | 7 days active, or any manual pin | "Adjust what matters" — plain-language sliders (*Surprises ↔ Deadlines*, *Calm ↔ Complete*) that map onto salience weights without naming them |
| **L2 Studio** | Explicit opt-in from settings or `⌘\` | Grid editing, resize, manual placement, thresholds, rule authoring, the latched Why overlay, salience weight inspection |
| **L3 Developer** | Explicit opt-in | Custom REST/JSON connectors, derived-metric expressions, webhook endpoints, SDK harness, raw signal inspector |

**Normative:** a user at L0 must be able to reach every *outcome* available at L2, just through different means — natural language instead of a threshold editor, 👎 instead of a weight slider. Progressive disclosure gates the *control surface*, never the product.

### 12.3 Teaching without a tutorial

No tutorial carousel, no 7-step tour, no modal onboarding video. Instead:
- **Coach marks on first occurrence only**, maximum one per session, maximum five lifetime, each dismissible and each attached to a real event (the first reflow, the first alert, the first shelved widget).
- **The first reflow is narrated**: "I moved your flight to the top — it's in 3 hours and just changed." One sentence, in place, with `[Why?]` and `[Keep it still]`. The moment the board first moves is the moment the user either understands the product or distrusts it.
- **Explain-on-demand everywhere** (`?`, long-press, the Why overlay) rather than explain-up-front.
- **The empty calm shelf is a teacher**: "3 widgets are quiet right now" is how a user learns that nothing was deleted.
---

## 13. Technical architecture

### 13.1 Stack decisions and their justifications

| Layer | Choice | Why this, and what we rejected |
|---|---|---|
| **Shared core** | TypeScript 5.x, strict, zero runtime deps, no DOM | The engine (§7) must run identically on three platforms and inside a worker. Pure TS is the only choice that runs in a browser, a Tauri webview, a React Native JSI isolate, and Node. *Rejected: Rust core via WASM — better raw performance, but a WASM boundary for a 60-widget scoring pass costs more in serialization than the pass itself, and it would make the open-source widget SDK far harder to contribute to.* |
| **Web client** | React 19 + Vite + TanStack Query + Zustand + Tailwind v4 | Matches house standards; React 19's concurrent rendering is a genuine fit for a board that reflows. *Rejected: Svelte/Solid — faster, smaller, but the widget-SDK ecosystem and hiring pool matter more than 15 KB.* |
| **Desktop** | **Tauri 2** (Rust shell + system webview) | 8–20 MB binary vs. Electron's 120+ MB; 60–90 MB RSS vs. 300+ MB; native tray, global hotkey, auto-update, and code signing all first-class. For an app whose core promise is *always open and ambient*, Electron's memory footprint is a product defect, not an implementation detail. *Rejected: Electron (footprint), native per-OS (3× cost).* |
| **Mobile** | React Native 0.8x + Expo (dev client) | Shares the core and most widget rendering. **Native modules are mandatory for OS widgets** (§13.4). *Rejected: Flutter (would fork the renderer and the SDK), fully native (2.5× cost, see Q-4).* |
| **OS widget extensions** | Swift + WidgetKit; Kotlin + Glance | Non-negotiable: RN cannot render into a widget extension process. The manifest's declarative form tree (§10.5) is what makes a *native* renderer tractable from the same widget definition. |
| **Relay service** | TypeScript + Fastify on Node 24 LTS | One language across the stack; the relay is thin (OAuth custody, webhooks, rate-limit shaping) and does not justify a second runtime. **This is a deliberate deviation from the house Laravel/PHP default**, recorded in §13.9 — the relay shares the Signal envelope, normalizers, and Zod schemas with the clients, and duplicating that in PHP would be the actual risk. |
| **Relay datastore** | PostgreSQL 17 + Redis 7 | House standard. Postgres holds accounts, encrypted token blobs, connector registry, and the short-TTL signal ring buffer; Redis holds rate-limit buckets and job queues. |
| **AI service** | Python 3.12 + FastAPI | Narration, NL widget authoring, anomaly copy. Isolated from the relay so an AI outage cannot affect data ingestion. Pluggable provider: Claude via the Anthropic API by default; a local Ollama path for self-hosters. |
| **Charts** | Custom renderer in `@dayflow/forms` | The grammar is nine fixed forms (§8.2) with strict mark specs. A general charting library (Recharts, Vega, ECharts) would be ~10× the bundle for capability we have explicitly banned, and would make the native-widget renderer impossible. *This is the correct build-not-buy call precisely because our requirement is narrower than the libraries' scope.* |
| **Sync** | Yjs CRDT over E2EE WebSocket | Layout, config, and preferences are concurrently edited across devices and must merge without conflict UI. *Rejected: last-write-wins (loses a pin made on a phone while the desktop was open), operational transform (server must understand plaintext, incompatible with E2EE).* |

### 13.2 Monorepo structure

```
dayflow/
├── packages/
│   ├── core/                  # Pure TS. No DOM, no network, no I/O.
│   │   ├── signals/           #   envelope, validation, normalization
│   │   ├── metrics/           #   derivation, windowing, units
│   │   ├── baseline/          #   robust statistics, cycle segmentation, MAD/IQR
│   │   ├── salience/          #   §7.2 scoring, §7.4 damping
│   │   ├── layout/            #   §7.5 constraint solver, breakpoints
│   │   ├── rules/             #   thresholds, alert evaluation, token buckets
│   │   └── time/              #   board time, scrub projection, DST-safe windows
│   ├── forms/                 # The nine forms. Platform-agnostic form tree + SVG/Canvas renderers.
│   ├── tokens/                # Design tokens, themes, palette validator (runs in CI)
│   ├── ui/                    # React component library (web + desktop)
│   ├── sdk/                   # Public widget SDK (Apache 2.0) + linter + local harness
│   ├── connectors/            # Normalizers. One directory per connector, device-runnable.
│   ├── store/                 # SQLite schema, migrations, query layer, retention/GC
│   ├── sync/                  # Yjs docs, E2EE envelope, transport
│   └── testkit/               # Replay corpus runner, synthetic signal generators, golden snapshots
├── apps/
│   ├── web/                   # React 19 + Vite PWA
│   ├── desktop/               # Tauri 2 shell + Rust plugins (tray, hotkey, autostart, keychain)
│   ├── mobile/                # React Native + Expo
│   │   ├── ios/DayFlowWidgets/     # Swift + WidgetKit extension
│   │   └── android/glance/           # Kotlin + Glance extension
│   └── docs/                  # Docusaurus
├── services/
│   ├── relay/                 # Fastify: OAuth custody, webhook fan-in, rate shaping
│   └── ai/                    # FastAPI: brief, anomaly copy, NL authoring
├── docs/                      # The documentation suite — see §22.6
├── deploy/
│   ├── docker/                # docker-compose.yml, Dockerfiles
│   ├── helm/                  # Optional k8s chart for self-hosters
│   └── pinokio/               # One-click launcher manifest
└── scripts/                   # codegen, palette validation, replay eval, release
```

**Boundary rules, enforced by `dependency-cruiser` in CI:**
- `core` imports nothing from the repo and has zero runtime dependencies. Violating this breaks mobile and the worker sandbox simultaneously.
- `forms` may import `core` types and `tokens`. It may not import `ui`.
- `connectors` are pure normalizers — they transform provider payloads into Signals and contain no transport code. Transport lives in the host (device fetcher or relay), which is what allows the *same* connector to run on-device or in the relay unchanged.
- No app imports another app. No package imports an app.

### 13.3 Runtime topology

```
┌─────────────────── DEVICE ──────────────────┐     ┌──────── CLOUD (optional) ────────┐
│                                             │     │                                  │
│  UI thread          Engine worker           │     │  Relay (Fastify)                 │
│  ─────────          ─────────────           │     │  ├─ OAuth custody (KMS-wrapped)  │
│  React / RN   ◄───► core: derive → score    │     │  ├─ Webhook fan-in               │
│  forms        msg      → damp → solve       │     │  ├─ Rate-limit shaping            │
│  ui                                         │     │  └─ Signal ring buffer (TTL)     │
│      │                      │               │     │              │                   │
│      ▼                      ▼               │     │              ▼                   │
│  ┌──────────────────────────────────┐       │     │  Postgres 17 · Redis 7           │
│  │ SQLite (signals, metrics, layout)│       │     │                                  │
│  └──────────────────────────────────┘       │     │  Sync relay (E2EE, zero-knowledge)│
│      │                      │               │     │  └─ opaque CRDT updates only     │
│  Device fetcher        Sync client          │◄───►│                                  │
│  (direct to provider)  (Yjs, E2EE)          │     │  AI service (FastAPI)            │
│                                             │     │  └─ stateless, no signal storage │
└─────────────────────────────────────────────┘     └──────────────────────────────────┘
```

**The relay is a broker, not a warehouse.** It holds credentials, shapes rate limits, receives webhooks, and forwards normalized Signals to the device. Its signal ring buffer exists solely to bridge the window between a webhook arriving and the device next connecting; entries are deleted on delivery and hard-expire at **72 hours** regardless. The relay is *not* a queryable history, and no product feature may be built that depends on it being one — that constraint is what keeps the privacy claim true over time.

### 13.4 The mobile OS-widget constraint (called out because it is routinely underestimated)

React Native cannot render inside an iOS widget extension or an Android Glance provider. Those run in separate processes with strict memory ceilings (iOS ≈ 30 MB) and no JS runtime. The architecture therefore requires:

1. The main app writes a **compact, pre-rendered form tree + resolved values** into a shared container (iOS App Group; Android `DataStore`) on every meaningful change.
2. The native extension reads that container and renders with **SwiftUI / Glance primitives mapped 1:1 from the nine forms**. This is only tractable because the renderer is declarative (§10.5) — an arbitrary-DOM widget model would make native widgets impossible.
3. **Refresh is budgeted by the OS, not by us.** WidgetKit grants a timeline budget on the order of 40–70 refreshes/day for a frequently-viewed widget. Design consequences, all normative:
   - Timelines are computed with **predicted entries** (a countdown knows its own future; it does not need a refresh per minute).
   - Budget is spent on *state changes*, never on clock ticks. A relative-time label updates from the system clock within a single timeline entry.
   - Push-initiated refresh is reserved for T0/T1 alerts.
   - **A widget that cannot be correct within its refresh budget must show its as-of time** rather than appear live. On an OS widget, an undated stale number is the product's worst possible output.

### 13.5 Deployment & installation paths

Four paths, all converging on the same application and the same local data location, so documentation and support never fork:

| Path | Audience | Command | Notes |
|---|---|---|---|
| **App stores / signed installers** | Everyone | — | macOS (notarized, universal), Windows (MSI, signed, winget), Linux (AppImage, `.deb`, Flatpak), App Store, Play Store |
| **Web** | Zero-install trial | open `app.dayflow.io` | Full PWA, installable, OPFS-backed local store |
| **Docker Compose** | Self-hosters | `docker compose up -d` | Relay + Postgres + Redis + optional AI; BYO provider keys; published multi-arch images |
| **One-click launcher** | Non-technical self-hosters | Pinokio manifest in `deploy/pinokio/` | GUI install of the self-hosted relay without a terminal |

**Self-host parity (normative):** the Apache-2.0 relay image is functionally complete — every connector, webhook, and sync capability works against it. The commercial tier sells *operation*, not capability. A self-hoster who brings their own provider keys and their own Postgres gets the same product. Crippling the self-host build to protect the paid tier would break BG-5 and the open-core bargain; the paid tier's honest pitch is "we run it, back it up, and keep the keys rotated."

### 13.6 Environment & configuration

- All configuration via environment variables with a complete, committed `.env.example` carrying safe defaults and an inline comment per variable.
- **Startup validation fails loudly**: the relay refuses to boot on a missing or malformed required secret, naming the variable. Silent degradation on missing config is the bug class that produces mystery outages.
- Secrets are never logged, never echoed to an API response, never included in diagnostics bundles. A redaction filter sits in the logger, and a unit test asserts that a known canary secret cannot appear in any log sink.
- Local credential storage uses the OS keychain (macOS Keychain, Windows Credential Manager, libsecret, iOS/Android Keystore). The `.env` fallback for self-hosters is created with `0600` **before** secrets are written to it, never after.

### 13.7 Offline, conflict, and failure semantics

| Scenario | Behavior |
|---|---|
| **Offline** | Fully functional from the local store. The engine, scrub, lens, Why overlay, and board all work. A global age chip states how stale the board is. **Offline is a supported mode, not an error.** |
| **Reconnect** | Backfill is applied on `observedAt`, so late data lands in its true position. Baselines recompute. The diff ribbon reflects what arrived. |
| **Concurrent layout edits** | CRDT merge. Pins and mutes are grow-only sets (a pin made on either device survives); positions resolve by last-writer with a device tiebreak; the losing position is recoverable from layout history. |
| **Clock skew** | All stored timestamps are UTC with the original offset preserved for display. Board windows are computed in the user's IANA zone with DST-safe arithmetic. A device whose clock is > 5 min off is detected and warned; skew silently corrupts both baselines and horizons. |
| **Relay outage** | Device-fetchable connectors continue unaffected. Relay-dependent connectors go `stalled` with the real reason. The app never blocks on the relay. |
| **AI outage** | The Brief and anomaly copy are unavailable; everything else is unaffected (§7.1). The absence is stated, not hidden behind a spinner. |
| **Schema migration** | Forward-only, versioned, idempotent, with a pre-migration local backup. A failed migration rolls back to the backup and reports, rather than leaving a half-migrated store. |

### 13.8 Data retention & garbage collection

| Class | Default retention | Configurable | Note |
|---|---|---|---|
| Raw signals, high-cadence (sensor samples) | 35 days raw, then hourly rollups | Yes | Rollups preserve baseline fidelity at ~2% of the size |
| Raw signals, low-cadence (transactions, events) | 400 days | Yes | 400 covers year-over-year comparators with margin |
| Text/content signals (subjects, snippets) | **7 days** | Yes (max 90) | Deliberately short: the most sensitive class, and widgets need metadata, not content |
| Derived metrics & baselines | Indefinite (small) | — | |
| Layout versions | 90 days, then thinned to daily | — | |
| Alerts | 400 days | — | Needed for the precision metric |
| Briefs | Indefinite | Yes | The product's memory; user-deletable |
| Relay ring buffer | **72 h hard**, deleted on delivery | No | Non-negotiable; see §13.3 |
| *(A2)* Encrypted messages on the homeserver | 365 days | Yes, per deployment | Ciphertext. Proposed default, open as Q-12. The relay holds none (ADR-0008) |
| *(A2)* Encrypted attachments on the homeserver | 90 days after last opened, 180 days at most | Yes, per deployment | Ciphertext; the interface states the expiry before a file is sent. The client opens no file older than 90 days (decided 2026-12-24) |
| *(A2)* Abuse reports, including content the reporter chose to disclose | 180 days after closure | Legal minimum applies | Restricted to the safety role; every read is audited |

GC runs on idle, is incremental, and is interruptible. A `VACUUM` never blocks the UI thread.

### 13.9 Decision records

Architecturally significant decisions live in `docs/adr/` using a lightweight ADR format. Those taken in this PRD, recorded here so they are not re-litigated informally:

| ADR | Decision | Status |
|---|---|---|
| ADR-0001 | Pure-TypeScript shared core; no WASM/Rust core | Accepted (§13.1) |
| ADR-0002 | Tauri over Electron for desktop | Accepted (§13.1) |
| ADR-0003 | Declarative widget renderer; no arbitrary DOM | Accepted (§10.5) |
| ADR-0004 | Widget sandbox has no network access | Accepted (§10.6) |
| ADR-0005 | Relay in TypeScript, deviating from the Laravel/PHP house default | Accepted (§13.1) |
| ADR-0006 | Custom form renderer over a charting library | Accepted (§13.1) |
| ADR-0007 | Yjs CRDT + E2EE sync; server is zero-knowledge | Accepted (§14.3) |
| ADR-0008 | Relay never becomes a queryable signal history | Accepted (§13.3) |
| ADR-0009 | No pie/donut charts and no dual-axis charts, ever | Accepted (§8.3) |
| ADR-0010 | Self-host build is functionally complete | Accepted (§13.5) |
| ADR-0015 | DayFlow Messenger on a private Matrix homeserver; no bridges to outside networks | Proposed (§15.5) |
| ADR-0016 | Narrow isolated Glance command channel exception for a platform-authorized Meta glasses pilot | Accepted — pilot-scoped (§15.5, DF-172) |

---

## 14. Data, storage, and sync

### 14.1 Local store

**SQLite everywhere**, via `better-sqlite3` (desktop/relay), `wa-sqlite` + OPFS (web), and `op-sqlite` (mobile). One schema, one migration set, one query layer (`packages/store`).

```sql
-- Signals: append-only, the only source of truth.
CREATE TABLE signal (
  id            TEXT PRIMARY KEY,          -- ULID
  source_id     TEXT NOT NULL REFERENCES source(id) ON DELETE CASCADE,
  stream_key    TEXT NOT NULL,
  observed_at   INTEGER NOT NULL,          -- epoch ms, UTC
  ingested_at   INTEGER NOT NULL,
  value_kind    TEXT NOT NULL,
  value_num     REAL,                      -- scalar / duration ms
  value_minor   INTEGER,                   -- money, integer minor units
  value_ccy     TEXT,
  value_text    TEXT,
  value_json    TEXT,                      -- interval / geo / ref / enum domain
  unit          TEXT,
  dimensions    TEXT NOT NULL DEFAULT '{}',-- JSON, low-cardinality only
  confidence    REAL NOT NULL DEFAULT 1.0,
  provenance    TEXT NOT NULL,             -- JSON
  upstream_id   TEXT,
  expires_at    INTEGER,
  schema_version INTEGER NOT NULL
);
CREATE UNIQUE INDEX signal_upstream_uq ON signal(source_id, stream_key, upstream_id)
  WHERE upstream_id IS NOT NULL;           -- idempotent upsert on re-fetch
CREATE INDEX signal_window_ix  ON signal(stream_key, observed_at DESC);
CREATE INDEX signal_arrival_ix ON signal(ingested_at DESC);   -- diff ribbon
CREATE INDEX signal_expiry_ix  ON signal(expires_at) WHERE expires_at IS NOT NULL;
```

Plus: `metric_sample` (materialized derivations, rebuildable), `baseline` (per metric × cycle segment: median, MAD, p25, p75, n, computed_at), `widget`, `board`, `placement`, `layout_version`, `alert`, `rule`, `brief`, `source`, `sync_state`.

**Design notes.**
- The partial unique index on `upstream_id` makes re-fetching a provider window idempotent, which is what allows aggressive re-polling without duplicate signals. Connectors that cannot supply a stable upstream id must supply a deterministic content hash instead; this is a connector-certification requirement.
- `metric_sample` and `baseline` are **caches, not truth** — both are fully rebuildable from `signal`. A corrupted derivation is recovered by dropping and rebuilding, never by patching.
- Encryption at rest: SQLCipher on mobile and desktop by default; on web, OPFS inherits origin isolation and sensitive classes are additionally encrypted with a key held in a non-extractable `CryptoKey`.

### 14.2 What syncs and what does not

| Data | Syncs? | Mechanism |
|---|---|---|
| Boards, placements, pins, mutes | **Yes** | Yjs CRDT, E2EE |
| Widget configuration, rules, thresholds | **Yes** | Yjs CRDT, E2EE |
| Preferences, themes, quiet hours, salience profile | **Yes** | Yjs CRDT, E2EE |
| Connector *registration* (which sources exist) | **Yes** | E2EE |
| OAuth tokens | **No** | Relay-custodied, KMS-wrapped, never on a client beyond the session that created them |
| **Signals** | **No, by default** | Each device fetches its own. Optional "signal relay" for devices that cannot fetch (an iOS widget needing bank data), explicitly opted into per connector. |
| Baselines, metric samples | **No** | Derived locally; deterministic from the same signals |
| Alert history | Yes (metadata only) | Needed for cross-device dedupe |
| Briefs | Yes (E2EE) | They are the product's memory |

**The default is that your numbers never leave your device and your layout does.** That is the privacy claim in one sentence, and it is architecturally true rather than policy-true.

### 14.3 E2EE sync design

- A per-account **root key** derived from the user's passphrase via Argon2id (m=64 MiB, t=3, p=4), never transmitted.
- Per-device **X25519** keypairs; device enrollment via a 6-word verification phrase or a QR scan, with mutual confirmation on both devices.
- Yjs updates encrypted with **XChaCha20-Poly1305** before transport. The server stores and relays opaque blobs, and has no key material.
- **The server cannot read layout, config, or briefs.** It can see update sizes and timing — stated plainly in the privacy documentation rather than glossed.
- **Recovery is honest:** losing the passphrase without a saved recovery code means the synced data is unrecoverable. We say this in plain language at setup, require the recovery code to be saved before sync activates, and do not offer a backdoor. An E2EE product with a reset link is not an E2EE product.
- Key rotation on device revocation; revoked devices lose access to subsequent updates.

---

## 15. Connector fabric

### 15.1 Three fetch paths

| Path | When | Examples |
|---|---|---|
| **Device-direct** | The provider permits client-side calls and the credential can live on-device safely | Weather, solar, RSS/ICS, Home Assistant (LAN), public transit, Apple Health, Health Connect, generic REST |
| **Relay-brokered** | The provider requires a confidential client, a server-side secret, or aggressive rate shaping | Google, Microsoft, Plaid, Strava, Spotify, Slack, market data |
| **Webhook** | The provider pushes | Plaid, GitHub, Stripe, Home Assistant, generic inbound |

**Normative: prefer device-direct wherever the provider's terms allow it.** Every connector's design review must justify why it is not device-direct. The relay is a last resort, not a default, and this ordering is what keeps §14.2's claim true.

### 15.2 Relay security model

The relay holds the most sensitive asset in the system — live OAuth tokens for a user's bank, mail, and calendar. It is specified accordingly:

- **Token custody.** Refresh tokens are encrypted with a per-user data key, itself wrapped by a KMS/HSM-held master key. Plaintext tokens exist only in process memory for the duration of a call. The database never contains a usable token.
- **Egress allowlist.** The relay may only make outbound requests to hosts on a per-connector allowlist. A connector cannot cause a request to an arbitrary host.
- **SSRF defense** on every user-supplied URL (the generic REST and webhook connectors): scheme allowlist (`https` only), DNS resolution with rejection of private/link-local/loopback/CGNAT ranges, re-validation after every redirect, a cap of 3 redirects, and no redirect to a different scheme.
- **Response capping.** 2 MB per response, 15 s timeout, decompression-bomb ratio limit, and strict content-type enforcement. An oversized response is truncated and reported, never buffered.
- **Per-user, per-connector rate budgets** in Redis, with exponential backoff and jitter, provider-aware 429 handling, and a circuit breaker that opens before a provider bans the integration.
- **Webhook authenticity.** Every inbound webhook must carry a valid provider signature verified with constant-time comparison, a replay-protection nonce, and a timestamp within a 5-minute window. Unsigned webhook providers get a long random path segment *and* an HMAC query parameter, with the limitation documented honestly.
- **No signal payload logging.** Request/response bodies are never logged. Logs carry connector, user hash, status, latency, and byte count only.
- **Credential-entry UI is localhost-only.** On a self-hosted relay bound beyond `127.0.0.1`, the in-app credential panel is disabled and the operator must use environment variables — a shared instance must never present a key-entry form to whoever reaches it.
- **Tenant isolation.** Every query is scoped by user; row-level security in Postgres as a second barrier behind application scoping.

### 15.3 Connector catalog — cost, keys, and licensing

Legend: 🟢 no key required · 🟡 free tier, signup required · 🔴 metered or paid

**Tier A — v1.0 GA (22 connectors; 4 added by Amendment A1)**

| Connector | Cost | Path | Auth | Rate reality | Licensing / terms note |
|---|---|---|---|---|---|
| **Open-Meteo** (weather, air, pollen, solar) | 🟢 | Device | None | 10k/day non-commercial; self-host available | CC-BY 4.0; attribution required in-app |
| **NWS / Meteoalarm** (severe alerts) | 🟢 | Device | None | Generous; UA header required | US/EU public domain |
| **Solar & lunar** (daylight, phase) | 🟢 | Device | None | Computed locally — no network | Local ephemeris calculation |
| **ICS / iCalendar** (any calendar URL) | 🟢 | Device | None / Basic | Polite polling, ETag honored | Per-publisher |
| **RSS / Atom / JSON Feed** | 🟢 | Device | None | ETag + conditional GET | Per-publisher |
| **GTFS-Realtime** (transit) | 🟢 | Device | Varies | Per-agency | Per-agency; attribution required |
| **Home Assistant** | 🟢 | Device (LAN) | Long-lived token | Local; WebSocket subscription | Apache 2.0; user-owned |
| **Apple Health** | 🟢 | **Device only** | OS permission | OS-governed | **Cannot be relayed — Apple prohibits server transmission of HealthKit data for most purposes.** This constraint is a core reason the architecture is local-first. |
| **Health Connect** (Android) | 🟢 | **Device only** | OS permission | OS-governed | Google health-data policy restricts transfer |
| **Device calendar / contacts** | 🟢 | Device | OS permission | n/a | Read-only, least-scope |
| **Generic REST / JSON** | 🟢 | Device or relay | User-supplied | User-configured | SSRF-guarded (§15.2) |
| **Inbound webhook** | 🟢 | Relay | HMAC | 60/min/user | Signed |
| **Google Calendar** | 🟡 | Relay | OAuth 2.0 | 1M queries/day project quota | Sensitive scope — annual verification |
| **Gmail (metadata only)** | 🟡 | Relay | OAuth 2.0, `gmail.metadata` | 250 quota-units/user/sec | **Restricted scope — requires a CASA Tier-2 security assessment, annually, at real cost. Budget for it (§24.3).** We request *metadata only*; never message bodies. |
| **GitHub** | 🟡 | Device or relay | OAuth / fine-grained PAT | 5k/hr authenticated | Permissive |
| **Strava** | 🟡 | Relay | OAuth 2.0 | 200/15min, 2k/day **per app** — the binding constraint; requires per-user scheduling discipline | Attribution and branding rules are strictly enforced |
| **Todoist** | 🟡 | Relay | OAuth 2.0 | 450/15min | Permissive |
| **Plaid** (banking, US/CA/EU) | 🔴 | Relay + webhook | OAuth / Link | Per-item | **~$0.30–1.80 per connected item per month depending on product mix — the dominant COGS line (§24.3) and the main reason finance is a paid feature.** Banking only post-A1; investments move to SnapTrade (Tier B). Holdings and Transactions are separate per-Item subscriptions that bill while the token lives. |
| **Self-custody wallet watch** (BTC/ETH/SOL) *(A1)* | 🟢 | Device | None / BYO key | Public endpoints (mempool.space, Esplora, Etherscan V2 BYO, Blockscout, Solana RPC); all CORS-clean (`ACAO: *`, verified 2026-12-14) | Zero cost, zero regulatory surface; read-only by construction — an address cannot move funds |
| **Crypto spot prices** *(A1)* | 🟢 | Device | None | Coinbase/Kraken/Binance.US public tickers + CoinPaprika, keyless, CORS-clean (verified 2026-12-14) | For held positions, prefer the broker's own prices delivered with holdings — don't buy market data twice |
| **Gemini** (exchange) *(A1)* | 🟡 | Device | **BYO read-only API key** (Auditor role) | Private `/v1/balances` is the one exchange endpoint callable from a browser (CORS verified 2026-12-14) | Read-only enforced at the provider's role level; key stored locally encrypted, never transmitted elsewhere (DF-144 holds) |
| **Manual data-export import** *(A1)* | 🟢 | Device | None (user-supplied file) | n/a — file parse | One connector, per-platform normalizers (TikTok export is richest — full `Video Browsing History` with timestamps; Google Takeout schedulable every 2 months to Drive). `fetchedVia: 'manual'`, honest `observedAt` from the export's own timestamps. **This is the only route to actual attention data** (see Tier C grounds). |

**Tier B — post-GA, priority-ordered**

| Connector | Cost | Note |
|---|---|---|
| Microsoft Graph (Outlook, Teams presence) | 🟡 | Second-largest calendar/mail ecosystem; Graph is well-documented |
| **SnapTrade** (brokerage aggregation) *(A1)* | 🔴 | **Displaces Plaid for investments**: $100/mo + $1/connected-user/mo (Daily tier, structurally read-only `read` scope, never `trade`); covers Public/Webull/eToro/moomoo. Plaid retains banking + Vanguard/Acorns/Stash/Cash App. Requires the M2 relay and pulls a GLBA Safeguards program forward. Open: device-grant public-client eligibility (vendor confirmation pending). |
| **Coinbase / Kraken / Binance.US** (exchanges) *(A1)* | 🟡 | **Desktop/mobile clients only — all three refuse cross-origin private calls (CORS verified 2026-12-14).** Do not solve with a relay proxy; the keys are the user's. BYO read-only keys, device-direct, once a non-browser client exists (M2/M3). Coinbase OAuth is approved-partners-only; Binance.com is HTTP 451 from the US. |
| **YouTube** (own-account) *(A1)* | 🟡 | Promoted from Tier C, thin: liked videos (`LL`, ≤5,000, timestamped), subscriptions, new-content flag. Watch history closed since Sept 2016 (`watchHistoryNotAccessible`). **Two gates before build:** Developer Policies §III.E caps Authorized Data storage at 30 days — collides with DF-001 and 4-week baselines; derived-metrics reading needs counsel. Quota is per-project (10k units/day + 100 searches/day as of 2026-06-01) — a Strava-shaped scheduling problem. |
| **TikTok** (own-account) *(A1)* | 🟡 | Promoted from Tier C, thinner: Display API, 600 req/min (docs 2026-11-30), review days–2 weeks with demo video. **No scope exists** for watch history, likes given, or time spent — for a non-posting consumer the live surface is two counts. The data export (manual-import connector, Tier A) is the real path. |
| **Android screen time** (`UsageStatsManager`) *(A1)* | 🟢 | **The honest "time spent on TikTok" path** — real per-app durations, OS-level, user-consented. Android-only, requires the M3 mobile client. (iOS equivalent is infeasible — see Tier C.) |
| Slack | 🟡 | Metadata and presence only; never message content |
| Linear / Jira | 🟡 | A3 Operator archetype's top request |
| Spotify / Last.fm | 🟡 | A4 Curator delight; low utility, high charm |
| Market data (equities watchlist) | 🔴 | Narrowed by A1: held-position prices come free with holdings; crypto spot is keyless (Tier A). **The only genuinely expensive item is equity quotes for non-held watchlists** — every free tier surveyed is non-commercial; licensing, not API, is the obstacle. |
| Carrier tracking (UPS/FedEx/USPS/DHL) | 🟡 | Fragmented; email-parse fallback |
| Utility providers (Green Button) | 🟡 | US-centric standard |
| Garmin / Oura / Whoop / Fitbit | 🟡🔴 | Each a separate partner agreement; Whoop and Oura have approval processes |
| PagerDuty / Opsgenie | 🟡 | On-call for A3 |
| Nightscout / xDrip (CGM) | 🟢 | High value for a specific, underserved group; strictly descriptive display (§18.4) |
| Google Fit → Health Connect migration | 🟢 | Fit APIs are deprecated; target Health Connect only |
| Matrix / Signal (metadata) | 🟢 | Privacy-aligned audience overlap. *(A2)* This row means a person's account on *another* Matrix server; DayFlow's own messenger is §15.5 |

**Tier C — explicitly out of scope** (recorded so it is not revisited; grounds corrected by Amendment A1 against 2025–2026 primary sources — see `.planning/research/YOUTH-MEDIA.md` and `FINTECH.md`):

| Excluded | Verified grounds (A1) |
|---|---|
| **Instagram** | **No personal-account read API exists.** Basic Display shut down 2024-12-04; all replacements are professional-accounts-only per Meta's own docs. Converting to Creator yields own-content performance only, zero consumption data. *(Supersedes the v1.0 "hostile terms" reasoning — the problem is absence, not hostility.)* |
| **Facebook** | `user_posts` survives in Graph v27.0, but v14.0 narrowed its allowed usage to photo-book apps and under-18 parental monitoring — a personal dashboard is neither, so review rejects on allowed-usage grounds. Business Verification mandatory regardless. |
| **Snapchat** | Login Kit exposes display name, external ID, and Bitmoji avatar; Snap states it "does not provide access to personal user data." Nothing to connect. |
| **iOS Screen Time as a signal source** | `DeviceActivityReport` extensions cannot make network requests or write outside their sandbox (App Group writes throw) — durations are architecturally unexportable. Only `DeviceActivityMonitor` threshold events (booleans) are ingestible. |
| WhatsApp | No personal-use API. *(A2, verified 2026-12-24)* Community bridges work by acting as one of the user's linked devices, which §18.1 excludes. Meta's EU interoperability program is a separate, contractual route (Q-14) |
| Facebook Messenger and Instagram messages *(A2)* | No personal inbox API. Community bridges sign in with the user's session cookies, which §18.1 excludes |
| iMessage | No API; reading the local database is a support and security liability. *(A2)* Bridges also need an always-on Mac per user |
| X | Hostile and unstable terms; feed-shaped data we do not want |
| Yahoo Finance endpoints, stooq, free equity tiers as first-party connectors | Non-commercial / prohibited terms (verified 2026-12) |
| Robinhood equities | No official personal API |
| Any bank or platform via credential screen-scraping | CONTRIBUTING §1 |

> **The A1 decision in one sentence:** every youth-media metric reachable by live API is a social-validation count that §21.4 refuses, and every metric this product actually wants — time spent, watch volume against the user's own baseline — is reachable only through data exports (Tier A manual-import) or Android's OS-level usage stats (Tier B, M3). The area is therefore chartered as **consumption-awareness**, not platform mirroring.

### 15.4 Connector certification checklist

Every connector — first-party or community — must pass before shipping:

- [ ] Normalizer is pure (payload → `Signal[]`), with no transport code
- [ ] Stable `upstream_id` or deterministic content hash for idempotency
- [ ] `observedAt` reflects when the fact was true, not when it was fetched
- [ ] Late/backfilled data handled and tested
- [ ] Conditional requests (ETag / `If-Modified-Since`) where supported
- [ ] Rate budget declared; backoff and circuit breaker implemented
- [ ] Token refresh and revocation handled; revocation surfaces as `stalled` with a reconnect action
- [ ] Scopes are minimal and justified in writing; content scopes rejected where metadata suffices
- [ ] Retention class declared; text/content classed correctly (§13.8)
- [ ] Licensing, attribution, and ToS reviewed and recorded in `docs/DATA_SOURCES.md`
- [ ] Golden-payload fixtures committed; normalizer unit-tested against them
- [ ] Failure modes tested: 401, 403, 429, 5xx, malformed body, empty window, clock skew
- [ ] Cost per user per month estimated and recorded
- [ ] *(A1)* **Keyed + device-direct ⇒ BYO key only.** A device-direct connector to a keyed source accepts user-supplied credentials exclusively; first-party keys never ship in a client
- [ ] *(A1)* **Provider storage terms encoded as `ttlSeconds`.** Price/quote data whose provider forbids storage (e.g., SnapTrade-delivered broker prices) carries a TTL honoring those terms and expires into the §8.7 staleness treatment — compliance by schema, not by policy


### 15.5 DayFlow Messenger *(A2)*

**Decision.** DayFlow users can message, call, video-conference and exchange files with each other inside DayFlow. The service is DayFlow's own, built on [Matrix](https://matrix.org/). [ADR-0015](adr/README.md#adr-0015) records the architecture and what was rejected.

**Why this does not break the product.** The board still answers *where does this stand, and does it need me?* The messenger is where a person goes after the board says that someone is waiting. It is judged by whether people get an answer and leave, never by time spent (P1, §21.4).

**What people can do**

| Capability | At launch | Limits |
|---|---|---|
| Direct chat | Text, replies, reactions, edits, deletion, read receipts (can be turned off) | Accepted contacts only |
| Group chat | Up to 50 people | Every member is added by someone who is their contact, and agrees before joining |
| Files | Images, documents, voice notes | 100 MB each; encrypted on the device before upload |
| Voice and video calls | One to one, with screen sharing | Accepted contacts only |
| Video conferences | Up to 12 people | Raised only after a load test on the reference host |
| Guests | A person without an account joins one call from a link | The host admits each guest; links expire within 24 hours |

**How it touches the board.** Messages reach the engine as state derived **on the device**: how many people are waiting for a reply, how long the oldest has waited, missed calls. These signals carry no message text and are never sent to the relay. A conversation is not a widget, and unread totals are never shown as a count to clear.

**Outside networks.** Outside messaging networks remain handoff only except for a documented, platform-authorized Glance pilot ([ADR-0016](adr/README.md#adr-0016)). DayFlow offers *handoff* to open a chat or share a call link using each platform's published links and the system share sheet. Under ADR-0016, a pilot may process new commands deliberately addressed to the paired assistant in one dedicated conversation and return bounded replies to that same conversation; it must be individually revocable, disabled by default, and keep DayFlow Messenger, general inboxes, session cookies, and general-purpose bridges strictly out of scope. No external messaging credentials or bridges enter DayFlow.

**What the operator can and cannot see.** Message text, file contents and call media are end-to-end encrypted. The operator **can** see which accounts are in contact, which rooms they share, message times and sizes, file sizes, call times and participants, and IP addresses in transit. The operator can also see each person's age band, the name they chose for messages, and whom they have blocked. The privacy page says so in those words.

**The one exception is a report.** When someone reports a person, the messages they select and the reason they give are sent to DayFlow as text. They are encrypted at rest, and only an authorised administrator can open them. Every opening through the admin pages is recorded. A report is deleted 180 days after the case is closed, unless a legal hold applies. An open report is not deleted.

**Self-hosting.** ADR-0010 applies: the messenger runs from the published Compose files. It is optional, and DayFlow is complete without it.

---

## 16. Rendering & performance engineering

Performance is a feature here in a specific way: this is an app people leave open all day, often on battery, often on a second monitor. A dashboard that costs 8% CPU at idle gets uninstalled regardless of how good its salience model is.

### 16.1 Reference hardware & measured targets

All targets are **p95 on reference hardware**, measured in CI on every release candidate and published in `docs/PERFORMANCE.md` as a baseline, not a guarantee.

| Reference device | Role |
|---|---|
| **R1** — Apple M-series laptop, Chrome + Safari + Tauri webview | Desktop high |
| **R2** — 2019 Intel i5 8 GB, Windows 11, Edge + Tauri | Desktop floor |
| **R3** — iPhone 12 | Mobile mid |
| **R4** — Pixel 6a | Mobile floor |
| **R5** — Raspberry Pi 5 (self-hosted relay) | Relay floor |

| Metric | R1 | R2 | R3 | R4 |
|---|---|---|---|---|
| Cold start → interactive board (cached) | **< 1.1 s** | < 2.2 s | < 1.6 s | < 2.4 s |
| Warm start → board | < 0.4 s | < 0.8 s | < 0.6 s | < 0.9 s |
| Glance hotkey → first paint | **< 180 ms** | < 320 ms | — | — |
| Full engine tick, 60 widgets | < 6 ms | < 14 ms | < 10 ms | < 16 ms |
| Reflow animation | 60 fps, no dropped frame > 1 | 60 fps | 60 fps | 60 fps |
| Scrub frame, 60 widgets | < 8 ms | < 16 ms | < 12 ms | < 16 ms |
| Idle CPU (board open, 60 widgets) | **< 0.4%** | < 1.2% | < 0.8% | < 1.5% |
| Steady-state RSS | < 160 MB | < 220 MB | < 180 MB | < 200 MB |
| Battery, 8 h ambient open | < 4%/h | < 7%/h | — | — |
| Web main bundle (gzip) | **< 180 KB** | — | — | — |
| Per-widget incremental bundle | < 12 KB | — | — | — |
| Desktop installer | < 24 MB | — | — | — |

### 16.2 Rendering strategy

- **SVG for ≤ ~300 marks; Canvas 2D above that.** Each form declares its own crossover. SVG wins on accessibility, crispness, and hit-testing; Canvas wins on mark count. Heat grids and dense flows are Canvas with an invisible SVG hit layer so keyboard focus and screen readers still work.
- **No per-frame React reconciliation for data.** Widget chrome is React; the plot interior is a memoized form tree rendered imperatively. Scrubbing updates the plot without re-rendering the component tree.
- **FLIP reflow.** Positions are measured, then animated with compositor-only `transform` — never `top`/`left`. No layout thrash: one read pass, one write pass.
- **Virtualization of the calm shelf.** Shelved widgets render as rows, not plots, and only materialize their form on expansion.
- **Off-thread everything.** Derivation, scoring, damping, and solving run in the engine worker; the UI thread receives a layout diff, not raw data.
- **One scheduler.** A single rAF-driven scheduler coordinates every widget's paint. Sixty independent timers is the #1 way an ambient dashboard becomes a battery drain; a unified tick with a visibility-aware interval is the fix.
- **Visibility-aware throttling.** Foreground 30 s tick → background 300 s → hidden/occluded tick suspended → ambient-fullscreen 60 s. `document.visibilityState`, window occlusion on desktop, and OS lifecycle on mobile all feed one policy.

### 16.3 Signal motion and interpolation

Live feeds are sparse, irregular, and late. Rendering them naively produces either a jittery line or a lying one.

- **Monotone cubic (PCHIP) interpolation** for display between samples — it never overshoots, so an interpolated curve cannot imply a value outside the observed range. Plain cubic splines overshoot and invent peaks that did not happen.
- **Gaps are gaps.** A gap exceeding 2× the metric's expected cadence breaks the line. **Interpolation never bridges a gap** — the most important rule in this section. A continuous line across a 14-hour hole in heart-rate data is a fabrication.
- **No dead reckoning on the data layer.** Extrapolation beyond the last observation is confined to the forecast path, which requires a provider forecast and is rendered with the §8.7 confidence treatment.
- **Smoothing is disclosed.** A widget showing a 7-day EMA says so in its label, and the raw series is always available in the table view.
- **Late arrivals re-render in place** on `observedAt` without animating — a transaction that posts two days late must appear on the day it happened, silently, not slide in from the right edge.

### 16.4 Frame-budget guard

A watchdog samples frame time during reflow and scrub. On sustained overrun it degrades in a fixed order, announcing nothing to the user until the last step:

1. Drop reflow trails and stagger (§9.11)
2. Degrade the lowest-salience widgets one rung down the ladder (§8.6)
3. Switch dense forms from SVG to Canvas
4. Increase the tick interval
5. Cap the board at 40 rendered widgets and shelve the remainder, **with a visible notice** — the user must know the board was truncated

**It never degrades the damping stages** (§7.8) and it never silently drops a widget.

### 16.5 Instrumented performance CI

Every release candidate runs, on R1 and R4, in CI: cold/warm start traces, a 60-widget tick benchmark, a 10-minute idle CPU sample, a 1-hour ambient battery proxy, bundle-size assertions with a hard ceiling that fails the build, and a 500-tick reflow soak checking for dropped frames and memory growth. **Results are committed to `docs/PERFORMANCE.md` per release so regressions are visible in the diff, not discovered by users.**
---

## 17. Security & privacy

DayFlow assembles calendar, financial, health, location, and message-metadata signals for one person in one place. That aggregation is the product's value and its principal hazard. A breach here is not an email list; it is a dossier.

### 17.1 Threat model

| # | Threat | Vector | Mitigation |
|---|---|---|---|
| T-1 | Mass credential theft | Relay database exfiltration | Tokens encrypted per-user, master key in KMS/HSM, never stored usable; DB compromise alone yields no working token |
| T-2 | Malicious widget exfiltrates data | Marketplace supply chain | Sandbox has **no network** (§10.6); signed, content-addressed bundles; scope minimality review; revocation list |
| T-3 | Dependency compromise | npm/PyPI supply chain | Lockfiles, `npm audit`/`pip-audit` gates, Dependabot, provenance attestations, reproducible builds for verified publishers, no `postinstall` scripts in runtime deps |
| T-4 | SSRF via user-supplied URL | Generic REST / webhook connectors | Full SSRF suite (§15.2): scheme allowlist, private-range rejection, post-redirect re-validation, response cap |
| T-5 | Shoulder-surfing / screen capture | Ambient surfaces on shared or public screens | Privacy mode (§17.6): per-widget value redaction, auto-redact on lock/idle/screen-share detection |
| T-6 | Device theft | Unlocked or weakly protected device | SQLCipher at rest, OS biometric gate on launch (optional, default on for finance/health boards), remote device revocation |
| T-7 | Sync server compromise | Cloud breach | Zero-knowledge E2EE (§14.3); server holds opaque blobs and metadata only |
| T-8 | Account takeover | Credential stuffing, phishing | Passkeys as the primary factor, TOTP fallback, no SMS 2FA, breach-password rejection, device-enrollment confirmation on an existing device |
| T-9 | Coercive / intimate-partner misuse | A second person installs or configures the app on someone's device | §18.2 — no covert mode, persistent visible indicators, no hidden install, no remote view of another person's board |
| T-10 | Inference attack on telemetry | Aggregate analytics de-anonymization | Opt-in only, local differential privacy, k-anonymity floor, no raw value transmission (§23.5) |
| T-11 | Malicious self-hosted relay | A user is pointed at a hostile relay | Relay URL is explicit and pinned; a non-default relay shows a persistent banner; E2EE sync keys never leave the device regardless of relay |
| T-12 | Prompt injection via signal content | Hostile text in an email subject, calendar title, or RSS item reaching the narration LLM | §20.5 — content is passed as clearly delimited untrusted data, the model has no tool access, and outputs are schema-validated before display |
| T-13 *(A2)* | Unwanted contact, harassment, grooming | Strangers finding and messaging people | No people search or address-book upload; contact needs a private invite and acceptance; blocks enforced by the server, not the interface; age rules in §18.6 |
| T-14 *(A2)* | Homeserver compromise | Host or database breach | Message, file and call content is E2EE; new devices are cross-signed, and an unverified device is flagged to the other person; metadata exposure is stated, not denied |
| T-15 *(A2)* | Stolen messenger session | Leaked access token, revoked device still signed in | Short-lived tokens with rotation; the relay is the only way to sign in; revoking a DayFlow device deletes its Matrix device |
| T-16 *(A2)* | Malicious file or link | Attachments, previews | No server-side link previews (they would leak links); no inline rendering of HTML or SVG; downloads are forced and typed from an allowlist |
| T-17 *(A2)* | Uninvited call participant | Guessed or forwarded guest link | 128-bit link secret in the URL fragment, expiry, host admission for each guest, visible participant list, no silent joins |
| T-18 *(A2)* | Policy service outage opens the gate | Relay unreachable from the homeserver | The homeserver policy module fails closed: no answer means no invite |
| T-19 *(A2)* | IP address disclosure in calls | Peer-to-peer media | Media always passes through the SFU; participants never receive each other's addresses |

### 17.2 Security practices

- **Passkeys first.** WebAuthn/passkeys as the default authentication method; TOTP as fallback. **No SMS second factor** — SIM-swap is a realistic attack against an account holding financial connections.
- **Short-lived access tokens** (15 min) with rotating refresh tokens bound to a device; refresh-token reuse detection revokes the family and notifies.
- **Full security header set** on web: strict CSP with nonces and no `unsafe-inline`, HSTS with preload, `frame-ancestors 'none'`, COOP/COEP, Referrer-Policy, Permissions-Policy denying everything not used.
- **Rate limiting** on every endpoint — per IP, per account, per connector — with progressive backoff on auth endpoints.
- **Parameterized queries everywhere**; row-level security in Postgres as a second barrier; the application role has no DDL privileges.
- **Secret hygiene:** `gitleaks` in pre-commit and CI; a logger redaction filter with a canary test asserting a known secret cannot reach any sink; secrets never in diagnostics bundles.
- **Third-party penetration test** before public beta and annually thereafter; a published security contact and a coordinated disclosure policy with a 90-day standard; a bug bounty at GA.
- **Signed releases** for every artifact; checksums published; macOS notarized; Windows signed; Sigstore provenance on container images.

### 17.3 Privacy architecture and commitments

The commitments below are architectural, and each names the mechanism that makes it true rather than the policy that asserts it:

1. **Signals stay on your device by default.** Not a policy — the relay has no signal store beyond a 72-hour delivery buffer (§13.3).
2. **We cannot read your boards, briefs, or configuration.** E2EE with client-held keys (§14.3).
3. **We request metadata, never content, wherever metadata suffices.** Gmail uses the `metadata` scope. Slack gets presence and counts. We never request message bodies from a connected service. *(A2)* Messages sent through DayFlow's own messenger are end-to-end encrypted and unreadable to us (§15.5).
4. **No advertising, no data brokerage, no selling, no "anonymized data partnerships."** There is no ad tier (§4.3), which removes the structural incentive rather than merely promising restraint.
5. **Telemetry is opt-in and off by default**, aggregate, and differentially private (§23.5). The product is fully functional with telemetry off, and nothing is withheld from users who decline.
6. **Export everything, delete everything.** One-click full export (SQLite + JSON + rendered snapshots), one-click account deletion with a 30-day grace window, both self-service.
7. **Connector-level revocation** disconnects, revokes upstream where the provider's API permits, and purges that source's signals immediately — not on a retention schedule.

### 17.4 Regulatory posture

| Regime | Applicability | Posture |
|---|---|---|
| **GDPR / UK GDPR** | EU/UK users | Lawful basis: contract for core, consent for optional processing. DSAR self-service. DPA with every subprocessor. SCCs where needed. DPIA completed before GA, given the sensitive-category aggregation. |
| **CCPA/CPRA** | California | No sale/share; "Do Not Sell" is structurally N/A but published anyway. |
| **PSD2 / open banking** | EU/UK finance | Via Plaid as the regulated AISP. **DayFlow is not an AISP and will not become one in v1.** |
| **HIPAA** | **Not applicable** | We are not a covered entity or business associate. Device-sourced consumer health only. Any future clinical integration changes this entirely (§18.4). |
| **COPPA** | Under-13 | Not directed at children; 13+ (16+ where local law requires). No child-directed design. |
| **Online-safety and communications law** *(A2)* | Messenger, by country | Running a user-to-user service brings duties that a dashboard does not have, such as the EU Digital Services Act, the UK Online Safety Act, US reporting of child sexual abuse material, ePrivacy and lawful-access rules. **Counsel review is a launch gate (DF-174)**; this table is not a legal conclusion. |
| **EU AI Act** | Narration layer | Minimal-risk classification; transparency obligations met by labeling AI-generated content (§20.4). Documented rather than assumed. |
| **Accessibility (EAA, ADA, Section 508)** | EU/US | WCAG 2.2 AA conformance with a published VPAT/ACR at GA (§19). |

### 17.5 Subprocessors

A public, versioned subprocessor list with 30 days' notice before additions. At GA: a cloud host (compute, Postgres, Redis), an object store (backups), an email provider (transactional only), an error-tracking service (with PII scrubbing and session-replay disabled), a push provider (APNs/FCM), the LLM provider (Plus only, zero-retention contract), and Plaid (Plus finance only). **Seven, deliberately** — every subprocessor is a party to a user's dossier. *(A2)* The messenger adds none: the homeserver and the call server run on the existing cloud host.

### 17.6 Privacy mode (device-level)

Because ambient surfaces are visible to whoever is in the room:

- **Per-widget sensitivity flag.** Finance, health, and message widgets default to sensitive.
- **Redaction** replaces absolute values with shape-only rendering: the sparkline, the comparator, and the delta remain; the number becomes `•••`. The board stays informative without being legible to a bystander.
- **Automatic triggers:** screen lock, idle timeout, screen-share or screen-record detection (platform permitting), external-display mirroring, and Presentation mode.
- **Manual toggle** with a global shortcut (`⌘⇧P`) and a persistent indicator while active.
- **Lock-screen and OS-widget surfaces honor the flag** — a sensitive widget renders redacted on a Lock Screen widget unless the user explicitly overrides per widget.
- **Biometric gate** per board, default on for Money and Health boards.

---

## 18. Responsible use & data ethics

This section exists because an app that aggregates a person's calendar, location, finances, health, and communications is one design decision away from being a surveillance tool. The lines below are **product boundaries, not aspirations**, and they are enforced in code review, marketplace review, and the contribution policy.

### 18.1 What we will not build

Mirroring the clearest practice in this space: these are **non-mergeable**. A contribution implementing one is closed, not revised.

- **Surveillance of another person.** No widget, connector, or feature whose purpose is monitoring an individual who is not the account holder. This includes partner location tracking, employee monitoring, and covert child monitoring.
- **Covert operation.** No hidden mode, no invisible install, no disabled app icon, no silent background collection. If DayFlow is running on a device, the person holding that device can see that it is running and see exactly what it collects.
- **Face recognition, biometric identification, or named-person search** of anyone.
- **Scraping behind another party's authentication.** No credential-based bank scraping, no session-cookie harvesting, and no circumventing an API's absence by automating someone's logged-in session. *(A3)* Any live external command channel under [ADR-0016](adr/README.md#adr-0016) requires documented prior platform authorization, collects no session cookies or external credentials, and keeps experimental extension code outside this repository.
- **Engagement-maximizing mechanics.** No infinite scroll, no variable-ratio reward schedules, no streaks with loss framing, no artificial scarcity, no badge inflation, no notification sent to re-engage rather than to inform.
- **Dark patterns in consent, pricing, or deletion.** No pre-checked consent, no confirm-shaming, no deletion flow longer than the signup flow, no subscription that is harder to cancel than to start.
- **Inferring protected characteristics** — health conditions, pregnancy, sexual orientation, religion, immigration status — from signal patterns, for any purpose including "helpful" suggestions.

### 18.2 The shared-device and coercion case

An app installed on a phone by someone other than its owner is a known vector for intimate-partner surveillance. Specific, testable requirements:

- The app **cannot be hidden**: no icon-hiding, no disguised name, no silent-launch mode.
- A **persistent, non-dismissible indicator** appears in the app whenever a connector is actively collecting, with a plain-language list of what is collected.
- **No remote viewing.** Even when shared boards ship in v2, a shared board is explicitly announced on every participating device and is leave-able unilaterally and immediately, with no notification to other members that would expose the departure as a deliberate act.
- **Account enrollment of a new device requires confirmation on an existing device** — enrolling a second device cannot be done with the password alone.
- **A one-tap "what is this app collecting about me?" screen**, reachable without authentication, readable at a 7th-grade level, listing every active source and what it reads.
- Documentation includes a **safety page** for people who find DayFlow on their device and did not install it.

### 18.3 Data-source ethics

- **Public, documented, licensed sources only.** Every connector's license, attribution requirement, and terms are recorded in `docs/DATA_SOURCES.md` and surfaced in-app on the source's detail sheet.
- **Attribution is rendered, not buried.** CC-BY sources (Open-Meteo, OSM-derived, agency feeds) carry visible attribution in the widget's detail view, not only in a legal page.
- **We respect rate limits as a courtesy, not only as a constraint.** Conditional requests, caching, and backoff are connector-certification requirements (§15.4), because a popular client that hammers a free public API gets that API shut down for everyone.
- **No reselling or redistributing provider data.** Signals are the user's; we are a client, not a data product.

### 18.4 Health, finance, and other high-consequence domains

**Health.** DayFlow is a **general-wellness product**, deliberately kept outside the medical-device definition in both the US and EU. The boundary is maintained by three rules, each a release gate:
1. **Descriptive, never interpretive.** "Your resting heart rate is 8 bpm above your 60-day baseline." Never "this may indicate infection."
2. **No diagnosis, no screening, no treatment advice, no risk scoring** presented as clinical.
3. **No condition-specific logic** in first-party widgets. A user may build a personal threshold; the product does not ship one framed as clinical guidance.

Crossing any of these makes DayFlow a regulated medical device under FDA SaMD guidance or EU MDR, with a clinical-evidence and quality-system burden that is categorically out of scope for v1. **The author's clinical background makes this boundary easier to cross accidentally, which is exactly why it is written down here.** A future FHIR-backed clinical product is a separate program, separately regulated, with a separate PRD.

**Finance.** Widgets describe and compare; they do not advise. No investment recommendation, no "you should move money," no projected returns. Balances and transactions are read-only — **DayFlow never initiates a payment or a transfer**, which keeps it clear of payment-institution regulation and removes the highest-consequence failure mode from the product entirely.

**Safety-adjacent alerts.** Severe weather, home sensors, and medication windows may be the only warning a user receives. These widgets must state their limits plainly ("not a substitute for official emergency alerts" / "not a medication-adherence device"), must fail visibly rather than silently, and must never claim a reliability the underlying connector cannot support.

### 18.5 Contribution & governance

- **Apache 2.0** for `core`, `forms`, `tokens`, `sdk`, `connectors`, `store`, the clients, and the relay. Commercial cloud operation, premium themes, and the hosted AI service are proprietary.
- **DCO sign-off** on every commit; a published `CODE_OF_CONDUCT.md` with a named enforcement contact.
- **`CONTRIBUTING.md`** states the non-mergeable list (§18.1) at the top, before the build instructions. A contributor should learn the boundaries before they learn the commands.
- **Two maintainers minimum** with merge rights; no single-maintainer bus factor on a project holding people's financial connections.
- **Public roadmap and public ADRs.** Decisions are discoverable, and reversing one requires a new ADR rather than a quiet commit.

### 18.6 Messaging safety *(A2)*

Messaging lets one person reach another, so these rules ship **with** the first message, not after it.

- **Mutual consent before contact.** Nobody can message, call, or add to a group a person who has not accepted them. There is no directory and no lookup by email or phone.
- **Block is immediate and quiet.** Whoever blocks someone leaves every chat and group they share, and cannot write to them from that moment. Nobody can bring the two into one group again. The blocked person is not told. They can no longer reach the other, and see that the other left, as after an ordinary leave. In a group of three or more they go on as before with everyone else. An unblock brings nobody back. Before a block, the app lists the groups the person will leave. An adult and a minor may share a group only as contacts, so whichever of them ends the contact leaves their shared groups too.
- **Report works with encryption.** The reporter chooses which messages to disclose; the app shows exactly what will be sent. Nothing is scanned on the device or the server.
- **Age-aware defaults.** People state an age band when they turn messaging on (13–15, 16–17, 18+). For anyone under 18, guest links are off, and contact with an adult needs an in-person code exchange. Counsel confirms the bands and rules for each launch country before release.
- **No recording at launch.** If it is ever added, every participant must see it and agree.
- **Nobody can read another person's messages**, including a parent, employer, administrator or self-host operator. This is §18.1's surveillance rule applied here.
- **Safety page and staffed queue.** Reports go to a named owner with a published response target. No owner, no launch.

---

## 19. Accessibility, internationalization & inclusive design

§5.1's "no specific demographic" is operationalized here. There is no accessible mode; the default is the accessible build (P8).

### 19.1 Conformance target

**WCAG 2.2 Level AA across all three clients, with selected AAA criteria**, verified by automated testing in CI plus manual audit per release. A **VPAT / Accessibility Conformance Report is published at GA** and updated per minor release. Automated coverage is necessary and insufficient: axe-core catches roughly a third of real barriers, so every release candidate also gets a manual pass on the top 20 user journeys with VoiceOver, NVDA, and TalkBack.

### 19.2 Requirements

**Perceivable**
- Contrast ≥ 4.5:1 body text, ≥ 3:1 large text and UI components, enforced mechanically by the token validator in CI (§8.4). A theme that fails cannot be published — this is the only reliable way to keep contrast true across six first-party themes and an open theme marketplace.
- **Nothing is encoded by color alone.** Status carries an icon *and* a text label. Series carry a legend *and* selective direct labels. The life-area spine carries a glyph *and* a hue. Trend direction carries an arrow *and* a sign.
- Full-CVD support via the texture channel (§8.4), plus deuteranopia/protanopia/tritanopia simulation in the SDK harness and in CI screenshot diffs.
- Text zoom to 200% without loss of content or function; the board reflows to fewer columns rather than clipping. Tested at 200% and 400% as part of the release gate.
- Every form has a **table-view twin** (§10.1). No value is reachable only through a chart, only through color, or only through a tooltip.

**Operable**
- 100% keyboard operable, including the grid editor, the time scrub, the lens, and every widget action. Visible focus indicators meeting 2.4.11/2.4.12. Logical, documented tab order equal to salience order (§7.5 C2).
- Touch targets ≥ 44×44 CSS px; chart hit areas ≥ 24 px including the surface gap, with a nearest-point layer for dense marks.
- **All motion respects `prefers-reduced-motion`**; reflow becomes cross-fade; replay becomes discrete stepping; nothing ever loops.
- No time limits on any interaction. Alerts persist until acknowledged; nothing auto-dismisses information the user has not seen.
- **Screen-reader live regions are rate-limited and tiered.** A self-organizing board could trivially become a screen-reader nightmare of constant announcements. Only T0/T1 alerts and hero changes announce (`aria-live="polite"`, or `assertive` for T0); reflow does not announce; the user can set announcements to off, hero-only, or alerts-only.

**Understandable**
- Plain language at a **9th-grade reading level** for all default copy, measured in CI with a readability check on user-facing strings; 7th-grade for alerts and safety copy.
- Consistent navigation, consistent widget anatomy, consistent action placement across all surfaces.
- Errors state cause and remedy in plain language; the technical detail lives behind "Details" (§9.12).
- **Every number states its unit, its period, and its comparator.** "$340" is not acceptable copy; "$340 spent on dining this month, 24% above your usual" is.

**Robust**
- Semantic HTML, correct ARIA (and no ARIA where semantics suffice), proper roles on the custom grid.
- `forced-colors` / Windows High Contrast support, with the texture channel auto-enabled.
- Tested with VoiceOver (macOS/iOS), NVDA + JAWS (Windows), TalkBack (Android), Orca (Linux), and with Switch Control and Voice Control.

### 19.3 Inclusive design beyond conformance

| Need | Provision |
|---|---|
| **Low vision** | Ambient density (oversized type), 200%+ zoom, high-contrast themes, per-board type-scale override |
| **Cognitive load / ADHD** | Simple mode (L0), "Keep my layout still", a hard cap on visible widgets, Focus view mode, zero-decoration themes |
| **Motor impairment** | Full keyboard, voice control (§9.8), large targets, no drag-required interaction anywhere (grid editing always has a keyboard equivalent), adjustable long-press duration |
| **Deaf / hard of hearing** | No audio-only information ever; alert sounds always paired with visual and haptic |
| **Blind / screen-reader** | Table twins, summary templates, salience-ordered traversal, tiered announcements, a spoken Brief |
| **Vestibular disorders** | Reduced-motion compliance, no parallax, no looping motion, no auto-playing replay |
| **Second-language readers** | Plain language, glyph+text labeling, locale-correct units and number formats |
| **Older adults** | Large-type default option at setup, no gesture-only interactions, plain labels over icons-alone, no time pressure |
| **Children & teens (13+)** | No dark patterns, no engagement mechanics, no purchase prompts in the board surface |

### 19.4 Internationalization

- **Launch locales:** en-US, en-GB, es, fr, de, pt-BR, ja (7). **RTL (ar, he) in the first post-GA release** — RTL is a layout-correctness problem across a bidirectional grid and a time rail, and shipping it half-done is worse than shipping it later.
- ICU message format; no string concatenation; pluralization and gender handled by ICU rather than by `if` statements.
- **Locale-correct units** (metric/imperial, 12/24-hour, week start, decimal and thousands separators), currency display with the user's display currency and the transaction's original currency both available.
- **Time zones done properly:** IANA zones, DST-safe window arithmetic, correct handling of travel (a board viewed in a new zone shows local time with a home-zone chip). Getting this wrong silently corrupts baselines, which makes it a correctness issue, not a polish issue.
- Pseudo-localization in CI to catch truncation and concatenation; a 35% string-expansion allowance in every layout.
- **Translator context:** every string ships with a description and a screenshot reference. Untranslatable or ambiguous strings are a defect class.

---

## 20. The AI layer

Per §7.1, AI **narrates and proposes; it never arranges and never gates.** If the AI service is down, the product is fully functional. This is an architectural boundary, and it is the reason the AI layer can be shipped confidently.

### 20.1 Capabilities

| Capability | What it does | Tier |
|---|---|---|
| **The Brief** | 3–5 sentences at a user-chosen anchor time, assembled from the top-salience widgets, open anomalies, and the horizon | Free: 1/day. Plus: unlimited + evening + custom anchors |
| **Anomaly explanation** | "Why is this unusual?" in one paragraph, grounded in the actual decomposition and the contributing signals | Plus |
| **NL widget authoring** | A sentence becomes a validated manifest with a rendered preview (§10.4) | Free: 5/month. Plus: unlimited |
| **NL board commands** | "Show me money, last 30 days, compared to last year" → lens + scrub + board | Plus |
| **Weekly recap** | Six numbers and a short retrospective; the week's largest deviations | Plus |
| **Ask your board** | A grounded question-answering surface over the user's own metrics — no retrieval beyond the local store | Plus |
| **Voice** | §9.8 | Plus (cloud); local subset free |

### 20.2 The Brief — specification

- **Inputs:** the top 8 widgets by salience, all active T0–T2 alerts, horizon items inside 24 h, and the overnight diff. Values are passed as **pre-computed, rounded, unit-labeled facts with their comparators** — never as raw signal rows.
- **Output contract:** a strict JSON schema — `headline` (≤ 60 chars), `sentences` (3–5, each ≤ 140 chars, each citing a widget id), `needsYou` (0–3 action references), `tone` ('plain'). Schema-invalid output is rejected and retried once, then the Brief is omitted.
- **Every sentence cites a widget.** A sentence that cannot be traced to a widget and a number is dropped before display. This is the grounding mechanism and it is enforced in code.
- **No new numbers.** The model may only restate values present in its input. A post-generation validator extracts every numeral from the output and asserts membership in the input fact set; a mismatch fails the Brief. **This check is what makes the Brief trustworthy, and it is non-negotiable.**
- **No causal claims, no predictions, no advice.** "You have 6 hours of meetings, 2 more than your usual Tuesday" is in scope. "You'll be tired" is not.
- Generated on a schedule, cached, and delivered without a notification unless the user opted into a Brief notification.

### 20.3 Model strategy & cost

- **Default:** a small, fast hosted model for the Brief and anomaly copy (the task is constrained summarization over pre-computed facts, which does not need frontier capability); a larger model for NL authoring and board commands, where intent parsing and schema generation are genuinely harder.
- **Prompt caching** on the stable system prompt and the user's widget catalog; only the fact block varies per call.
- **Local option:** a self-hoster or privacy-maximizing user can point the AI service at Ollama. Quality is lower and we say so rather than pretending parity.
- **Cost envelope:** target **< $0.09 per Plus user per month** for narration at one Brief/day plus incidental calls. Monitored as a unit-economics guardrail with an automatic degradation path (Brief frequency reduction) if a model price or usage pattern breaks the envelope.
- **Zero-retention** contractual terms with the provider; no training on user data; no persistence of prompts or completions beyond the request.

### 20.4 Transparency

- Every AI-generated surface carries a persistent, non-dismissible **"AI-written"** marker.
- "Show the facts" expands any Brief into the exact fact list the model received — the user can always see the input, which makes the output auditable.
- 👍👎 on every Brief, feeding quality tracking.
- A documented, plain-language statement of which model, what it receives, what it cannot do, and where the data goes — in the app, not only in a policy.
- AI can be **turned off completely** in settings, with no loss of core function and no nagging to re-enable.

### 20.5 Prompt-injection defense

Signal content is **untrusted input**: an email subject, a calendar title, or an RSS headline is attacker-controllable text that flows toward the model. Mitigations:

1. **The model has no tools, no network, and no write access.** It emits text against a schema. There is no action for an injection to trigger — this is the primary defense, and it is structural.
2. **Content is delimited and labeled as untrusted data** in the prompt, never interpolated into instruction position.
3. **Content fields are truncated and stripped** of control characters, markdown directives, and URL-like strings before inclusion.
4. **Output validation** (§20.2) rejects anything off-schema, anything containing a numeral not in the fact set, and anything containing a link.
5. **No user-content-driven tool selection.** Widget creation from natural language is driven by the *user's* utterance only, and still terminates in a schema-validated manifest reviewed by the user in a preview.
6. Red-team suite in CI with a corpus of injection attempts embedded in realistic calendar titles and email subjects; a regression there blocks release.
---

## 21. Engagement, retention & ethical stickiness

The brief asked for a product that is *user-sticky*. Stickiness here is earned by being correct and beautiful, never by being compulsive. This section specifies both halves — what we build, and what we refuse to build — because the refusals are what make the rest credible.

### 21.1 The retention thesis

Retention comes from four compounding properties, in priority order:

1. **Accuracy compounding.** The longer a user stays, the better their baselines, the better the salience, the more often the hero widget is right. This is the only moat that strengthens with time, and it is why §7.7's feedback loop ships in M1 rather than M4.
2. **Configuration investment.** Boards, pins, thresholds, and custom widgets accumulate into something the user does not want to rebuild. Note that this is *constructive* lock-in — the value is real and fully exportable, not hostage-taking.
3. **Ambient presence.** A product left open on a second monitor, in a tray, or on a home screen is a product that does not need to re-acquire attention. The ambient surface family (§9.5) is a retention mechanism disguised as a convenience.
4. **Ritual.** The Brief at an anchor time and the weekly recap create two scheduled reasons to return — both informational, neither manufactured.

### 21.2 The engagement surfaces we do build

| Surface | Cadence | Mechanism | Why it is honest |
|---|---|---|---|
| **The Brief** | Daily, user-chosen anchor | 3–5 grounded sentences | Pure information; it is not sent to re-engage, and it exists whether or not the user opens it |
| **Weekly recap** | Weekly, Sunday default | "Your week in six numbers" + the largest deviations | Retrospective, not prescriptive; no score, no grade, no comparison to other people |
| **Hero verdict** | ≤ 1/day | "Was this the right thing to show?" | Improves the product *and* makes the user feel heard; the single highest-value interaction in the app |
| **Board snapshots** | On demand | Rendered export (§9.9) | Organic sharing without any social surface |
| **Milestone acknowledgment** | On real events | A quiet note when a tracked goal is reached | Once, plainly, no confetti, no sound, no streak |
| **Seasonal review** | Quarterly | A longer retrospective with Chronoscope replay | The clearest demonstration of the product's unique capability |

### 21.3 Aesthetics as retention

This is not decoration; for the A4/Curator archetype it *is* the product, and Curators drive most organic acquisition.

- **Six first-party themes** at GA (three light, three dark), each a complete, validated system — not a hue swap.
- **Typography that holds up at a glance and at a distance**: one variable sans, a disciplined scale, tabular figures only where alignment demands them.
- **Motion that reads as mechanism**, not as flourish: the reflow cascade in salience order literally shows the user the ranking being applied.
- **The board as an object.** Widgets are plates on a surface, with one hairline ring and at most one soft shadow — a precision instrument, not a desk of floating cards.
- **Snapshot export is a first-class design target.** A board must look good as a PNG in a group chat, because that is the acquisition channel.

### 21.4 What we refuse to build (and why each refusal is load-bearing)

| Pattern | Why it is refused |
|---|---|
| **Streaks with loss framing** | Manufactures anxiety and punishes one missed day. We show completion *rate* over a rolling window instead. |
| **Variable-ratio rewards** | Slot-machine mechanics. Nothing in DayFlow is randomly rewarding. |
| **Re-engagement notifications** | A notification exists to inform, never to retrieve a user. "We miss you" is never sent. |
| **Badge inflation** | The app icon badge reflects T0/T1 count only — never unread, never "new". *(A2)* This includes messages. |
| **Infinite scroll** | A board is bounded by definition. The calm shelf is a collapsed list, not a feed. |
| **Social comparison / leaderboards** | Comparing a user's sleep to strangers' is both useless and harmful. Comparison is always to the user's own baseline. |
| **Follower / subscriber / like counts as a primary metric** *(A1)* | Social-validation counts are the only youth-media data the platforms' live APIs still expose — and they are precisely the numbers that manufacture status anxiety. Manifest review rejects them regardless of API feasibility; the chartered area is *consumption-awareness* (time, volume, pattern vs. your own baseline), not platform mirroring. |
| **Artificial urgency in pricing** | No countdown timers, no fake scarcity, no "price goes up tomorrow". |
| **Cancellation friction** | Cancelling is the same number of clicks as subscribing, in the same place, with no retention interstitial beyond a single optional feedback question. |
| **Time-in-app as a success metric** | It is a *guardrail with a ceiling* (§23.2). A rising session length triggers an investigation, not a celebration. |

### 21.5 Lifecycle communications

Transactional and educational only, all opt-out, maximum one per week:

| Trigger | Message | Purpose |
|---|---|---|
| Day 3 | "Here's what your board learned about you" — the first baselines | Makes the invisible mechanism visible |
| Day 7 | "Adjust what matters" — the L1 unlock | Converts passive users into tuned users |
| Day 14 | First full-model Brief, with an explanation of what changed | The payoff moment for the warm-up period |
| Day 30 | Monthly retrospective + the Plus value proposition, once | The single conversion ask |
| Connector failure > 72 h | "Your bank connection needs attention" | Prevents silent staleness (§6.4) |
| Before any price change | 60 days' notice, grandfathering where promised | Trust |

---

## 22. Quality, testing & documentation

### 22.1 Test strategy

| Layer | Approach | Gate |
|---|---|---|
| **`core` (engine)** | Pure-function unit tests + **property-based testing** (fast-check) + a **replay corpus** of consented, anonymized signal histories | ≥ 95% branch coverage on `salience`, `layout`, `baseline`, `rules` |
| **Determinism** | The same signal history + the same profile MUST produce a byte-identical layout on every platform | A cross-platform golden-layout test; any divergence is a Sev-2 |
| **Forms** | Visual regression on every form × 5 tiers × 2 themes × 3 CVD simulations × reduced-motion | Pixel diff threshold; a new form cannot merge without its full matrix |
| **Connectors** | Golden-payload fixtures; failure-mode matrix (401/403/429/5xx/malformed/empty/skew) | §15.4 checklist complete |
| **Store** | Migration round-trip, idempotent upsert, retention/GC, corruption recovery | — |
| **Sync** | Multi-device CRDT convergence, offline-then-merge, device revocation, key rotation | Convergence proven for 3 devices × 200 random operation orders |
| **Clients** | Component tests (Vitest + Testing Library); E2E (Playwright web/desktop, Maestro mobile) | Top 20 journeys green on every platform |
| **Accessibility** | axe-core in CI on every route and widget; manual AT audit per release | Zero serious/critical violations; manual sign-off |
| **Performance** | §16.5 instrumented CI on R1 + R4 | Hard budget ceilings fail the build |
| **Security** | `gitleaks`, SAST, dependency audit, SSRF suite, prompt-injection red team | Zero high/critical; annual pentest |
| **Localization** | Pseudo-locale truncation check; ICU validation; readability check | No clipped strings; reading level within target |

### 22.2 The replay corpus — the most important test asset

A curated corpus of **consented, anonymized, multi-month signal histories** across the five archetypes, with human-labeled "what should have been at the top" annotations per day. Every engine change replays against it and reports hero-precision, reflow churn, alert precision, and false-interrupt rate as a diff.

**This is the only way to change salience weights safely.** Without it, weight tuning is guesswork validated by vibes, and the engine will regress silently. Building the corpus is an M1 deliverable, not an M4 one — collecting consented histories takes months of calendar time and cannot be compressed later.

### 22.3 Definition of Done

A change is done when: tests pass at the required coverage; a11y checks pass; the performance budget holds; the palette validator passes if tokens changed; the replay corpus shows no hero-precision regression if the engine changed; strings are externalized and reviewed for reading level; `docs/` is updated in the same PR; the ADR is written if the decision is architectural; and a human has looked at the rendered result on at least two platforms.

### 22.4 Release process

Trunk-based with short-lived branches. Required checks: lint, typecheck (`tsc --noEmit` **and** a production bundle build, which is stricter), unit, integration, E2E, a11y, performance, palette, security. Release trains: **web weekly, desktop biweekly, mobile every 3 weeks** (store review latency). Feature flags for anything user-visible; staged rollout 5% → 25% → 100% with automatic rollback on crash-rate or error-rate regression. Every release publishes notes, updated `docs/PERFORMANCE.md` numbers, and signed artifacts.

### 22.5 Observability

Error tracking with PII scrubbing and **session replay disabled** (session replay on a board full of financial and health data is an unacceptable exposure, regardless of masking settings). Structured logs with no payloads. Client-side metrics are opt-in, aggregate, and privacy-preserving (§23.5). Synthetic monitoring of the relay, every connector's health, and the AI service. A public status page with per-connector status, because "my bank widget is stale" must be answerable without contacting support.

### 22.6 The documentation suite

Documentation is a shipped artifact, maintained in `docs/` and gated in the same PR as the code it describes.

| Document | Contents |
|---|---|
| **`README.md`** | What it is, the five signature interactions, screenshots, all four install paths, quick start per platform, the connector cost table, responsible-use summary, license |
| **`docs/ARCHITECTURE.md`** | §13 in implementation detail: package boundaries, runtime topology, data flow, the worker protocol |
| **`docs/ENGINE.md`** | §7 as a reference: the scoring model, every component's formula, the damping mechanisms, the solver's constraints, tuning governance |
| [DESIGN.md](../DESIGN.md) | Visual foundations, nine forms, mark specifications, type scale, motion, theming and agent guidance |
| **`docs/WIDGET_SDK.md`** | Authoring guide, manifest reference, the form API, the sandbox contract, the capability scopes, publishing |
| **`docs/DATA_SOURCES.md`** | **Every connector: provider, auth, cost tier (🟢🟡🔴), rate limits, licensing, attribution, retention class, what leaves the device** |
| **`docs/PERFORMANCE.md`** | Reference hardware, measured numbers per release, the methodology, known regressions |
| **`docs/SECURITY.md`** | Threat model (§17.1), the relay security model, hardening for self-hosted/shared instances, the disclosure policy and contact |
| **`docs/PRIVACY.md`** | Plain-language: what is collected, what leaves the device, what we cannot see, retention, subprocessors, export and deletion |
| **`docs/ACCESSIBILITY.md`** | Conformance statement, the VPAT/ACR, tested AT combinations, known gaps with target dates |
| **`docs/SELF_HOSTING.md`** | Docker Compose and Helm, reverse-proxy and TLS, backup and restore, upgrade path, the localhost-only credential-UI rule |
| **`docs/TESTING.md`** | How to run each suite, the replay corpus, how to add a connector fixture |
| **`docs/CONTRIBUTING.md`** | The non-mergeable list first (§18.1), then DCO, setup, conventions, review expectations |
| **`docs/SAFETY.md`** | For someone who finds DayFlow on their device and did not install it (§18.2) |
| **`docs/adr/`** | Decision records (§13.9) |
| **`docs/ROADMAP.md`** | Public roadmap, maintained |

---

## 23. Metrics & analytics

### 23.1 North Star

**Confident Glances per Week (CGW)** — the count of sessions that either (a) ended within 30 seconds with no further navigation and no search, or (b) resulted in an action taken on a surfaced item.

CGW is the only metric that rises when the product gets *better* and *shorter* at the same time. A session that ends in 11 seconds because the user got what they came for counts; a three-minute hunt does not. Target: **≥ 14 CGW per weekly-active user by M3 + 90 days.**

### 23.2 Metric tree

| Class | Metric | Target at GA + 90d |
|---|---|---|
| **North Star** | Confident Glances / WAU / week | ≥ 14 |
| **Activation** | Onboarding completion | ≥ 80% |
| | Time to first value (p50) | < 120 s |
| | ≥ 1 connector by day 1 | ≥ 65% |
| | ≥ 3 life areas populated by day 7 | ≥ 55% |
| **Engagement** | DAU/MAU | ≥ 0.42 |
| | Days with ≥ 1 glance (of 7) | ≥ 4.5 |
| | Ambient surface usage (desktop) | ≥ 35% of desktop DAU |
| | OS widget installed (mobile) | ≥ 55% of mobile MAU |
| **Quality (the ones that matter)** | **Hero precision** (👍 / total verdicts) | **≥ 0.70** |
| | **Alert precision** (worth-it 👍 / delivered) | **≥ 0.80** |
| | **False-interrupt rate** (T0+T1 marked 👎) | **< 1.0 / user / week** |
| | Reflow churn (moves / board / day) | 2–6 (a band — zero is as bad as twelve) |
| | Stale-value exposure (widget-hours shown stale without an age chip) | **0** |
| **Retention** | D1 / D7 / D30 | ≥ 62% / ≥ 42% / ≥ 32% |
| | M6 retention | ≥ 22% |
| | Connector survival at 90 days | ≥ 80% |
| **Monetization** | Free → Plus conversion | ≥ 5.5% of MAU |
| | Plus monthly churn | ≤ 3.5% |
| | ARPU (blended) | ≥ $0.42/mo |
| | Gross margin | ≥ 72% |
| **Ecosystem** | Published widgets | ≥ 120 by M4 + 180d |
| | Widgets with > 1k retained installs | ≥ 25 |
| | Self-hosted relays | ≥ 500 |
| **Guardrails (ceilings)** | Median session length | **≤ 45 s** — investigate above |
| | Notifications / user / day | ≤ 1.6 |
| | Mute rate (widgets muted / installed) | ≤ 12% |
| | Crash-free sessions | ≥ 99.7% |
| | Churn citing privacy | ≤ 2% |

### 23.3 The two metrics that decide the product

**Hero precision** and **alert precision** are the product. Everything else is downstream. Both are release-blocking: a release candidate that regresses hero precision by > 3 points against the replay corpus (§22.2), or drops alert precision below 0.80 in production, does not ship. These two numbers appear at the top of every weekly product review.

### 23.4 HEART framing

| | Happiness | Engagement | Adoption | Retention | Task success |
|---|---|---|---|---|---|
| **Signal** | NPS, hero 👍 rate, store rating | CGW, days-with-glance | Onboarding completion, connectors/user | D30, M6, connector survival | Time-to-orient, action completion |
| **Target** | NPS ≥ 40 | ≥ 14 CGW | ≥ 65% / ≥ 2.4 | ≥ 32% / ≥ 22% | p50 < 12 s / ≥ 60% |

### 23.5 Telemetry design

**Opt-in, off by default, and the product is complete without it.** No feature, tier, or quality improvement is withheld from users who decline.

- **No raw values ever leave the device.** Not step counts, not balances, not event titles. Telemetry carries interaction *shapes*: "a hero verdict was 👍 on a widget of type X at tier Y."
- **Local differential privacy** with per-metric randomized response for the sensitive subset; a **k ≥ 50 anonymity floor** before any cohort is reported.
- **Aggregated client-side** into daily rollups before transmission; no event stream, no per-event timestamps finer than the hour.
- **Inspectable:** a settings screen shows exactly what the last transmission contained, in full, as the literal payload. The strongest possible consent mechanism is letting someone read the packet.
- The **replay corpus** (§22.2) is separately and explicitly consented, compensated, and revocable, with a distinct flow — it is not covered by the telemetry toggle.

### 23.6 Research & validation plan

| Study | When | n | Question |
|---|---|---|---|
| **E1 — Diary study** | Pre-M1 | 24 | How often are users missed-important / falsely-interrupted today? (§2.4) |
| **E2 — Time-to-orient benchmark** | M1 → M2 | 40 | Does DayFlow reduce orientation time vs. the user's current tools by ≥ 40%? |
| **E3 — Salience precision longitudinal** | M2 → M3 | 150 | Does hero precision reach ≥ 0.70 by week 8? **(Kill criterion at < 0.55.)** |
| **E4 — Comprehension test** | M1, M3 | 30 | Can a first-time user, with no technical background, correctly state what each default widget means? Target ≥ 85% per widget. |
| **E5 — Reflow tolerance** | M2 | 30 | At what move rate does the board start to feel unstable? Calibrates §7.4's move budget. |
| **E6 — Accessibility audit** | M2, GA | 8 AT users | Can screen-reader and switch users complete the top 20 journeys unaided? |
| **E7 — Alert tiering validation** | M3 | 100 | Does the T0 set match what users consider emergency-worthy? |
| **E8 — Pricing / willingness to pay** | M3 | 400 | Van Westendorp + conjoint on the tier boundaries |

---

## 24. Business model & pricing

### 24.1 Open-core structure

| Component | License | Rationale |
|---|---|---|
| `core`, `forms`, `tokens`, `store`, `sync`, `connectors`, `sdk` | **Apache 2.0** | The engine and the grammar are the community's; an SDK nobody can read is an SDK nobody builds for |
| Web, desktop, mobile clients | **Apache 2.0** | Self-hosters get the real app, not a demo |
| Relay service | **Apache 2.0** | §13.5 — self-host parity is a stated commitment |
| Hosted sync, hosted relay, hosted AI | Proprietary | What we actually sell: operation |
| Premium themes, premium first-party widgets | Proprietary | Design work funded by the people who value design work |

**The bargain, stated plainly:** everything needed to run DayFlow yourself is open and complete. We sell not having to.

### 24.2 Tiers

| | **Free** | **Plus** — $6.99/mo or $59/yr | **Family** — $11.99/mo or $99/yr | **Self-host** — free |
|---|---|---|---|---|
| Boards | 3 | Unlimited | Unlimited × 5 members | Unlimited |
| Widgets per board | 12 | Unlimited | Unlimited | Unlimited |
| Connectors | 5 (no 🔴 metered) | All | All | All (BYO keys) |
| Device sync | — | E2EE, unlimited devices | Unlimited | Self-run |
| History / Chronoscope | 30 days | 400 days | 400 days | Your disk |
| The Brief | 1/day | Unlimited + custom anchors | Unlimited | BYO model |
| NL widget authoring | 5/month | Unlimited | Unlimited | BYO model |
| Voice control | Local subset | Full | Full | BYO model |
| Alerts | T0–T1 | All tiers, full rules engine | All | All |
| Themes | 2 | All 6 + marketplace | All | All |
| Marketplace widgets | Free widgets | Free + paid | Free + paid | All |
| Snapshots | PNG, watermarked | PNG/SVG/PDF, no watermark | Same | Same |
| Support | Community | Email, 48 h | Email, 24 h | Community |

**Pricing rationale.** $6.99 sits below the reflexive-cancel threshold for a daily-use utility and above the price at which Plaid's per-item cost plus narration plus sync (≈ $1.90–2.40 COGS for a typical Plus user) leaves a sustainable margin. Annual at $59 is a 30% discount, which is the conventional and sufficient incentive. **No free trial of Plus; instead the Free tier is genuinely useful forever** — a time-limited trial on a product whose value compounds over weeks is actively counterproductive, because the product is at its *worst* during the 14-day window a trial would cover.

### 24.3 Unit economics

| Line | Per Plus user / month |
|---|---|
| Plaid (when finance connected; ~45% of Plus) | $0.30–1.80 → **$0.52 blended** |
| Gmail CASA assessment, amortized | $0.04 |
| AI narration (§20.3 envelope) | $0.09 |
| Sync + relay compute, storage, egress | $0.21 |
| Push, email, error tracking | $0.05 |
| Payment processing (~3.2%) | $0.22 |
| **Total COGS** | **≈ $1.13** |
| **Gross margin at $6.99** | **≈ 84%** |
| **Blended margin incl. Free-tier cost** | **≈ 72%** |

Free-tier users are not free: keyless connectors cost nothing, but one Brief/day, push, and relay-brokered OAuth cost roughly **$0.06–0.11/month**. At a 5.5% conversion rate this is comfortably funded. **The two cost risks to monitor are Plaid (a dominant, usage-coupled line) and the Gmail restricted-scope assessment (a fixed annual cost that is painful at low scale).** Both are the reason finance and mail are Plus features rather than Free ones.

### 24.4 Alternative and future revenue

- **Marketplace take** — 15% on paid widgets and themes, 0% for registered nonprofits. Immaterial before M4; strategically important after, because it funds the supply side.
- **Teams tier (v2)** — shared boards, SSO, admin, audit. This is the credible B2B wedge (an ops team, a clinic's front desk, a small business owner) and plausibly carries higher ARPU than the entire consumer line. It is deliberately not v1 (§4.3).
- **Sponsored connectors — explicitly rejected.** A provider paying for placement in the connector catalog compromises the catalog's neutrality, which is one of the few things a user has to trust.

---

## 25. Go-to-market

### 25.1 Positioning

> **For anyone drowning in app notifications, DayFlow is a dashboard that organizes itself** — it watches what you care about across your calendar, money, health, work, and home, and shows you only what changed, what's coming, and what needs you. Unlike widget stacks and manual dashboards, it learns your normal and reorganizes itself around what's unusual.

One-liner: **"Your life, at a glance. It arranges itself."**

### 25.2 Launch sequence

| Phase | Audience | Channel | Goal |
|---|---|---|---|
| **Private alpha** (M1) | 150 hand-picked across all five archetypes | Direct invite | E2/E3 data; the replay corpus seed |
| **Open beta — desktop & web** (M2) | Self-hosters, homelab, quantified-self, r/dataisbeautiful | GitHub, Hacker News, Lobsters | The open-source credibility beachhead; the SDK's first contributors |
| **Public launch** (M3) | General | Product Hunt, HN, app stores, YouTube/short-form demos | Awareness; mobile install base |
| **Ecosystem** (M4) | Developers | SDK launch, widget jam with prizes, docs site | Supply side (BG-3) |

**The open-source beachhead is the right first audience**, not because it is large but because it is the audience that will self-host, write connectors, file good bugs, and provide the first 60 marketplace widgets — and because the credibility it confers is what makes the privacy claims believable to everyone else later.

### 25.3 Organic acquisition mechanics

Acquisition is designed into the product rather than bolted on:

1. **Board snapshots** (§9.9) are intrinsically shareable — a beautiful, redactable image of a real person's real state. This is the primary loop.
2. **Chronoscope replay** is the demo. A 20-second clip of a board reorganizing itself across a day communicates the entire product with no narration.
3. **State links** (§9.9) share a *view*, not data — a power user can publish "my money board layout" and anyone can adopt it against their own data. **Board templates become a content category**, and they cost us nothing.
4. **The SDK and the open repo** generate developer-channel presence continuously.
5. **The refusals are marketing.** "No ads, no streaks, no engagement notifications, and we cannot read your boards" is a differentiated, true, checkable claim in a category where it is rare.

### 25.4 Channels

| Channel | Role |
|---|---|
| GitHub / HN / Lobsters | Credibility, developer supply, self-host base |
| YouTube + short-form | Chronoscope replay demos; the product is unusually video-legible |
| App Store / Play featuring | Pursue a widget-focused feature slot — WidgetKit depth is exactly what Apple editorial rewards |
| Communities (quantified self, personal finance, homelab, ADHD/productivity) | Archetype-targeted, non-promotional participation |
| Content: `docs/ENGINE.md` as a public artifact | Publishing the salience model openly is a strong trust and recruiting signal |
| Accessibility advocacy | A genuinely WCAG-AA-conformant consumer dashboard with a published VPAT is rare enough to be newsworthy |

### 25.5 Support

Self-service first: in-app help, a searchable docs site, a per-connector status page. Community forum (GitHub Discussions) for Free and self-host. Email for Plus (48 h) and Family (24 h). **Published troubleshooting for the top five predicted issues:** connector reauthentication, missing OS widget data, sync device enrollment, "why did my board change," and "why am I not getting alerts."
---

## 26. Roadmap & release plan

### 26.1 Milestones

**M0 — Foundations** · Jan–Feb 2027 (8 weeks)
Monorepo, CI, tokens + palette validator, the Signal envelope, the SQLite store and migrations, the nine forms with their full visual-regression matrix, three keyless connectors (Open-Meteo, ICS, RSS), and a static board that renders real data.
*Exit:* a board renders nine forms from three live keyless connectors on web, with the palette validator and the performance harness green in CI.

**M1 — Web Alpha** · Mar–May 2027 (12 weeks)
The salience engine (scoring, damping, solver), the Why overlay, pin/mute/snooze/undo, onboarding, the alert pipeline with tiers and budgets, device-direct connectors, the first 20 widgets, the hero-verdict feedback loop, **and the replay-corpus collection program.**
*Exit:* 150 alpha users; E2 benchmark running; hero precision instrumented and reporting; onboarding completion ≥ 70%.

**M2 — Desktop Beta** · Jun–Aug 2027 (12 weeks)
Tauri shell, tray Glance, global hotkey, mini-board, Ambient fullscreen, the relay with OAuth custody and the full SSRF/rate-limit suite, E2EE sync, Chronoscope, Lens, Docker Compose self-host, and the first public open-source release.
*Exit:* public beta; hero precision ≥ 0.62; E3 interim read; third-party pentest complete; `docs/` suite published.

**M3 — Mobile & Public Launch (v1.0 GA)** · Sep–Dec 2027 (16 weeks)
React Native app, WidgetKit and Glance extensions, push delivery per tier, Plaid and Google connectors, the AI layer (Brief, anomaly copy, NL authoring), the Plus tier and billing, all 48 launch widgets, seven locales, the VPAT, and the store launch.
*Exit:* **v1.0 GA.** Hero precision ≥ 0.70; alert precision ≥ 0.80; WCAG 2.2 AA audited; all performance budgets met on R1–R4.

**M4 — Ecosystem** · Jan–Mar 2028 (12 weeks)
Widget SDK v1 public, the sandbox, the marketplace with review and signing, revenue share, RTL locales, Tier-B connectors, a widget jam.
*Exit:* ≥ 120 published widgets; ≥ 25 with > 1k retained installs.

**M5 — Deepening** · Q2 2028
Per-user adaptive salience weights (bounded, §7.2), composite widgets at depth, the seasonal review, watch and e-ink surfaces, and the Teams-tier discovery work.

**MX — Messenger** *(A2)* · parallel track, after counsel and network prerequisites clear
Private messaging, files, calls, conferences and guest links (§15.5), built as its own GSD workstream so that it cannot delay M1's test of the salience thesis. It stays behind a flag until every DF-150-series gate passes.
*Exit:* staged release to invited alpha users with zero open severity-1 safety or security findings, and no fall in hero precision or rise in session length beyond the §23.2 guardrail.

### 26.2 Scope ladder per milestone

| Capability | M0 | M1 | M2 | M3 | M4 |
|---|:-:|:-:|:-:|:-:|:-:|
| Nine forms + grammar | ● | ● | ● | ● | ● |
| Salience engine + damping | ○ | ● | ● | ● | ● |
| Why overlay | — | ● | ● | ● | ● |
| Alerts T0–T3 + budgets | — | ● | ● | ● | ● |
| Chronoscope / Lens | — | — | ● | ● | ● |
| Relay + OAuth connectors | — | — | ● | ● | ● |
| E2EE sync | — | — | ● | ● | ● |
| Desktop ambient surfaces | — | — | ● | ● | ● |
| Mobile + OS widgets | — | — | — | ● | ● |
| AI layer | — | — | ○ | ● | ● |
| Marketplace + SDK | — | — | — | ○ | ● |

*(A2)* The messenger follows track MX, not this ladder.

● shipped · ○ behind a flag · — not present

### 26.3 Team

| Role | M0–M1 | M2–M3 | M4+ |
|---|:-:|:-:|:-:|
| Product / design lead | 1 | 1 | 1 |
| Core / engine engineer | 1 | 2 | 2 |
| Frontend (web + desktop) | 1 | 2 | 2 |
| Mobile (RN + native widget ext.) | — | 2 | 2 |
| Backend (relay, sync) | 1 | 1 | 2 |
| Data / connectors | — | 1 | 2 |
| Design (visual + motion) | 1 | 1 | 2 |
| QA / a11y | — | 1 | 1 |
| Developer relations | — | — | 1 |
| **Total** | **5** | **11** | **15** |

**Critical hire: the core/engine engineer in M0.** The engine's quality determines the product's, and the replay-corpus discipline (§22.2) has to be established at the start or it never is.

### 26.4 Critical path & long-lead items

These gate GA and have calendar-time, not engineering-time, costs. Each is started in M1 regardless of when it is needed:

1. **Gmail restricted-scope CASA assessment** — weeks to months, annual, and a hard gate on mail widgets. Start in M1.
2. **Apple Critical Alerts entitlement** — may be refused; design T0 to work without it (§11.4).
3. **Plaid production approval** — compliance review and a signed agreement.
4. **Strava brand/API approval** — per-app rate ceilings make scheduling design-relevant.
5. **App Store / Play review for a widget-heavy app** — budget two rejection cycles.
6. **Replay corpus consent collection** — months of real usage; cannot be compressed.
7. **Accessibility audit + VPAT** — schedule the external audit in M2, not M3.

---

## 27. Risks

| # | Risk | L | I | Mitigation | Owner |
|---|---|:-:|:-:|---|---|
| R-1 | **Salience isn't good enough; the top of the board is wrong too often** | M | **Critical** | Replay corpus from M1; explicit E3 kill criterion at < 0.55; Why overlay makes errors legible and correctable; pins always win | Engine |
| R-2 | **Reflow feels unstable; users distrust the board** | M | High | Five damping mechanisms (§7.4); E5 calibration; "Keep my layout still"; move trails; the first reflow is narrated | Design |
| R-3 | **Platform API policy change kills a major connector** | **H** | High | 11 of 18 Tier-A connectors are keyless; graceful per-connector degradation; no single connector is load-bearing for onboarding; publish a connector-status page | Data |
| R-4 | **Apple/Google ship cross-app widget intelligence** | M | High | Cross-ecosystem reach they won't pursue; an open SDK they can't match structurally; a baseline model with a feedback-loop head start; desktop+web presence they don't contest | Product |
| R-5 | **Plaid COGS outruns pricing** | M | High | Finance is Plus-only; per-user item caps; blended-margin monitoring with an automatic alert; evaluate regional alternatives (GoCardless, TrueLayer) by M4 | Finance |
| R-6 | **A malicious marketplace widget** | L | **Critical** | No network in the sandbox (§10.6); signing; human review for sensitive scopes; revocation list; reproducible builds | Security |
| R-7 | **Mobile OS widget refresh budget makes widgets feel dead** | **H** | Medium | Predicted timeline entries; budget spent on state changes only; mandatory as-of stamps; push for T0/T1 (§13.4) | Mobile |
| R-8 | **Complexity defeats non-technical users** | M | High | L0 Simple default; 120-second onboarding; E4 comprehension testing at ≥ 85% per widget; NL authoring as the primary creation path | Design |
| R-9 | **Alert tier inflation over time** | **H** | High | Token-bucket enforcement in code; a frozen T0 list requiring a named decision to extend; alert precision as a release-blocking metric | Product |
| R-10 | **Local-first sync edge cases corrupt layout** | M | Medium | CRDT convergence property tests; layout history with undo; derived data fully rebuildable from signals | Backend |
| R-11 | **AI narration hallucinates a number** | M | High | No-new-numbers validator (§20.2) — structural, not probabilistic; every sentence cites a widget; AI fully disableable | AI |
| R-12 | **Prompt injection via signal content** | M | Medium | No tools, no network, no write access for the model; untrusted-data delimiting; output validation; CI red-team corpus (§20.5) | Security |
| R-13 | **Three platforms outrun a small team** | **H** | High | Shared core; declarative renderer; staggered release trains; mobile deliberately last | Eng lead |
| R-14 | **Dashboard fatigue — users set it up and abandon it** | M | High | This is the core thesis: self-organization *is* the anti-fatigue mechanism. Watch D30 and connector survival as the early signal. | Product |
| R-15 | **Open-core cannibalizes the paid tier** | L | Medium | We sell operation, not capability (§13.5). Self-hosters were never the paying cohort, and they are the supply side. | Business |
| R-16 | **Privacy incident** | L | **Critical** | E2EE, tokens unusable from a DB breach alone, seven subprocessors, pentests, bounty, published disclosure policy | Security |
| R-17 | **Health copy drifts into interpretation** | M | High | §18.4 as a release gate; copy review for every health widget; no condition-specific first-party logic | Product |
| R-18 | **Accessibility regresses as velocity rises** | M | Medium | axe in CI, manual AT audit per release, a11y fields as required manifest keys, QA/a11y hire at M2 | QA |
| R-19 *(A2)* | **The messenger becomes the product and the board becomes its lobby** | M | **Critical** | Separate workstream; messages enter the board only as state; session length is a ceiling; stop the rollout if hero precision falls | Product |
| R-20 *(A2)* | **Abuse on a service we cannot read** | M | **Critical** | Consent before contact, server-side blocks, reporter-controlled disclosure, age-aware defaults, staffed queue (§18.6) | Safety |
| R-21 *(A2)* | **Running chat and media servers outgrows a small team** | **H** | High | Optional component, one pinned version set, restore drills, load ceilings, one kill switch | Backend |
| R-22 *(A2)* | **AGPL components meet an Apache 2.0 codebase** | M | High | Separate unmodified services with published source links; the policy module is AGPL in its own directory; no AGPL code in the web bundle, enforced in CI; counsel review | Business |

---

## 28. Open questions & decisions needed

| # | Question | Needed by | Recommendation |
|---|---|---|---|
| Q-1 | Does Free include any 🔴 metered connector? | M3 | **No.** Metered connectors are the clearest value line, and giving one away makes the Plus pitch muddy. |
| Q-2 | Hosted-relay region strategy — single region or EU + US? | M2 | **EU + US from launch.** Retrofitting data residency after EU users arrive is materially harder than building it in. |
| Q-3 | Is there a lifetime license? | M3 | **No.** Ongoing COGS (Plaid, AI, sync) makes a lifetime price structurally unsound; a 3-year prepay at 40% off achieves the same goodwill honestly. |
| Q-4 | Do we pursue a native iOS client eventually? | M5 | **Re-evaluate at M5 with data.** If the RN app's p95 cold start or widget fidelity misses target on R4, the mobile client is the one place a native rewrite is justified. |
| Q-5 | Should the salience weights be user-visible at L2? | M2 | **Yes, read-only at L2, editable at L3.** Seeing the weights builds trust; editing them without the replay corpus produces bad boards. |
| Q-6 | How long until shared/Family boards? | v2 | After GA + 2 quarters. §18.2's coercion constraints must be designed *first*, not retrofitted. |
| Q-7 | Do we accept community *connectors* into the first-party catalog? | M4 | **Yes, with certification (§15.4) and a named maintainer per connector.** Connectors are the long tail and we cannot write them all. |
| Q-8 | Watch and e-ink surfaces — M5 or post-v1.0? | M5 | Watch at M5 (it is a natural extension of the OS-widget renderer); e-ink later. |
| Q-9 | Clinical/FHIR adjacency — separate product or a DayFlow module? | Post-GA | **Separate product, separate PRD, separate regulatory program** (§18.4). The consumer product must not inherit MDR/SaMD obligations. |
| Q-10 | Is the Brief's anchor time a notification by default? | M3 | **No.** Opt-in. A daily notification by default is exactly the pattern §21.4 refuses. |
| Q-11 *(A2)* | Does the messenger federate with other Matrix servers? | After MX | **Not at launch.** Federation would let unknown servers reach our users and copy their metadata. Revisit with an allowlist. |
| Q-12 *(A2)* | How long does the server keep encrypted messages and files? | MX phase 8 | **365 and 90 days.** Long enough to be useful on a new device, and it bounds what a breach exposes. |
| Q-13 *(A2)* | Free or Plus? | MX exit | **Chat and one-to-one calls free; larger conferences Plus**, once media cost is measured. Self-host has everything (ADR-0010). |
| Q-14 *(A2)* | Apply to Meta's EU interoperability program? | After MX | **Defer.** It covers WhatsApp users in Europe who opt in, under a separate agreement and NDA, and Meta's announcements list no calls. |
| Q-15 *(A2)* | Who owns the abuse-report queue, and what is the response target? | MX phase 8 | **Named owner, one business day; immediate for child-safety or threat-to-life reports.** |

---

## Appendix A — Requirements register

MoSCoW: **M**ust · **S**hould · **C**ould · **W**on't (v1). "Gate" marks a release-blocking requirement.

### A.1 Core engine

| ID | Requirement | Pri | Acceptance criteria |
|---|---|:-:|---|
| DF-001 | Signals are append-only, immutable, and the sole source of truth | M | All derived tables rebuildable from `signal`; a rebuild test proves byte-identical output |
| DF-002 | Salience scored from the seven components in §7.2 | M | Unit tests per component; decomposition sums to the score within 1e-9 |
| DF-003 | Analytics use `observedAt`; "new since" uses `ingestedAt` | M **Gate** | Late-arrival test: a 48 h-late transaction lands on its true date and does not appear as a new anomaly |
| DF-004 | Focus lock prevents reflow during attention | M **Gate** | No committed reflow with pointer inside, focus within, scroll < 400 ms, or < 1.5 s since foreground |
| DF-005 | Hysteresis band δ = 0.06 and a 2-tick dwell on tier change | M | A widget oscillating ±0.05 around a threshold never changes tier |
| DF-006 | Move budget ≤ 3/board/hour, ≤ 1 hero change/15 min | M | Enforced; T0 exempt and not charged |
| DF-007 | Exactly one Hero per board, always | M | A board with max S = 0.4 still renders a Hero |
| DF-008 | DOM and a11y order equal salience order | M **Gate** | Automated check per layout; screen-reader traversal matches visual ranking |
| DF-009 | Score decomposition renderable on demand for every widget | M **Gate** | "Why?" panel present on 100% of widgets; content sourced from the engine, not the LLM |
| DF-010 | Warming state with reduced model and provisional labeling | M | Days 0–13 behavior per §7.6 verified in a time-travel test |
| DF-011 | No alert above T2 from a provisional baseline or confidence < 0.8 | M **Gate** | Rule engine rejects; unit-tested |
| DF-012 | Affinity cannot suppress an anomaly > 2.5σ or a T1+ alert | M **Gate** | Anti-filter-bubble test in the replay suite |
| DF-013 | Engine is pure: no DOM, no network, no I/O | M | `dependency-cruiser` gate; `core` has zero runtime deps |
| DF-014 | Identical layout across platforms for identical input | M **Gate** | Cross-platform golden-layout test |
| DF-015 | Pins, mutes, and snoozes always override the engine | M | Property test over random score sequences |
| DF-016 | Per-user weight adaptation bounded to ±0.08 of global | S | Clamp unit-tested |

### A.2 Visual grammar & design system

| ID | Requirement | Pri | Acceptance criteria |
|---|---|:-:|---|
| DF-020 | Nine forms only; no widget emits arbitrary markup | M **Gate** | SDK type system prevents it; linter rejects |
| DF-021 | Every quantitative widget declares a comparator | M **Gate** | Manifest schema requires it; linter and review reject omissions |
| DF-022 | No pie, donut, or dual-axis chart exists anywhere | M **Gate** | Not implementable — absent from the form union (ADR-0009) |
| DF-023 | Every categorical palette passes the automated validator | M **Gate** | CI runs the validator on all themes; a failure fails the build |
| DF-024 | Dark mode is independently selected, not inverted | M | Both modes validated against their own surfaces |
| DF-025 | No meaning encoded by color alone | M **Gate** | Status = icon + label; series = legend + direct labels; spine = glyph + hue |
| DF-026 | Mark specs fixed per §8.5 | M | Visual regression matrix |
| DF-027 | Degradation ladder implemented for every form | M | Each form renders legibly at min size or steps down; no illegible render in the matrix |
| DF-028 | Stale data never rendered as current | M **Gate** | Age chip + opacity when older than 2× cadence; zero stale-widget-hours in telemetry |
| DF-029 | Confidence < 1 is visually distinct from measurement | M | Forecast treatment per §8.7 |
| DF-030 | Every form has a table-view twin | M **Gate** | Present for 100% of forms; keyboard reachable |
| DF-031 | No looping motion on any surface | M | Code review + a11y audit |
| DF-032 | Six first-party themes, all validated | S | Palette validator green on all six, both modes |

### A.3 Interaction

| ID | Requirement | Pri | Acceptance criteria |
|---|---|:-:|---|
| DF-040 | Chronoscope scrub −90 d to +14 d with no network calls | M | Scrub trace shows zero requests; frame budget met (§16.1) |
| DF-041 | Chronoscope never interpolates across a gap or extrapolates without a provider forecast | M **Gate** | Ghost-state test on gapped and un-forecast series |
| DF-042 | Why overlay on hold `?`, latch `W`, with full keyboard and AT support | M | E2E + AT audit |
| DF-043 | Lens participation is data-driven and inspectable | M | A widget joins a lens only via a matching dimension or declared derivation |
| DF-044 | Cross-domain juxtaposition carries a correlational disclaimer | M **Gate** | Copy review; narration forbidden from causal phrasing |
| DF-045 | Glance summons in < 180 ms on R1 | M | Performance CI |
| DF-046 | Every action is reachable from the command palette | M **Gate** | CI check: action registry vs. palette registry, zero orphans |
| DF-047 | Undo for layout, pin, mute, snooze, shelve, dismiss | M | 30 s toast + indefinite layout history |
| DF-048 | No drag-required interaction anywhere | M **Gate** | Keyboard equivalent for grid editing and scrubbing; a11y audit |
| DF-049 | State links serialize view, not data | M | A shared link resolves against the recipient's own data; contains no values |
| DF-050 | Snapshot export with per-widget redaction | S | PNG/SVG/PDF; shape-only mode verified |
| DF-051 | Voice off by default; no wake word; no passive listening | M **Gate** | No mic permission requested during onboarding; recording indicator always visible |
| DF-052 | Every voice intent has keyboard and pointer equivalents | M | Parity matrix |
| DF-053 | Five view modes render from one layout and one data path | S | No divergence in values between modes |

### A.4 Data, connectors, platform

| ID | Requirement | Pri | Acceptance criteria |
|---|---|:-:|---|
| DF-060 | Signal envelope is the sole connector contract | M | Every connector emits it; schema-validated at ingestion |
| DF-061 | Idempotent upsert on `upstream_id` or content hash | M | Re-fetching a window creates no duplicates |
| DF-062 | Connectors are pure normalizers with no transport code | M | Boundary gate; the same connector runs device-side and relay-side unchanged |
| DF-063 | Full SSRF defense on user-supplied URLs | M **Gate** | Test suite: private ranges, redirect chains, scheme changes, DNS rebinding |
| DF-064 | Response cap 2 MB, timeout 15 s, decompression-ratio limit | M | Suite |
| DF-065 | Webhook signature verification with replay protection | M **Gate** | Constant-time comparison; nonce; 5-min window |
| DF-066 | Relay signal buffer hard-expires at 72 h | M **Gate** | GC test; no feature depends on longer persistence (ADR-0008) |
| DF-067 | No request or response bodies in any log | M **Gate** | Canary-secret test across all sinks |
| DF-068 | Credential-entry UI disabled on a non-localhost bind | M **Gate** | Integration test on a 0.0.0.0 bind |
| DF-069 | Apple Health / Health Connect data never transmitted to the relay | M **Gate** | Architectural; egress test asserts it |
| DF-070 | Full offline operation from the local store | M | Airplane-mode E2E: board, scrub, lens, Why all functional |
| DF-071 | Clock-skew detection > 5 min with a user warning | S | Unit + E2E |
| DF-072 | Forward-only migrations with pre-migration backup and rollback | M | Failure-injection test restores cleanly |
| DF-073 | Retention and GC per §13.8, user-configurable where stated | M | GC test per class; text class defaults to 7 days |
| DF-074 | OS widgets show an as-of time when outside refresh budget | M **Gate** | Device test on R3/R4 |
| DF-075 | Self-host build is functionally complete | M | Parity test: every connector and sync feature works against the OSS relay |

### A.5 Widgets, SDK, marketplace

| ID | Requirement | Pri | Acceptance criteria |
|---|---|:-:|---|
| DF-080 | 48 first-party widgets at GA | M | Catalog complete; each passes the manifest gates |
| DF-081 | Sandbox has no network, no DOM, no storage | M **Gate** | Escape-attempt test suite; CPU 50 ms and heap 16 MB ceilings enforced |
| DF-082 | Capability scopes declared, least-privilege, plain-language, per-widget revocable | M **Gate** | Install sheet shows scopes; revocation test |
| DF-083 | Aggregate-only finance scope distinct from itemized | M | Two scopes; itemized requires separate consent |
| DF-084 | Published bundles signed and content-addressed; verified before execution | M **Gate** | Tampered-bundle rejection test |
| DF-085 | Scope widening requires re-consent and blocks auto-update | M | Update flow test |
| DF-086 | Marketplace ranks by retained installs, never raw installs | S | Ranking function reviewed |
| DF-087 | Revocation list disables a malicious widget on next launch with an explanation | M | Kill-switch drill |
| DF-088 | NL authoring produces a schema-validated manifest with a real-data preview | M | No widget created without a rendered preview |
| DF-089 | SDK harness covers all tiers, both themes, three CVD simulations, and a screen-reader transcript | S | Harness shipped with the SDK |

### A.6 Alerts, AI, accessibility, quality

| ID | Requirement | Pri | Acceptance criteria |
|---|---|:-:|---|
| DF-100 | Four alert tiers with token-bucket budgets enforced in code | M **Gate** | T0 ≤ 2/month; overflow demotes to T1 and logs; never silently dropped |
| DF-101 | T0 set frozen; extension requires a documented decision | M | Governance doc; code constant with a review-required comment |
| DF-102 | T1 bundling within a 20-minute window | M | Delivery test |
| DF-103 | Quiet hours suppress everything below T0 | M | Test |
| DF-104 | Worth-it feedback on every delivered alert | M **Gate** | Present on 100% of deliveries; feeds the precision metric |
| DF-105 | Alert precision ≥ 0.80 | M **Gate** | Release-blocking production metric |
| DF-106 | Android channels mirror the tiers exactly | M | Channel audit |
| DF-110 | Product fully functional with AI disabled | M **Gate** | AI-off E2E across all journeys |
| DF-111 | Every Brief sentence cites a widget | M **Gate** | Uncited sentences dropped pre-display |
| DF-112 | No numeral in AI output that is absent from the input fact set | M **Gate** | Post-generation validator; a mismatch fails the Brief |
| DF-113 | AI content persistently marked; "show the facts" available | M | Present on every AI surface |
| DF-114 | The model has no tools, no network, no write access | M **Gate** | Architectural; red-team corpus in CI |
| DF-120 | WCAG 2.2 AA across all three clients | M **Gate** | axe zero serious/critical + manual AT audit + published VPAT |
| DF-121 | 200% text zoom without loss of content or function | M **Gate** | Tested at 200% and 400% |
| DF-122 | Screen-reader announcements tiered and rate-limited | M | Reflow silent; T0 assertive; user-configurable |
| DF-123 | All motion respects `prefers-reduced-motion` | M **Gate** | Audit across every animated surface |
| DF-124 | Default copy at a 9th-grade reading level (7th for alerts/safety) | S | CI readability check on user-facing strings |
| DF-125 | Seven locales at GA; RTL in the first post-GA release | S | Pseudo-locale truncation check green |
| DF-130 | ≥ 95% branch coverage on `salience`, `layout`, `baseline`, `rules` | M | CI |
| DF-131 | Replay corpus gates every engine change | M **Gate** | No hero-precision regression > 3 points |
| DF-132 | Performance budgets enforced in CI on R1 and R4 | M **Gate** | Budget breach fails the build |
| DF-133 | Session replay disabled in error tracking | M **Gate** | Configuration assertion test |
| DF-134 | Telemetry opt-in, DP, k ≥ 50, payload inspectable | M **Gate** | Settings screen shows the literal last payload |
| DF-140 | No covert mode; the app cannot be hidden | M **Gate** | §18.2; no icon-hiding API used on any platform |
| DF-141 | Device enrollment requires confirmation on an existing device | M **Gate** | Auth flow test |
| DF-142 | "What is this app collecting about me?" reachable without auth | M | Present; 7th-grade reading level |
| DF-143 | Health copy is descriptive, never interpretive | M **Gate** | Copy review on every health widget |
| DF-144 | No payment initiation anywhere in the product | M **Gate** | Architectural; finance scopes are read-only |

### A.7 Messenger *(A2)*

| ID | Requirement | Pri | Acceptance criteria |
|---|---|:-:|---|
| DF-150 | Messenger is optional; DayFlow is fully functional with it off | M **Gate** | Messenger-off E2E; no messenger code in the initial bundle |
| DF-151 | Sign-in to the homeserver is possible only through the relay, from an approved DayFlow device | M **Gate** | Public login and registration return 403/404; pending and revoked devices are refused |
| DF-152 | Revoking a DayFlow device or account ends its messenger session within 60 s | M **Gate** | Integration test against a real homeserver |
| DF-153 | Homeserver identifiers reveal no email, name, account ID or sign-up time | M | Random localpart and device ID; unit test |
| DF-154 | Federation, public rooms, user directory and server link previews are off | M **Gate** | Configuration assertion and live probe |
| DF-155 | No contact without mutual acceptance, enforced by the server | M **Gate** | Direct-API test bypassing the client is refused |
| DF-156 | Block stops messages, calls and invitations at the server and is not disclosed | M **Gate** | Two-account integration test |
| DF-157 | Policy checks fail closed | M **Gate** | Relay-down test: invites refused |
| DF-158 | Age band is required to enable messaging and drives §18.6 defaults | M **Gate** | Policy matrix test |
| DF-159 | Reporting discloses only what the reporter selects | M **Gate** | Payload equals the on-screen preview |
| DF-160 | Every room is encrypted; unencrypted events are refused | M **Gate** | Server and client tests |
| DF-161 | The relay never receives message text, file contents, media or their keys. The single exception is text a person selects for a report (§15.5, DF-159) | M **Gate** | Canary-plaintext test across relay, homeserver database and logs |
| DF-162 | Encrypted key backup with a recovery key, saved before messaging activates; loss is explained honestly | M **Gate** | New-device restore E2E; no reset backdoor |
| DF-163 | Unverified devices are visible to the other person | M | Cross-signing test |
| DF-164 | Direct and group chat: send, reply, react, edit, delete, receipts | M | Two-browser E2E |
| DF-165 | Encrypted file exchange up to 100 MB with safe handling | M **Gate** | Ciphertext at rest; HTML/SVG never rendered inline |
| DF-166 | Offline sends queue and deliver once, in order | M | Airplane-mode E2E |
| DF-167 | Messages reach the engine only as device-derived state without text | M **Gate** | Signal schema test; no body, sender name or room name |
| DF-168 | Message alerts obey tiers, budgets and quiet hours; push payloads carry no content | M **Gate** | Payload assertion; budget tests |
| DF-169 | Calls: 1:1 and up to 12 people with audio, video and screen share, media E2EE | M **Gate** | Encrypted-frame check at the SFU; load test |
| DF-170 | Camera and microphone need a user action each call and always show an indicator | M **Gate** | E2E: no capture before the action; tracks stop at hang-up |
| DF-171 | Guest links expire, need host admission and expose no other conversation | M **Gate** | Expiry, replay and denied-admission tests |
| DF-172 | Outside messaging networks remain handoff only except for a documented, platform-authorized Glance pilot ([ADR-0016](adr/README.md#adr-0016)); individually revocable, disabled by default, no external messaging credentials or general-purpose bridges in DayFlow | M **Gate** | CI bridge guard (`pnpm security:bridges`): no bridge code, session-cookie scrapers, `<all_urls>` extension manifests, or external messaging credentials in the repository |
| DF-173 | Export and deletion cover messages, files, contacts and homeserver account | M **Gate** | Deletion verified in homeserver storage |
| DF-174 | Counsel sign-off, staffed report queue, external security review and restore drill before any public release | M **Gate** | Signed launch record |

---

## Appendix B — Glossary

| Term | Definition |
|---|---|
| **Affinity** | Learned per-widget interest from dwell and interaction; EWMA, 21-day half-life |
| **Ambient surface** | Any always-visible presentation (tray, mini-board, OS widget, Lock Screen, fullscreen) |
| **Baseline** | A learned reference distribution for a Metric, segmented by cycle (hour, weekday, month) |
| **Board** | A named canvas of widgets with a grid, density, theme, scope, and arrangement policy |
| **Brief** | A generated 3–5 sentence narrative over a window, grounded in widget facts |
| **Calm shelf** | The collapsed region holding widgets below the display floor; nothing is ever deleted |
| **Chronoscope** | Board-wide time scrub across past and forecast state (§9.2) |
| **Comparator** | The reference a value is shown against — target, baseline, prior period, or normative band |
| **Confident Glance** | A session ending < 30 s with no further navigation, or resulting in an action. The North Star unit. |
| **Damping** | The five mechanisms (§7.4) that stabilize raw salience into a calm layout |
| **Deviation** | Robust z-score against the Baseline; the largest salience term |
| **Form** | One of the nine fixed visual types widgets compose from |
| **Glance** | The summoned translucent overlay board (`⌥Space`) |
| **Hero** | The single highest-salience widget; always present |
| **Horizon pressure** | Salience contributed by proximity to a deadline or event |
| **Lens** | An entity focus that re-scopes the whole board (§9.4) |
| **LayoutVersion** | An immutable snapshot of an arrangement with its reason and scores |
| **Life area** | One of eight top-level domains; drives the widget spine |
| **Metric** | A named, typed derivation over Signals; what widgets bind to |
| **Placement** | A widget's position, span, tier, pin, and mute state on a specific board |
| **Quietude** | The negative salience term that lets unchanged widgets recede |
| **Relay** | The optional cloud broker for OAuth custody, webhooks, and rate shaping. Never a warehouse. |
| **Salience** | The [0,1] score per widget per tick that drives size and position |
| **Signal** | The atomic immutable observation; the sole source of truth |
| **Stalled** | A widget whose source has failed; shows its last value, dated, with a reconnect action |
| **Tier (alert)** | T0 Critical · T1 Needs you · T2 Noteworthy · T3 Ambient |
| **Tier (size)** | Hero · Primary · Standard · Compact · Shelved |
| **Time-to-orient** | Seconds from app open to the user having what they came for |
| **Warming** | The 0–13 day state before baselines exist; a designed state, not an edge case |
| **Why overlay** | The hold-to-reveal score decomposition across the whole board (§9.3) |

---

## Appendix C — Interface sketches

### C.1 Relay API (REST, versioned, all endpoints authenticated)

```
POST   /v1/sources                      Begin a connector authorization
GET    /v1/sources                      List the user's sources and health
DELETE /v1/sources/:id                  Disconnect, revoke upstream, purge signals
POST   /v1/sources/:id/refresh          Force a fetch within the rate budget
GET    /v1/signals?since=<ingestedAt>   Drain the delivery buffer (then delete)
POST   /v1/webhooks/:connector/:token   Provider push (signature-verified)
GET    /v1/connectors                   Catalog with cost tier, scopes, and status
POST   /v1/ai/brief                     Facts in → schema-validated Brief out
POST   /v1/ai/widget                    Utterance + available metrics → manifest
GET    /v1/health                       Liveness, per-connector status
WS     /v1/sync                         Opaque E2EE CRDT updates
GET    /v1/messenger/status             (A2) Whether messaging is available and enabled for this account
POST   /v1/messenger/session            (A2) Homeserver session for this approved device
DELETE /v1/messenger/session            (A2) End this device's homeserver session
```

**All endpoints:** rate-limited per account and per connector; request bodies schema-validated with Zod; no payload logging; tenant-scoped with Postgres RLS behind application scoping.

### C.2 Engine worker protocol

```ts
// UI → worker
type EngineRequest =
  | { t: 'init';    boards: Board[]; widgets: Widget[]; profile: SalienceProfile }
  | { t: 'signals'; batch: Signal[] }
  | { t: 'tick';    now: number; boardTime?: number; focusLocked: boolean }
  | { t: 'intent';  op: 'pin'|'mute'|'snooze'|'shelve'|'verdict'; widgetId: string }
  | { t: 'lens';    entity: LensEntity | null }
  | { t: 'scrub';   at: number }                      // no I/O; local store only
  | { t: 'explain'; widgetId: string };

// worker → UI
type EngineResponse =
  | { t: 'layout';  boardId: string; version: number; diff: PlacementDiff[]; reason: ReflowReason }
  | { t: 'metrics'; updates: MetricUpdate[] }
  | { t: 'alerts';  fired: Alert[]; demoted: Alert[] } // demotions are always reported
  | { t: 'why';     widgetId: string; decomposition: ScoreTerm[]; narrative: string }
  | { t: 'health';  tickMs: number; degraded: DegradationStep | null };
```

### C.3 Minimal widget

```ts
import { defineWidget, forms, compare } from '@dayflow/sdk';

export default defineWidget({
  manifest: {
    id: 'com.example.water',
    version: '1.0.0',
    name: 'Water today',
    summary: 'How much water you drank today compared with your usual.',
    lifeArea: 'health',
    forms: ['arcMeter', 'bullet', 'statTile'],   // degradation ladder
    metrics: [{ key: 'health.water.daily', unit: 'ml' }],
    comparator: { kind: 'target', source: 'user.preference.waterTargetMl' },
    cadence: { expected: '1h', min: '5m' },
    scopes: ['health.read.hydration'],
    sizes: { min: '2x1', preferred: '3x2' },
    a11y: {
      summaryTemplate: '{value} of {target} millilitres of water today, {pct} percent of your goal.',
      tableColumns: ['Time', 'Amount (ml)', 'Running total'],
    },
    privacy: { dataClass: 'health', leavesDevice: false, retention: '400d' },
    i18n: { units: 'locale', rtlSafe: true },
  },

  derive({ signals, window, prefs }) {
    const total = signals.sum('health.water', { window: window.today });
    return {
      value: total,
      comparator: compare.toTarget(total, prefs.waterTargetMl),
      confidence: 1,
    };
  },

  render({ metrics, tier }) {
    return forms.arcMeter({
      value: metrics.value,
      max: metrics.comparator.target,
      label: 'Water today',
      severity: 'progress',
      tier,
    });
  },
});
```

---

## Appendix D — GA launch checklist

**Product** — 48 widgets shipped · 18 Tier-A connectors certified (§15.4) · onboarding ≥ 80% completion in beta · all five signature interactions shipped · five view modes · six themes.

**Quality gates** — hero precision ≥ 0.70 · alert precision ≥ 0.80 · false-interrupt < 1/user/week · stale-value exposure = 0 · crash-free ≥ 99.7% · every `M Gate` requirement in Appendix A verified.

**Performance** — all R1–R4 budgets met and published in `docs/PERFORMANCE.md` · bundle ceilings enforced in CI · 500-tick soak clean.

**Accessibility** — WCAG 2.2 AA audited by an external party · VPAT/ACR published · top 20 journeys passed with VoiceOver, NVDA, and TalkBack · 200% and 400% zoom verified.

**Security & privacy** — third-party pentest complete with criticals and highs closed · DPIA complete · subprocessor list published · disclosure policy and contact live · SSRF and injection suites green · canary-secret log test green.

**Legal & compliance** — Gmail CASA assessment complete · Plaid production agreement executed · store review passed on both platforms · `docs/DATA_SOURCES.md` complete with every license and attribution · privacy policy and terms published in plain language.

**Documentation** — all 16 documents in §22.6 published and accurate · `docs/SAFETY.md` live · public roadmap live · ADRs published.

**Operations** — status page live with per-connector health · on-call rotation staffed · rollback drill performed · backup and restore drill performed · kill-switch drill performed.

---

*End of document. Requirements register: 121 entries, 59 release gates (25 and 21 of them from Amendment A2). Comments and change requests via `docs/` pull request against ACUM-PRD-DF-001.*
