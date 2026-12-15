# Phase 02 — Deferred Items

Out-of-scope discoveries logged during execution (per the SCOPE BOUNDARY rule — pre-existing issues
in files not owned by the executing plan are logged here, not fixed).

## Pre-existing `pnpm lint` failure in 02-04 config files (found during 02-05 Task 2)

- **Found during:** 02-05 Task 2 (`pnpm lint` acceptance gate).
- **Issue:** `pnpm lint` (`biome check .`) exits 1 with a `suppressions/unused` ERROR on seven
  `vitest.config.ts` files:
  - `vitest.config.ts:3`
  - `apps/web/vitest.config.ts:9`
  - `packages/connectors/vitest.config.ts:8`
  - `packages/core/vitest.config.ts:3`
  - `packages/store/vitest.config.ts:9`
  - `packages/tokens/vitest.config.ts:3`
  - `tools/boundaries/vitest.config.ts:3`
- **Root cause:** `biome.json` has an `overrides` block that sets
  `style.noDefaultExport: "off"` for `**/vite.config.ts`, `**/vitest.config.ts`,
  `**/playwright.config.ts`. Each of those config files ALSO carries a
  `// biome-ignore lint/style/noDefaultExport: …` suppression comment. Because the override already
  disables the rule for those files, the suppression comment suppresses nothing, and biome 2.6.11
  flags it as `suppressions/unused` (error severity).
- **Pre-existing:** Both the `biome.json` override AND the seven suppression comments are present at
  the plan base commit `36b1cd9` ("docs(02-04): complete fetch host & store worker plan"). This plan
  (02-05) did not introduce or touch any of these files. `pnpm lint` was already red at the base.
- **Not fixed here (scope):** The seven files are outside 02-05's `files_modified`. The 02-05 files
  (`apps/web/src/inspector/**`, `App.tsx`, `main.tsx`, `e2e/a11y.spec.ts`) are biome-clean in
  isolation (0 errors). The one-line-each fix is to delete the now-redundant suppression comments (or
  remove the override); it belongs to whoever owns the 02-04 config/tooling files, not to the UI
  inspector plan.
- **Suggested owner/fix:** A 02-04 follow-up / tooling pass — delete the seven dead
  `biome-ignore lint/style/noDefaultExport` comments (the `biome.json` override already handles the
  rule), or re-enable `noDefaultExport` for config files and keep the suppressions. Either makes
  `biome check .` exit 0 again.
