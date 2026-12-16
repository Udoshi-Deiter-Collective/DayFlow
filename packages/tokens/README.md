# @widgethub/tokens

Design tokens, themes, and the palette validator (a CI build gate). Defines the four Lumen color
jobs across six themes (three light and three dark). A raw color value, non-token reference, or
contrast-failing pair fails the build independently per surface (FOUND-02).

## Boundary rule

`tokens` is a leaf: it **may import** nothing from the repo and is imported by `forms` and `ui`. It
carries the palette-validator logic; `scripts/` holds the CI entrypoint (PRD §13.2). Enforced by
`dependency-cruiser` (plan 02).

## Editing

See [DESIGN.md](../../DESIGN.md). Update UI, instrument and control roles in `src/themes/foundation.ts` and data roles in `src/palette`. Run `pnpm typecheck`, `pnpm tokens:emit`, `pnpm tokens:check` and `pnpm validate:palette`. The CSS, manifest, standalone alpha assets and guide reference are generated together.
