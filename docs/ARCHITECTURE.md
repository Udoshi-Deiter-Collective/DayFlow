# Architecture

Implementation-level companion to PRD §13. Decisions are recorded in [`adr/`](adr/); this document describes the shape that resulted.

---

## Runtime topology

```
┌─────────────────── DEVICE ──────────────────┐     ┌──────── CLOUD (optional) ────────┐
│                                             │     │                                  │
│  UI thread          Engine worker           │     │  Relay (Fastify)                 │
│  ─────────          ─────────────           │     │  ├─ OAuth custody (KMS-wrapped)  │
│  React / RN   ◄───► core: derive → score    │     │  ├─ Webhook fan-in               │
│  forms        msg      → damp → solve       │     │  ├─ Rate-limit shaping           │
│  ui                                         │     │  └─ Signal ring buffer (72 h TTL)│
│      │                      │               │     │              │                   │
│      ▼                      ▼               │     │              ▼                   │
│  ┌──────────────────────────────────┐       │     │  Postgres 17 · Redis 7           │
│  │ SQLite (signals, metrics, layout)│       │     │                                  │
│  └──────────────────────────────────┘       │     │  Sync relay (zero-knowledge)     │
│      │                      │               │     │  └─ opaque CRDT blobs only       │
│  Device fetcher        Sync client          │◄───►│                                  │
│  (direct to provider)  (Yjs, E2EE)          │     │  AI service (stateless)          │
└─────────────────────────────────────────────┘     └──────────────────────────────────┘
```

**The relay is a broker, not a warehouse.** It holds credentials, shapes rate limits, and receives webhooks. Its ring buffer bridges the gap between a webhook arriving and the device next connecting — entries are deleted on delivery and hard-expire at 72 hours. It is *not* a queryable history, and no feature may depend on it being one (ADR-0008).

---

## Monorepo

```
dayflow/
├── packages/
│   ├── core/          # Pure TS. No DOM, no network, no I/O. Zero runtime deps.
│   │   ├── signals/   #   envelope, validation, normalization
│   │   ├── metrics/   #   derivation, windowing, units
│   │   ├── baseline/  #   robust statistics, cycle segmentation, MAD/IQR
│   │   ├── salience/  #   scoring + damping
│   │   ├── layout/    #   constraint solver, breakpoints
│   │   ├── rules/     #   thresholds, alert evaluation, token buckets
│   │   └── time/      #   board time, scrub projection, DST-safe windows
│   ├── forms/         # The nine forms: platform-agnostic tree + SVG/Canvas renderers
│   ├── tokens/        # Design tokens, themes, palette validator (CI gate)
│   ├── ui/            # React component library (web + desktop)
│   ├── sdk/           # Public widget SDK (Apache 2.0) + linter + harness
│   ├── connectors/    # Pure normalizers, one dir per connector
│   ├── store/         # SQLite schema, migrations, queries, retention/GC
│   ├── sync/          # Yjs docs, E2EE envelope, transport
│   └── testkit/       # Replay runner, synthetic generators, golden snapshots
├── apps/
│   ├── web/           # React 19 + Vite PWA
│   ├── desktop/       # Tauri 2 shell + Rust plugins (tray, hotkey, keychain)
│   └── mobile/        # React Native + Expo
│       ├── ios/DayFlowWidgets/    # Swift + WidgetKit
│       └── android/glance/          # Kotlin + Glance
├── services/
│   ├── relay/         # Fastify: OAuth custody, webhooks, rate shaping
│   └── ai/            # FastAPI: brief, anomaly copy, NL authoring
└── deploy/            # docker/, helm/, pinokio/
```

### Workspace status

The tree above is the target shape. What exists on disk today, after Phase 1:

- **Source today:** `packages/core` (clock + entropy ports; signals/metrics/baseline/salience/layout/rules land in Phases 2 and 4), `packages/tokens` (Lumen tokens + palette validator, Phase 1), `packages/store`, `packages/connectors`, `packages/sync` (encryption and sync engine for tasks, pages and files), `services/relay`, and `apps/web` (Phase 5).
- **README-only placeholders:** `packages/forms`, `packages/ui`, `packages/sdk`, `packages/testkit`. Each carries its charter and boundary rule but no `package.json` or `tsconfig.json` yet — pnpm ignores a directory without a `package.json`, and an input-less `tsconfig.json` would break `tsc -b`. Each gains source in the phase named in its README.
- **Intentionally absent until M2:** `apps/desktop`, `apps/mobile`, `services/`, and `deploy/`. The dependency-cruiser boundary rules created in plan 02 already name these paths so the constraint is enforced the moment the directories appear, but the directories themselves are not scaffolded in this milestone.

