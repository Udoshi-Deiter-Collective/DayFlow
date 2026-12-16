# Deferred Items — Phase 03 (the-nine-forms)

Out-of-scope discoveries logged during execution. NOT fixed by this plan (SCOPE BOUNDARY:
only auto-fix issues directly caused by the current task's changes).

## From 03-01 (forms foundation)

### Pre-existing lint errors in untouched files (baseline `657a648`)

`pnpm lint` reports 2 error-severity findings on the tree as inherited from the
"baseline in-flight alpha WIP" commit. None are in `packages/forms/**` or any file in
this plan's `files_modified`:

1. `packages/connectors/src/ics/normalize.test.ts:1` — Biome formatter drift (format error).
2. `packages/connectors/src/open-meteo/normalize.test.ts:1` — Biome formatter drift (format error).

Plus ~48 warnings / ~312 infos across `apps/web/alpha-news.ts`, `apps/web/index.html`,
`apps/web/public/alpha/*`, `scripts/package-web-alpha.mjs`, `apps/web/src/sentinel/*`,
`playwright.config.ts`, `scripts/ci-local.mjs` — all alpha-WIP or pre-existing, untouched here.

These predate this plan and are owned by whoever lands the alpha WIP / connectors formatting.
Left untouched to avoid cross-plan contention and out-of-scope churn.
