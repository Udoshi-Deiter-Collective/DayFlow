# Deferred Items — Phase 04 (salience-engine)

Out-of-scope discoveries logged during execution. NOT fixed by the plan that found them.

## Pre-existing: `suppressions/unused` Biome error in all 8 `vitest.config.ts` files

- **Found during:** 04-01 Task 2 (`pnpm lint` run)
- **Observation:** `pnpm lint` (biome check .) reports 2 errors + 66 warnings + 359 infos repo-wide at base commit `a70e8ba`. The 2 errors are `suppressions/unused` on the `// biome-ignore lint/style/noDefaultExport: …` comment present in every package's `vitest.config.ts` (root, apps/web, packages/core, packages/connectors, packages/forms, packages/store, packages/tokens, tools/boundaries). The installed Biome (2.6.11) does not flag `noDefaultExport` for these files, so the suppression comment is considered to "have no effect."
- **Confirmed pre-existing:** `git show a70e8ba:packages/core/vitest.config.ts` already contains the flagged comment, unmodified by this plan. Not caused by 04-01 changes.
- **Scope decision:** OUT OF SCOPE for 04-01 (only touches `packages/core/vitest.config.ts`, and Task 3 must PRESERVE the `biome-ignore` comment per plan). 04-01's own new files lint clean (biome exit 0). The `noDefaultExport` suppression is a cross-cutting repo config concern spanning 8 files owned by Phases 1–3.
- **Suggested owner:** a dedicated lint-hygiene pass (or whichever plan next touches the shared Biome/vitest config). Either enable `style/noDefaultExport` in the Biome config (so the suppression is needed again) or remove the now-unused suppression comments across all 8 configs.

## Pre-existing: 2 Biome `format` errors in `packages/connectors` test files

- **Found during:** 04-03 Task 1 (`pnpm lint` run at base `15c5ed22`)
- **Observation:** `pnpm lint` (biome check .) reports 2 `format` errors repo-wide: `packages/connectors/src/ics/normalize.test.ts:1` and `packages/connectors/src/open-meteo/normalize.test.ts:1`, plus 67 warnings. Both error files are UNMODIFIED by 04-03 (`git status` shows them clean).
- **Scope decision:** OUT OF SCOPE for 04-03 (touches only `packages/core/src/tuning/` and `packages/store/src/` tuning additions). 04-03's own new files lint clean (biome exit 0 on `packages/core/src/tuning/`).
- **04-03 contribution:** +1 non-blocking `lint/complexity/useMathMinMax` warning on `clampOffset`'s mandated two-sided ±0.08 ternary (`resolve.ts`). The explicit ternary is the plan's normative clamp form (AC3) and `biome check` exits 0 on warnings, so this does not fail the lint gate. Rewriting to `Math.min/Math.max` would violate the plan's exact-clamp acceptance grep.
- **Suggested owner:** the connectors-owning phase or the same lint-hygiene pass above.

## Pre-existing: `apps/web` gallery + alpha-news typecheck errors (root `tsc -b`)

- **Found during:** 04-03 Task 3 (`pnpm typecheck` / `typecheck:clean` run)
- **Observation:** The root project-reference build (`tsc -b`) fails with ~15 errors ALL inside `apps/web`: `src/gallery/*.ts(x)` and `src/twin`/`fixtures` cannot resolve `@widgethub/forms`, several `implicitly any` params (`FormRenderer.tsx`, `builders.ts`, `Gallery.tsx`), and `apps/web/alpha-news.ts` cannot find `fast-xml-parser`. Every erroring file is UNMODIFIED by 04-03.
- **Root cause:** `@widgethub/forms` is not emitting `.d.ts` into the reference chain in this worktree's partial build state, and `alpha-news.ts` depends on an uninstalled `fast-xml-parser`. These are app-layer build-order/dependency concerns owned by Phase 3 (the gallery) and the alpha-news bundle, not the engine.
- **Scope decision:** OUT OF SCOPE for 04-03. The plan's Task-3 verification is `pnpm --filter @widgethub/store test --run && pnpm --filter @widgethub/store exec tsc -b --force` — BOTH pass (exit 0). `@widgethub/core` and `@widgethub/store` each typecheck clean in isolation with their deps built. 04-03 added zero `apps/web` surface.
- **Suggested owner:** the `apps/web`/forms-owning phase (3) or a workspace build-graph fix.