**Boundary rules** (enforced by `dependency-cruiser`; violations fail CI):

- `core` imports nothing from the repo and has **zero runtime dependencies**. Violating this breaks mobile and the worker sandbox simultaneously.
- `forms` may import `core` types and `tokens`; it may not import `ui`.
- `connectors` are **pure normalizers** — payload → `Signal[]`, no transport. Transport lives in the host, which is what lets the same connector run device-side or relay-side unchanged.
- No app imports another app; no package imports an app.

---

## Stack, with the rejected alternatives

| Layer | Choice | Rejected, and why |
|---|---|---|
| Shared core | TypeScript strict, no deps | *Rust/WASM core* — faster in isolation, but the WASM boundary costs more in serialization than a 60-widget scoring pass costs to compute, and it would make the open SDK far harder to contribute to |
| Desktop | **Tauri 2** | *Electron* — 120+ MB binary and 300+ MB RSS. For an app whose promise is *always open and ambient*, that footprint is a product defect, not an implementation detail |
| Mobile | React Native + Expo | *Flutter* (forks the renderer and the SDK), *fully native* (2.5× cost; revisit at M5 per Q-4) |
| OS widgets | Swift/WidgetKit + Kotlin/Glance | **Non-negotiable** — RN cannot render in a widget extension process |
| Charts | Custom `@dayflow/forms` | *Recharts / Vega / ECharts* — ~10× the bundle for capability we have explicitly banned, and they make a native widget renderer impossible |
| Relay | TypeScript + Fastify | *Laravel/PHP* (the house default) — the relay shares the Signal envelope, normalizers, and Zod schemas with the clients; duplicating those in PHP is the actual risk. Deviation recorded in ADR-0005 |
| Sync | Yjs CRDT, end-to-end encrypted, over HTTPS polling (WebSocket later) | *Last-write-wins* (loses a pin made on a phone), *OT* (server must read plaintext — incompatible with E2EE) |

---

## The mobile OS-widget constraint

Routinely underestimated, so it is called out. React Native **cannot** render inside an iOS widget extension or an Android Glance provider — separate processes, ~30 MB ceilings, no JS runtime. Therefore:

1. The main app writes a **pre-rendered form tree + resolved values** into a shared container (iOS App Group, Android `DataStore`) on every meaningful change.
2. The native extension reads it and renders with SwiftUI / Glance primitives mapped **1:1 from the nine forms**. This is tractable *only* because the renderer is declarative — arbitrary-DOM widgets would make native widgets impossible.
3. **Refresh is budgeted by the OS**, on the order of 40–70 refreshes/day. Consequences, all normative:
   - Timelines use **predicted entries** — a countdown knows its own future
   - Budget is spent on *state changes*, never clock ticks
   - Push-initiated refresh is reserved for T0/T1
   - **A widget that cannot stay correct within budget shows its as-of time** rather than appearing live

---

## Failure semantics

| Scenario | Behavior |
|---|---|
| **Offline** | Fully functional from the local store — board, scrub, lens, Why overlay all work. A global age chip states staleness. **Offline is a supported mode, not an error.** |
| **Reconnect** | Backfill applied on `observedAt`, so late data lands in its true position. Baselines recompute. |
| **Concurrent layout edits** | CRDT merge. Pins and mutes are grow-only sets — a pin made on either device survives. Positions resolve last-writer with a device tiebreak; the loser is recoverable from layout history. |
| **Clock skew** | UTC storage with original offset preserved. DST-safe window arithmetic in the user's IANA zone. Skew > 5 min is detected and warned — **silent skew corrupts both baselines and horizons**. |
| **Relay outage** | Device-fetchable connectors unaffected. Relay-dependent ones go `stalled` with the real reason. The app never blocks on the relay. |
| **AI outage** | Brief and anomaly copy unavailable; everything else unaffected. The absence is stated, not hidden behind a spinner. |
| **Migration failure** | Forward-only, versioned, idempotent, pre-migration backup. A failure rolls back and reports rather than leaving a half-migrated store. |

---

## Caches vs. truth

`signal` is the **only** source of truth. `metric_sample` and `baseline` are caches, fully rebuildable. A corrupted derivation is recovered by dropping and rebuilding, never by patching. A rebuild test asserts byte-identical output.

## Engine worker protocol

See PRD Appendix C.2 for the full message union. The shape: the UI sends `init`, `signals`, `tick`, `intent`, `lens`, `scrub`, `explain`; the worker returns `layout` (a placement **diff**, not a full tree), `metrics`, `alerts` (including **demotions**, which are always reported), `why`, and `health`.
