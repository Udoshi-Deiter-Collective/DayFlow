# @widgethub/tokens

Design tokens, themes, and the palette validator (a CI build gate). Defines the four Lumen color
jobs across all four theme surfaces (2 light + 2 dark); a raw color value, non-token reference, or
contrast-failing pair fails the build independently per surface (FOUND-02).

## Boundary rule

`tokens` is a leaf: it **may import** nothing from the repo and is imported by `forms` and `ui`. It
carries the palette-validator logic; `scripts/` holds the CI entrypoint (PRD §13.2). Enforced by
`dependency-cruiser` (plan 02).

## Filled in

Phase 1 — Lumen tokens, four-surface theme sets, and the palette validator.
