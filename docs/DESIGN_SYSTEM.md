# Lumen — the WidgetHub design system

Normative source: PRD §8. Visual specimens: [`WidgetHub-Visual-Spec.html`](WidgetHub-Visual-Spec.html).

---

## Why a fixed grammar

A board is scannable only if the same visual form always means the same kind of thing. If one widget shows a ratio as a donut and the next shows it as a bar, the reader re-learns the encoding at every widget and the board becomes a collage.

**WidgetHub ships a closed set of nine forms.** Widgets compose from them; they do not invent. A marketplace submission introducing a new chart type is rejected. The method: pick the form from the *job the reader must do*, assign color by the *job the color does*, then **validate the palette computationally rather than by eye**.

---

## The nine forms

| # | Form | The reader's job | Spec |
|---|---|---|---|
| 1 | **Stat tile** | "What is this now, and is it moving?" | Label (sentence case) · value (semibold, **proportional** figures, auto-compact `1,284` / `12.9K` / `$4.2M`) · signed delta vs. a **named** period · optional 12-pt sparkline, de-emphasis hue with the current period in accent |
| 2 | **Bullet** | "Am I on pace against a target?" | Actual bar + target tick + 2–3 qualitative bands. **The default form for any goal.** Replaces speedometer gauges entirely. |
| 3 | **Arc meter** | "How full, in a bounded range?" | 180–270° arc. Fill carries severity; **the unfilled track is a lighter step of the same ramp, never gray.** Only for genuinely bounded quantities. |
| 4 | **Sparkline / sparkband** | "What's the shape of the recent past?" | 2 px line, round caps, ≥ 8 px end marker with a 2 px surface ring. Sparkband adds the baseline IQR envelope as a 10%-opacity wash. |
| 5 | **Baseline band** | "Is today normal?" | Line vs. a shaded personal-baseline envelope. **The visual signature of the product** — the only common form that answers "compared to what?" structurally. |
| 6 | **Horizon strip** | "What's coming, and when?" | Compressed timeline, now-marker, proportional event blocks, horizon-pressure shading. |
| 7 | **Flow / stream** | "Where did the quantity go?" | Sankey-lite / stacked flow for allocation. Max 7 classes, then "Other". |
| 8 | **Heat grid** | "What's the pattern across a cycle?" | Day × hour cells, one hue light→dark, cells ≥ 10 px with a 2 px surface gap. |
| 9 | **Status list** | "What needs me?" | ≤ 5 rows: status dot + icon + label + value + action chip. Overflow becomes count-and-expand. |

Plus the **hero figure** — the largest number on a board, ≥ 48 px, same sans as everything else, exactly one per view, always with a comparator.

## Form-selection rules (enforced by the SDK linter)

- A single current value is a **stat tile**, never a one-bar bar chart
- A single ratio against a limit is a **meter or bullet**, never a two-slice pie
- **There are no pie or donut charts.** None. Part-to-whole at a glance → horizontal stacked bar; comparing close values → a bar or the numbers
- **Never a dual-axis chart.** Two measures of different scale → two forms, small multiples, or both indexed to a common base on one axis (ADR-0009)
- More than ~7 meaningful classes is a **table**, not more colors
- When one series is the point, use **emphasis** (one accent, the rest de-emphasis gray) — the most underused and most frequently correct choice
- **No value-ramp on nominal categories** — it double-encodes length as hue and burns the only free channel
- **Every quantitative form carries a comparator.** Release gate.

---

## Color

Assigned by the job it does. Four jobs, four rules:

| Job | Rule |
|---|---|
| **Categorical** (identity) | Fixed slot order, assigned to the **entity**, never cycled, never reassigned by rank. A filter that removes a series must not repaint the survivors. |
| **Sequential** (magnitude) | One hue, light → dark. Never a rainbow. |
| **Diverging** (polarity) | Two hues reading as opposite (warm ↔ cool) with a **neutral gray** midpoint. Never a hue at the midpoint; never two cool poles. |
| **Status** (state) | Reserved tokens, never reused as "series 4", **always shipped with an icon and a text label** so state never rides on hue alone. |

### Categorical slots

