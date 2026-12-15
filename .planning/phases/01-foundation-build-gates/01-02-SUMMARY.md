---
phase: 01-foundation-build-gates
plan: 02
subsystem: build-gates
tags: [dependency-cruiser, boundaries, ci-gate, fixtures, meta-test, monorepo]

# Dependency graph
requires:
  - "01-01: pnpm workspace, exact-pinned toolchain (dependency-cruiser 18.9.1, culori 4.0.2), tsconfig.base.json, biome.json fixture exclusion, glob-discovered vitest projects, package.json boundaries script contract"
provides:
  - "tools/boundary-rules.cjs — nine named error-severity boundary rules, parameterised by tree root, one source of truth for both prod and fixture configs"
  - ".dependency-cruiser.cjs — production boundary gate over packages/ apps/ services/ (pnpm boundaries)"
  - ".dependency-cruiser.fixtures.cjs — same rules re-rooted at tools/boundary-fixtures/"
  - "scripts/check-core-purity.mjs — manifest assertion that packages/core declares zero runtime deps (pnpm boundaries:core-purity)"
  - "tools/boundary-fixtures/ — deliberately broken tree, one violates-<rule>.ts per fixturable rule"
  - "tools/boundaries/boundary-gate.test.mjs — meta-test failing if any rule stops firing or a rule is added without a fixture/exemption"
  - "scripts/assert-rule-names.mjs — static rule-name/order/severity/comment contract"
affects:
  - "01-06 (CI) — pnpm boundaries + pnpm boundaries:core-purity + the boundaries vitest project become CI gate steps; the literal err-line shapes recorded here feed the CI job summary"
  - "01-05 (web app, same-wave-later) — creates apps/web/; merges cleanly against the apps/.gitkeep sentinel added here (disjoint paths)"

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "One shared rule module consumed by two depcruise configs so the prod gate and the fixture gate cannot drift"
    - "Two-mechanism core purity: depcruise rule (catches imported runtime deps) + manifest script (catches declared-but-unimported deps depcruise cannot see)"
    - "no-unresolvable-import as an explicit error rule so a typo'd path fails loudly instead of silently bypassing every boundary rule below it"
    - "Deliberately-broken fixture tree + meta-test as the regression guard that a rule still fires"
    - "Tracked empty apps/.gitkeep + services/.gitkeep so the fixed package.json boundaries script arglist can read dirs that are otherwise absent until M2 — avoids editing the plan-01-owned package.json"

key-files:
  created:
    - "tools/boundary-rules.cjs"
    - ".dependency-cruiser.cjs"
    - ".dependency-cruiser.fixtures.cjs"
    - "scripts/check-core-purity.mjs"
    - "scripts/assert-rule-names.mjs"
    - "tools/boundaries/boundary-gate.test.mjs"
    - "tools/boundaries/vitest.config.ts"
    - "tools/boundary-fixtures/README.md"
    - "tools/boundary-fixtures/tsconfig.json"
    - "tools/boundary-fixtures/packages/core/package.json"
    - "tools/boundary-fixtures/packages/core/src/violates-core-no-runtime-deps.ts"
    - "tools/boundary-fixtures/packages/core/src/violates-core-no-node-builtins.ts"
    - "tools/boundary-fixtures/packages/core/src/clean.ts"
    - "tools/boundary-fixtures/packages/forms/src/violates-forms-no-ui.ts"
    - "tools/boundary-fixtures/packages/forms/src/violates-no-unresolvable-import.ts"
    - "tools/boundary-fixtures/packages/ui/src/button.ts"
    - "tools/boundary-fixtures/packages/connectors/acme/src/violates-connectors-no-transport.ts"
    - "tools/boundary-fixtures/packages/tokens/src/violates-tokens-no-package-imports.ts"
    - "tools/boundary-fixtures/apps/web/src/violates-no-app-imports-app.ts"
    - "tools/boundary-fixtures/apps/desktop/src/thing.ts"
    - "apps/.gitkeep"
    - "services/.gitkeep"
  modified:
    - "docs/CONTRIBUTING.md — section 3: how to run pnpm boundaries + the add-a-rule-needs-a-fixture rule"

