# Accessibility

**There is no accessible mode. The default build is the accessible build.**

WidgetHub has no target demographic, which is a design constraint rather than a marketing position: "everyone" includes low-vision users, screen-reader users, motor-impaired users, people with vestibular disorders, people reading in a second language, and people who have never configured software in their lives. One artifact has to serve all of them.

---

## Conformance

**Target: WCAG 2.2 Level AA across web, desktop, and mobile, with selected AAA criteria.**

A **VPAT / Accessibility Conformance Report is published at GA** and updated per minor release.

| | Status |
|---|---|
| Conformance statement | *Pending — publishes at GA (M3, Dec 2027)* |
| VPAT / ACR | *Pending* |
| External audit | *Scheduled M2 (Jun–Aug 2027) — deliberately before GA, not during it* |

Automated coverage is necessary and insufficient: axe-core catches roughly a third of real barriers. **Every release candidate also gets a manual pass on the top 20 journeys with VoiceOver, NVDA, and TalkBack.**

---

## Requirements

### Perceivable

- Contrast ≥ 4.5:1 body, ≥ 3:1 large text and UI components — **enforced mechanically by the token validator in CI.** A theme that fails cannot be published. With six first-party themes and an open theme marketplace, mechanical enforcement is the only thing that keeps this true.
- **Nothing is encoded by color alone.** Status = icon + label. Series = legend + selective direct labels. Life-area spine = glyph + hue. Trend = arrow + sign.
- Full-CVD support via the texture channel; deuteranopia / protanopia / tritanopia simulation in the SDK harness and in CI screenshot diffs.
- **Text zoom to 200% with no loss of content or function** — the board reflows to fewer columns rather than clipping. Tested at 200% and 400%.
- **Every form has a table-view twin.** No value is reachable only through a chart, only through color, or only through a tooltip.

### Operable

- **100% keyboard operable** — including the grid editor, the Chronoscope time scrub, lens application, and every widget action. Visible focus indicators meeting 2.4.11/2.4.12.
- **Tab order equals salience order**, which equals DOM order, independent of visual position. The screen-reader experience traverses the true priority ranking.
- Touch targets ≥ 44×44 CSS px. Chart hit areas ≥ 24 px including the surface gap, with a nearest-point layer for dense marks.
- **All motion respects `prefers-reduced-motion`** — reflow becomes cross-fade, replay becomes discrete stepping, and **nothing ever loops**.
- **No time limits on any interaction.** Alerts persist until acknowledged; nothing auto-dismisses information the user has not seen.
- **No drag-required interaction anywhere.** Grid editing and scrubbing always have keyboard equivalents.

### Understandable

- **Plain language at a 9th-grade reading level** for default copy, measured in CI on user-facing strings. **7th grade for alerts and safety copy.**
- Consistent navigation, widget anatomy, and action placement across every surface.
- Errors state cause and remedy in plain language; technical detail lives behind "Details."
- **Every number states its unit, its period, and its comparator.** "$340" is not acceptable copy. "$340 spent on dining this month, 24% above your usual" is.

### Robust

- Semantic HTML, correct ARIA — and no ARIA where semantics suffice. Proper roles on the custom grid.
- `forced-colors` / Windows High Contrast support, with the texture channel auto-enabled.
- Tested with VoiceOver (macOS/iOS), NVDA and JAWS (Windows), TalkBack (Android), Orca (Linux), plus Switch Control and Voice Control.

---

## The self-organizing problem

A board that rearranges itself could trivially become a screen-reader nightmare of constant announcements. Three mechanisms prevent that:

1. **Tiered, rate-limited live regions.** Only T0/T1 alerts and hero changes announce — `polite`, or `assertive` for T0. **Reflow does not announce.** Users can set announcements to off, hero-only, or alerts-only.
2. **No widget animates while its content is being read aloud.**
3. **"Keep my layout still"** extends the dwell requirement to 10 ticks and the move budget to 1/hour — a near-static board that still re-sorts overnight. It is surfaced the first time the board visibly moves, not buried in settings.

---

## Inclusive design beyond conformance

| Need | Provision |
|---|---|
| **Low vision** | Ambient density (oversized type), 200%+ zoom, high-contrast themes, per-board type-scale override |
| **Cognitive load / ADHD** | Simple mode (L0), "Keep my layout still", a hard cap on visible widgets, Focus view mode, zero-decoration themes |
| **Motor impairment** | Full keyboard, voice control, large targets, no drag-required interaction, adjustable long-press duration |
| **Deaf / hard of hearing** | **No audio-only information ever.** Alert sounds always paired with visual and haptic. |
| **Blind / screen-reader** | Table twins, summary templates, salience-ordered traversal, tiered announcements, a spoken Brief |
| **Vestibular disorders** | Reduced-motion compliance, no parallax, no looping motion, no auto-playing replay |
| **Second-language readers** | Plain language, glyph+text labeling, locale-correct units and number formats |
| **Older adults** | Large-type default option offered at setup, no gesture-only interactions, plain labels over icons alone, no time pressure |
| **Children & teens (13+)** | No dark patterns, no engagement mechanics, no purchase prompts in the board surface |

---

## Internationalization

- **Launch locales (GA):** en-US, en-GB, es, fr, de, pt-BR, ja
- **RTL (ar, he) in the first post-GA release.** RTL is a layout-correctness problem across a bidirectional grid and a time rail; shipping it half-done is worse than shipping it later.
- ICU message format. **No string concatenation** — pluralization and gender are ICU's job, not `if` statements.
- Locale-correct units (metric/imperial, 12/24-hour, week start, separators); currency shown in both display and original currency.
- **Time zones done properly** — IANA zones, DST-safe window arithmetic, correct travel handling. Getting this wrong silently corrupts baselines, which makes it a correctness issue, not a polish issue.
- Pseudo-localization in CI for truncation; a 35% string-expansion allowance in every layout.
- **Every string ships with a description and a screenshot reference.** Untranslatable or ambiguous strings are a defect class.

---

## Reporting a barrier

**accessibility@acumenus.net.** We treat accessibility barriers as defects with the same severity process as functional bugs, and we will tell you the target release rather than closing the report with a workaround.
