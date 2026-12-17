# WidgetHub

**A self-organizing dashboard that turns the waterfall of digital life into a glance.**

Every app you use presents its own reverse-chronological feed, sorted by recency, with every item at equal visual weight. You are left to act as the integration layer, the triage engine, and the analyst for your own life.

WidgetHub inverts this. It replaces recency-ordered streams with **state-ordered surfaces**: a living board of widgets that each answer three questions about one slice of your life — *where does this stand, what changed, and does it need me?* The board reorganizes itself as the day moves, promoting what deviates from **your** personal baseline and quietly demoting what does not.

> **Status: pre-implementation.** The product requirements document is complete and under review. Code begins at M0 (Jan 2027). See [`docs/ROADMAP.md`](docs/ROADMAP.md).

**📄 Start here: [the full PRD](docs/WidgetHub-PRD.md)** — 28 sections, 96 numbered requirements, 38 release gates.
**📊 Or start visually: [the visual specification](docs/WidgetHub-Visual-Spec.html)** — wireframes, form specimens, architecture diagrams.

---

## The five signature interactions

| | Interaction | Key | The claim |
|---|---|---|---|
| **S1** | **Chronoscope** — board-wide time scrub | `[` `]` | The board is a time machine, not a snapshot. Drag a rail and *every* widget re-renders its state at that instant, −90 d to +14 d, with replay at 60×. |
| **S2** | **The Why overlay** — hold to reveal reasoning | hold `?` | Every arrangement explains itself in one keystroke: rank, score, and the terms that produced it. |
| **S3** | **Lens** — entity focus scoping | click / `L` | Click any entity and the whole board re-scopes to it. |
| **S4** | **The Glance** — summoned ambient HUD | `⌥Space` | Your state is one hotkey away from anywhere, in under 180 ms. |
| **S5** | **Diff ribbon** — change since last seen | `D` | "What happened while I was away," answered on arrival. |

## What makes it different

- **Unusual beats new.** The salience engine scores each widget on deviation from *your* learned baseline, horizon pressure, actionability, volatility, affinity, novelty, and quietude — then damps the result so the board never shuffles under your hands.
- **Explainable by construction.** Placement is deterministic and offline. An LLM narrates and proposes; it never arranges and never gates. Turn the AI off and nothing breaks.
- **Compared to what?** No naked numbers. Every quantitative widget must declare a comparator — a target, a baseline, a prior period, or a normative band. This is a release gate, not a guideline.
- **Local by default.** Your signals stay on your device. Your *layout* syncs, end-to-end encrypted. The relay is a credential broker, not a warehouse — its delivery buffer hard-expires at 72 hours.
- **One grammar.** Nine fixed visual forms. No pie charts. No donuts. No dual-axis charts. Ever.

## Platforms

| Platform | Stack | Ambient surfaces |
|---|---|---|
| **Web** | React 19 + Vite PWA, OPFS SQLite | Installable, fullscreen kiosk |
| **Desktop** | Tauri 2 (macOS / Windows / Linux) | Tray Glance, global hotkey, always-on-top mini-board, Ambient fullscreen, screensaver |
| **Mobile** | React Native + Expo; Swift/WidgetKit + Kotlin/Glance extensions | Home screen, Lock Screen, Live Activities, StandBy |

## Install paths

All four converge on the same app and the same local data location.

```bash
# Self-host the relay (Docker Compose)
git clone https://github.com/acumenus/widgethub && cd widgethub
cp .env.example .env            # created 0600 before secrets are written
docker compose up -d

# Develop
pnpm install && pnpm dev
```

Plus signed installers and app stores, the hosted web app, and a one-click Pinokio launcher for non-technical self-hosters. **The Apache-2.0 self-host build is functionally complete** — every connector, webhook, and sync capability works against it. The commercial tier sells operation, not capability.

## Web demo