key-decisions:
  - "apps/.gitkeep + services/.gitkeep instead of editing the package.json boundaries arglist — depcruise 18.9.1 hard-errors on a missing directory, and package.json is a plan-01-owned, same-wave-shared contract"
  - "scripts/assert-rule-names.mjs created in this plan (listed under Task 2 files) because Task 1's verify invokes it; committed with Task 2"
  - "Biome-canonical reflow of tools/boundary-rules.cjs folded into the Task 2 commit (Biome is the formatter, D-01)"

requirements-completed: [FOUND-01]

# Metrics
duration: 11min
completed: 2026-12-15
---

# Phase 1 Plan 02: Boundary Gate Summary

**The four architecture boundary rules are now a failing CI gate that names the rule it violated, backed by nine named error-severity rules in one shared module, a manifest-level core-purity assertion that closes dependency-cruiser's blind spot, and a deliberately-broken fixture tree whose meta-test regresses the day any rule stops firing.**

## Performance

- **Duration:** 11 min
- **Started:** 2026-12-15T17:24Z
- **Completed:** 2026-12-15T17:35Z
- **Tasks:** 2
- **Files:** 23 created, 1 modified

## Accomplishments

- **One rule set, two configs, zero drift.** `tools/boundary-rules.cjs` exports `boundaryRules(root)` with exactly nine named error-severity rules; `.dependency-cruiser.cjs` calls it with `''` (production) and `.dependency-cruiser.fixtures.cjs` with `'tools/boundary-fixtures/'`. The production config excludes the fixture tree so the broken fixtures never leak into `pnpm boundaries`.
- **Core purity is enforced by two independent mechanisms.** The `core-no-runtime-deps` depcruise rule catches an *imported* runtime dep; `scripts/check-core-purity.mjs` asserts directly on `packages/core/package.json` across `dependencies`, `peerDependencies`, `optionalDependencies`, `bundledDependencies`, and `bundleDependencies` — catching a *declared-but-unimported* dep that depcruise is structurally blind to (verified finding 1). Negative proof: `"zod": "4.6.7"` in core `dependencies` makes `pnpm boundaries:core-purity` exit 1 and print `dependencies: zod` plus the ADR-0001 consequence sentence.
- **A typo can no longer silently bypass a rule.** `no-unresolvable-import` is an explicit error rule; the fixture `violates-no-unresolvable-import.ts` (`from './does-not-exist'`) fires it (verified finding 2).
- **Node-builtin reach from core fails named.** Negative proof on the real tree: a `import { readFileSync } from 'node:fs'` file under `packages/core/src/` makes `pnpm boundaries` print `error core-no-node-builtins: packages/core/src/__neg_proof_fs.ts → fs` (verified finding 3). Reverted.
- **Seven of nine rules proven firing against a broken tree; the two unfixturable ones recorded.** The meta-test (`tools/boundaries/boundary-gate.test.mjs`, 12 tests) asserts the fixture gate exits non-zero, each `expectFixture: true` rule appears as `error <rule>:`, the `clean.ts` negative control produces no violation line, and **every rule in the set has a recorded expectation — adding a tenth rule without a fixture or a recorded exemption fails the test** (threat T-02-02).
- **No shared contract file touched.** `package.json`, `vitest.config.ts`, `.gitignore`, and root `tsconfig.json` are byte-unchanged, so this plan and the same-wave plan 03 (tokens) merge without conflict.

## Task Commits

1. **Task 1: Shared boundary rule set + both configs + core-purity script** — `9fce095` (feat)
2. **Task 2: Broken fixture tree + meta-test + CONTRIBUTING + Biome reflow** — `3687675` (feat)

## Required Output Records (plan `<output>` block)

### 1. Literal `--output-type err` line shape per rule (for plan 06's CI job summary)

