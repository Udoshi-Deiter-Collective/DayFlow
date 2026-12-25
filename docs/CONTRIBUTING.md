# Contributing to DayFlow

Read section 1 before you read section 2. The boundaries matter more than the build commands.

---

## 1. What we will not merge

DayFlow aggregates a person's calendar, location, finances, health, and message metadata in one place. That aggregation is the product's value and its principal hazard — a breach or a misuse here is not an email list, it is a dossier.

The following are **non-mergeable**. A PR implementing one is closed, not revised. This is not a review preference; it is the project's boundary.

| # | Not merged | Includes |
|---|---|---|
| 1 | **Surveillance of another person** | Partner location tracking, employee monitoring, covert child monitoring, any widget whose purpose is observing someone who is not the account holder |
| 2 | **Covert operation** | Hidden modes, icon hiding, disguised app names, silent-launch, undisclosed background collection |
| 3 | **Biometric identification** | Face recognition, voice identification, gait analysis, named-person search of anyone |
| 4 | **Authenticated scraping** | Credential-based bank scraping, session-cookie harvesting, automating someone's logged-in session to work around a missing API *(see [ADR-0016](adr/README.md#adr-0016): even the narrow Glance pilot requires documented platform authorization, keeps experimental extension code out of this repo, and forbids session cookies or external credentials)* |
| 5 | **Engagement mechanics** | Streaks with loss framing, variable-ratio rewards, artificial scarcity, badge inflation, infinite scroll, notifications sent to retrieve a user rather than inform them |
| 6 | **Dark patterns** | Pre-checked consent, confirm-shaming, a deletion flow longer than signup, cancellation harder than subscription |
| 7 | **Protected-characteristic inference** | Deriving health conditions, pregnancy, sexual orientation, religion, or immigration status from signal patterns — including for "helpful" suggestions |

Two further rules follow from these:

- **No new chart types.** DayFlow ships nine fixed forms (`DESIGN.md`). A widget composes from them; it does not invent. Pie charts, donuts, and dual-axis charts are permanently out (ADR-0009).
- **No naked numbers.** Every quantitative widget declares a comparator. The SDK linter enforces it and review rejects omissions.

If you believe a boundary is wrong, open a discussion — not a PR. Changing one requires an ADR.

---

## 2. Getting set up

**Prerequisites:** Node 24 LTS, pnpm 9+, Rust stable (desktop only), Xcode 16+ / Android Studio (mobile only), Docker (relay only).

```bash
git clone https://github.com/Udoshi-Deiter-Collective/DayFlow && cd dayflow
pnpm install
pnpm dev            # web client against keyless connectors — no credentials needed
pnpm dev:desktop    # Tauri shell
pnpm dev:mobile     # Expo dev client
pnpm test           # full suite
pnpm check          # lint + typecheck + production bundle build
pnpm run ci         # the same sequence the PR gate runs, stopping at the first failure
```

Use `pnpm run ci` (with `run`): pnpm reserves the bare `ci` verb for its own install command, so
`pnpm ci` would not invoke our gate runner.

`pnpm dev` works with **no credentials**. The keyless connectors (weather, solar, ICS, RSS) populate a real board, which is deliberate: a contributor should be productive before touching a provider key.

---

## 3. Package boundaries

Enforced by `dependency-cruiser` in CI. Violations fail the build.

| Package | May import | Must not |
|---|---|---|
| `core` | nothing from the repo | have any runtime dependency — it runs in a worker, on mobile, and in Node |
| `forms` | `core` types, `tokens` | import `ui` |
| `connectors` | `core` types | contain transport code — connectors are pure normalizers |
| `ui` | `core`, `forms`, `tokens` | — |
| any app | packages only | import another app |

The connector rule is the one people trip on: a connector transforms a provider payload into `Signal[]` and nothing else. Transport lives in the host, which is what lets the same connector run device-side or relay-side unchanged.

