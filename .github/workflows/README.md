# CI workflows

`ci.yml` is the gate that stands between a pull request and `main`. It runs twelve named suite jobs plus
an aggregator (`ci-ok`). Every job is required; none may be bypassed; and — the point of this phase —
**a gate that warns is not a gate**: no job is allowed to use `continue-on-error`, so a budget breach,
a boundary violation, a palette failure, or a leaked secret *fails the PR* rather than printing a
warning someone will scroll past.

## The twelve suite jobs

| Job | Enforces | Command(s) | Timeout | What it asserts today |
|---|---|---|---|---|
| `lint` | FOUND-01/02/03 | `pnpm lint` | 10 min | Biome across the tree, including the GritQL ambient-clock plugin on `packages/core` |
| `typecheck` | FOUND-03 | `pnpm typecheck` | 10 min | `tsc -b` across all project references, including the core and tokens purity projects |
| `boundaries` | FOUND-01 | `pnpm boundaries` → `pnpm boundaries:core-purity` → `pnpm exec vitest run --project boundaries` | 10 min | Nine named package-boundary rules, the manifest-level core-purity assertion, and the meta-test that proves each rule still fires |
| `palette` | FOUND-02 | `pnpm typecheck` → `pnpm tokens:check` → `pnpm validate:palette` | 10 min | The four theme surfaces independently: raw-colour scan, dangling-reference integrity for every design token, plus the OKLab, colour-vision-deficiency and WCAG-contrast rules |
| `unit` | FOUND-03 | `pnpm typecheck` → `pnpm test` → `pnpm exec vitest run --coverage` | 15 min | Vitest core, tokens and boundaries projects. Coverage is uploaded, **not** thresholded — Phase 4 (QUAL-03) owns the coverage gate |
| `build` | FOUND-03 | `pnpm build` + assert `apps/web/dist/index.html` | 10 min | Turbo build; `apps/web` produces a real Vite production bundle |
| `visual` | FOUND-03 | `pnpm build` → `pnpm test:forms` (in `mcr.microsoft.com/playwright:v1.66.0-noble`) | 20 min | 12 token-sheet baselines — 6 surfaces × 2 motion settings — in the pinned Playwright container so font rendering matches |
| `a11y` | A11Y-* / FOUND-03 | `a11y-shard` ×6: `pnpm build` → `pnpm exec playwright install --with-deps chromium` → `pnpm test:a11y --shard=n/6`; `a11y` fails unless all six pass | 20 min per shard | axe at WCAG 2.2 AA on all six surfaces, zero serious or critical |
| `perf` | FOUND-03 | `pnpm build` → `pnpm test:perf` → `pnpm test:bundle` | 10 min | Hard 180 KB gzip ceiling, the undroppable budget-manifest invariant, the charting-library bundle scan; writes the bundle size to the job summary |
| `security` | FOUND-03 (docs/TESTING.md) | gitleaks (pinned + checksum-verified) · `pnpm audit --audit-level high --prod` · `pnpm security:deps` · `pnpm security:licenses` · `pnpm security:workflows` | 10 min | Secret scan, production dependency audit, install-lifecycle-script ban, no AGPL package in the web app, workflow-pinning hygiene |
| `integration` | SIG-01..05, CONN-01/02 | `pnpm typecheck` → `pnpm test:store` → `pnpm test:connectors` | 15 min | Store SQL round-trips on `node:sqlite` and the connector normalizer matrix |
| `relay-database` | MSG-155..159 | `pnpm typecheck` → `pnpm test:relay:database` | 15 min | All relay tests with a throwaway, pinned Postgres 17 and Redis 7, and the roles of `deploy/docker/postgres-init`. Fails if any test was skipped |

The messenger's live suite, `pnpm test:messenger:integration`, is **not** part of CI: it starts a whole homeserver. Run it by hand before merging changes to the messenger.

`ci-ok` (5 min) `needs:` all twelve suites and fails if any result is `failure`, `cancelled`, **or
`skipped`** — a skipped required suite is indistinguishable from an unrun one. It gives branch
protection a single stable check to require alongside the suites, so a job added later is not silently
forgotten in the protection config.

## Why no job may warn

FOUND-03's success criterion is that a performance-budget breach *fails* the build rather than
warning, and `continue-on-error` is exactly how a gate silently becomes a warning: the step turns
red, the job stays green, and the PR merges. **A gate that warns is not a gate.**

This is enforced mechanically, not by convention. `scripts/check-workflow-hygiene.mjs` (run by the
`security` job and by `pnpm check`) fails if the string `continue-on-error` appears in any file under
`.github/workflows/`, if any `uses:` is not a 40-character SHA with a version comment, if any job
lacks `timeout-minutes`, if a workflow grants `permissions` broader than `contents: read`, if any
`run:` uses a plain `pnpm install` without `--frozen-lockfile`, or if the job names in `ci.yml` drift
from the job array in `scripts/ci-local.mjs`.

The one legitimate non-blocking step — the *dev-dependency* advisory report in the `security` job —
uses an explicit shell `|| true` with a comment rather than `continue-on-error`, so the exception is
visible in the diff and the textual assertion above stays clean.

## Reproduce the gate locally

```bash
pnpm run ci            # runs the same twelve suites, in order, stopping at the first failure
RUN_BROWSER=1 pnpm run ci   # also runs the visual and a11y suites (needs a local Playwright browser)
```

Use `pnpm run ci`, not `pnpm ci`: pnpm reserves the bare `ci` verb for its own lockfile-install
command, which would NOT invoke our `scripts/ci-local.mjs`. The explicit `run` is required.

`pnpm run ci` (`scripts/ci-local.mjs`) runs the identical `pnpm` scripts the workflow calls, so the
local run and the PR gate cannot drift. The job-name array in that script is the one
`check-workflow-hygiene` cross-checks against `ci.yml`. The `visual` and `a11y` suites skip locally
unless `RUN_BROWSER=1` is set (they need a Playwright browser); CI always runs them in the container.
`relay-database` needs Docker, and the ports 28460 and 28461 on 127.0.0.1.

Several test runs fit on one machine: `DAYFLOW_TEST_SLOT=n` (a whole number from 0 to 5; without it 0,
anything else is refused) before `pnpm test:relay:database`, `pnpm test:messenger:integration`,
`pnpm test:a11y` or `pnpm test:forms` adds 100 × n to every port on 127.0.0.1 and ends the names of the
Compose project, the containers and the result folders in `-sn` (`scripts/test-slot.mjs`). One run per
slot: a second messenger run in a slot first removes the containers of the first, as leftovers. The
other two stop at the name or port that is taken.

## Pins and maintenance

Every third-party action is pinned to a full 40-character commit SHA with a trailing version comment,
per PRD 17.1 T-3 (provenance): a tag is mutable, a commit SHA is not. `.github/dependabot.yml`'s
`github-actions` ecosystem keeps those pins current so pinning does not trade one risk (a repointed
tag) for another (a fossilised vulnerable action).

## Branch protection

The required-check names a maintainer must configure once a git remote exists are listed, character
for character, in [`../BRANCH_PROTECTION.md`](../BRANCH_PROTECTION.md). A mismatch between those
strings and the `name:` values in `ci.yml` means protection silently guards nothing.

## Deferred

A commented `replay` stub lives at the end of `ci.yml`. docs/TESTING.md requires the replay corpus on
every PR that touches `packages/core/salience` or `packages/core/layout`; Phase 6 (QUAL-02) owns it,
and the `paths` filter it will need is written out so activation is a mechanical un-comment. A
commented stub is acceptable precisely because it is not reported as a passing check.
