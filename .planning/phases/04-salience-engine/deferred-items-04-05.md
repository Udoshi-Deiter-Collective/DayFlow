# Deferred Items — Plan 04-05 (out-of-scope discoveries)

Logged by the 04-05 parallel executor. These are NOT caused by 04-05's changes and are outside this
plan's disjoint file set (`packages/core/src/rules/*`, `packages/core/src/tuning/{affinity,chronotype,calibrator}.{ts,test.ts}`,
`packages/core/src/__fixtures__/verdicts.*`, and the `tuning/`+`__fixtures__/` barrels). Per the GSD
scope boundary, they were left untouched.

## Pre-existing repo-wide `pnpm lint` (biome) failures

`pnpm lint` (repo-wide `biome check .`) exits non-zero on the base commit `c5bd42c`, BEFORE any
04-05 change. The 04-05 source + test files are biome-clean (`biome check packages/core/src` → 0
errors). The plan's Task 3 acceptance criterion `pnpm lint passes` cannot be met repo-wide because of
this pre-existing debt; the 04-05 files themselves pass. Flagged files (all out of scope):

- `apps/web/alpha-news.ts` — `lint/style/useTemplate` (2×)
- `apps/web/index.html` — `lint/style/useTemplate`
- `apps/web/src/sentinel/sentinel.css` — `noDescendingSpecificity`, `noImportantStyles` (2×)
- `apps/web/vitest.config.ts`, `packages/core/vitest.config.ts`, `packages/forms/vitest.config.ts`,
  `packages/tokens/vitest.config.ts`, `tools/boundaries/vitest.config.ts` — `suppressions/unused`
  (stale `biome-ignore` on the `noDefaultExport` suppression now that the rule context changed)
- `packages/store/src/__tests__/migration.test.ts` — `useLiteralKeys`
- `scripts/ci-local.mjs` — `noUndeclaredEnvVars`, `useLiteralKeys`
- `scripts/design-check.test.mjs` — `useTemplate` (2×)
- `tools/grit/fixtures/comparator-required.fixture.ts` — `suppressions/unused`

Recommendation: a dedicated lint-debt cleanup pass (or `/gsd-quick`) — many are `FIXABLE` via
`pnpm lint:fix`, but applying that repo-wide would touch files owned by other plans/waves and is not
safe to do from a parallel 04-05 worktree.