Observed from `pnpm boundaries:fixtures` (fixture tree) and the two real-tree negative proofs. The shape is `  error <rule-name>: <from-module> → <to-module>`:

```
error no-unresolvable-import: tools/boundary-fixtures/packages/forms/src/violates-no-unresolvable-import.ts → ./does-not-exist
error no-package-imports-app: tools/boundary-fixtures/packages/tokens/src/violates-tokens-no-package-imports.ts → tools/boundary-fixtures/apps/web/src/violates-no-app-imports-app.ts
error no-app-imports-app: tools/boundary-fixtures/apps/web/src/violates-no-app-imports-app.ts → tools/boundary-fixtures/apps/desktop/src/thing.ts
error forms-no-ui: tools/boundary-fixtures/packages/forms/src/violates-forms-no-ui.ts → tools/boundary-fixtures/packages/ui/src/button.ts
error core-no-runtime-deps: tools/boundary-fixtures/packages/core/src/violates-core-no-runtime-deps.ts → node_modules/.pnpm/culori@4.0.2/node_modules/culori/bundled/culori.cjs
error core-no-node-builtins: tools/boundary-fixtures/packages/core/src/violates-core-no-node-builtins.ts → fs
error connectors-no-transport: tools/boundary-fixtures/packages/connectors/acme/src/violates-connectors-no-transport.ts → https
```

Notes for plan 06:
- `core-no-node-builtins` resolves the target to the bare specifier (`fs`, not `node:fs`); `connectors-no-transport` likewise (`https`). Match on the `error <rule>:` prefix, not the target.
- `core-no-runtime-deps` prints the pnpm content-addressed store path for the resolved dependency.
- `no-charting-library` and `core-imports-nothing-from-repo` have no fixture (see below) so they emit no sample line; they are present in the rule set and asserted by the meta-test and `scripts/assert-rule-names.mjs`.
- Exit code equals the violation count (fixtures exit **7**), not a plain 1.

### 2. Was `services` dropped from the `boundaries` script arglist?

**No.** The `package.json` script `depcruise packages apps services …` is unchanged (plan 01 owns it, plan 03 shares the wave). depcruise 18.9.1 hard-errors `Can't open 'apps' for reading. Does it exist?` on a missing directory, so instead of editing the script, **tracked empty `apps/.gitkeep` and `services/.gitkeep` sentinels** were added so the arglist resolves on a fresh clone. depcruise tolerates an *empty* directory (exit 0, "0 modules cruised"); it only errors on an *absent* one. Plan 05 (same milestone) scaffolds `apps/web/` and merges cleanly against `apps/.gitkeep` (disjoint paths); `services/` stays a sentinel until M2, at which point its `.gitkeep` is removed. The `services/`-targeting rules (`no-unresolvable-import`, `core-imports-nothing-from-repo`) are already named and will cover it the day a service appears.

### 3. Measured wall-clock of `pnpm boundaries` (for plan 06's job budget)

**~1.0–1.1 s warm** (1055 ms measured on a warm run, current tree of 5 modules). This is well under the 2-minute threshold at which threat T-02-06 says to revisit; the boundaries vitest project carries a 120 s timeout as an early-warning tripwire. `pnpm boundaries:fixtures` (14 modules, with `tsPreCompilationDeps`) runs inside the meta-test in ~1.3 s warm. Budget the CI boundaries job generously for a cold run (no depcruise cache), but expect sub-5-second steady-state.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Dependencies were not installed in this worktree**
- **Found during:** Pre-Task-1 environment check
- **Issue:** This worktree had no `node_modules/` — `depcruise` and `culori` were absent, so no verification could run.
- **Fix:** `pnpm install --frozen-lockfile` (plan 01 committed the lockfile; install is reproducible). Lockfile verified byte-unchanged afterward (`git diff --exit-code -- pnpm-lock.yaml` clean), so no shared-contract violation.
- **Files modified:** none (node_modules is gitignored)
- **Commit:** n/a (environment materialisation only)

