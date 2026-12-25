# DayFlow CI

CircleCI uses [config.yml](config.yml) for GitHub pull requests and pushes to the default
branch. The GitHub OAuth project settings control PR-only builds and auto-cancellation.
Use **Run Pipeline** in CircleCI or `circleci run trigger --branch main` for a manual run.

`ci-ok` runs after all twelve suites pass. The database job uses a Linux VM so the test
harness can reach Postgres and Redis via loopback. Browser jobs use the Playwright image
matching the workspace version. CircleCI timeouts below measure silence per step.
The default is ten minutes.

## The twelve suite jobs

| Job | Enforces | Command(s) | Timeout | What it asserts today |
|---|---|---|---|---|
| `lint` | FOUND-01/02/03 | `pnpm lint` | 10 min | Biome across the tree, including the GritQL ambient-clock plugin on `packages/core` |
| `typecheck` | FOUND-03 | `pnpm typecheck` | 10 min | `tsc -b` across all project references, including the core and tokens purity projects |
| `boundaries` | FOUND-01 | `pnpm boundaries` → `pnpm boundaries:core-purity` → `pnpm check:actions` → `pnpm test:check-actions` → `pnpm exec vitest run --project boundaries` | 10 min | Nine named package-boundary rules, the manifest-level core-purity assertion, and the meta-test that proves each rule still fires |
| `palette` | FOUND-02 | `pnpm typecheck` → `pnpm tokens:check` → `pnpm validate:palette` | 10 min | The four theme surfaces independently: raw-colour scan, dangling-reference integrity for every design token, plus the OKLab, colour-vision-deficiency and WCAG-contrast rules |
| `unit` | FOUND-03 | `pnpm typecheck` → `pnpm test` → `pnpm test:core:coverage` | 15 min | Vitest core, tokens and boundaries projects. Coverage is uploaded, **not** thresholded — Phase 4 (QUAL-03) owns the coverage gate |
| `build` | FOUND-03 | `pnpm build` + assert `apps/web/dist/index.html` | 10 min | Turbo build; `apps/web` produces a real Vite production bundle |
| `visual` | FOUND-03 | `pnpm build` → `pnpm test:forms` (in `mcr.microsoft.com/playwright:v1.66.0-noble`) | 20 min | 12 token-sheet baselines — 6 surfaces × 2 motion settings — in the pinned Playwright container so font rendering matches |
| `a11y` | A11Y-* / FOUND-03 | `a11y-shard` ×10: `pnpm build` → `pnpm test:a11y --shard=n/10`; `a11y` fails unless all ten pass and then checks the mobile alpha | 20 min per shard | axe at WCAG 2.2 AA on all six surfaces, zero serious or critical |
| `perf` | FOUND-03 | `pnpm build` → `pnpm test:perf` → `node scripts/engine-bench.mjs` → `pnpm test:bundle` | 10 min | Hard 180 KB gzip ceiling, the undroppable budget-manifest invariant, the charting-library bundle scan; writes the bundle size to `perf-report.json` |
| `security` | FOUND-03 (docs/TESTING.md) | gitleaks (pinned + checksum-verified) · `pnpm audit --audit-level high --prod` · `pnpm security:deps` · `pnpm security:licenses` · `pnpm security:workflows` | 10 min | Secret scan, production dependency audit, install-lifecycle-script ban, no AGPL package in the web app, CircleCI workflow hygiene |
| `integration` | SIG-01..05, CONN-01/02 | `pnpm typecheck` → `pnpm test:store` → `pnpm test:connectors` | 15 min | Store SQL round-trips on `node:sqlite` and the connector normalizer matrix |
| `relay-database` | MSG-155..159 | `pnpm typecheck` → `pnpm test:relay:database` | 15 min | All relay tests with a throwaway, pinned Postgres 17 and Redis 7, and the roles of `deploy/docker/postgres-init`. Fails if any test was skipped |

## Verification

Run `circleci config validate` and `circleci config process .circleci/config.yml` to validate
and expand the workflow. Run `pnpm security:workflows` to check suite coverage, dependencies,
executor versions and frozen installs. Run `pnpm run ci` locally with Docker available.
Set `RUN_BROWSER=1` to include the browser suites. CircleCI scans commits after the migration baseline on main,
including intermediate changes in a pull request. See [branch protection](../.github/BRANCH_PROTECTION.md).
