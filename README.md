# DayFlow

**A self-organizing personal operating surface that turns the waterfall of digital life into a glance.**

Every app you use presents its own reverse-chronological feed, sorted by recency, with every item at equal visual weight. You are left to act as the integration layer, the triage engine, and the analyst for your own life.

DayFlow inverts this. It replaces recency-ordered streams with **state-ordered surfaces**: a living board of widgets and spatial views that answer three questions about each slice of your life — *where does this stand, what changed, and does it need me?* The board reorganizes itself as the day moves, promoting what deviates from **your** personal baseline and quietly shelving what does not.

![DayFlow Overview in Cool Abyssal Liquid Glass dark mode](docs/screenshots/overview-dark.png)

> **Current status: active implementation (Web PWA + Fastify Relay + feature-flagged E2EE Messenger).**
> The React 19 web workspace, pure-TypeScript salience engine (`@dayflow/core`), nine declarative Lumen forms (`@dayflow/forms`), six-theme Liquid Glass & Lumen token system (`@dayflow/tokens`), OPFS SQLite local store (`@dayflow/store`), keyless connectors (`@dayflow/connectors`), E2EE sync (`@dayflow/sync`), Fastify relay & admin console (`services/relay`), Glance AI assistant, and feature-flagged Matrix-backed Messenger (`@dayflow/messenger`) are implemented in this repository. Desktop (Tauri 2) and mobile (React Native + WidgetKit/Glance) shells remain on the roadmap.

