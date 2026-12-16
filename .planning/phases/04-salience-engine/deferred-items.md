# Deferred Items — Phase 04 (salience-engine)

Out-of-scope discoveries logged during execution. NOT fixed by the plan that found them.

## Pre-existing: `suppressions/unused` Biome error in all 8 `vitest.config.ts` files

- **Found during:** 04-01 Task 2 (`pnpm lint` run)
- **Observation:** `pnpm lint` (biome check .) reports 2 errors + 66 warnings + 359 infos repo-wide at base commit `a70e8ba`. The 2 errors are `suppressions/unused` on the `// biome-ignore lint/style/noDefaultExport: …` comment present in every package's `vitest.config.ts` (root, apps/web, packages/core, packages/connectors, packages/forms, packages/store, packages/tokens, tools/boundaries). The installed Biome (2.6.11) does not flag `noDefaultExport` for these files, so the suppression comment is considered to "have no effect."
- **Confirmed pre-existing:** `git show a70e8ba:packages/core/vitest.config.ts` already contains the flagged comment, unmodified by this plan. Not caused by 04-01 changes.
- **Scope decision:** OUT OF SCOPE for 04-01 (only touches `packages/core/vitest.config.ts`, and Task 3 must PRESERVE the `biome-ignore` comment per plan). 04-01's own new files lint clean (biome exit 0). The `noDefaultExport` suppression is a cross-cutting repo config concern spanning 8 files owned by Phases 1–3.
- **Suggested owner:** a dedicated lint-hygiene pass (or whichever plan next touches the shared Biome/vitest config). Either enable `style/noDefaultExport` in the Biome config (so the suppression is needed again) or remove the now-unused suppression comments across all 8 configs.
