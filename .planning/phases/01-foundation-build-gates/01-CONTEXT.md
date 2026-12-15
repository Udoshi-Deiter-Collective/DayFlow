# Phase 1: Foundation & Build Gates - Context

**Gathered:** 2026-12-14
**Status:** Ready for planning

<domain>
## Phase Boundary

The repository skeleton plus its three enforcement gates — nothing else. Deliverables:

1. **Monorepo with enforced package boundaries** (FOUND-01) — `packages/core` has zero runtime deps and no DOM/network/I/O; `forms` may import `core` types and `tokens` but never `ui`; connectors are pure normalizers; no app imports an app. Violations fail CI with a named boundary violation.
2. **Lumen tokens + palette validator as a build gate** (FOUND-02) — a raw color value, non-token reference, or contrast-failing pair fails the build, independently on all four theme surfaces (2 light + 2 dark).
3. **Full CI suite on every PR** (FOUND-03) — lint, typecheck, production bundle build, unit, visual regression, a11y, and performance suites; a perf-budget breach on reference hardware **fails** the build, never warns.

No widgets, no signals, no engine, no board UI. The phase goal is a repository that refuses violations of its own architecture before a single widget exists.

</domain>

<decisions>
## Implementation Decisions

### Toolchain
- **D-01: Biome is the single linter and formatter.** One Rust tool covers the lint and format CI gates. Chosen over ESLint+Prettier with eyes open: the custom-rule ecosystem is younger, and the project accepts that trade.
- **D-02: Turborepo is the build orchestrator** over pnpm workspaces — task graph + content-hash caching so the 7-suite CI stays fast as packages multiply. Remote cache optional later; no framework buy-in.
- **D-03: Packages build and type-check via tsc project references (`tsc -b`).** Root typecheck is incremental; declaration maps keep go-to-def working. `apps/web` bundles with Vite. `core`'s plain tsc output runs directly in Node for CI replay (ADR-0001 consequence).
- **D-04: All bespoke gates are Biome GritQL plugins.** When the SDK manifest linter, comparator-omission rejection (FORM-02), and similar custom rules arrive in later phases, they are written as GritQL plugins — all-in on Biome, no second lint framework. If a future gate proves inexpressible in GritQL, that is an escalation (new decision needed), not a silent ESLint addition. Phase 1 should validate the GritQL plugin mechanism works (a trivial plugin wired into the lint gate is sufficient proof).

### Claude's Discretion
- **CI platform & perf-budget strategy** — GitHub Actions is the assumed platform (PRD references it; repo lives on GitHub). How the Phase-1 perf gate works before any UI exists is open: bundle-size ceilings (web main < 180 KB gzip per PERFORMANCE.md) are measurable from day one; benchmark/reference-hardware strategy may be scaffolded with hard gates added as measurable surfaces land. Breach-fails-build semantics are non-negotiable for whatever is measured.
- **Visual-regression & a11y harness choice** — Playwright screenshots vs Storybook+service vs other. Also what seeds these suites in Phase 1 so they run green on every PR before the nine forms exist (Phase 3) — a sentinel component/token sheet is acceptable.
- **Token source format & codegen** — W3C DTCG JSON vs TS-first; how tokens emit CSS custom properties + typed TS exports. All four theme surfaces (2 light + 2 dark) must exist in token form in Phase 1 because FOUND-02's success criterion validates each surface independently.
- **Repo hygiene** — Node/pnpm version pinning (corepack/packageManager field), commit hooks, PR template, branch protection expectations.

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Monorepo, boundaries & stack
- `docs/ARCHITECTURE.md` — monorepo layout (the package tree to scaffold), boundary rules enforced by dependency-cruiser, stack table with rejected alternatives
- `docs/adr/README.md` — all 10 ADRs; Phase-1-critical: ADR-0001 (pure-TS core, zero runtime deps, dependency-cruiser enforcement), ADR-0006 (custom form renderer — no charting lib ever enters the dep tree), ADR-0009 (banned forms)
- `docs/WidgetHub-PRD.md` §13 (stack & monorepo, boundary rules ~line 1296), §22 (quality strategy, CI, Definition of Done), Appendix A: WH-013 (core purity gate), WH-023 (palette validator gate), WH-132 (perf budgets gate)

### Design tokens & palette validator spec
- `docs/DESIGN_SYSTEM.md` — Lumen: four color jobs, categorical slot hex values (light+dark), ink/chrome values, **normative palette rules §"Normative palette rules"** (the validator spec: lightness band, chroma floor, adjacent-pair CVD ΔE ≥ 8 OKLab×100, normal-vision ΔE ≥ 15, contrast, four-surface independence), theming constraints (what a theme may/may not change)

### CI suites & budgets
- `docs/TESTING.md` — strategy table (tool choices: Vitest, Playwright, axe, fast-check, gitleaks), §CI (required suites per PR)
- `docs/PERFORMANCE.md` — reference hardware R1–R5, budget table (hard ceilings incl. web main bundle < 180 KB gzip), CI suite composition
- `docs/CONTRIBUTING.md` — contribution standards and non-mergeable boundaries

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- None — docs-first repo, zero code. Phase 1 creates the first code.

### Established Patterns
- `pnpm` is already normative in docs (`pnpm test:replay`, `pnpm test:connectors --connector=<name>` in TESTING.md) — script naming in Phase 1 should anticipate these conventions.
- PRD §13.2 places palette validation under `scripts/` and tokens+validator under `packages/tokens`; both appear in the canonical tree — honor that split (validator logic lives with tokens; `scripts/` holds the CI entrypoints).
- House standards (user CLAUDE.md): TypeScript strict, no `any`, named exports only, conventional commits, Apache 2.0.

### Integration Points
- Phase 2 (signals/store) and Phase 3 (forms) packages slot into the scaffolded `packages/` tree; the boundary rules and CI gates built here are what those phases build *under*.
- The visual-regression and perf suites seeded here receive their real content in Phase 3 (form matrix) and Phase 4 (engine tick benchmark).

</code_context>

<specifics>
## Specific Ideas

- FOUND-02 success criterion is explicit: the palette validator runs **on all four theme surfaces independently** — so Phase 1 must define token sets for both light and both dark themes, not a single default pair.
- FOUND-03 requires every suite green on PRs *now* — suites whose real subjects arrive later (visual-reg, a11y, perf) need legitimate Phase-1 seeds, not skipped/stub jobs that report green without asserting anything.
- Boundary violations must fail CI **with a named violation** (roadmap success criterion 1) — dependency-cruiser rule names should be descriptive enough to read as the error message.

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope.

</deferred>

---

*Phase: 01-foundation-build-gates*
*Context gathered: 2026-12-14*
