# Phase 3: The Nine Forms - Context

**Gathered:** 2026-12-16
**Status:** Ready for planning

<domain>
## Phase Boundary

`@widgethub/forms` — the closed nine-form visual grammar, end to end. Deliverables:

1. **Platform-agnostic form tree + SVG renderer** (FORM-01, FORM-03) — pure-TS tree builder `(data, tier, theme) → declarative form tree` in `packages/forms` with a thin React renderer walking the tree to SVG, per the DESIGN_SYSTEM.md mark specs. Pie, donut, and dual-axis are absent from the form union — not implementable (ADR-0009).
2. **The hero figure as the tenth renderable** — ≥ 48 px single number, mandatory comparator, its own matrix row. The "exactly one per view" invariant stays board-scope (Phase 5).
3. **Degradation ladder** (FORM-04) — driven by an explicit tier prop; the tree builder deterministically selects the ladder step from declared legibility floors, terminating at the 2×1 stat tile (≈ 148 × 72 px).
4. **Staleness & confidence treatments** (FORM-05) — age chip + 60% opacity beyond 2× expected cadence; forecast texture/dashed-data-line treatment; error and provisional states per DESIGN_SYSTEM §Confidence & staleness.
5. **Table twins** (FORM-06, A11Y-01) — keyboard-reachable in-place flip toggle on every form, same footprint, lossless text rendering of everything the form encodes.
6. **Four-theme switching** (FORM-07) — app-level switcher, system-preference default, localStorage persistence.
7. **Comparator gate** (FORM-02) — required field in quantitative form input types + GritQL lint backstop.
8. **`/gallery` route** in `apps/web` — full-enumeration specimen sheet; the visual-regression and axe subject, the human-UAT surface, plus a live-data preview section bound to the Phase 2 store.
9. **Structured visual-regression matrix** (tiers × themes × CVD × reduced-motion) with CVD via color-matrix transform at capture.

Not in this phase: the board/solver (tier values come from the caller), salience scoring (Phase 4), widget manifests (Phase 8), alerts, any charting library (ADR-0006).

</domain>

<decisions>
## Implementation Decisions

### Gallery surface
- **D-01: Permanent `/gallery` route** in `apps/web` beside the inspector — the permanent specimen sheet, the visual-regression and axe subject, the human-UAT surface, and later the widget-developer reference. Mirrors the Phase 2 inspector pattern.
- **D-02: Fixtures + live preview.** Deterministic fixture specimens are the normative subject for the matrix and axe. A separate live section binds real `metric_sample` data from the Phase 2 store — proving forms-on-real-data early without making the matrix depend on network state. (Roadmap dependency stays Phase 1; the live section is additive, not load-bearing.)
- **D-03: Full enumeration browsable** — every form × size tier × data state (normal, forecast, stale, error, provisional) is visible on the gallery. What CI screenshots is what a human can inspect.

### Renderer architecture
- **D-04: SVG-first for v1.** All nine forms render to SVG: crisp pixel-diff baselines, inspectable DOM, mark specs (2 px round-cap lines, surface rings, texture fills, solid hairlines) map directly. Canvas remains a later optimization if Phase 4's 60-widget perf data demands it — record this as a note within ADR-0006's frame, not a new ADR.
- **D-05: Platform-agnostic form tree + React bindings.** `packages/forms` core is pure TS with zero React/DOM: `(data, tier, theme) → form tree`. A thin React renderer walks the tree to SVG. Keeps PRD §13.4's 1:1 native-renderer mapping honest and the tree unit-testable without a browser.
- **D-06: Degradation via explicit tier prop.** The caller passes the size tier; the tree builder deterministically selects the ladder step from each form's declared legibility floors. Pure, replay-testable, and exactly how solver constraint C6 (PRD §7.5) will drive it in Phase 4/5. No ResizeObserver, no layout feedback loops.

### Table twin & theme UX
- **D-07: In-place flip toggle.** Every rendered form carries a keyboard-reachable toggle (visible affordance + shortcut) swapping the form face for its table twin in the same footprint. Self-contained in `packages/forms` — works in the gallery now, on the board later. Phase 5's detail view adds a larger table on top; it does not replace this.
- **D-08: Twin is lossless.** The table twin renders exactly what the form encodes as text: series values with units and periods, the comparator, deltas, and staleness/confidence/provisional states in words ("as of 2 h ago", "forecast", "provisional"). No value reachable only through a chart, color, or tooltip (ACCESSIBILITY.md); raw series available where smoothing is disclosed (PRD §16).
- **D-09: App-level theme switcher.** Default follows `prefers-color-scheme` (picking the default light or dark theme); manual override among all four themes persists in `localStorage`. Visible in the gallery/inspector header; the sentinel's dev-only ThemeSwitcher consumes the same mechanism.