Run `pnpm boundaries` locally before pushing. Each rule has a name, and the name is the error you
will see — for example `error core-no-runtime-deps: packages/core/src/x.ts -> node_modules/zod`.
The rules live in `tools/boundary-rules.cjs`; `tools/boundary-fixtures/` is a deliberately broken
tree that proves each one still fires. **Adding a rule without adding its fixture fails
`tools/boundaries/boundary-gate.test.mjs`.**

---

## 4. Definition of Done

Items 1 through 8 below are now **mechanically checked on every PR** by the jobs in
[`.github/workflows/ci.yml`](../.github/workflows/README.md); a breach fails the merge rather than
warning. The required-check names a maintainer configures once a remote exists are in
[`.github/BRANCH_PROTECTION.md`](../.github/BRANCH_PROTECTION.md). Run `pnpm ci` to reproduce the gate
locally.

A change is done when all of the following hold. CI checks most of them; the last one is yours.

- [ ] Tests pass at required coverage (≥ 95% branch on `salience`, `layout`, `baseline`, `rules`)
- [ ] `pnpm check` clean — note that the production bundle build is **stricter than `tsc --noEmit`**; run both
- [ ] axe-core reports zero serious/critical violations
- [ ] Performance budgets hold (`docs/PERFORMANCE.md`)
- [ ] Palette validator passes if tokens changed
- [ ] **Replay corpus shows no hero-precision regression > 3 points if the engine changed**
- [ ] Strings externalized, ICU-formatted, reviewed for reading level (9th grade; 7th for alerts)
- [ ] `docs/` updated in the same PR
- [ ] An ADR written if the decision is architectural
- [ ] **A human has looked at the rendered result on at least two platforms**

---

## 5. Adding a connector

Work through `docs/DATA_SOURCES.md` and the §15.4 certification checklist in the PRD. The items people underestimate:

- `observedAt` must be **when the fact was true**, not when you fetched it. Analytics and baselines read `observedAt`; only "new since I last looked" reads `ingestedAt`. Getting this backwards produces phantom anomalies on every late-arriving transaction.
- Supply a stable `upstream_id` (or a deterministic content hash) so re-fetching a window is idempotent.
- Test the failure matrix: 401, 403, 429, 5xx, malformed body, empty window, clock skew.
- Record the license, attribution requirement, rate ceiling, and estimated cost per user per month.
- **Justify in writing why it is not device-direct.** The relay is a last resort, not a default.

## 6. Adding a widget

Start from `npx create-dayflow-widget`. The manifest fields that are release gates, not metadata: `comparator`, `a11y.summaryTemplate`, `a11y.tableColumns`, `scopes` (least-privilege, plain language), `privacy`. A widget that cannot be summarized in one spoken sentence is doing too much.

## 7. Conventions

- **Commits:** Conventional Commits — `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `perf:`, `ci:`
- **Branches:** `feature/`, `fix:`, `chore/` + short description
- **DCO sign-off required** on every commit (`git commit -s`)
- TypeScript strict; **no `any`** — use `unknown` and narrow; named exports only
- **Lint and format are one tool: Biome** (`pnpm lint` / `pnpm format`). There is no ESLint and no
  Prettier in this repo, and adding one requires an ADR (D-01).
- **Bespoke gates are Biome GritQL plugins** in `tools/grit/`, registered in `biome.json` under
  `plugins`. A gate that cannot be expressed in GritQL is an escalation requiring a new decision,
  not a second lint framework (D-04).
- Immutability — return new objects, never mutate inputs
- Files 200–400 lines typical, 800 maximum
- Comments explain *why*; the code explains *what*

## 8. Review

Two maintainers hold merge rights; no single-maintainer bus factor on a project holding people's financial connections. Expect review within 3 working days. Any PR touching `finance.*`, `health.*`, `email.*`, or `location.*` scopes gets a second reviewer and a security pass.

See also [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).
