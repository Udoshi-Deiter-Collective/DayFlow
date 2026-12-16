# Phase 3: The Nine Forms - Research

**Researched:** 2026-12-16
**Domain:** Declarative visual-grammar renderer (platform-agnostic form tree + SVG), design-token consumption, visual-regression + a11y gating
**Confidence:** HIGH

## Summary

Phase 3 builds `@widgethub/forms`: a pure-TS form-tree builder `(data, tier, theme) → form tree` plus a thin React→SVG renderer, exercised by a new permanent `/gallery` route in `apps/web`. The phase is almost entirely a **spec-implementation** exercise, not a research-driven one. The normative spec is `docs/DESIGN_SYSTEM.md` (which mirrors PRD §8.1–8.9) and it is unusually complete: the nine forms, their mark specs, the degradation ladder, the confidence/staleness treatments, the color jobs, the labeling rules, and the type/space/motion scale are all pinned down to the pixel and the millisecond. The locked decisions in `03-CONTEXT.md` (D-01..D-13) further remove the architectural degrees of freedom. There is no library to pick (ADR-0006 bans charting libraries; ADR-0001 bans runtime deps on anything `forms` touches via `core`/`tokens`), no renderer paradigm to choose (D-04 SVG-first), and no tier mechanism to design (D-06 explicit tier prop).

The real work is **getting the specs exactly right and making the gates enforce them**: the comparator type-requirement + GritQL backstop (D-12), the degradation ladder as a pure deterministic function (D-06), the staleness treatment as the highest-severity defect class, the table-twin losslessness, four-theme switching promoted from the existing sentinel mechanism, and a structured visual-regression matrix (tiers × themes × CVD × reduced-motion) with named pruning rationales (D-10). The substrate from Phases 1–2 is strong and directly reusable: the four validated themes and `--wh-*` CSS custom properties, the `ThemeSwitcher`, the pinned Playwright container harness, the `core` `Clock`/`SignalValue` types, the GritQL plugin pattern, and `format.ts`.

**One reconciliation point demanded a planning decision before any code: DESIGN.md vs. Lumen. [RESOLVED — see Open Questions Q1 below.]** The user-supplied `DESIGN.md` is a visual theme for the **alpha orbit demo** (`apps/web/public/alpha/`, a static surface the web app now *redirects to at `/`*), using a four-color flat palette (`#101012` / `#F3F0E9` / `#747479` / `#FF5036`) and two type faces (Barlow Semi Condensed + Source Sans 3) that are **incompatible with the canonical Lumen grammar** this phase must implement (eight validated categorical slots, status colors, one variable UI sans, no accent-as-decoration). These are two different surfaces with two different jobs; the 2026-12-16 user ruling confirmed they stay separate — DESIGN.md governs only the alpha demo, the nine forms stay pure Lumen, and ADR-0009 is intact. Plan 05 owns the alpha restyle; Plans 01-04 own the Lumen forms.

**Primary recommendation:** Implement `packages/forms` as a pure-TS tree builder consuming `core` types + `tokens`, with a thin React/SVG renderer, driven entirely by `docs/DESIGN_SYSTEM.md` mark specs; scaffold the package exactly like `packages/tokens` (same tsconfig/exports/vitest shape); build `/gallery` by mirroring the `?view=inspector` route pattern; and expand the existing pinned-container Playwright `visual`/`a11y` jobs from the sentinel sheet to the gallery. Treat DESIGN.md as a restyle of the separate alpha demo surface, not as a competing design system for the nine forms (confirmed by the 2026-12-16 user ruling).

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Gallery surface**
- **D-01: Permanent `/gallery` route** in `apps/web` beside the inspector — the permanent specimen sheet, the visual-regression and axe subject, the human-UAT surface, and later the widget-developer reference. Mirrors the Phase 2 inspector pattern.
- **D-02: Fixtures + live preview.** Deterministic fixture specimens are the normative subject for the matrix and axe. A separate live section binds real `metric_sample` data from the Phase 2 store — proving forms-on-real-data early without making the matrix depend on network state.
- **D-03: Full enumeration browsable** — every form × size tier × data state (normal, forecast, stale, error, provisional) is visible on the gallery. What CI screenshots is what a human inspects.

**Renderer architecture**
- **D-04: SVG-first for v1.** All nine forms render to SVG. Canvas remains a later optimization if Phase 4's 60-widget perf data demands it — record as a note within ADR-0006's frame, not a new ADR.
- **D-05: Platform-agnostic form tree + React bindings.** `packages/forms` core is pure TS with zero React/DOM: `(data, tier, theme) → form tree`. A thin React renderer walks the tree to SVG. Keeps PRD §13.4's 1:1 native-renderer mapping honest and the tree unit-testable without a browser.
- **D-06: Degradation via explicit tier prop.** The caller passes the size tier; the tree builder deterministically selects the ladder step from each form's declared legibility floors. Pure, replay-testable, exactly how solver constraint C6 drives it in Phase 4/5. No ResizeObserver, no layout feedback loops.

**Table twin & theme UX**
- **D-07: In-place flip toggle.** Every rendered form carries a keyboard-reachable toggle (visible affordance + shortcut) swapping the form face for its table twin in the same footprint. Self-contained in `packages/forms`.
- **D-08: Twin is lossless.** The table twin renders exactly what the form encodes as text: series values with units and periods, the comparator, deltas, and staleness/confidence/provisional states in words ("as of 2 h ago", "forecast", "provisional"). No value reachable only through a chart, color, or tooltip; raw series available where smoothing is disclosed (PRD §16).
- **D-09: App-level theme switcher.** Default follows `prefers-color-scheme`; manual override among all four themes persists in `localStorage`. Visible in the gallery/inspector header; the sentinel's dev-only ThemeSwitcher consumes the same mechanism.

**Matrix & enforcement gates**
- **D-10: Structured visual-regression matrix.** Full coverage where dimensions interact, pruned where independent: every form × tier × theme as the core grid; all data states on one reference tier; CVD simulations on the reference tier per theme; reduced-motion only where motion exists. Matrix policy is a documented artifact with named rationale per pruning.
- **D-11: CVD via color-matrix transform at capture.** Standard Brettel/Viénot simulation matrices applied as an SVG/CSS filter on the gallery at screenshot time. The numeric OKLab palette gate from Phase 1 stays. ADR-0011's slots 4–5 tritanopia exemption governs; any other CVD failure still fails globally.
- **D-12: Comparator gate is type-required + GritQL backstop.** `comparator` is a required field in every quantitative form's input type — omission fails typecheck. The Phase-1 Biome GritQL plugin backstops escape hatches (casts, spreads, `comparator: undefined`). Phase 8's manifest schema inherits these types.
- **D-13: Hero figure ships now** as the tenth renderable in `packages/forms` with its own matrix row (48/64 px scale, proportional figures, comparator mandatory). Phase 5 only places it.