### Matrix & enforcement gates
- **D-10: Structured visual-regression matrix.** Full coverage where dimensions interact, pruned where independent: every form × tier × theme as the core grid; all data states on one reference tier; CVD simulations on the reference tier per theme (color is tier-independent); reduced-motion only where motion exists. The matrix policy is a documented artifact with named rationale per pruning — satisfies success criterion 1 without thousands of churn-prone baselines.
- **D-11: CVD via color-matrix transform at capture.** Standard Brettel/Viénot simulation matrices applied as an SVG/CSS filter on the gallery at screenshot time — deterministic, pixel-diffable, zero product runtime cost. The numeric OKLab palette gate from Phase 1 stays; this catches what pixels alone can (missing texture fills, dropped direct labels). ADR-0011's slots 4–5 tritanopia exemption governs; any other CVD failure still fails globally.
- **D-12: Comparator gate is type-required + GritQL backstop.** `comparator` is a required field in every quantitative form's input type — omission fails typecheck (same philosophy as WH-022's "absent from the union"). The Phase-1-decided Biome GritQL plugin backstops escape hatches (casts, spreads, `comparator: undefined`). Phase 8's manifest schema inherits these types.
- **D-13: Hero figure ships now** as the tenth renderable in `packages/forms` with its own matrix row (48/64 px scale, proportional figures, comparator mandatory). Phase 5 only places it.