**Start here:** [Promotional site and previews](docs/discover/BRIEF.md) · [Full PRD (`docs/DayFlow-PRD.md`)](docs/DayFlow-PRD.md) · [Design Guide (`DESIGN.md`)](DESIGN.md) · [Visual Spec (`docs/DayFlow-Visual-Spec.html`)](docs/DayFlow-Visual-Spec.html) · [Architecture (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md)

---

## Visual tour

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/overview-light.png" alt="DayFlow Overview in Frosted Pearl Light Glass mode" />
      <br /><sub><strong>Frosted Pearl Light Glass</strong> — Asymmetric 3-column bento control deck with live 3D Orbit hero card, weather, alert budget, and calm shelf.</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/orbit-fullscreen.png" alt="DayFlow Fullscreen 3D Orbit spatial globe" />
      <br /><sub><strong>Fullscreen 3D Orbit (<code>/orbit</code>)</strong> — Interactive WebGL Earth with solar twilight, city lights, tilted satellite rings, and focused topic inspector.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/why-overlay.png" alt="DayFlow Why overlay and reflow narration" />
      <br /><sub><strong>Explainable Salience &amp; Why Overlay (hold <code>?</code> / latch <code>W</code>)</strong> — Reflow narration and deterministic rank/score breakdowns on demand.</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/glance-drawer.png" alt="DayFlow Glance AI assistant drawer" />
      <br /><sub><strong>Glance AI Assistant (<code>G</code>)</strong> — Contextual drawer with offline local brain, streaming Gemini support, memory, slash commands, tools, and voice.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/hub.png" alt="DayFlow Hub cockpit" />
      <br /><sub><strong>DayFlow Hub (<code>/hub</code>)</strong> — Unified cockpit for Mail, Calendar, Tasks, Notebook, and workspace integrations (Google, Microsoft, IMAP, Canvas, Slack, GitHub, Dropbox, Spotify).</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/watches.png" alt="DayFlow Watches and alert rules" />
      <br /><sub><strong>Watches &amp; Alert Budgets (<code>/watches</code>)</strong> — Per-topic routing (Alert me / Daily brief / Board only), daily alert caps, quiet hours, and filtered-signal counts.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/forms-gallery.png" alt="DayFlow Nine Lumen Forms specimen gallery" />
      <br /><sub><strong>Nine Lumen Forms Gallery (<code>/sentinel?view=gallery</code>)</strong> — Custom declarative renderer across size tiers and data states (normal, forecast, stale, error, provisional).</sub>
    </td>
    <td width="50%">
      <img src="docs/screenshots/design-system.png" alt="DayFlow Design System and Token Sheet" />
      <br /><sub><strong>Design System Sentinel (<code>/sentinel</code>)</strong> — Six validated themes tested against WCAG 2.2 AA and OKLab color-vision-deficiency gates.</sub>
    </td>
  </tr>
</table>

<details>
<summary><strong>Mobile responsive view (390×844)</strong></summary>
<p align="center">
  <img src="docs/screenshots/mobile-overview.png" alt="DayFlow Mobile Responsive Overview" width="320" />
</p>
</details>

---

## What is built today

### 1. Self-organizing Overview & Salience Engine (`@dayflow/core`, `apps/web`)
- **Pure, deterministic engine** with zero runtime dependencies, injected clock/entropy, robust baseline & cycle statistics (MAD/IQR), salience scoring, damping, layout constraint solving, and alert token budgets.
- **Asymmetric 3-column bento control deck** featuring Signal overview, live Local weather, Market pulse, Alert budget & quiet hours, the interactive 3D Orbit hero card, Priority updates, Focused inspector, and the **Calm shelf** for quietly demoted topics.
- **Reflow narration & Why overlay** — Whenever the board reorders itself, it explains *why* and lets you keep it still; hold `?` (or press `W` to latch) to inspect exact rank and score drivers.
- **Instant triage & scenarios** — Filter by scenario (`Personal`, `Work`, `School`, `ALL`), pin/snooze/shelve/mute/undo with a 30-second undo window, toggle the **Privacy curtain** (`P`), or enter **Kiosk mode**.

### 2. 3D Spatial Orbit (`/orbit`)
- Custom WebGL Earth renderer with real-time twilight/night shadow, city lights, graticule, major metro beacons, and clickable topic pins.
- Tilted category orbits with up to 20 customizable HTTPS satellites (`Tune → My satellites`), Orbit vs. stationary Grid layouts, and an offline catalog generated from `DayFlow-interest-areas-and-top-websites.xlsx` (`python3 scripts/import-orbit-catalog.py`).
- Smooth transition between the Overview hero card and fullscreen spatial mode (`/orbit`).

### 3. DayFlow Hub (`/hub`)
A calm workspace cockpit organized into **Command**, **Mail**, **Calendar**, **Tasks**, **Notebook**, and **Workspace** tabs:
- **Mail Studio** — Unified inbox and triage across Gmail, Microsoft 365 Outlook, and Apple Mail / IMAP.
- **Calendar Studio** — Combined timeline across Google Calendar, Outlook Calendar, and keyless ICS subscriptions.
- **Tasks** — Quick-add with natural-language date parsing (`chrono-node`), reminders, focus views, and Glance task integration.
- **Notebook** — Rich-text Tiptap editor with wiki-style backlinks, full-text search, file attachments, and encrypted sync.
- **Workspace connectors** — Google Drive, Google Classroom, Microsoft OneDrive & Teams, Canvas LMS, Slack, GitHub, Dropbox, and Spotify playback controls.

### 4. Glance AI Assistant (`G`)
- **Offline-first local brain** (`glanceLocalBrain`) for briefings, workspace commands, tasks, and meeting prep — turn off cloud AI and DayFlow continues working normally.
- **Cloud streaming & voice** — Supports Gemini models via the relay, web search mode, persistent memory panel, tools panel, and voice input/output.
- **Dictation** — On the Tasks and Notebook tabs, Glance opens in Live mode and turns what you say into tasks and notes; every save can be undone.

### 5. DayFlow Messenger (`/messages`, behind feature flag)
- Private E2EE chat, contacts, invites, groups, replies, edits, reactions, deletions, read receipts, recovery-key backup/restore, trust notices, blocking, and abuse reporting (`@dayflow/messenger`, `matrix-js-sdk` + Rust WASM crypto, lazy-loaded out of the initial bundle).
- Backed by a DayFlow-run Matrix Synapse homeserver with a fail-closed Python contact policy module (`deploy/synapse/dayflow_policy/`). Outside networks (WhatsApp, Messenger, Instagram, iMessage) are not connected; handoff links are planned, bridges are not ([ADR-0015](docs/adr/README.md#adr-0015)).
- See [Messenger plan & status](docs/DayFlow-Messenger-Plan.md) and [Synapse trial guide](deploy/synapse/TRIAL.md).

### 6. Local-First Store, E2EE Sync, Relay & Admin Console
- **Browser SQLite (`@dayflow/store`)** — `@sqlite.org/sqlite-wasm` with the `opfs-sahpool` VFS running in a dedicated Web Worker (no COOP/COEP headers needed, [ADR-0012](docs/adr/README.md#adr-0012)).
- **Encrypted sync (`@dayflow/sync`)** — Client-side encryption for layout, preferences, tasks, pages, and attachments; the relay stores only opaque blobs.
- **Fastify Relay (`services/relay`)** — Postgres 17 + Redis 7, envelope-encrypted OAuth credential custody, WebAuthn Passkeys, TOTP 2FA, step-up authentication, email sign-in, Google/Microsoft/Apple/GitHub OAuth, ICS proxy, IMAP bridge, and Messenger session broker.
- **Admin Console (`/admin`)** — Live telemetry overview, user management, AI & feed controls, runtime OAuth/integration configuration, system controls, and log viewer (see [Admin HOWTO](docs/DayFlow-Admin-HOWTO.pdf)).

### 7. Design System & Nine Lumen Forms (`@dayflow/tokens`, `@dayflow/forms`, `@dayflow/ui`)
- **One grammar, nine forms:** `stat-tile`, `sparkline`, `baseline-band`, `bullet`, `arc-meter`, `horizon-strip`, `heat-grid`, `status-list`, and `flow` (plus `hero` framing). No pie charts, no donuts, no dual-axis charts — enforced structurally ([ADR-0006](docs/adr/README.md#adr-0006), [ADR-0009](docs/adr/README.md#adr-0009)).
- **Compared to what?** Every quantitative form declares a comparator (target, baseline, prior period, or normative band) and renders explicit `normal`, `forecast`, `stale`, `error`, and `provisional` states.
- **Six validated themes:** `lumen-dark` (Cool Abyssal Liquid Glass default), `lumen-light` (Frosted Pearl Light Glass), `paper-light`, `carbon-dark`, `emberline-light`, and `emberline-dark` — all checked in CI by `pnpm validate:palette` for WCAG 2.2 AA contrast and OKLab color-vision-deficiency separation ([ADR-0011](docs/adr/README.md#adr-0011)).

---

## Core principles

- **Unusual beats new.** Salience scores deviation from *your* learned baseline, horizon pressure, actionability, volatility, affinity, novelty, and quietude — then damps the output so the board never shuffles under your hands.
- **Explainable by construction.** Placement is deterministic and offline. AI narrates and proposes; it never arranges and never gates.
- **Local by default.** Signals live in your device's SQLite store. The relay is a credential broker and zero-knowledge sync/delivery buffer, never a queryable signal warehouse ([ADR-0008](docs/adr/README.md#adr-0008)).
- **Complete self-hosting.** The Apache-2.0 self-host build is functionally complete — every connector, webhook, and sync capability works against it ([ADR-0010](docs/adr/README.md#adr-0010)).

---

## Routes & keyboard shortcuts

### Web routes

| Route | Surface |
|---|---|
| `/` or `/overview` | Asymmetric 3-column bento Overview + embedded 3D Orbit card |
| `/orbit` | Fullscreen 3D Orbit spatial globe & topic inspector |
| `/watches` | Watches, routing rules, daily alert caps, quiet hours, filtered counts |
| `/saved` | Saved digest and bookmarked updates |
| `/hub` | Unified Hub (Command, Mail, Calendar, Tasks, Notebook, Workspace) |
| `/messages` | E2EE DayFlow Messenger (when enabled on the relay) |
| `/admin` | Self-host & operator Admin Console |
| `/sentinel` | Design System token sheet & 6-theme switcher |
| `/sentinel?view=gallery` | Nine Lumen Forms specimen gallery |
| `/sentinel?view=inspector` | Local SQLite signal & store inspector |

### Keyboard shortcuts

Single-character shortcuts respect WCAG 2.1.4 and can be disabled in settings (`⌘K` / `Ctrl+K` and `Esc` always remain active).

| Key | Action |
|---|---|
| `⌘K` / `Ctrl+K` | Open Command Palette (works anywhere, including text fields) |
| Hold `?` · `W` | Show **Why** overlay (hold to peek, `W` to latch) |
| `G` | Toggle **Glance** AI assistant drawer |
| `T` · `Shift+T` | Open **Tune** board · open Quick Tune popover |
| `P` | Toggle **Privacy curtain** |
| `/` | Open Search |
| `J` / `K` | Focus next / previous item in salience order |
| `S` · `X` · `M` · `Z` | Snooze · Shelve · Mute 24 h · Undo |
| `Esc` | Layered dismiss: Menu → Dialog → Why overlay → Kiosk → Fullscreen Orbit |

---

## Monorepo architecture

```text
DayFlow/
├── apps/
│   └── web/               # React 19 + Vite 8 PWA (Workspace, Orbit, Hub, Glance, Messenger, Admin, Sentinel)
├── packages/
│   ├── core/              # Pure TS salience engine, baselines, damping, layout solver, rules, time (0 runtime deps)
│   ├── forms/             # Declarative 9-form tree builder, degradation ladder, staleness & comparator gates
│   ├── tokens/            # Typed design tokens, 6 themes, CSS/doc emitter, WCAG + OKLab CVD palette validator
│   ├── ui/                # Shared React components, form renderers, Why/privacy/action primitives
│   ├── connectors/        # Pure normalizers (payload → Signal[]): Open-Meteo, Solar/Lunar, ICS, RSS, Holidays, News Desk
│   ├── store/             # SQLite schema, versioned migrations, repos, content store (OPFS WASM + Node sqlite)
│   ├── sync/              # Client-side E2EE envelope, vault, and sync engine
│   ├── messenger/         # Matrix E2EE chat client, sessions, rooms, key backup/restore, trust model
│   ├── sdk/               # Placeholder — Public Widget SDK (planned M4)
│   └── testkit/           # Placeholder — Replay corpus runner & synthetic fixtures
├── services/
│   └── relay/             # Fastify v5 relay: auth (Passkeys/TOTP/OAuth), OAuth custody, E2EE sync, AI proxy, Messenger broker, Admin API
├── deploy/
│   ├── docker/            # Docker Compose stacks (production relay, dev, Messenger test/host) & Dockerfile.relay
│   ├── synapse/           # Matrix Synapse config & fail-closed Python contact policy module (dayflow_policy)
│   ├── apache/            # Reverse proxy & TLS vhost examples
│   └── systemd/           # Unit files for web, relay, and messenger policy service
└── scripts/               # CI gates, token emitter, palette validator, bundle/perf budgets, security checks
```

Boundary rules are enforced mechanically in CI via `dependency-cruiser` (`pnpm boundaries`) and `pnpm boundaries:core-purity`:
- `@dayflow/core` imports nothing from the repo and has **zero runtime dependencies**.
- `@dayflow/connectors` are **pure normalizers** (`payload → Signal[]`) with no network transport.
- `@dayflow/forms` may import `core` types and `tokens`, never `ui`.
- `@dayflow/messenger` never bridges external messaging networks into DayFlow ([ADR-0015](docs/adr/README.md#adr-0015)).

---

## Getting started

### Prerequisites
- **Node.js** `>= 22.12.0` (Node 24 LTS recommended; see [`.nvmrc`](.nvmrc))
- **pnpm** `10.x` (`packageManager: pnpm@10.28.2`)
- **Docker** (optional — needed for the self-hosted relay, Postgres 17 / Redis 7, and database integration tests)

### Develop locally (Web PWA)

Keyless sources (Open-Meteo, RSS/Atom feeds, solar/lunar ephemeris, public holidays, local ICS) work immediately with no server:

```bash
git clone https://github.com/Udoshi-Deiter-Collective/DayFlow && cd DayFlow
pnpm install
pnpm dev
```

Open [http://localhost:5173/](http://localhost:5173/) for the main workspace, [http://localhost:5173/sentinel](http://localhost:5173/sentinel) for the token sheet, or [http://localhost:5173/sentinel?view=gallery](http://localhost:5173/sentinel?view=gallery) for the nine-forms gallery.

To build and preview the production bundle:

```bash
pnpm build
pnpm preview
```

### Self-host the relay (Docker Compose)

You only need the relay for OAuth-custodied workspace integrations (Google, Microsoft, Slack, GitHub, Dropbox, Spotify, Canvas), cross-device E2EE sync, cloud Glance AI, or DayFlow Messenger:

```bash
cp .env.example .env            # chmod 600 .env before adding secrets
$EDITOR .env                    # set DAYFLOW_MASTER_KEY, POSTGRES_PASSWORD, POSTGRES_APP_PASSWORD, etc.
docker compose -f deploy/docker/docker-compose.yml up -d
docker compose -f deploy/docker/docker-compose.yml ps
```

Services started: `relay` (Fastify on `:8787`), `postgres` (17), and `redis` (7). See [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md) for reverse-proxy hardening, OAuth provider setup, backups, and upgrades, and [`deploy/synapse/TRIAL.md`](deploy/synapse/TRIAL.md) for the optional Synapse Messenger stack.

### Design tokens & standalone alpha bundles

`DESIGN.md` is the canonical visual specification. Edit token values only in `packages/tokens/src`, then regenerate and verify all targets together:

```bash
pnpm typecheck && pnpm tokens:emit && pnpm tokens:check && pnpm validate:palette
```

To build standalone offline HTML demo bundles in `out/`:

```bash
node scripts/package-web-alpha.mjs
```

### Verification & CI gates

```bash
pnpm check                  # Fast local gate: lint, typecheck, boundaries, tokens, palette, unit tests, build, perf, bundle, security
pnpm run ci                 # Full CI job matrix locally (add RUN_BROWSER=1 to include Playwright visual & axe a11y suites)
pnpm test                   # Vitest unit & integration suites
pnpm test:forms             # Playwright visual regression across themes and forms
pnpm test:a11y              # Playwright + axe-core WCAG 2.2 AA accessibility suite
pnpm test:relay:database    # Relay integration tests against throwaway Postgres 17 (requires Docker)
```

---

## Connectors & integrations

### Keyless & device-direct (`@dayflow/connectors`)
Works out of the box on day zero with no API key or relay required:
- **Open-Meteo** (weather & air quality) · **Solar / Lunar** (local ephemeris, zero network) · **Public Holidays** (`nager.date`) · **ICS / iCalendar** (90-day bounded recurrence) · **RSS / Atom / JSON-Feed** · **News Desk** (curated publisher feeds) · public **Bluesky**, **Hacker News**, and **Coinbase Exchange** feeds in the Orbit demo.

### Relay-brokered workspace integrations (`services/relay`)
Envelope-encrypted OAuth custody & proxies built into the relay:
- **Google Workspace** (Gmail, Calendar, Drive, Classroom) · **Microsoft 365** (Outlook Mail, Calendar, OneDrive, Teams) · **Apple Mail / IMAP** · **Canvas LMS** · **Slack** · **GitHub** · **Dropbox** · **Spotify** · **ICS Proxy**.

Full provider terms, rate limits, licensing, and future v1.0 connectors (Strava, Todoist, Plaid, Home Assistant, Apple Health, Health Connect): [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

---

## Platform status

| Platform | Stack | Status |
|---|---|---|
| **Web PWA** | React 19 + Vite 8, OPFS SQLite (`@sqlite.org/sqlite-wasm`), WebGL Orbit | **Active / Implemented** (`apps/web`) |
| **Relay & Admin** | Fastify v5, Postgres 17, Redis 7, Passkeys/TOTP/OAuth, Matrix broker | **Active / Implemented** (`services/relay`) |
| **Messenger** | Matrix (`matrix-js-sdk` + Rust WASM E2EE) + Synapse policy module | **Feature-flagged / In a small trial** (`packages/messenger`, `deploy/synapse`) |
| **Desktop** | Tauri 2 (macOS / Windows / Linux) — tray Glance, global hotkey, mini-board, Ambient fullscreen | **Planned** (M2 — see [`docs/ROADMAP.md`](docs/ROADMAP.md)) |
| **Mobile** | React Native + Expo; Swift/WidgetKit + Kotlin/Glance extensions | **Planned** (M3 — see [`docs/ROADMAP.md`](docs/ROADMAP.md)) |

---

## What we will not build

These are **non-mergeable**. A contribution implementing one is closed, not revised.

- Surveillance of anyone who is not the account holder — no partner tracking, no employee monitoring, no covert child monitoring
- Covert operation — no hidden mode, no disabled icon, no silent background collection
- Face recognition, biometric identification, or named-person search
- Scraping behind another party's authentication
- Engagement-maximizing mechanics — no streaks with loss framing, no variable rewards, no re-engagement notifications
- Dark patterns in consent, pricing, or deletion
- Inferring protected characteristics from signal patterns, for any purpose

Full policy: [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md) §1. If you found DayFlow on your device and did not install it: [`docs/SAFETY.md`](docs/SAFETY.md).

---

## Documentation

| Document | Topic |
|---|---|
| [PRD](docs/DayFlow-PRD.md) | Complete specification (28 sections, numbered requirements, release gates) |
| [Design system](DESIGN.md) | Cool Abyssal Liquid Glass, Lumen nine forms, palette, marks, motion |
| [Visual spec](docs/DayFlow-Visual-Spec.html) | Wireframes, form specimens, architecture diagrams |
| [Architecture](docs/ARCHITECTURE.md) | Monorepo packages, runtime topology, failure semantics |
| [Engine](docs/ENGINE.md) | Salience model, damping, and baselines in reference form |
| [Auth & user management](docs/AUTH-AND-USER-MANAGEMENT-SPEC.md) | Passkeys, TOTP, OAuth, step-up verification, account lifecycle |
| [Messenger plan](docs/DayFlow-Messenger-Plan.md) | Private E2EE Matrix chat, policy module, rollout gates |
| [Glance HOWTO (PDF)](docs/DayFlow-Glance-HOWTO.pdf) | User guide for the Glance assistant |
| [Admin HOWTO (PDF)](docs/DayFlow-Admin-HOWTO.pdf) | Operator guide for `/admin` |
| [Data sources](docs/DATA_SOURCES.md) | Providers, cost tiers, rate limits, attribution |
| [Self-hosting](docs/SELF_HOSTING.md) | Docker Compose deployment, hardening, backups, upgrades |
| [Security](docs/SECURITY.md) | Threat model, hardening, disclosure |
| [Privacy](docs/PRIVACY.md) | What leaves your device, and what cannot |
| [Accessibility](docs/ACCESSIBILITY.md) | WCAG 2.2 AA conformance and VPAT plan |
| [Performance](docs/PERFORMANCE.md) | Reference hardware and measured budgets |
| [Testing](docs/TESTING.md) | Unit, visual, accessibility, database, and replay suites |
| [Widget SDK](docs/WIDGET_SDK.md) | Authoring, manifest, sandbox, publishing |
| [Roadmap](docs/ROADMAP.md) | Public milestones and open decisions |
| [Market leadership plan](docs/DayFlow-Market-Leadership-Plan.md) | Launch strategy & [Young adult interest alerts](docs/Young-Adult-Interest-Alerts.md) |
| [Contributing](docs/CONTRIBUTING.md) | Non-negotiable boundaries first, then development setup |
| [Decisions (ADRs)](docs/adr/README.md) | Architecture decision records (ADR-0001 through ADR-0015) |

---

## License

Apache 2.0 for the core, forms, tokens, store, sync, connectors, messenger client, SDK, clients, and relay. Hosted sync, hosted relay, hosted AI, and premium themes are proprietary. Bundled datasets carry separate attribution — see [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

© Udoshi Deiter Collective
