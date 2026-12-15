# Phase 1: Foundation & Build Gates - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-14
**Phase:** 01-foundation-build-gates
**Areas discussed:** Toolchain picks

---

## Gray Area Selection

| Option | Description | Selected |
|--------|-------------|----------|
| Toolchain picks | Linter/formatter and build orchestrator — PRD requires the gates but never names the tools | ✓ |
| CI & perf-budget strategy | Hosted vs self-hosted runners; what the perf gate measures in Phase 1 | |
| Visual-reg & a11y harness | Playwright screenshots vs Storybook+Chromatic; Phase-1 suite seed | |
| Tokens & palette validator | Token source format; four theme surfaces in Phase 1 | |

**User's choice:** Toolchain picks only — the other three areas delegated to Claude's discretion.

---

## Toolchain picks

### Q1: Linter/formatter stack

| Option | Description | Selected |
|--------|-------------|----------|
| ESLint 9 + Prettier (Recommended) | Mature custom-rule ecosystem for future SDK/comparator gates; slower but cacheable | |
| Biome | One fast Rust tool for lint+format; custom rules via GritQL younger | ✓ |
| Biome format + ESLint lint | Hybrid; two configs | |

**User's choice:** Biome
**Notes:** Chosen against the recommendation, with the custom-rule trade-off explicitly surfaced.

### Q2: Build orchestrator

| Option | Description | Selected |
|--------|-------------|----------|
| Turborepo (Recommended) | Thin task-graph + content-hash caching over pnpm workspaces | ✓ |
| Nx | Richer graph, generators, built-in boundaries; heavier lock-in | |
| Plain pnpm -r | Zero tooling, no caching | |

**User's choice:** Turborepo

### Q3: Package build/type-check strategy

| Option | Description | Selected |
|--------|-------------|----------|
| tsc project references (Recommended) | tsc -b per package, incremental root typecheck, declaration maps; core output runs in Node for replay | ✓ |
| Source-direct, no package builds | Vite/Vitest consume TS source; boundaries lean on dependency-cruiser alone | |
| tsup per package | esbuild-fast bundles; config per package, unneeded dual-format | |

**User's choice:** tsc project references

### Q4 (follow-up): Home for future bespoke gates (SDK linter, comparator rejection)

| Option | Description | Selected |
|--------|-------------|----------|
| Bespoke CLI checkers (Recommended) | Standalone tools per package, like the palette validator; no lint-framework coupling | |
| Biome GritQL plugins | Everything inside Biome; younger plugin API | ✓ |
| Scoped ESLint later | Minimal ESLint only in packages/sdk when needed | |

**User's choice:** Biome GritQL plugins — all-in on Biome. CONTEXT.md adds: inexpressible gates escalate to a new decision, never a silent second lint tool; Phase 1 should prove the plugin mechanism with a trivial wired-in plugin.

---

## Claude's Discretion

- CI platform & perf-budget strategy (GitHub Actions assumed; Phase-1 perf gate = bundle ceilings measurable now, benchmark scaffolding)
- Visual-regression & a11y harness choice and Phase-1 suite seeds
- Token source format & codegen (all four theme surfaces required in Phase 1 regardless)
- Repo hygiene: Node/pnpm pinning, commit hooks, PR template

## Deferred Ideas

None — discussion stayed within phase scope.
