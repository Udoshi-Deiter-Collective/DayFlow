# Deferred Items — Phase 04 (salience-engine)

Out-of-scope discoveries logged during execution. NOT fixed by the plan that found them.

## Pre-existing: `suppressions/unused` Biome error in all 8 `vitest.config.ts` files

- **Found during:** 04-01 Task 2 (`pnpm lint` run)
- **Observation:** `pnpm lint` (biome check .) reports 2 errors + 66 warnings + 359 infos repo-wide at base commit `a70e8ba`. The 2 errors are `suppressions/unused` on the `// biome-ignore lint/style/noDefaultExport: …` comment present in every package's `vitest.config.ts` (root, apps/web, packages/core, packages/connectors, packages/forms, packages/store, packages/tokens, tools/boundaries). The installed Biome (2.6.11) does not flag `noDefaultExport` for these files, so the suppression comment is considered to "have no effect."
- **Confirmed pre-existing:** `git show a70e8ba:packages/core/vitest.config.ts` already contains the flagged comment, unmodified by this plan. Not caused by 04-01 changes.
- **Scope decision:** OUT OF SCOPE for 04-01 (only touches `packages/core/vitest.config.ts`, and Task 3 must PRESERVE the `biome-ignore` comment per plan). 04-01's own new files lint clean (biome exit 0). The `noDefaultExport` suppression is a cross-cutting repo config concern spanning 8 files owned by Phases 1–3.
- **Suggested owner:** a dedicated lint-hygiene pass (or whichever plan next touches the shared Biome/vitest config). Either enable `style/noDefaultExport` in the Biome config (so the suppression is needed again) or remove the now-unused suppression comments across all 8 configs.
- **Re-encountered in 04-06:** `pnpm lint` still exits 1 with exactly these 2 `suppressions/unused` errors (on `apps/web/vitest.config.ts:9`, `tools/boundaries/vitest.config.ts:3`, `vitest.config.ts:3` — Biome dedupes to 2). 04-06 edited `vitest.config.ts` (root) and `packages/core/vitest.config.ts` to activate the QUAL-03 coverage thresholds but did NOT touch the `biome-ignore` comment lines; the 04-06 new files (engine/*, scripts/engine-bench.mjs, all backfill tests) and the core barrel export-sorter are biome-clean. Error count is unchanged (still 2 pre-existing). Not fixable in 04-06 without touching the cross-cutting 8-config suppression concern that this plan does not own.

## Pre-existing: `baseline/compute.ts` at 83.33% branch coverage (< 95% gate)

- **Found during:** 04-02 verification (`vitest run --project core --coverage` against the per-package config).
- **Observation:** A direct `--coverage` run exits 1 because `src/baseline/compute.ts` sits at 83.33% branch coverage (uncovered line 50), below the 95% per-directory threshold declared in `packages/core/vitest.config.ts`. This is the only directory below gate; `src/salience/**` (this plan's deliverable) is at **100% branch / 100% functions**.
- **Confirmed pre-existing:** `baseline/compute.ts` landed in 04-01; the 04-01 vitest config comment explicitly documents it ("baseline/compute.ts currently sits at 83% branch… must not be activated on baseline until its branch tests are completed — tracked for 04-06"). Not caused by 04-02.
- **Scope decision:** OUT OF SCOPE for 04-02 (salience only). The per-directory `coverage.thresholds` in the per-package config are NOT root-wired yet (04-01 scoping), so the project test command `pnpm --filter @widgethub/core test` passes (131 tests, exit 0) — the threshold error surfaces only on a direct `--coverage` run.
- **Suggested owner:** 04-06 (owns flipping on real branch-coverage enforcement by root-wiring the five per-directory thresholds, and completing `baseline/compute.ts` branch tests to 95%).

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