| Slot | Hue | Light | Dark |
|:-:|---|---|---|
| 1 | blue | `#2a78d6` | `#3987e5` |
| 2 | orange | `#eb6834` | `#d95926` |
| 3 | aqua | `#1baf7a` | `#199e70` |
| 4 | yellow | `#eda100` | `#c98500` |
| 5 | magenta | `#e87ba4` | `#d55181` |
| 6 | green | `#008300` | `#008300` |
| 7 | violet | `#4a3aa7` | `#9085e9` |
| 8 | red | `#e34948` | `#e66767` |

**Slot ordering is the colorblind-safety mechanism, not cosmetics.** Candidate orderings were enumerated and only those clearing every adjacent-pair gate in both modes were kept.

- **Sequential:** blue, steps 100 → 700
- **Diverging:** blue ↔ red, gray midpoint (`#f0efec` light / `#383835` dark)
- **Status (fixed, never themed):** good `#0ca30c` · warning `#fab219` · serious `#ec835a` · critical `#d03b3b`

### Ink & chrome

| Role | Light | Dark |
|---|---|---|
| Chart surface | `#fcfcfb` | `#1a1a19` |
| Page plane | `#f9f9f7` | `#0d0d0d` |
| Primary ink | `#0b0b0b` | `#ffffff` |
| Secondary ink | `#52514e` | `#c3c2b7` |
| Muted (axis) | `#898781` | `#898781` |
| Gridline hairline | `#e1e0d9` | `#2c2c2a` |
| Baseline / axis | `#c3c2b7` | `#383835` |

### Normative palette rules