[DESIGN.md](DESIGN.md) is the canonical WidgetHub design guide. Edit values in `packages/tokens/src`, then run `pnpm typecheck && pnpm tokens:emit && pnpm tokens:check && pnpm validate:palette`. The emitter updates the guide, product CSS and standalone assets together. Review the [token sheet](http://localhost:5173/?view=sentinel) and [forms gallery](http://localhost:5173/?view=gallery). Menu → Appearance in Orbit switches between the default mixed workspace, Light and Dark.

Run `pnpm dev` and open [the Orbit demo](http://localhost:5173/alpha/). The city picker offers New York City, Chicago, and San Francisco. The demo combines publisher RSS and Atom feeds with Open-Meteo forecasts, public Bluesky posts, Hacker News discussions, and Coinbase Exchange prices and 24-hour changes. Live sources refresh every ten minutes while the page is visible. Synthetic updates carry a **Sample** label.

**Choose interests** opens a draft with a live preview. The 47 workbook areas include 12 featured interests, 28 optional 24-hour sample watches and seven website collections. Choose **Satellites** to search by site or interest and **Sources** to filter individual updates or related links. Apply saves the draft. The preview also lets you try events from eight pinned services. For example, pin Amazon and select its sample event to try a package watch. Mark it complete to remove the watch while keeping the pin. Events use demo data and never access private accounts.

The offline catalog is generated from `WidgetHub-interest-areas-and-top-websites.xlsx` by `python3 scripts/import-orbit-catalog.py` with openpyxl. Review the placement codes against the source order before regenerating after a workbook change. The alpha excludes 13 held entries and includes 284 distinct workbook destinations plus Venmo, Feedly and Substack.

Twelve built-in sites appear by default. Each category follows a tilted orbit. When a path passes behind the globe, its shortcuts stay visible along the rim. Select **All** for an evenly spaced, stationary layout and **Orbit** to resume. Open **Tune → My satellites** to choose up to twenty shortcuts. Custom links require HTTPS. Choices stay in this browser. Save an empty list to hide satellites or use the Privacy curtain (P) to hide them temporarily.

Run `node scripts/package-web-alpha.mjs` for standalone desktop and mobile HTML files in `out/`. These start with sample data. **Load live** enables browser-accessible feeds. Run `pnpm --filter @widgethub/web build` followed by `pnpm preview` to try the full publisher catalog through the included feed endpoint.

## Connector cost model

18 connectors at v1.0. 🟢 no key required · 🟡 free tier, signup · 🔴 metered.

| 🟢 Keyless (11) | 🟡 Free tier (6) | 🔴 Metered (1) |
|---|---|---|
| Open-Meteo · NWS/Meteoalarm · solar/lunar · ICS · RSS/Atom · GTFS-RT · Home Assistant · Apple Health · Health Connect · device calendar · generic REST/webhook | Google Calendar · Gmail (metadata only) · GitHub · Strava · Todoist · *(Microsoft Graph, M4)* | Plaid (finance) |

**The floor is deliberately low.** A user who connects nothing still gets a populated, useful board on day zero. Full provider terms, rate limits, licensing, and attribution: [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

## What we will not build

These are **non-mergeable**. A contribution implementing one is closed, not revised.

- Surveillance of anyone who is not the account holder — no partner tracking, no employee monitoring, no covert child monitoring
- Covert operation — no hidden mode, no disabled icon, no silent background collection
- Face recognition, biometric identification, or named-person search
- Scraping behind another party's authentication
- Engagement-maximizing mechanics — no streaks with loss framing, no variable rewards, no re-engagement notifications
- Dark patterns in consent, pricing, or deletion
- Inferring protected characteristics from signal patterns, for any purpose

Full policy: [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) §1. If you found WidgetHub on your device and did not install it: [`docs/SAFETY.md`](docs/SAFETY.md).

## Documentation

| | |
|---|---|
| [PRD](docs/WidgetHub-PRD.md) | The complete specification |
| [Market leadership plan](docs/WidgetHub-Market-Leadership-Plan.md) | Young adult launch strategy, broader platform roadmap, [Sentient OS research](.planning/research/SENTIENT-OS.md) and [acceptance cases](.planning/research/ORIENTATION-CASES.json) |
| [Young adult interest alerts](docs/Young-Adult-Interest-Alerts.md) | Pilot design for U.S. adults ages 18–24, with customizable creator, fintech and prediction-market watches |
| [Visual spec](docs/WidgetHub-Visual-Spec.html) | Wireframes, form specimens, diagrams |
| [Architecture](docs/ARCHITECTURE.md) | Packages, topology, data flow |
| [Engine](docs/ENGINE.md) | The salience model, in reference form |
| [Design system](DESIGN.md) | Nine forms, palette, marks, motion |
| [Widget SDK](docs/WIDGET_SDK.md) | Authoring, manifest, sandbox, publishing |
| [Data sources](docs/DATA_SOURCES.md) | Every provider: cost, limits, licensing |
| [Performance](docs/PERFORMANCE.md) | Reference hardware and measured numbers |
| [Security](docs/SECURITY.md) | Threat model, hardening, disclosure |
| [Privacy](docs/PRIVACY.md) | What leaves your device, and what cannot |
| [Accessibility](docs/ACCESSIBILITY.md) | WCAG 2.2 AA conformance and the VPAT |
| [Self-hosting](docs/SELF_HOSTING.md) | Deploy, back up, upgrade |
| [Testing](docs/TESTING.md) | Suites, the replay corpus, fixtures |
| [Contributing](docs/CONTRIBUTING.md) | Boundaries first, then setup |
| [Roadmap](docs/ROADMAP.md) | Public, maintained |
| [Decisions](docs/adr/) | Architecture decision records |

## License

Apache 2.0 for the core, forms, tokens, store, sync, connectors, SDK, clients, and relay. Hosted sync, hosted relay, hosted AI, and premium themes are proprietary. Bundled datasets carry separate attribution — see [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

© Acumenus Data Sciences / Wellstack.ai
