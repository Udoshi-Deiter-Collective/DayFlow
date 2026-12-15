# Roadmap

Public and maintained. Source: PRD §26. Dates are targets, not commitments.

**Current status: pre-implementation.** PRD complete and under review. M0 opens January 2027.

---

## Milestones

### M0 — Foundations · Jan–Feb 2027 (8 weeks)

Monorepo, CI, tokens + palette validator, the Signal envelope, the SQLite store and migrations, the nine forms with their full visual-regression matrix, three keyless connectors (Open-Meteo, ICS, RSS), and a static board rendering real data.

**Exit:** a board renders nine forms from three live keyless connectors on web, with the palette validator and the performance harness green in CI.

### M1 — Web Alpha · Mar–May 2027 (12 weeks)

The salience engine (scoring, damping, solver), the Why overlay, pin/mute/snooze/undo, onboarding, the alert pipeline with tiers and budgets, device-direct connectors, the first 20 widgets, the hero-verdict feedback loop — **and the replay-corpus collection program.**

**Exit:** 150 alpha users · the time-to-orient benchmark running · hero precision instrumented and reporting · onboarding completion ≥ 70%.

### M2 — Desktop Beta · Jun–Aug 2027 (12 weeks)

Tauri shell, tray Glance, global hotkey, mini-board, Ambient fullscreen, the relay with OAuth custody and the full SSRF/rate-limit suite, E2EE sync, **Chronoscope**, **Lens**, Docker Compose self-host, and the first public open-source release.

**Exit:** public beta · hero precision ≥ 0.62 · third-party pentest complete · external accessibility audit complete · the documentation suite published.

### M3 — Mobile & Public Launch (v1.0 GA) · Sep–Dec 2027 (16 weeks)

React Native app, WidgetKit and Glance extensions, push delivery per tier, Plaid and Google connectors, the AI layer (Brief, anomaly copy, NL authoring), the Plus tier and billing, all 48 launch widgets, seven locales, the VPAT, and the store launch.

**Exit: v1.0 GA.** Hero precision ≥ 0.70 · alert precision ≥ 0.80 · WCAG 2.2 AA audited · all performance budgets met on R1–R4.

### M4 — Ecosystem · Jan–Mar 2028 (12 weeks)

Widget SDK v1 public, the sandbox, the marketplace with review and signing, revenue share, RTL locales, Tier-B connectors, a widget jam.

**Exit:** ≥ 120 published widgets, ≥ 25 with more than 1 k retained installs.

### M5 — Deepening · Q2 2028

Per-user adaptive salience weights (bounded ±0.08), composite widgets at depth, the seasonal review, watch and e-ink surfaces, Teams-tier discovery.

---

## Capability ladder

| | M0 | M1 | M2 | M3 | M4 |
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

● shipped · ○ behind a flag · — not present

---

## Long-lead items

Calendar-time costs, not engineering-time. **Each starts in M1 regardless of when it is needed.**

| Item | Risk |
|---|---|
| **Gmail restricted-scope CASA assessment** | Weeks to months, annual, real cost. Hard gate on mail widgets. |
| **Apple Critical Alerts entitlement** | **May be refused.** T0 is designed to work without it. |
| **Plaid production approval** | Compliance review + signed agreement |
| **Strava brand/API approval** | Per-app rate ceilings are design-relevant |
| **App Store / Play review for a widget-heavy app** | Budget two rejection cycles |
| **Replay corpus consent collection** | Months of real usage; cannot be compressed |
| **Accessibility audit + VPAT** | Scheduled M2, deliberately not M3 |

---

## Deferred, with reasons

| | Why not now |
|---|---|
| **Team / shared boards** | A different product — permissions, roles, audit, SSO. The clearest B2B wedge, and the coercion-safety constraints must be designed first, not retrofitted. Target: GA + 2 quarters. |
| **Watch / e-ink / car / TV** | Watch is a natural extension of the OS-widget renderer (M5). The rest are later. |
| **Clinical / FHIR integration** | A separate product with a separate regulatory program. The consumer product must not inherit MDR/SaMD obligations. |
| **Lifetime license** | Ongoing COGS (Plaid, AI, sync) makes it structurally unsound. A 3-year prepay at 40% off achieves the same goodwill honestly. |
| **Native iOS client** | Re-evaluate at M5 *with data*. If RN's p95 cold start or widget fidelity misses target on R4, mobile is the one place a native rewrite is justified. |

---

## Open decisions

Tracked in PRD §28. The ones with real consequences:

- **Q-2** EU + US relay regions from launch — retrofitting data residency after EU users arrive is materially harder than building it in
- **Q-5** Salience weights read-only at Studio level, editable only at Developer level
- **Q-7** Community connectors in the first-party catalog, with certification and a named maintainer each

## How to influence this

Open a GitHub Discussion. Feature requests that conflict with the boundaries in [`CONTRIBUTING.md`](CONTRIBUTING.md) §1 are closed with a pointer there — those are not roadmap decisions.