1. **Dark mode is selected, not computed** — its own validated steps against the dark surface, never an algorithmic inversion
2. **Text never wears the data color.** Values, labels, legends, axis text use ink tokens; identity comes from a colored mark *beside* the text
3. **Scatter / bubble / small-multiple forms cap at three series** — the full eight cannot clear all-pairs CVD separation. Adjacent forms (stacks, bars, lines) may use eight, with direct labels mandatory from the 4th
4. **Every categorical palette — including user and marketplace themes — must pass the automated validator in CI.** Lightness band, chroma floor, adjacent-pair CVD ΔE ≥ 8 (OKLab ×100), normal-vision ΔE ≥ 15, contrast. **A failing theme cannot be published.** Build gate, not review suggestion. *Scope of the adjacent-pair CVD gate:* ΔE ≥ 8 is enforced on **every** adjacent pair under **protanopia and deuteranopia** (the red-green deficiencies, ≈ 1 in 12 men), and under **tritanopia on every adjacent pair except slots 4–5** (yellow `#eda100`/`#c98500` next to magenta `#e87ba4`/`#d55181`), which separate at ΔE 7.5 (light) / 6.06 (dark) rather than 8. Tritanopia is ≈ 1 in 10 000 and not sex-linked; this one pair carries a single named, dated, recorded exemption in [`packages/tokens/palette-exemptions.json`](../packages/tokens/palette-exemptions.json), granted per the phase-01 plan-04 checkpoint ([ADR-0011](adr/README.md#adr-0011)). The exemption is scoped to exactly that `ruleId + themeId + subject`, records the measured ΔE at grant time, and **re-fails the build** if either value regresses; rule 5 texture fill and mandatory direct labels from the 4th series onward supply the non-color identity channel for the pair. Any *other* tritanopia failure, on any pair or future theme, still fails the gate globally.
5. **Texture is the backup identity channel** — one directional fill at 45°/135° only, triggered by the accessibility setting, print, or `forced-colors`. Never decorative, never default.

---

## Marks

| Mark | Spec |
|---|---|
| Bar / column | ≤ 24 px thick (cap it, leave air); 4 px rounded data-end, **square at the baseline**; one baseline |
| Line | 2 px, round join and cap |
| Marker / end-dot | ≥ 8 px (r ≥ 4), series color, 2 px surface ring |
| Area fill | series hue at ~10% opacity — a wash, never a saturated block |
| Gridlines / axes | one step off surface, **solid hairline**, recessive. **Never dashed.** |
| Separation | a **2 px surface-color gap** between touching marks; a **2 px surface ring** on overlapping markers. **Never a stroke drawn around a mark.** |

**Labeling:** direct labels before gridlines; gridlines before a second axis (and there is never a second axis). Label **selectively** — the endpoint, the extreme, the one series that matters. Never a number on every point. A label that doesn't fit moves outside the mark or drops to the tooltip; **it is never clipped**. Legends always present for ≥ 2 series; a single series needs none because the title names it.

---

## The degradation ladder

Every form declares how it degrades, because the solver resizes widgets. A form **never** renders below its legible minimum.

```
Flow          ──► Stacked bar ──► Top-3 status list ──► Stat tile
Baseline band ──► Sparkband    ──► Sparkline         ──► Stat tile
Heat grid     ──► Row of 7 cells                     ──► Stat tile
Horizon strip ──► Next-event countdown               ──► Stat tile
Arc meter     ──► Bullet                             ──► Stat tile
Status list   ──► Count + severity dot
```

Terminal state is always the stat tile, which must be legible at 2×1 (≈ 148 × 72 px) and in an OS widget's smallest size.

## Confidence & staleness

| Condition | Treatment |
|---|---|
| `confidence < 1` (forecast) | Ordered texture fill or dashed **data** line (dashing on data is permitted for forecasts — never on grid) + explicit "forecast" label |
| Older than 2× expected cadence | 60% opacity + relative age chip ("as of 2 h ago") |
| Source in error | Dimmed + "last updated" chip + inline reconnect, **last known value still shown** |
| Provisional baseline (< 7 obs) | Dotted envelope + "provisional" label |

> **A stale number must never render as if current.** Highest-severity visual defect class in the product.

## Type, space, motion

- **One variable UI sans** across everything including the hero figure. **No display or serif face anywhere** — a display face on a hero number reads as off-brand decoration. Scale 11/12/14/16/20/28/48/64 px, 1.45 body line-height. **Proportional figures on hero and stat-tile values; `tabular-nums` only where numbers align vertically.**
- 4 px base unit; 8/16/24 px widget padding by tier; 12 px gutter
- 12 px card radius, 6 px chips, 4 px data-ends
- One hairline ring (`rgba(ink, 0.10)`) + at most one soft shadow. **Widgets are plates on a surface, not floating cards on a desk.**
- Motion: 150 ms state · 220 ms layout · 320 ms board. One easing curve (`cubic-bezier(0.2, 0, 0, 1)`). **No motion ever loops** — on an always-on ambient surface that is a vestibular and battery liability.
- Density: Comfortable (default) · Compact (−25% padding, −1 step) · Ambient (hero + 2, oversized)

## Theming

A theme sets the surface pair, ink ramp, accent (becoming categorical slot 1), radius scale, and density default. A theme **cannot** change status colors, mark specs, the form grammar, or contrast floors. Six first-party themes at GA. **No theme may drop any text/background pair below WCAG 2.2 AA, and the publishing pipeline enforces it mechanically.**

---

## Token implementation

The tokens are **TS-first**: the source of truth is strict TypeScript in `packages/tokens/src/themes/` — one `Theme` const per surface — so the validator and `apps/web` import the same objects, with no parse step. Four theme surfaces ship in Phase 1:

| Theme id | Mode | Surface pair (chart / page) |
|---|---|---|
| `lumen-light` | light | `#fcfcfb` / `#f9f9f7` |
| `lumen-dark` | dark | `#1a1a19` / `#0d0d0d` |
| `paper-light` | light | `#faf7f0` / `#f4f0e6` |
| `carbon-dark` | dark | `#17181a` / `#0a0b0c` |

`scripts/emit-tokens.mjs` generates CSS custom properties under the `--wh-*` scheme (`--wh-surface-*`, `--wh-ink-*`, `--wh-chrome-*`, `--wh-accent`, `--wh-cat-1..8`, `--wh-diverging-mid`, `--wh-seq-blue-100..700`, `--wh-status-*`, `--wh-radius-card`) plus an exhaustive token-name manifest. Generated output is **committed**, not gitignored, so a palette change appears as a readable CSS diff in the PR.

- `pnpm tokens:emit` — regenerate `packages/tokens/generated/*` after changing a theme
- `pnpm tokens:check` — fails the build if generated output drifts from the typed source (a hand-edit is a build failure)
