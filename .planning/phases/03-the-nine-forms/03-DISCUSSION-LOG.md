# Phase 3: The Nine Forms - Discussion Log

> **Audit trail only.** Do not use as input to planning, research, or execution agents.
> Decisions are captured in CONTEXT.md — this log preserves the alternatives considered.

**Date:** 2026-12-16
**Phase:** 03-the-nine-forms
**Areas discussed:** Form gallery surface, Renderer architecture, Table twin & theme UX, Matrix & enforcement gates

---

## Form gallery surface

| Option | Description | Selected |
|--------|-------------|----------|
| Permanent /gallery route | Real route beside the inspector — permanent specimen sheet, visual-regression/axe subject, human-UAT surface | ✓ |
| Test-only harness | Forms render only in test fixtures; no user-facing route | |
| Extend the sentinel | Grow the token sheet into a combined sentinel+forms page | |

**User's choice:** Permanent /gallery route (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Fixtures + live preview | Deterministic fixtures are the normative matrix subject; separate live section binds real metric_sample data | ✓ |
| Fixtures only | First live binding waits for the Phase 5 board | |
| Live-first | Gallery renders primarily from the real store (non-deterministic) | |

**User's choice:** Fixtures + live preview (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Full enumeration | Every form × tier × data state browsable — CI screenshots what a human can inspect | ✓ |
| Curated specimens | One representative specimen per form; full matrix only as test fixtures | |

**User's choice:** Full enumeration (recommended)

---

## Renderer architecture

| Option | Description | Selected |
|--------|-------------|----------|
| SVG-first | All nine forms to SVG for v1; Canvas deferred until perf data demands | ✓ |
| Canvas-first | Raw perf headroom; blurrier diffs, parallel DOM needed for a11y | |
| Hybrid per-form | SVG for sparse forms, Canvas for dense — two paths from day one | |

**User's choice:** SVG-first (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Agnostic tree + React bindings | Pure-TS (data, tier, theme) → form tree; thin React renderer to SVG; preserves 1:1 native mapping | ✓ |
| React components directly | Each form a React component emitting SVG; bakes React into the grammar | |

**User's choice:** Agnostic tree + React bindings (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Explicit tier prop | Caller passes tier; tree builder deterministically selects ladder step from declared floors | ✓ |
| Container measurement | ResizeObserver auto-degradation; non-deterministic, feedback loops | |
| You decide | Claude's discretion | |

**User's choice:** Explicit tier prop (recommended)

---

## Table twin & theme UX

| Option | Description | Selected |
|--------|-------------|----------|
| In-place flip toggle | Keyboard-reachable toggle on every form swapping to the twin in the same footprint; lives in packages/forms | ✓ |
| Table in detail view only | Twin in per-widget detail view — Phase 5 scope, not verifiable this phase | |
| Side-by-side in gallery | Verifies parity but no reusable per-form affordance | |

**User's choice:** In-place flip toggle (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Form's full data, as text | Lossless: series values with units/periods, comparator, deltas, staleness/confidence/provisional as text | ✓ |
| Summary rows only | Compact digest; chart-visible values would be unreachable as text | |

**User's choice:** Form's full data, as text (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| App-level switcher + system default | prefers-color-scheme default; manual override among 4 themes persists in localStorage | ✓ |
| Gallery-local control | Theme switching only inside the gallery | |
| You decide | Claude's discretion | |

**User's choice:** App-level switcher + system default (recommended)

---

## Matrix & enforcement gates

| Option | Description | Selected |
|--------|-------------|----------|
| Structured matrix | Full coverage where dimensions interact, documented pruning where independent | ✓ |
| Full cross-product | Every combination; thousands of baselines, churn on any token change | |
| You decide | Researcher/planner propose with CI-time measurements | |

**User's choice:** Structured matrix (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Color-matrix transform at capture | Brettel/Viénot matrices as SVG/CSS filter at screenshot time; numeric OKLab gate stays | ✓ |
| Numeric-only validation | Palette validator only; misses non-palette pixel regressions | |

**User's choice:** Color-matrix transform at capture (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Type-required + GritQL backstop | comparator required in quantitative form input types; GritQL plugin backstops escape hatches | ✓ |
| GritQL linter only | Types allow omission; lint suppression could ship it | |

**User's choice:** Type-required + GritQL backstop (recommended)

| Option | Description | Selected |
|--------|-------------|----------|
| Ship it now | Hero figure as tenth renderable with its own matrix row; Phase 5 only places it | ✓ |
| Defer to Phase 5 | Forms package ships only the nine forms | |

**User's choice:** Ship it now (recommended)

---

## Claude's Discretion

- Staleness/confidence computation placement (lean: caller computes via injected Clock)
- Form-tree node schema, SVG a11y semantics, legibility-floor values per form/tier
- Number formatting, texture/dash implementation, label layout mechanics
- Gallery IA, fixture data design, live-preview stream selection, baseline storage workflow

## Deferred Ideas

- Canvas renderer (revisit on Phase 4 perf data)
- "Exactly one hero per view" invariant → Phase 5
- Manifest schema consuming comparator types → Phase 8
- Larger detail-view table → Phase 5