### Claude's Discretion
- Staleness/confidence computation placement — **lean: the caller computes display state via the injected `Clock` and forms receive it as input** (determinism rule: no ambient `Date.now()` in the tree builder).
- Form-tree node schema and renderer walk mechanics; SVG accessibility semantics (role/aria strategy for marks vs leaning on the twin).
- Exact legibility-floor values per form per tier; what each form shows at each tier within PRD §7.5's content obligations.
- Auto-compact number formatting (`1,284` / `12.9K` / `$4.2M`); `tabular-nums` application in table twins.
- Texture-fill and forecast-dash implementation details; legend/direct-label layout mechanics (labels never clipped).
- Gallery information architecture and navigation; fixture data design (should exercise every `SignalValue` kind Phase 2's D-02 established).
- How the live preview section selects metric streams from the store.
- Matrix baseline storage/update workflow within the existing Playwright pinned-container harness.

### Deferred Ideas (OUT OF SCOPE)
- **Canvas renderer** — revisit only if Phase 4's 60-widget perf measurements demand it (D-04).
- **"Exactly one hero per view" enforcement** → Phase 5 (board-level invariant; Phase 3 ships only the renderable).
- **Widget manifest schema consuming the comparator-required types** → Phase 8.
- **Larger table view in the widget detail surface** → Phase 5 (D-07's flip twin is the per-form affordance).
</user_constraints>

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|------------------|
| FORM-01 | All nine forms render per the mark specs, in both themes, at every size tier; no widget can emit arbitrary markup (WH-020, WH-026) | DESIGN_SYSTEM.md §"The nine forms" + §Marks give exact specs; D-05 form-tree is the "no arbitrary markup" structural enforcement (ADR-0003). All four themes already validated in `packages/tokens`. |
| FORM-02 | Every quantitative widget declares a comparator; the linter and review reject omissions (WH-021) | D-12: `comparator` required field in each quantitative form's TS input type (typecheck gate) + GritQL backstop mirroring the existing `no-ambient-clock.grit` plugin. WIDGET_SDK.md §10.1 shows `ComparatorSpec`. |
| FORM-03 | Pie, donut, dual-axis not implementable — absent from the form union (WH-022) | ADR-0009; enforced three ways already present: form-union type (absence = typecheck fail), `no-charting-library` depcruise rule, `scripts/check-bundle-composition.mjs` CHARTING_LIBRARIES denylist. Phase 3 defines the union so the absence is real. |
| FORM-04 | Every form degrades down its declared ladder; terminal state is stat tile at 2×1 (WH-027) | DESIGN_SYSTEM.md §"The degradation ladder" gives the exact ladder per form. D-06: pure deterministic tier→ladder-step selection from declared legibility floors. Stat tile legible at ≈148×72px (sentinel already proves this size, TokenSheet §stat-tile). |
| FORM-05 | Stale data never rendered as current — age chip + reduced opacity beyond 2× cadence; forecasts visually distinct (WH-028, WH-029) | DESIGN_SYSTEM.md §"Confidence & staleness" table: 60% opacity + age chip; texture/dashed-data-line for forecast; error last-known + chip; provisional dotted envelope. Caller computes display state via injected `Clock` (discretion/lean). Highest-severity defect class. |
| FORM-06 | Every form has a keyboard-reachable table-view twin (WH-030) | D-07 in-place flip toggle; D-08 lossless. ACCESSIBILITY.md: "No value reachable only through a chart, color, or tooltip." `format.ts` (inspector) already renders every `SignalValue` kind as plain text — reuse/port. |
| FORM-07 | Switch between two light and two dark themes, each independently validated against its own surface (WH-024, WH-032 partial) | Four themes already ship (`lumen-light`, `lumen-dark`, `paper-light`, `carbon-dark`), all validated. D-09 promotes the sentinel `ThemeSwitcher` to app-level with system-pref default + localStorage. |
| A11Y-01 | WCAG 2.2 AA on web: axe zero serious/critical in CI + manual screen-reader pass per release (WH-120) | Existing `a11y.spec.ts` axe harness (zero serious/critical, WCAG 2.2 tags). Gallery joins the axe route set. Table twins are the a11y backbone for charts. Manual AT pass is a release checklist item, not a CI gate. |
</phase_requirements>

## Project Constraints (from CLAUDE.md)

WidgetHub's project `CLAUDE.md` plus the user's global instructions impose directives the planner must honor:

- **ADRs are consumed, not re-decided.** ADR-0001 (pure-TS `core`, zero runtime deps), ADR-0006 (custom form renderer, no charting lib), ADR-0009 (no pie/donut/dual-axis), ADR-0003 (declarative form tree, no arbitrary DOM). Deviating requires a *new* ADR.
- **Nine forms only; no pie/donut/dual-axis.** Palette validator is a build gate.
- **Determinism:** the tree builder is a pure function — **no `Date.now()`/`Math.random()`** inside; clock and entropy are injected. (The GritQL plugin currently scopes to `packages/core/**`; see Pitfall 7 — plan must extend it to `packages/forms/**`.)
- **Privacy / local-first:** signals never leave the device; no network in `forms`.
- **Quality gates:** ≥ 95% branch coverage is required on `salience`/`layout`/`baseline`/`rules` — **those are Phase 4 modules, not Phase 3**; Phase 3 forms are NOT under the 95% branch gate (the `unit` CI job uploads coverage but sets no threshold until Phase 4/QUAL-03). Still, axe zero serious/critical, perf budgets (180 KB gzip web main bundle), and the visual matrix all gate Phase 3.
- **TypeScript:** strict mode, `exactOptionalPropertyTypes` on (optional members are present-or-absent, never `| undefined`), `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, **no `any`** (`unknown` + narrow), **named exports only** (Biome `noDefaultExport: error`), `useImportType`/`useExportType` enforced.
- **Immutability:** create new objects, never mutate (coding-style rule; aligns with the pure-function tree builder).
- **Many small files:** 200–400 lines typical, 800 max; organize by feature/domain.
- **GSD workflow enforcement (project CLAUDE.md):** do not make direct repo edits outside a GSD workflow; this phase runs under `/gsd-execute-phase`.
- **Run both `tsc --noEmit` AND `npx vite build`** — vite build is stricter and catches `UNRESOLVED_IMPORT` tsc misses. `pnpm check` runs both.

## Standard Stack

**There is no new library to add.** `packages/forms` ships with **zero runtime dependencies** (ADR-0001 cascade: `forms` imports only `core` types + `tokens`, both zero-dep). The React/SVG renderer uses React 19 (already present) and native SVG — no charting library enters the graph (ADR-0006, enforced by `no-charting-library` depcruise rule + `check-bundle-composition.mjs`).

### Core (already in the repo — reuse, do not add)
| Library | Version (verified) | Purpose | Why standard |
|---------|--------------------|---------|--------------|
| typescript | 5.9.3 | Pure-TS tree builder + strict types | ADR-0001; project toolchain `[VERIFIED: package.json]` |
| react / react-dom | 19.3.1 | Thin SVG renderer bindings (apps/web + eventual `packages/ui`) | PRD §13; already pinned `[VERIFIED: package.json]` |
| @widgethub/core | workspace | `SignalValue`, `Clock`, `MetricSample` types the form input types reference | zero-dep, platform-agnostic `[VERIFIED: packages/core/src]` |
| @widgethub/tokens | workspace | `--wh-*` CSS custom properties; `Theme`/`ThemeId` types; validator | four validated themes `[VERIFIED: packages/tokens/generated]` |
| vite | 8.4.3 (latest 8.4.4) | production bundle + worker ESM + `alphaNews()` plugin | trivially behind latest patch `[VERIFIED: npm view vite version → 8.4.4]` |

### Supporting (test/gate tooling — already present)
| Library | Version (verified) | Purpose | When to use |
|---------|--------------------|---------|-------------|
| @playwright/test | 1.66.0 | visual-regression (`toHaveScreenshot`) + a11y projects | gallery matrix; runs in `mcr.microsoft.com/playwright:v1.66.0-noble` `[VERIFIED: npm view → 1.66.0, exact]` |
| @axe-core/playwright | 4.14.1 | axe WCAG 2.2 AA scan | gallery joins the axe route set `[VERIFIED: npm view → 4.14.1, exact]` |
| culori | 4.0.2 | OKLab + CVD simulation (already used by palette validator) | provides CVD matrices for D-11 without a new dep `[VERIFIED: npm view → 4.0.2, exact]` |
| vitest | 5.1.2 | pure tree-builder unit tests (Node, no browser) | D-05 makes the tree unit-testable without a DOM `[VERIFIED: npm view → 5.1.2, exact]` |
| fast-check | 4.3.0 | property tests (e.g. degradation ladder monotonicity) | optional for tier→ladder invariants `[VERIFIED: package.json]` |

### Alternatives Considered
| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| Custom SVG renderer | Recharts / Vega / ECharts / D3 | **Forbidden — ADR-0006.** ~10× bundle for banned capability; incompatible with ADR-0003 native renderer. Enforced at import graph AND bundle level. `[CITED: docs/adr/README.md ADR-0006]` |
| SVG-first | Canvas 2D | Deferred (D-04). Canvas wins on mark count (>~300 marks) but loses accessibility/crispness/hit-testing; revisit only on Phase 4 perf data. PRD §16 crossover ~300 marks. `[CITED: docs/PERFORMANCE.md §Rendering strategy]` |
| Explicit tier prop (D-06) | ResizeObserver / layout feedback | Rejected: non-deterministic, not replay-testable, breaks the pure-function contract that solver C6 relies on. `[CITED: 03-CONTEXT.md D-06]` |

**Installation:** none beyond scaffolding `packages/forms` (`package.json` + `tsconfig.json` + `vitest.config.ts`). No `pnpm add`. Mirror `packages/tokens` exactly (see Architecture).

**Version verification note:** Every pinned version above was confirmed against the npm registry on 2026-12-16. Playwright, vitest, axe, and culori are *exactly* at `latest`; vite is one patch behind (8.4.3 vs 8.4.4) — immaterial, and the version is already a single-writer-owned shared file (do not bump casually, see single-writer rule below).

## Architecture Patterns

### Recommended Project Structure

Scaffold `packages/forms` to match `packages/tokens` (the closest existing pure-TS + typed-output precedent):

```
packages/forms/
├── package.json          # name @widgethub/forms, type module, exports map → dist/index.js, zero deps
├── tsconfig.json         # extends ../../tsconfig.base.json; composite; rootDir src, outDir dist; lib ES2022; types []
├── tsconfig.test.json    # test project (mirrors tokens/connectors)
├── vitest.config.ts      # project "forms"
├── README.md             # exists — append "Filled in" section
└── src/
    ├── index.ts          # named exports only (form builders, tree types, FORM_IDS union)
    ├── tree/
    │   ├── node.ts       # FormNode schema (serializable; the ADR-0003 tree)
    │   └── form-ids.ts   # FormId union — pie/donut/dual-axis structurally ABSENT (FORM-03)
    ├── forms/            # one builder per form: (input, tier, theme, displayState) → FormNode
    │   ├── stat-tile.ts  ├── bullet.ts        ├── arc-meter.ts
    │   ├── sparkline.ts  ├── baseline-band.ts ├── horizon-strip.ts
    │   ├── flow.ts       ├── heat-grid.ts     ├── status-list.ts
    │   └── hero.ts       # the tenth renderable (D-13)
    ├── degrade/
    │   └── ladder.ts     # pure tier → ladder-step selection from declared legibility floors (D-06)
    ├── staleness/
    │   └── display-state.ts  # pure: (sample, cadence, confidence, nowMs) → DisplayState (caller supplies nowMs)
    ├── twin/
    │   └── table-twin.ts # lossless text model (D-08); port/extend apps/web inspector format.ts
    └── format/
        └── compact.ts    # auto-compact number formatting (1,284 / 12.9K / $4.2M)
```

The **React/SVG renderer** lives in `apps/web` for Phase 3 (the gallery consumes it). Per ARCHITECTURE.md the eventual home is `packages/ui`, but `packages/ui` is a Phase-5 README placeholder; Phase 3's renderer can live under `apps/web/src/gallery/` (or a thin local module) to avoid scaffolding `ui` prematurely. **Confirm placement with the planner** — keeping the renderer out of `packages/forms` preserves D-05's "core is pure TS with zero React/DOM." [RESOLVED — see Open Questions Q2 below: renderer lands in `apps/web/src/gallery/` in Plan 03; `packages/ui` promotion deferred to Phase 5.]

```
apps/web/src/gallery/
├── Gallery.tsx           # /gallery route surface; mirrors Inspector.tsx (?view=gallery)
├── FormRenderer.tsx      # walks a FormNode tree → SVG; the thin React binding
├── FormCard.tsx          # one specimen cell with flip-to-twin toggle (D-07)
├── fixtures.ts           # deterministic specimens exercising every SignalValue kind (D-02)
├── live-preview.tsx      # binds metric_sample from the store-host (D-02 additive section)
├── cvd-filter.ts         # Brettel/Viénot feColorMatrix defs for D-11 capture-time simulation
└── gallery.css           # --wh-* tokens only; zero raw colors (scan-raw-colors.mjs gates this)
```

### Pattern 1: Pure form-tree builder + injected display state
**What:** Each form builder is a pure function; staleness/forecast/provisional is computed by the *caller* (via injected `Clock`) and passed in as a `DisplayState`. The builder never reads the ambient clock.
**When to use:** every form builder (FORM-05 + determinism rule).
**Example:**
```typescript
// Source: pattern from packages/core/src/time/clock.ts (Clock port) + DESIGN_SYSTEM.md §Confidence & staleness
// The builder is pure; nowMs is an argument, NEVER Date.now().
export interface DisplayState {
  readonly staleness: 'current' | 'stale';          // beyond 2× cadence → 'stale'
  readonly confidence: number;                        // < 1 ⇒ forecast treatment
  readonly provisional: boolean;                      // < 7 in-segment obs
  readonly ageLabel: string | null;                   // "as of 2 h ago" (format.ts formatAge)
}

export const statTile = (
  input: StatTileInput,       // carries REQUIRED comparator (FORM-02)
  tier: SizeTier,             // explicit tier prop (D-06)
  theme: ThemeId,
  display: DisplayState,      // caller-computed; keeps the builder pure
): FormNode => { /* … */ };
```

### Pattern 2: Comparator required at the type level (FORM-02 / D-12)
**What:** `comparator` is a non-optional field on every quantitative form's input type. Omission is a `tsc` error; `comparator: undefined` is impossible under `exactOptionalPropertyTypes`. A GritQL plugin (scoped to `packages/forms/**`) backstops casts/spreads.
**Example:**
```typescript
// Source: WIDGET_SDK.md §10.1 ComparatorSpec + 03-CONTEXT.md D-12
export type ComparatorSpec =
  | { kind: 'target'; value: number; label: string }
  | { kind: 'baseline'; envelope: readonly [number, number]; label: string }
  | { kind: 'priorPeriod'; value: number; period: string }
  | { kind: 'normative'; band: readonly [number, number]; label: string };

export interface QuantitativeInput {
  readonly comparator: ComparatorSpec;   // REQUIRED — no `?`, no `| undefined`
  // …
}
```

### Pattern 3: Route surface mirrors the inspector (D-01)
**What:** `/gallery` is reached via `?view=gallery` (same mechanism as `?view=inspector`), composed under a single `<main>` with one `<h1>`, descending headings, `aria-labelledby` sections — exactly the a11y contract the sentinel/inspector already satisfy.
**Example:**
```typescript
// Source: apps/web/src/App.tsx (readView) + apps/web/src/inspector/Inspector.tsx
// App.tsx currently switches 'inspector' | 'sentinel'; extend to add 'gallery'.
function readView(): 'inspector' | 'sentinel' | 'gallery' { /* … */ }
```
Note: `apps/web/index.html` redirects `/` → `/alpha/index.html` **unless** `?theme=` is present. The visual/a11y specs navigate with `?theme=` and `?view=`, so they bypass the redirect. The gallery route must be reachable via a query param the specs already use (`?view=gallery&theme=…`), NOT the bare `/` path. (See Pitfall 2.)

### Pattern 4: Four-theme switch, system default, persisted (D-09 / FORM-07)
**What:** Promote the sentinel `ThemeSwitcher` from a URL-param dev toggle to an app-level switcher: default from `window.matchMedia('(prefers-color-scheme: dark)')` picking `lumen-dark` vs `lumen-light`, manual override among all four persisted in `localStorage`. Keep the `?theme=` override so Playwright can still pin a surface deterministically.
**Example:**
```typescript
// Source: apps/web/src/sentinel/ThemeSwitcher.tsx (existing applyTheme sets data-wh-theme)
// Add: read localStorage → matchMedia → DEFAULT, in that precedence; ?theme= still wins for tests.
```

### Pattern 5: CVD at capture time via SVG feColorMatrix (D-11)
**What:** Apply Brettel/Viénot dichromat matrices as an SVG `<feColorMatrix>` filter over the gallery at screenshot time only — zero product-runtime cost. This catches what pixels can (missing texture fills, dropped direct labels); the numeric OKLab gate from Phase 1 stays and remains the stricter separation check.
**Example:**
```typescript
// Source: Brettel-Viénot-Mollon model; SVG feColorMatrix takes the 3×3→5-col matrix directly.
// [CITED: Chrome DevTools / Firefox use the same BVM model]
// culori@4.0.2 already exposes CVD simulation — reuse its matrices rather than hand-rolling.
```

### Anti-Patterns to Avoid
- **Reading `Date.now()` in a form builder** — breaks determinism; the GritQL gate must fire. Compute staleness in the caller via `Clock`.
- **`tabular-nums` everywhere** — spec says **proportional** figures on hero/stat-tile values; `tabular-nums` ONLY where numbers align vertically (table rows, axis ticks). Getting this backwards is an off-brand defect.
- **Gray unfilled arc track** — the arc meter's unfilled track is *a lighter step of the same ramp, never gray* (called out twice in the spec; make it a named test case).
- **Text in the data color** — identity comes from a mark *beside* the text; values/labels/legends/axis use ink tokens only.
- **Dashed gridlines** — dashing is permitted on *data* lines for forecasts, NEVER on grid. Gridlines are solid hairlines.
- **A stroke drawn around a mark** — separation is a 2 px surface-color gap / 2 px surface ring, never an outline.
- **Raw color literals in gallery CSS** — `scripts/scan-raw-colors.mjs` + the palette job gate this; every color is a `--wh-*` token (the sentinel/inspector already comply; `palette-allow:` comments exist only for expected-value assertions in specs).
- **Clipping a label** — a label that doesn't fit moves outside the mark or to the tooltip; it is never clipped.
- **Looping motion** — no motion ever loops; one easing curve `cubic-bezier(0.2, 0, 0, 1)`; 150/220/320 ms tiers; reduced-motion switches instantly.

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Any chart/plot primitive | A general charting layer | Nine fixed form builders only | ADR-0006/0009; a general layer reintroduces banned forms |
| CVD simulation matrices | Hand-typed deuteranopia matrix | `culori@4.0.2` (already a dep) | Already used by the palette validator; matches the numeric OKLab gate's model |
| Relative-age / value text | New formatters | Port `apps/web/src/inspector/format.ts` (`formatAge`, `formatValue`, `formatConfidence`) | Already renders every `SignalValue` kind as plain text — the exact basis for the lossless twin (D-08) |
| Theme CSS custom properties | New color constants | `--wh-*` from `packages/tokens/generated/themes.css` | Single source of truth; palette-gated; four themes already validated |
| Theme switch mechanism | New switcher | Promote `apps/web/src/sentinel/ThemeSwitcher.tsx` (`applyTheme` sets `data-wh-theme`) | D-09 explicitly reuses this mechanism |
| Visual-regression harness | New screenshot runner | Existing Playwright `visual` project + pinned noble container | Deterministic baselines; `maxDiffPixelRatio 0.001`, animations disabled |
| axe gate | New a11y scan | Existing `a11y.spec.ts` AxeBuilder pattern | WCAG 2.2 tags, zero serious/critical already wired |
| Comparator enforcement | Runtime check | Required TS field + GritQL plugin (mirror `no-ambient-clock.grit`) | D-12; typecheck is a stronger gate than review |

**Key insight:** This phase's correctness comes from *reusing the Phase-1/2 substrate and obeying the spec to the pixel*, not from building new infrastructure. Almost every "how do I…" has an answer already in the repo (tokens, switcher, format.ts, Playwright harness, GritQL pattern, inspector route). The new code is the nine form builders, the tree schema, the degradation function, the display-state function, the twin, and the gallery surface + its matrix.

## Common Pitfalls

### Pitfall 1: Merging DESIGN.md's palette into the Lumen grammar
**What goes wrong:** Treating the user-supplied `DESIGN.md` (ink black / warm white / graphite / crimson-orange, Barlow + Source Sans) as the design system for the nine forms, overriding or polluting the validated eight-slot Lumen palette and the one-variable-UI-sans rule.
**Why it happens:** DESIGN.md is in the repo root and reads like a design system, but it is a visual theme for the **alpha orbit demo** (a separate static surface), not for the forms grammar.
**How to avoid:** Keep the two surfaces separate. The nine forms render only through `--wh-*` tokens; DESIGN.md restyles `apps/web/public/alpha/`. If the user wants DESIGN.md's aesthetic reflected in the forms, that is a *new theme* that must pass the palette validator — not a bypass. [RESOLVED in discuss (Q1): separate surfaces; Plan 05 owns the alpha restyle, Plans 01-04 own Lumen forms.]
**Warning signs:** a raw-color scan failure; a `#FF5036`/`#101012`/Barlow reference anywhere in `packages/forms` or `apps/web/src/gallery`.

### Pitfall 2: The `/` → `/alpha/` redirect masks the gallery route
**What goes wrong:** Navigating to `/gallery` as a path returns the alpha demo (or a redirect), and the gallery never loads for the matrix/axe specs.
**Why it happens:** `apps/web/index.html` runs `location.replace('/alpha/index.html'…)` when `pathname === '/'` and no `?theme=` is set. The React app (and thus any `?view=` surface) only renders when `?theme=` is present or the path isn't `/`.
**How to avoid:** Reach the gallery exactly like the inspector — `?view=gallery&theme=<id>` — so the redirect guard (which checks for `?theme=`) is bypassed and `readView()` dispatches to the gallery. Document this in the gallery spec.
**Warning signs:** Playwright navigates to `/gallery` and screenshots the orbit demo.

### Pitfall 3: Visual-matrix combinatorial explosion
**What goes wrong:** Naïvely rendering every form × 5 tiers × 4 themes × (normal/forecast/stale/error/provisional) × 3 CVD × reduced-motion = thousands of churn-prone baselines; a one-pixel token change rewrites hundreds of PNGs.
**Why it happens:** Treating all dimensions as independent and multiplying them.
**How to avoid:** D-10's structured pruning. Core grid = form × tier × theme (interacting dimensions). Data states on ONE reference tier. CVD on the reference tier per theme (color is tier-independent). Reduced-motion only where motion exists. Each pruning gets a **named written rationale** in a matrix-policy doc — same discipline as palette exemptions.
**Warning signs:** a PR diff touching hundreds of baseline PNGs for a trivial change; a `visual` job that times out past its 20-minute budget.

### Pitfall 4: 180 KB gzip main-bundle ceiling with forms + gallery
**What goes wrong:** The gallery, fixtures, and nine form builders push the web main bundle past the hard 180 KB gzip ceiling and fail the `perf` job.
**Why it happens:** Fixtures/gallery code imported into the main entry; or an accidental charting dep.
**How to avoid:** Keep `packages/forms` lean and tree-shakeable (named exports, no side effects). Consider code-splitting the gallery/fixtures out of the main entry (the alpha surface and inspector are already separate). `check-bundle-composition.mjs` also fails on any charting-library string reaching dist. Plan 03 Task 2 runs `pnpm test:bundle` as an early-warning verify so the ceiling is caught at build time, not in CI.
**Warning signs:** `pnpm test:bundle` / `check-perf-budgets.mjs` reports the main chunk over ceiling.

### Pitfall 5: `exactOptionalPropertyTypes` + comparator "optional" confusion
**What goes wrong:** Writing `comparator?: ComparatorSpec` to allow non-quantitative forms, then discovering quantitative forms can omit it — defeating FORM-02.
**Why it happens:** Not all forms are quantitative (status list, horizon strip may be event-based), so the temptation is to make comparator optional on a shared base.
**How to avoid:** Split the type hierarchy: a `QuantitativeInput` base with a **required** `comparator`, and non-quantitative forms that simply don't extend it. The union of form inputs makes the requirement structural per-form, not a shared optional. `exactOptionalPropertyTypes` means `comparator: undefined` won't typecheck anyway.
**Warning signs:** the GritQL backstop never fires in tests because the type already allows omission.

### Pitfall 6: Stale treatment as an afterthought
**What goes wrong:** Staleness/forecast/provisional handled per-form inconsistently, or only on "happy path" fixtures, so some forms render a stale value as current.
**Why it happens:** It's treated as a visual nicety instead of the highest-severity defect class the spec calls it.
**How to avoid:** First-class `DisplayState` computed once by the caller and passed to every builder; dedicated stale/forecast/error/provisional fixtures per form in the gallery (D-03 full enumeration); a "zero widget-hours rendering a stale value without an age chip" invariant (TESTING.md "Stale exposure" row, though that soak is Phase 4+).
**Warning signs:** a forecast mark indistinguishable from a measurement; a stale value at full opacity with no chip.

### Pitfall 7: GritQL plugin scoped to `core` only
**What goes wrong:** The comparator GritQL backstop (or an ambient-clock guard on the builder) is written but never runs on `packages/forms` because `biome.json` scopes the plugin include to `packages/core/**`.
**Why it happens:** The existing `no-ambient-clock.grit` plugin is registered with `"includes": ["packages/core/**"]`.
**How to avoid:** The comparator plugin needs its own `plugins[]` entry in `biome.json` with `"includes": ["packages/forms/**"]` (and, if an ambient-clock guard on forms is wanted, extend that include too). `biome.json` is a shared single-writer file — one plan owns the edit.
**Warning signs:** a deliberately-broken fixture (`comparator` via `as any`) passes lint.

### Pitfall 8: Single-writer shared files
**What goes wrong:** Parallel plan waves both edit `pnpm-lock.yaml`, root `tsconfig.json` references, `playwright.config.ts`, `biome.json`, `ci.yml`, or `vitest.config.ts` → merge conflicts / lost edits.
**Why it happens:** Several Phase-3 deliverables touch shared config (new package reference, new GritQL plugin, new Playwright specs, CI subject expansion).
**How to avoid:** Honor the established single-writer rule (plan 01-02 precedent): one plan owns ALL writes to each shared file. The root `tsconfig.json` must add `./packages/forms/tsconfig.json` + `tsconfig.test.json`; `vitest.config.ts` already globs `packages/*/vitest.config.ts` (no edit needed); `playwright.config.ts` testMatch already globs `*.spec.ts` by project but new spec files are additive.
**Warning signs:** the Worktree-sweep regression class from the user's global rules; `tsc -b` failing on a dangling reference.

## Code Examples

### Degradation ladder as a pure deterministic function (FORM-04 / D-06)
```typescript
// Source: docs/DESIGN_SYSTEM.md §"The degradation ladder" + 03-CONTEXT.md D-06
// Each form declares its ladder; the builder picks the step from the tier's legible floor.
// Pure: (formId, tier) → concrete step. Terminal step is always 'stat-tile' (legible at 2×1).
const LADDERS: Record<FormId, readonly FormStep[]> = {
  flow:          ['flow', 'stacked-bar', 'top3-status-list', 'stat-tile'],
  'baseline-band':['baseline-band', 'sparkband', 'sparkline', 'stat-tile'],
  'heat-grid':   ['heat-grid', 'row-of-7-cells', 'stat-tile'],
  'horizon-strip':['horizon-strip', 'next-event-countdown', 'stat-tile'],
  'arc-meter':   ['arc-meter', 'bullet', 'stat-tile'],
  'status-list': ['status-list', 'count-and-severity-dot'],
  // stat-tile, bullet, sparkline, hero: terminal or near-terminal per spec
};
```

### Lossless table twin built on existing formatters (FORM-06 / D-08)
```typescript
// Source: apps/web/src/inspector/format.ts — formatValue already covers all 9 SignalValue kinds.
// The twin renders series values+units+periods, comparator, deltas, and staleness/confidence IN WORDS.
// tabular-nums applies HERE (numbers align vertically in rows) — not on hero/stat-tile faces.
```

### Size tiers (the content obligations the gallery enumerates)
```
// Source: PRD §7.5 size-tier table
// Hero     6×2  — Full form + context + primary action + narrative line
// Primary  4×2  — Form + comparator + action
// Standard 3×2  — Form + comparator
// Compact  2×1  — Value + delta + sparkline   (≈148×72px legibility floor)
// Shelved  row  — Label + value only
```

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| Charting library (Recharts/Vega/ECharts) | Custom nine-form SVG renderer | ADR-0006 (project decision) | No library to evaluate; ~10× bundle saved; banned forms impossible |
| CSS `hue-rotate`/`saturate` CVD approximations | Brettel-Viénot-Mollon `feColorMatrix` matrices | BVM model is the current standard (Chrome DevTools, Firefox) | D-11 uses the accurate model; `culori@4.0.2` already provides it `[CITED: BVM 1997; rgblind/Colorblindly]` |
| `wa-sqlite` (PRD §14.1) | `@sqlite.org/sqlite-wasm` + opfs-sahpool | ADR-0012 (Phase 2) | Not Phase-3 relevant, but the live-preview section reads via the store-host worker client this established |

**Deprecated/outdated:** None blocking. The pinned toolchain (Playwright 1.66.0, vitest 5.1.2, culori 4.0.2) is current as of 2026-12-16; vite 8.4.3 is one patch behind 8.4.4 (immaterial).

## Assumptions Log

| # | Claim | Section | Risk if Wrong |
|---|-------|---------|---------------|
| A1 | DESIGN.md is a restyle of the alpha orbit demo, NOT a design system for the nine forms | User Constraints / Pitfall 1 / Q1 | RESOLVED — confirmed by the 2026-12-16 user ruling (separate surfaces). Was HIGH; now closed. |
| A2 | The React/SVG renderer should live in `apps/web/src/gallery/` for Phase 3 (not scaffold `packages/ui` early) | Architecture | RESOLVED — Plan 03 places the renderer in `apps/web/src/gallery/`; `packages/ui` deferred to Phase 5. Was LOW; now closed. |
| A3 | Phase 3 forms are NOT under the 95% branch coverage gate (that gate targets Phase-4 `salience`/`layout`/`baseline`/`rules`) | Project Constraints | MEDIUM — if the planner assumes a 95% gate applies to forms, task sizing inflates. Verified against CI `unit` job comment (no threshold until Phase 4). |
| A4 | The gallery is reached via `?view=gallery&theme=<id>` to bypass the `/`→`/alpha/` redirect | Pitfall 2 / Pattern 3 | RESOLVED — Plan 03 implements the `?view=gallery&theme=` route; Plans 04 navigate it. Was LOW; now closed. |
| A5 | `culori@4.0.2` exposes usable CVD simulation matrices for the capture-time filter | Pattern 5 / Don't Hand-Roll | LOW — culori is already the palette validator's CVD engine (`simulate`, `Cvd` exported from tokens validator); reuse is proven. |

## Open Questions (RESOLVED)

> All three open questions were resolved by the 2026-12-16 user ruling and the Phase 3 plan set (Plans 01-05). They are retained here with their resolutions for traceability; none remain blocking.

1. **DESIGN.md vs. Lumen — which surface does it govern? (BLOCKING for scope) — RESOLVED (2026-12-16 user ruling)**
   - What we knew: DESIGN.md is an untracked repo-root file describing a dark orbital demo aesthetic (ink black / warm white / graphite / crimson-orange accent, Barlow Semi Condensed + Source Sans 3). The alpha orbit demo (`apps/web/public/alpha/`) is a separate static surface the web app redirects to at `/`, with its own unrelated palette. The nine forms must render through the validated four-theme Lumen `--wh-*` tokens and one-variable-UI-sans rule.
   - **Resolution:** Option (a) — the surfaces are SEPARATE. DESIGN.md governs ONLY the alpha orbit demo (`apps/web/public/alpha/`); the nine forms stay pure Lumen `--wh-*`. ADR-0009 is intact and NOT reopened. Plan 05 owns the alpha restyle and the raw-color-gate reconciliation (a narrow, documented exclusion of `apps/web/public/alpha/**`); Plans 01-04 own the Lumen forms and must never reference `#FF5036`/`#101012`/Barlow or import the alpha surface. If DESIGN.md's aesthetic is ever wanted inside the forms, that is a NEW validated Lumen theme that must pass the palette validator — not a bypass.

2. **Renderer home: `apps/web/src/gallery/` vs. scaffold `packages/ui` now? — RESOLVED (Plan 03 placement)**
   - What we knew: ARCHITECTURE.md says the React renderer eventually lives in `packages/ui` (Phase-5 placeholder); `forms` → `ui` is a forbidden edge, but the renderer *consuming* `forms` is the allowed direction.
   - **Resolution:** Keep the renderer in `apps/web/src/gallery/` for Phase 3 (Plan 03 creates `FormRenderer.tsx`, `Gallery.tsx`, `FormCard.tsx`, `TableTwinView.tsx` there). This avoids premature `packages/ui` scaffolding and preserves D-05's "packages/forms is pure TS with zero React/DOM." `packages/ui` promotion is deferred to Phase 5.

3. **Live-preview stream selection (D-02 discretion) — RESOLVED (Plan 03 Task 3)**
   - What we knew: the live section binds real `metric_sample` via the store-host worker client (`useStoreHost.ts` + `db-client.ts`); the local solar/lunar source always lands rows offline (the a11y spec relies on this).
   - **Resolution:** Plan 03 Task 3 binds `sky.daylight` (always-available, offline) into a `baselineBand`/`arcMeter` specimen as the deterministic live proof, with the section marked visibly additive ("not part of the regression matrix") and a graceful empty/loading state so the matrix/axe gate never depends on network state.

## Environment Availability

| Dependency | Required By | Available | Version | Fallback |
|------------|------------|-----------|---------|----------|
| Node | build/test | ✓ | ≥ 22.12 (`.nvmrc`) | — |
| pnpm | workspace | ✓ | 10.28.2 (packageManager) | — |
| Playwright browsers | visual + a11y matrix | ✓ (CI pulls `mcr.microsoft.com/playwright:v1.66.0-noble`) | 1.66.0 | local `playwright install` |
| culori | CVD matrices (D-11) | ✓ | 4.0.2 | — (already a dep) |
| React 19 / Vite 8 | gallery renderer + bundle | ✓ | 19.3.1 / 8.4.3 | — |
| Barlow Semi Condensed / Source Sans 3 (DESIGN.md) | alpha demo restyle ONLY | partial — alpha ships `media/sans.woff2`/`serif.woff2` + OFL | — | **Not needed by the nine forms** (one UI sans via tokens) |

**Missing dependencies with no fallback:** None. The phase adds zero runtime dependencies.
**Missing dependencies with fallback:** None blocking. DESIGN.md's named Google fonts are only relevant to the alpha restyle (Plan 05, Q1 resolved); the nine forms do not use them.

## Validation Architecture

> `.planning/config.json` has `workflow.nyquist_validation: true` (verified) — section required and included.

### Test Framework
| Property | Value |
|----------|-------|
| Framework | Vitest 5.1.2 (unit, Node) + Playwright 1.66.0 (visual + a11y, pinned noble container) |
| Config file | `vitest.config.ts` (root, globs `packages/*/vitest.config.ts`); `playwright.config.ts` (root, projects `visual`/`a11y`) |
| Quick run command | `pnpm test` (unit) · `pnpm test:forms` (visual) · `pnpm test:a11y` (axe) |
| Full suite command | `pnpm ci` (ci-local.mjs) — lint, typecheck, build, unit, visual, a11y, perf, palette, boundaries |

### Phase Requirements → Test Map
| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| FORM-01 | nine forms render per mark specs, all tiers/themes | visual | `pnpm test:forms` | ❌ Wave 0 (gallery + baselines) |
| FORM-02 | comparator required (typecheck + GritQL) | typecheck + unit | `pnpm typecheck` + `pnpm exec vitest run --project forms` | ❌ Wave 0 (types + plugin + broken-fixture meta-test) |
| FORM-03 | pie/donut/dual-axis absent from union | typecheck + bundle | `pnpm typecheck` + `pnpm test:bundle` | ✅ (depcruise + check-bundle-composition exist; union is new) |
| FORM-04 | degradation ladder terminates at stat tile | unit | `pnpm exec vitest run --project forms` (pure ladder fn) | ❌ Wave 0 |
| FORM-05 | stale = opacity + age chip; forecast distinct | unit + visual | ladder/display-state unit + stale/forecast fixtures in `test:forms` | ❌ Wave 0 |
| FORM-06 | keyboard-reachable lossless table twin | a11y + unit | `pnpm test:a11y` (flip toggle) + twin text-model unit | ❌ Wave 0 |
| FORM-07 | switch 2 light + 2 dark, system default, persisted | visual + unit | `pnpm test:forms` (per-theme) + switcher unit | ✅ themes exist; switcher promotion new |
| A11Y-01 | axe zero serious/critical on gallery | a11y | `pnpm test:a11y` | ✅ harness exists; gallery route new |

### Sampling Rate
- **Per task commit:** `pnpm exec vitest run --project forms` (fast, Node) + `pnpm typecheck`
- **Per wave merge:** `pnpm test:forms` + `pnpm test:a11y` (pinned container) + `pnpm test:bundle`
- **Phase gate:** `pnpm ci` green before `/gsd-verify-work`

### Wave 0 Gaps
- [ ] `packages/forms/{package.json,tsconfig.json,tsconfig.test.json,vitest.config.ts}` — scaffold (mirror `packages/tokens`); add refs to root `tsconfig.json` (single-writer)
- [ ] `packages/forms/src/**` unit specs — form builders, pure `degrade/ladder.ts`, `staleness/display-state.ts`, `twin/table-twin.ts`, `format/compact.ts`
- [ ] `apps/web/e2e/gallery-visual.spec.ts` (or extend `visual.spec.ts`) — the structured matrix (tiers × themes × data states × CVD × reduced-motion) + matrix-policy doc with named prunings
- [ ] `apps/web/e2e/gallery-a11y.spec.ts` (or extend `a11y.spec.ts`) — axe over `?view=gallery` + flip-toggle keyboard reachability
- [ ] `tools/grit/comparator-required.grit` + `biome.json` plugin entry scoped to `packages/forms/**` (single-writer) + a broken-fixture meta-test proving it fires
- [ ] Visual baselines generated inside `mcr.microsoft.com/playwright:v1.66.0-noble` (committed PNGs)
- [ ] Matrix-policy doc (named pruning rationales, D-10) committed as an artifact

## Security Domain

> No `security_enforcement` key in `.planning/config.json` (absent = enabled) — section included. This phase has a small, mostly-static attack surface (a rendering package + a gallery route reading local data).

### Applicable ASVS Categories

| ASVS Category | Applies | Standard Control |
|---------------|---------|-----------------|
| V2 Authentication | no | No auth in this phase (local-first, no accounts) |
| V3 Session Management | no | No sessions |
| V4 Access Control | no | No server |
| V5 Input Validation | yes | Form inputs are typed (`exactOptionalPropertyTypes`); live-preview reads already-validated `metric_sample` from the store; fixtures are static. SVG text is React-escaped (no `dangerouslySetInnerHTML`). |
| V6 Cryptography | no | None |
| V12/V14 (supply chain / build) | yes | `no-charting-library` depcruise rule + `check-bundle-composition.mjs` denylist + `check-no-postinstall.mjs` install-script ban (Phase-1 security job) all still gate Phase 3 |

### Known Threat Patterns for {TS/React/SVG}

| Pattern | STRIDE | Standard Mitigation |
|---------|--------|---------------------|
| XSS via SVG `innerHTML`/`dangerouslySetInnerHTML` | Tampering/Info-disclosure | Render SVG through React elements, never raw HTML injection; no `dangerouslySetInnerHTML` in the renderer |
| Charting lib sneaking into the bundle (ADR-0006 evasion) | Tampering | `no-charting-library` depcruise + `check-bundle-composition.mjs` (string-identical denylists) |
| Raw color literal bypassing the palette gate | — (quality/compliance) | `scripts/scan-raw-colors.mjs` + palette CI job |
| `localhost`/sourcemap leakage into prod bundle | Info-disclosure | `check-bundle-composition.mjs` T-05-02 already enforces |
| Widget-supplied form input exfiltration | Info-disclosure | ADR-0004: forms/widgets have no network; the tree is a serializable data structure (not DOM) — Phase 3 keeps `forms` network-free (zero deps) |

## Sources

### Primary (HIGH confidence)
- `docs/DESIGN_SYSTEM.md` — the normative spec: nine forms, marks, degradation ladder, confidence/staleness, color jobs, type/space/motion, theming
- `docs/WidgetHub-PRD.md` §7.5 (size tiers + C6), §8.1–8.9 (forms/selection/color/marks/ladder/confidence/type), §10.1 (manifest + `a11y.tableColumns`), §13.4 (native 1:1 mapping), §16 (smoothing disclosed / raw series in twin)
- `docs/adr/README.md` — ADR-0001, 0003, 0006, 0009, 0011 (tritanopia slots 4–5 exemption), 0012
- `docs/ACCESSIBILITY.md` — table-twin rule, no-color-alone, 200% zoom, tiered announcements
- `docs/TESTING.md` — forms matrix definition, visual/a11y CI jobs, "Stale exposure" invariant
- `docs/PERFORMANCE.md` — 180 KB gzip ceiling, SVG/Canvas crossover (~300 marks), PCHIP interpolation, gaps-are-gaps
- Repo substrate (tool-verified): `packages/tokens/` (types, generated themes.css, validator exports), `apps/web/src/sentinel/ThemeSwitcher.tsx` + `TokenSheet.tsx`, `apps/web/src/inspector/` (route pattern, `format.ts`), `apps/web/e2e/{visual,a11y}.spec.ts`, `playwright.config.ts`, `biome.json`, `tools/grit/no-ambient-clock.grit`, `packages/core/src/{time/clock.ts,signals/envelope.ts,metrics/derive.ts}`, `scripts/check-bundle-composition.mjs`, `.github/workflows/ci.yml`
- npm registry (2026-12-16): `@playwright/test@1.66.0`, `vitest@5.1.2`, `@axe-core/playwright@4.14.1`, `culori@4.0.2` (all exact at latest), `vite@8.4.4` (repo on 8.4.3)

### Secondary (MEDIUM confidence)
- Brettel-Viénot-Mollon (1997) dichromat simulation model as the current standard for `feColorMatrix` CVD (confirmed by multiple accessibility-tool sources; matches Chrome DevTools/Firefox)

### Tertiary (LOW confidence)
- None — all load-bearing claims verified against repo files or the normative docs.

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — zero new deps; all versions tool-verified against npm; ADRs fix every choice
- Architecture: HIGH — mirrors the existing `packages/tokens` + inspector-route precedents verbatim; locked by D-01..D-13
- Pitfalls: HIGH — derived from reading the actual repo (redirect, GritQL scope, single-writer, bundle ceiling) and the spec's named defect classes
- DESIGN.md reconciliation: RESOLVED — the technical tension is certain and the user intent (A1/Q1) is now confirmed by the 2026-12-16 ruling (separate surfaces)

**Research date:** 2026-12-16
**Valid until:** 2027-01-15 (stable — spec-driven, pinned toolchain; re-verify npm versions before execution. The DESIGN.md/alpha coupling is RESOLVED and need not be re-litigated.)
