# Testing

```bash
pnpm test              # everything
pnpm test:core         # engine unit + property tests
pnpm test:forms        # visual regression matrix
pnpm test:connectors   # golden payloads + failure matrix
pnpm test:e2e          # Playwright (web, desktop) / Maestro (mobile)
pnpm test:a11y         # axe-core across routes and widgets
pnpm test:perf         # budgets on R1/R4
pnpm test:replay       # the replay corpus — engine changes only
pnpm check             # lint + typecheck + production bundle build
```

> **`npx vite build` is stricter than `tsc --noEmit`.** `pnpm check` runs both. Always.

---

## Strategy

| Layer | Approach | Gate |
|---|---|---|
| **`core` (engine)** | Pure-function units + property-based (fast-check) + the replay corpus | **≥ 95% branch** on `salience`, `layout`, `baseline`, `rules` |
| **Determinism** | Same signal history + same profile → **byte-identical layout on every platform** | Cross-platform golden-layout test. Divergence is a Sev-2. |
| **Forms** | Visual regression: every form × 5 tiers × 2 themes × 3 CVD simulations × reduced-motion | A new form cannot merge without its full matrix |
| **Connectors** | Golden-payload fixtures + failure matrix (401/403/429/5xx/malformed/empty/skew) | Certification checklist complete |
| **Store** | Migration round-trip, idempotent upsert, retention/GC, corruption recovery | — |
| **Sync** | Multi-device CRDT convergence, offline-then-merge, revocation, key rotation | Convergence proven for 3 devices × 200 random operation orders |
| **Clients** | Vitest + Testing Library; Playwright / Maestro | Top 20 journeys green on every platform |
| **Accessibility** | axe in CI + manual AT audit per release | Zero serious/critical + manual sign-off |
| **Performance** | Instrumented CI on R1 and R4 | **Hard budget ceilings fail the build** |
| **Security** | gitleaks, SAST, dependency audit, SSRF suite, prompt-injection red team | Zero high/critical |
| **Localization** | Pseudo-locale truncation, ICU validation, readability check | No clipped strings |

**Phase-1 scope of the visual and a11y suites.** Until `@widgethub/forms` exists (Phase 3), the
visual-regression subject is the token sheet in `apps/web/src/sentinel/`: 4 theme surfaces x 2
motion settings = 8 baselines. The size-tier and pixel-wise CVD dimensions of the forms matrix are
owned by Phase 3; in Phase 1, CVD separation is validated numerically in OKLab by
`pnpm validate:palette`, which is a stricter check than a pixel diff. Baselines are generated inside
`mcr.microsoft.com/playwright:v1.66.0-noble` so local and CI rendering match.

---

## The replay corpus — the most important test asset

A curated set of **consented, anonymized, multi-month signal histories** across the five usage archetypes, with **human-labeled "what should have been at the top" annotations per day.**

Every engine change replays against it and reports, as a diff:

- **Hero precision** — the fraction of days where the engine's top widget matched the human label
- **Reflow churn** — moves per board per day
- **Alert precision** and **false-interrupt rate**

**This is the only way to change salience weights safely.** Without it, weight tuning is guesswork validated by vibes, and the engine regresses silently while every unit test stays green.

Two things about the corpus that are easy to get wrong:

1. **It is an M1 deliverable, not an M4 one.** Collecting consented histories takes months of calendar time and cannot be compressed later.
2. **Its consent is separate from telemetry consent** — explicitly consented, compensated, revocable, with its own flow. The telemetry toggle does not cover it.

```bash
pnpm test:replay                      # full corpus, reports the metric diff
pnpm test:replay --archetype=operator # one archetype
pnpm test:replay --profile=./candidate-weights.json
```

**Gate: no hero-precision regression greater than 3 points.**

---

## Required engine test cases

These exist because each protects a property that is easy to break and hard to notice:

| Test | Protects |
|---|---|
| **Late arrival** | A 48 h-late transaction lands on its true date and does **not** register as a new anomaly |
| **Anti-filter-bubble** | A > 2.5σ deviation surfaces even on a widget with floor-level affinity |
| **Focus lock** | No reflow commits with pointer inside / focus within / scroll < 400 ms / foreground < 1.5 s |
| **Hysteresis** | A widget oscillating ±0.05 around a threshold never changes tier |
| **Move budget** | ≤ 3 moves/board/hour; T0 exempt and uncharged |
| **Always-a-hero** | A board with max S = 0.4 still renders a Hero |
| **Provisional baseline** | No alert above T2 fires from < 7 in-segment observations |
| **Gap integrity** | Interpolation never bridges a gap > 2× cadence; scrub renders a ghost state |
| **No-new-numbers** | Every numeral in AI output is present in the input fact set |
| **Stale exposure** | Zero widget-hours rendering a stale value without an age chip |
| **Rebuild equivalence** | Dropping and rebuilding `metric_sample` + `baseline` from `signal` is byte-identical |

## Fixtures

```
packages/connectors/<name>/__fixtures__/
  ok.json  empty.json  malformed.json  rate-limited.json  late-arrival.json  skewed-clock.json
```

Every connector ships all six. `pnpm test:connectors --connector=<name>` runs its matrix.

## CI

Required on every PR: lint · typecheck · **production bundle build** · unit · integration · E2E · a11y · performance · palette validator · security. Plus the replay corpus when `packages/core/salience` or `packages/core/layout` changed.

Release trains: **web weekly, desktop biweekly, mobile every 3 weeks** (store review latency). Feature flags for anything user-visible; staged rollout 5% → 25% → 100% with automatic rollback on crash-rate or error-rate regression.