### Claude's Discretion
- Staleness/confidence computation placement — lean: the caller computes display state via the injected `Clock` and forms receive it as input (determinism rule: no ambient `Date.now()` in the tree builder)
- Form-tree node schema and renderer walk mechanics; SVG accessibility semantics (role/aria strategy for marks vs leaning on the twin)
- Exact legibility-floor values per form per tier; what each form shows at each tier within PRD §7.5's content obligations
- Auto-compact number formatting (`1,284` / `12.9K` / `$4.2M`) implementation; `tabular-nums` application in table twins
- Texture-fill and forecast-dash implementation details; legend/direct-label layout mechanics (labels never clipped)
- Gallery information architecture and navigation; fixture data design (should exercise every `SignalValue` kind Phase 2's D-02 established)
- How the live preview section selects metric streams from the store
- Matrix baseline storage/update workflow within the existing Playwright pinned-container harness

</decisions>

<canonical_refs>
## Canonical References

**Downstream agents MUST read these before planning or implementing.**

### Form grammar & visual spec (the normative subject of this phase)
- `docs/DESIGN_SYSTEM.md` — THE spec this phase implements: nine forms table, form-selection rules, color jobs + categorical slots, normative palette rules (incl. the ADR-0011 exemption scope), mark specs, labeling rules, degradation ladder, confidence & staleness treatments, type/space/motion
- `docs/WidgetHub-PRD.md` §8.1–8.8 — forms, selection rules, Lumen color system, mark specs, degradation ladder, confidence/staleness encoding, typography/spacing/motion
- `docs/WidgetHub-PRD.md` §7.5 — the five size tiers table (grid spans, content obligations) and solver constraint C6 that D-06's tier prop serves
- `docs/WidgetHub-PRD.md` §10.1 — `a11y.tableColumns` manifest hook the twin types must anticipate; §16 (~line 1639) — smoothing disclosed, raw series in table view
- `docs/WidgetHub-PRD.md` Appendix A — WH-020..032 gate table (which criteria are M **Gate** vs M)
- `docs/WidgetHub-Visual-Spec.html` — the wireframe/diagram plates
- `docs/adr/README.md` — ADR-0006 (custom renderer; rejected Recharts/Vega/ECharts), ADR-0009 (banned forms), ADR-0011 (tritanopia slots 4–5 exemption), ADR-0001 (core purity), ADR-0003 context (native renderer the agnostic tree serves)

### Accessibility & testing
- `docs/ACCESSIBILITY.md` — table-twin rule: no value reachable only through a chart, color, or tooltip
- `docs/TESTING.md` — forms matrix row (every form × 5 tiers × 2 themes × 3 CVD × reduced-motion), the Phase-1 visual-suite scope note this phase supersedes, CI job table (`visual` job subject expands from sentinel to gallery)
- `docs/PERFORMANCE.md` — hard budget ceilings; the 180 KB gzip web main-bundle ceiling applies with forms + gallery included

### Existing substrate
- `packages/forms/README.md` — package charter + boundary (may import `core` types and `tokens`, never `ui`)
- `packages/tokens/src/` — Lumen tokens (4 theme surfaces), codegen, validator
- `docs/DATA_SOURCES.md` — Open-Meteo CC-BY attribution rendering obligation (recorded in Phase 2 for Phase 3/8)
- `.planning/phases/01-foundation-build-gates/01-CONTEXT.md` — toolchain decisions (Biome/GritQL D-04, Turborepo, tsc -b, single-writer rule)
- `.planning/phases/02-signals-store-keyless-data/02-CONTEXT.md` — store decisions; D-02 broad metric variety forms inherit

</canonical_refs>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/tokens` — four validated theme surfaces, CSS custom-property codegen, palette validator + `scripts/scan-raw-colors.mjs`; every gallery/forms color must be a token
- `apps/web/src/sentinel/ThemeSwitcher.tsx` + `TokenSheet.tsx` — existing theme mechanism and the current visual-regression subject (4 surfaces × 2 motion in the pinned Playwright container); D-09 promotes the mechanism, Phase 3 expands the visual subject
- `apps/web/src/inspector/` — route pattern to mirror for `/gallery`; `useStoreHost.ts` + `db-client.ts` are the binding path for D-02's live preview; `format.ts` has formatting utilities
- `packages/core` — `time/clock.ts` `Clock` port (staleness computation input), `metrics`/`baseline`/`signals` types the form input types should reference
- Biome GritQL plugin mechanism — validated in Phase 1 (ambient-clock plugin); D-12's comparator backstop follows the same pattern

### Established Patterns
- `packages/forms` is README-only (no `package.json`/`tsconfig.json`) — this phase creates it; dependency-cruiser rules from plan 01-02 already name its boundaries (`forms` → `ui` fails CI)
- CI jobs are named, SHA-pinned, non-bypassable; the `visual` job exists and its subject grows — same pattern as Phase 2 activating `integration`
- Single-writer rule: one plan owns all shared-file writes (`pnpm-lock.yaml`, root tsconfig references, `ci.yml`) so later waves parallelize conflict-free
- tsc project references (`tsc -b`); `npx vite build` stricter than `tsc --noEmit` — run both

### Integration Points
- Forms consume `metric_sample`-shaped data (core types); live preview reads via the store-host worker client
- Phase 4's solver drives the tier prop (constraint C6); Phase 5's board renders forms and places the hero figure; Phase 8 manifests declare `forms[]` ladders and inherit the comparator-required types
- The visual/a11y/perf CI gates from Phase 1 are what this phase builds under — gallery joins the axe route set and the bundle ceiling

</code_context>

<specifics>
## Specific Ideas

- The arc meter's unfilled track is **a lighter step of the same ramp, never gray** — called out twice in the spec; treat as a named test case
- "A stale number must never render as if current" is the **highest-severity visual defect class** in the product — staleness states deserve first-class fixtures, not afterthoughts
- Status colors are fixed and never themed; **text never wears the data color** (identity comes from a mark beside the text)
- **No motion ever loops**; one easing curve `cubic-bezier(0.2, 0, 0, 1)`; 150/220/320 ms tiers
- Proportional figures on hero and stat-tile values; `tabular-nums` only where numbers align vertically
- Matrix prunings (D-10) must each carry a named, written rationale in the matrix policy doc — the same discipline as palette exemptions
- Fixture data should exercise every `SignalValue` kind (scalar, interval, enum, text, bool) that Phase 2's D-02 deliberately covered

</specifics>

<deferred>
## Deferred Ideas

- **Canvas renderer** — revisit only if Phase 4's 60-widget perf measurements demand it (D-04)
- **"Exactly one hero per view" enforcement** → Phase 5 (board-level invariant; Phase 3 only ships the renderable)
- **Widget manifest schema consuming the comparator-required types** → Phase 8
- **Larger table view in the widget detail surface** → Phase 5 (D-07's flip twin is the per-form affordance)

</deferred>

---

*Phase: 03-the-nine-forms*
*Context gathered: 2026-12-16*