**2. [Rule 3 - Blocking] depcruise hard-errors on the absent `apps/` and `services/` directories**
- **Found during:** Task 1 verification (`pnpm boundaries` exited 1 with `Can't open 'apps' for reading`)
- **Issue:** The plan's `boundaries` script arglist is `packages apps services`, but `apps/` and `services/` do not exist yet. The plan forbids editing `package.json` (plan-01-owned, plan-03-shared), and its own fallback ("drop `services` from the script") would require that forbidden edit and does not address the missing `apps/` either.
- **Fix:** Added tracked empty `apps/.gitkeep` and `services/.gitkeep` so the arglist resolves on a fresh checkout without touching `package.json`. depcruise tolerates empty directories (exit 0). Each `.gitkeep` documents why it exists and that it is removed once a real member lands. This preserves the full three-directory gate the plan's rules name, rather than narrowing it.
- **Files modified:** apps/.gitkeep, services/.gitkeep
- **Commit:** `9fce095` (Task 1)

**3. [Rule 3 - Blocking] Biome reflowed the new files' formatting**
- **Found during:** Task 2 `pnpm lint`
- **Issue:** The plan's verbatim content for `tools/boundary-rules.cjs` (the `no-charting-library` path) and the meta-test's `expect(...)` wrapping did not match Biome's canonical format; `pnpm lint` exited 1 on two files. Biome is the sole formatter (D-01), so its output is the canonical form, not a deviation of intent.
- **Fix:** `pnpm lint:fix` (semantically identical reflow). Re-verified the meta-test, `assert-rule-names`, `boundaries`, and `boundaries:core-purity` all still green after the reflow. The `tools/boundary-rules.cjs` reflow was folded into the Task 2 commit.
- **Files modified:** tools/boundary-rules.cjs, tools/boundaries/boundary-gate.test.mjs
- **Commit:** `3687675` (Task 2)

**Total deviations:** 3 blocking, all tooling/environment adjustments forced by real behaviour (missing node_modules, depcruise's missing-dir intolerance, Biome's canonical format). None change the plan's intent: nine named rules, two-mechanism core purity, a proven-firing fixture tree, and no shared contract touched.

## Authentication Gates

None.

## Known Stubs

None. The fixture tree under `tools/boundary-fixtures/` is intentionally broken code that exists only to be cruised by the fixture config — it is not a stub masking missing work; it is the proof mechanism itself, documented in its own README. `apps/.gitkeep` / `services/.gitkeep` are tracked directory sentinels, removed when a real workspace member lands.

## Threat Surface

No new security-relevant surface beyond the plan's `<threat_model>`. All six registered threats are addressed as designed: T-02-01 (core EoP) by the two core rules + the manifest script; T-02-02 (rule silently stops matching) by the meta-test; T-02-03 (unresolvable-import bypass) by the explicit rule + fixture; T-02-04 (banned charting lib) by `no-charting-library`; T-02-05 (fixture mistaken for real code) by the exclusions + README + non-membership; T-02-06 (depcruise DoS) accepted, with the 120 s vitest timeout as tripwire and ~1 s measured actual.

## Verification Results

All eight steps of the plan `<verification>` block pass:

1. `pnpm boundaries` → exit 0
2. `pnpm boundaries:core-purity` → exit 0
3. `pnpm boundaries:fixtures` → exit 7 (non-zero), names all seven fixturable rules
4. `pnpm exec vitest run --project boundaries` → exit 0 (12 tests)
5. `pnpm lint` → exit 0 (28 files; fixture tree excluded)
6. `git diff --exit-code -- package.json vitest.config.ts .gitignore tsconfig.json` → no change
7. Negative proof A (zod in core deps) → `boundaries:core-purity` exit 1, names `dependencies`; reverted
8. Negative proof B (node:fs in real core) → `boundaries` prints `error core-no-node-builtins:`; reverted

## Self-Check: PASSED

(Appended after file/commit verification below.)
