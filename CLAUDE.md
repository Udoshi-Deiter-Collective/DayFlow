<!-- GSD:project-start source:PROJECT.md -->
## Project

**WidgetHub**

A self-organizing, cross-platform dashboard (web PWA → Tauri desktop → React Native mobile) that replaces recency-ordered feeds with state-ordered surfaces: a living board of widgets that each answer *where does this stand, what changed, and does it need me?* The board reorganizes itself by deviation from the user's own learned baselines. No target demographic — built for universal usability, from a 14-year-old to a 79-year-old, under one control surface with progressive disclosure.

**The authoritative specification is `docs/WidgetHub-PRD.md` (ACUM-PRD-WH-001, v1.0)** — 28 sections, 96 requirements (WH-###), 38 release gates. This file summarizes; the PRD governs. The root `DESIGN.md` governs every visual surface under ADR-0013. Edit tokens in `packages/tokens/src`, run `pnpm typecheck` and `pnpm tokens:emit`, and check generated drift and palette validation. The suite in `docs/` (ENGINE, ARCHITECTURE, DATA_SOURCES, TESTING, …) carries the normative detail per subsystem, and `docs/WidgetHub-Visual-Spec.html` holds the 17 wireframe/diagram plates.

**Core Value:** **A user opens WidgetHub, looks at it for eleven seconds, learns something they did not know, closes it, and does not feel they missed anything.** Operationalized: hero-widget precision ≥ 0.70 (the top of the board is the right thing ≥ 7 times out of 10). Everything else is downstream of this number.

### Constraints

- **Tech stack**: Pure-TS `core` with zero runtime deps; React 19 + Vite PWA; custom form renderer (no charting lib); SQLite everywhere — ADRs 0001/0006, consumed not re-decided
- **Visual grammar**: Nine forms only; no pie/donut/dual-axis — ADR-0009; palette validator is a build gate
- **Privacy**: Local-first; signals never leave the device in this milestone (no relay exists yet); telemetry opt-in + DP
- **Quality gates**: ≥ 95% branch coverage on `salience`/`layout`/`baseline`/`rules`; axe zero serious/critical; perf budgets fail the build; replay corpus gates engine changes once seeded
- **Determinism**: engine is a pure function; no `Date.now()`/`Math.random()` inside — clock and entropy injected
- **Calendar**: replay-corpus consent collection and Gmail CASA start now even though their consumers land later
<!-- GSD:project-end -->

<!-- GSD:stack-start source:STACK.md -->
## Technology Stack

Technology stack not yet documented. Will populate after codebase mapping or first phase.
<!-- GSD:stack-end -->

<!-- GSD:conventions-start source:CONVENTIONS.md -->
## Conventions

Conventions not yet established. Will populate as patterns emerge during development.
<!-- GSD:conventions-end -->

<!-- GSD:architecture-start source:ARCHITECTURE.md -->
## Architecture

Architecture not yet mapped. Follow existing patterns found in the codebase.
<!-- GSD:architecture-end -->

<!-- GSD:skills-start source:skills/ -->
## Project Skills

No project skills found. Add skills to any of: `.claude/skills/`, `.agents/skills/`, `.cursor/skills/`, or `.github/skills/` with a `SKILL.md` index file.
<!-- GSD:skills-end -->

<!-- GSD:workflow-start source:GSD defaults -->
## GSD Workflow Enforcement

Before using Edit, Write, or other file-changing tools, start work through a GSD command so planning artifacts and execution context stay in sync.

Use these entry points:
- `/gsd-quick` for small fixes, doc updates, and ad-hoc tasks
- `/gsd-debug` for investigation and bug fixing
- `/gsd-execute-phase` for planned phase work

Do not make direct repo edits outside a GSD workflow unless the user explicitly asks to bypass it.
<!-- GSD:workflow-end -->



<!-- GSD:profile-start -->
## Developer Profile

> Profile not yet configured. Run `/gsd-profile-user` to generate your developer profile.
> This section is managed by `generate-claude-profile` -- do not edit manually.
<!-- GSD:profile-end -->
