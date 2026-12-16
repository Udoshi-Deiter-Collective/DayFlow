# Alpha Orbit Demo — Separate Surface Scope Ruling

**Status** — Amended by [ADR-0013](adr/README.md#adr-0013) on 2026-12-16.

> Shared palettes and build-time token generation are now approved. The original ruling below records the pre-migration implementation. ADR-0013 takes precedence wherever the two conflict. The standalone runtime, offline packaging, data safeguards and current validation coverage remain required throughout the [migration](emberline-adoption-plan.md).

**User ruling:** 2026-12-16
**Governs:** `apps/web/public/alpha/**` (the alpha orbit demo)
**Normative spec for this surface:** `DESIGN.md` (repo root)

## Original ruling

The surfaces are **separate**. There are two distinct visual systems in this repository, and
they must never share a palette, a token graph, or an import graph:

1. **The Lumen system** — the canonical nine-form grammar in `packages/forms`, driven by the
   `--wh-*` design-system tokens in `packages/tokens` across four validated themes
   (`lumen-light`, `lumen-dark`, `paper-light`, `carbon-dark`). Every `src` surface
   (`apps/web/src/**`) and every package renders through this system and is **fully gated** by
   the raw-color / token-reference validator (`scripts/validate-palette.mjs`).

2. **The alpha orbit demo** — a standalone, vanilla HTML/CSS/JS investor/evaluation surface at
   `apps/web/public/alpha/**`, served at `/` via the `/ -> /alpha/index.html` redirect. It is a
   **separate surface** governed entirely by `DESIGN.md`, with its own flat dark palette and its
   own fonts. It is **not** part of the Lumen system.

This document is the recorded scope ruling. The alpha demo is a **separate surface** and is
intentionally **excluded from the Lumen palette validator**.

## The alpha surface's own palette (governed by DESIGN.md, NOT Lumen)

The demo defines its colors as surface-local CSS custom properties in
`apps/web/public/alpha/orbit.css` (e.g. `--ink`, `--paper`, `--accent`). These are the demo's
**own** tokens — they are deliberately **not** `--wh-*` and must never be rewritten as `--wh-*`
tokens. The roles follow `DESIGN.md` section 2:

| Role in the alpha surface | Hex | Use |
| --- | --- | --- |
| Ink (navigation / scanning background) | `#101521` | background for the scanning surface |
| Paper / oat (readable type) | `#EDECE2` | type and readable interface symbols |
| Slate / grid / line (supporting marks) | `#AAB9CF` / `#303D53` / `#798BA8` | supporting text, dividers, grid, focus outlines |
| Crimson-orange (action accent) | `#FF5036` | **reserved** for the main action and a single verified-change underline only |

DESIGN.md additionally governs the globe/orbit stipple and the categorical topic marks for this
surface. All of these are the alpha demo's own palette, outside the Lumen `--wh-*` system.

## Enforcement — the narrow scan exclusion

`scripts/scan-raw-colors.mjs` carries a `SCAN_EXCLUDED_PREFIXES` constant containing exactly one
entry: `apps/web/public/alpha/`. `collectScanFiles()` drops any file under that prefix before
either scan runs, so the alpha demo's governed palette does not register as raw-color hits in the
Lumen gate. The exclusion is deliberately **narrow**:

- It covers **only** `apps/web/public/alpha/`.
- It does **not** cover `apps/web/src/**`, `packages/**`, or any Lumen surface — all of those stay
  fully gated.
- It must never be widened to a Lumen surface. Widening it would be a bypass of the gate and of
  this ruling.

With the exclusion in place, `pnpm validate:palette` exits 0: the four Lumen themes still PASS
(with their existing ADR-0011 exemption), and the alpha demo's colors are no longer counted as raw
hits.

## Forbidden couplings

The alpha surface **MUST NOT**:

- import or reference `@widgethub/forms` (the nine-form grammar), or
- import, reference, or define any `--wh-*` design-system token, or
- modify `packages/forms`, `packages/tokens`, or any Lumen theme/token file.

It is vanilla HTML/CSS/JS and stays that way.

## If DESIGN.md's aesthetic is ever wanted inside the forms

Porting DESIGN.md's look into the Lumen forms is a **new, validated Lumen theme** — a palette that
must pass the full palette validator (contrast, CVD separation, ratchet) as a first-class theme. It
is **not** a bypass and **not** an extension of this exclusion. The scan exclusion here exists
solely because the alpha demo is a separate surface; it is not a license to put raw colors anywhere
else.

## DESIGN.md is the sole normative spec for this surface (ruling 2026-12-16)

Plan `03-05-PLAN.md` was authored against an **older** draft of DESIGN.md and its Task 2 carried
stale literal acceptance greps — a four-color flat palette (`#101012` / `#F3F0E9` / `#747479` /
`#FF5036`), Barlow Semi Condensed headlines, and a flat pair of interrupted elliptical orbit paths.
The repository `DESIGN.md` has since moved on. On **2026-12-16** the user ruled that **DESIGN.md
governs**: those plan-Task-2 literals are **stale and void**, and the alpha surface must **not** be
regressed to the old flat spec. The surface is verified and finished against the **current**
DESIGN.md intent, whose authoritative choices for this surface are:

- **Palette** — the two-surface model in DESIGN.md section 2: midnight `#101521` (scanning
  background) with oat `#EDECE2` type, flipping to paper `#EDECE2` / ink `#101521` in the reading
  view, plus the slate/steel/graphite/stone/pewter supporting marks and the **24-color categorical
  set** (globe stipple `#17284A`/`#426CAA`, grids `#2B4269`/`#6388BD`, ice `#93BDF3`, night-blue
  selected row `#1C2B43`, and the topic marks blue/orange/aqua/ochre/rose/violet/coral). The
  crimson-orange `#FF5036` stays **reserved** for the main action and a single verified-change
  underline.
- **Typography** — **Source Sans 3 throughout** (regular + semibold, tabular figures on aligned
  comparisons). There is **no Barlow**; only the Source Sans 3 400/600 woff2 are wired via
  `@font-face`.
- **Navigation surface** — a populated, **rotatable 3D sphere** with perspective-projected
  latitude/longitude/equator and a stippled surface that turns with the mesh. DESIGN.md section 6
  states explicitly that *"a flat pair of ellipses or a carousel that only advances on release
  fails the interaction"* — so the stale plan's two-ellipse acceptance is deliberately **not** met.

The plan's intent-level requirements still stand and are satisfied: the accent is reserved;
`@font-face` is wired to the staged Source Sans 3 woff2; there are no forbidden effects
(gradients/shadows/glass/glows/looping motion); reduced motion settles immediately; there is no
`--wh-*` token or `@widgethub/forms`/`@widgethub/tokens` leak into the surface; and story/publisher
strings are rendered through an HTML-escaping helper (`esc()`) with URLs protocol-gated
(`httpsUrl()`), never raw `innerHTML` of untrusted source strings.
