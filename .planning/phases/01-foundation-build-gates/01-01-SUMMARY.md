---
phase: 01-foundation-build-gates
plan: 01
subsystem: infra
tags: [pnpm, turborepo, typescript, biome, gritql, vitest, monorepo, determinism]

# Dependency graph
requires: []
provides:
  - "pnpm workspace with exact-pinned Phase-1 toolchain in a single reviewed lockfile"
  - "Turborepo build/test task graph with gate configs as globalDependencies (D-02)"
  - "tsc -b project references as the single incremental workspace typecheck (D-03)"
  - "packages/core purity tsconfig (lib ES2022 + types []) — DOM/network/fs/Node unreachable (ADR-0001, WH-013)"
  - "packages/core injected Clock + Rng ports (determinism seed for WH-014/ENG-06)"
  - "Biome as the sole lint+format tool (D-01) with a working GritQL plugin mechanism (D-04)"
  - "scripts/check.mjs composite phase-exit gate (strict: missing gate script = FAIL)"
  - "root script contract (26 scripts) declared once; plans 02-06 never touch package.json"
  - "nine package README placeholders carrying charter + boundary rule"
affects:
  - "01-02 (boundaries) — adds .dependency-cruiser.cjs + core-purity script, appends tsconfig refs"
  - "01-03 (tokens) — adds packages/tokens source + emit-tokens.mjs, appends vitest project + tsconfig ref"
  - "01-04 (palette) — adds validate-palette.mjs"
  - "01-05 (web app) — adds apps/web + perf/bundle scripts, appends tsconfig refs, declares react in apps/web"
  - "01-06 (CI) — adds security scripts + ci-local.mjs; wires pnpm check as the required CI gate"

# Tech tracking
tech-stack:
  added:
    - "pnpm 10.28.2 (packageManager pin), turbo 2.11.14, typescript 5.9.3, @biomejs/biome 2.6.11"
    - "vitest 5.1.2 + @vitest/coverage-v8, vite 8.4.3, dependency-cruiser 18.9.1, culori 4.0.2"
    - "react/react-dom 19.3.1, @playwright/test 1.66.0, @axe-core/playwright 4.14.1 (installed now for plan 05, locked once)"
  patterns:
    - "Exact-pinned devDependencies (no caret/tilde); save-exact=true; frozen-lockfile install"
    - "Supply-chain: onlyBuiltDependencies: [] + enable-pre-post-scripts=false (no install lifecycle scripts, T-01-01)"
    - "Two-tsconfig split for core: purity tsconfig.json (types []) + tsconfig.test.json (DOM/node for vitest decls)"
    - "Glob-discovered vitest projects + one-entry-per-line tsconfig references so parallel plans never conflict"
    - "Bespoke gates are path-scoped Biome GritQL plugins, not a second lint framework"

key-files:
  created:
    - "package.json — workspace root, pnpm@10.28.2 pin, 26-script contract, exact pins"
    - "pnpm-workspace.yaml — packages/apps/services globs + onlyBuiltDependencies: []"
    - ".npmrc — save-exact, resolution-mode=highest, enable-pre-post-scripts=false"
    - ".nvmrc — 24; turbo.json — build/test graph with globalDependencies"
    - "scripts/check.mjs — composite phase-exit gate (12 ordered gates, strict)"
    - "tsconfig.base.json — shared strict options; tsconfig.json — root solution file"
    - "packages/core/{package.json,tsconfig.json,tsconfig.test.json,vitest.config.ts}"
    - "packages/core/src/time/clock.ts — Clock + Rng injected ports (mulberry32)"
    - "packages/core/src/time/clock.test.ts — 5 TDD tests; packages/core/src/index.ts"
    - "biome.json — single lint+format config; tools/grit/no-ambient-clock.grit — GritQL plugin"
    - "vitest.config.ts — glob-discovered projects; nine packages/*/README.md"
  modified:
    - ".gitignore — .tsbuild/ + palette-report.json + Playwright diff artifacts"
    - "docs/ARCHITECTURE.md — Workspace status subsection"
    - "docs/CONTRIBUTING.md — section 7 Biome-only + GritQL-plugins conventions"

key-decisions:
  - "Migrated biome linter.rules.recommended -> preset:\"recommended\" (2.6.11 deprecation, not an error)"
  - "Scoped biome.json files.includes to the source tree; docs/ and .planning/ are out of Biome's lint+format surface"
  - "Scoped biome-ignore on the two vitest.config.ts default exports (vitest's loader resolves only a default export)"
  - "Purity test uses Reflect.has(globalThis,'document') to satisfy both useLiteralKeys and noPropertyAccessFromIndexSignature"

patterns-established:
  - "Phase-is-the-unit-of-green: pnpm check stays red until plan 06; plans 01-05 verify with their own scripts directly"
  - "Script surface declared once in root package.json; no later Phase-1 plan edits it (parallel-safe)"
  - "Determinism-by-construction: no ambient Date.now()/Math.random() in core, enforced by the GritQL plugin"

requirements-completed: [FOUND-01, FOUND-03]

# Metrics
duration: 9min
completed: 2026-12-15
---

# Phase 1 Plan 01: Foundation & Build Gates Summary

**A clone-and-install-able pnpm/Turborepo monorepo where every devDependency is exact-pinned, `packages/core` is structurally incapable of touching the DOM/network/fs/clock, and Biome — with a proven path-scoped GritQL plugin — is the sole lint+format tool.**

## Performance

- **Duration:** 9 min
- **Started:** 2026-12-15T17:10:55Z
- **Completed:** 2026-12-15T17:20:47Z
- **Tasks:** 3
- **Files modified:** 31 (28 created, 3 modified)

## Accomplishments

- **Reproducible toolchain in one locked write.** The entire Phase-1 dependency set is exact-pinned (no caret/tilde), `packageManager` pins pnpm 10.28.2, and `pnpm install --frozen-lockfile` is green. `onlyBuiltDependencies: []` + `enable-pre-post-scripts=false` mean no dependency may run an install lifecycle script (threat T-01-01). This is the single reviewed lockfile write that lets plans 02-05 run in parallel without lockfile conflict.
- **`tsc -b` as the single incremental typecheck (D-03)** with declaration maps emitted; the root solution file references `packages/core`'s purity and test projects.
- **The core purity gate works.** `packages/core/tsconfig.json` (`lib: ["ES2022"]`, `types: []`) makes `document`, `fetch`, `localStorage`, and `process` unreachable — verified: a `document.title` reference fails typecheck with TS2584 (threat T-01-03). Core declares zero runtime dependencies (ADR-0001 / WH-013).
- **Determinism ports seeded.** `clock.ts` provides injected `Clock` and `Rng` ports (mulberry32 PRNG) with 5 passing TDD tests — the engine never reaches for the ambient clock or entropy (WH-014 / ENG-06).
- **Biome is the only linter and formatter (D-01)**, and the GritQL plugin mechanism required by D-04 is proven: a `Date.now()` inside `packages/core` fails the lint gate with the exact ambient-clock message, the same line outside `packages/core` does not fire, and the committed tree lints clean.
- **Turborepo (D-02)** orchestrates build/test with `tsconfig.base.json`, `biome.json`, and `.npmrc` registered as `globalDependencies` so editing a gate config invalidates every cached task (threat T-01-04).

## Task Commits

Each task was committed atomically:

1. **Task 1: Workspace root, pinned toolchain, script contract** - `0aba76a` (chore)
2. **Task 2: Package skeleton, tsc project references, core purity gate** - `d5285b7` (feat, TDD RED->GREEN verified inline)
3. **Task 3: Biome as the single lint+format tool, with a working GritQL plugin** - `dc71edf` (feat)
4. **Lockfile workspace-member registration** - `b5773ac` (chore)

## Files Created/Modified

- `package.json` - workspace root, pnpm@10.28.2 pin, 26-script contract, exact-pinned Phase-1 devDependencies
- `pnpm-workspace.yaml` - packages/apps/services globs + `onlyBuiltDependencies: []`
- `.npmrc` - `save-exact`, `resolution-mode=highest`, `enable-pre-post-scripts=false` (no `engine-strict`)
- `.nvmrc` - `24`
- `turbo.json` - build/test task graph; gate configs as `globalDependencies`
- `scripts/check.mjs` - composite phase-exit gate; 12 ordered gates; missing gate script = FAIL (strict)
- `tsconfig.base.json` - shared strict options (exactOptionalPropertyTypes, noUncheckedIndexedAccess, …)
- `tsconfig.json` - root solution file (`files: []` + references)
- `packages/core/tsconfig.json` - purity gate (`lib: ["ES2022"]`, `types: []`)
- `packages/core/tsconfig.test.json` - test-only project (DOM + node for vitest decl files), emits to `.tsbuild/`
- `packages/core/package.json` - `@widgethub/core`, three empty dependency objects (plan 02 asserts on them)
- `packages/core/src/time/clock.ts` - injected `Clock` + `Rng` ports (mulberry32)
- `packages/core/src/time/clock.test.ts` - 5 TDD tests (advanceBy, fixedClock, seededRng reproducibility, nextInt, DOM-absent)
- `packages/core/src/index.ts` - core public surface
- `packages/core/vitest.config.ts`, `vitest.config.ts` - glob-discovered vitest projects
- `biome.json` - single lint+format config; `noExplicitAny`/`noDefaultExport` as errors; GritQL plugin registration
- `tools/grit/no-ambient-clock.grit` - GritQL plugin, path-scoped to `packages/core/**`
- `packages/{core,forms,tokens,ui,sdk,connectors,store,sync,testkit}/README.md` - nine charter + boundary-rule placeholders
- `.gitignore` - added `.tsbuild/`, `packages/tokens/palette-report.json`, Playwright `*-actual.png`/`*-diff.png`
- `docs/ARCHITECTURE.md` - `## Workspace status` subsection
- `docs/CONTRIBUTING.md` - section 7 Biome-only + GritQL-plugins conventions
- `pnpm-lock.yaml` - single reviewed write for the Phase-1 toolchain + core workspace-member entry

## Decisions Made

Required by the plan's `<output>` block:

- **Node & pnpm versions actually used:** Node **v22.22.1** (above the `engines.node >=22.12.0` toolchain floor; `.nvmrc`/CI pin `24`), pnpm **10.28.2** (exactly the `packageManager` pin; the pnpm already on PATH satisfied it).
- **`corepack enable` did NOT require (successful) elevation:** `corepack enable pnpm` failed with `EACCES` trying to symlink into `/usr/bin` — but was **unnecessary**: the environment's pnpm is already 10.28.2, so install proceeded directly. No sudo was used; plans 02-06 can rely on the existing pnpm 10.28.2 on PATH.
- **No Biome rule key was rejected as unknown.** All configured keys (`noExplicitAny`, `noDefaultExport`, `useImportType`, `useExportType`, `useConst`, `noUnusedImports`, `noUnusedVariables`) are valid in Biome 2.6.11. The only config change was migrating the deprecated `linter.rules.recommended: true` to `linter.rules.preset: "recommended"` (a deprecation warning, not an error).

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Scoped `biome.json` `files.includes` to the source tree**
- **Found during:** Task 3 (Biome config)
- **Issue:** The plan's verbatim `biome.json` used `includes: ["**", …]`, which swept the entire repo — `.planning/*.md`, `docs/*.md`, `docs/WidgetHub-Visual-Spec.html`, and the plan files themselves — producing 43 lint/format errors on pre-existing, out-of-scope content and making `pnpm lint` exit 0 impossible. The plan's stated acceptance ("`pnpm lint` exits 0 on the committed tree") could not be met with the repo-wide glob.
- **Fix:** Restricted `files.includes` to the code/config surface Biome owns (`packages/**`, `apps/**`, `services/**`, `scripts/**`, `tools/**`, root `*.json`/`*.ts`/`*.mjs`) and excluded build output, `tools/boundary-fixtures`, and `*.grit`. The `!**/dist/**` folder-ignore globs were also simplified to `!**/dist` form per Biome ≥2.2.0's `useBiomeIgnoreFolder` rule. Biome remains the sole lint+format tool (D-01 intact); docs/planning markdown are simply not under its lint surface.
- **Files modified:** biome.json
- **Verification:** `pnpm lint` exits 0 on 23 source files; all three GritQL negative/scope proofs still pass.
- **Committed in:** `dc71edf` (Task 3 commit)

**2. [Rule 1 - Bug] Migrated deprecated `recommended` field to `preset`**
- **Found during:** Task 3
- **Issue:** `linter.rules.recommended: true` is deprecated in Biome 2.6.11 and emits a DEPRECATED diagnostic.
- **Fix:** Changed to `linter.rules.preset: "recommended"` (the documented replacement). No rule coverage change.
- **Files modified:** biome.json
- **Verification:** `biome check biome.json` is clean (no deprecation, no unknown-key error).
- **Committed in:** `dc71edf` (Task 3 commit)

**3. [Rule 3 - Blocking] Scoped `biome-ignore` on vitest default-export configs**
- **Found during:** Task 3
- **Issue:** `noDefaultExport: "error"` flagged `export default defineConfig(...)` in both `vitest.config.ts` files, but Vitest's config loader resolves **only** a default export — a named export would break config resolution.
- **Fix:** Added a one-line `// biome-ignore lint/style/noDefaultExport: vitest's config loader resolves only a default export` above each default export.
- **Files modified:** vitest.config.ts, packages/core/vitest.config.ts
- **Verification:** `pnpm lint` clean; `pnpm exec vitest run --project core` still passes.
- **Committed in:** `dc71edf` (Task 3 commit)

**4. [Rule 1 - Bug] Rewrote the purity test assertion to satisfy both lint and typecheck**
- **Found during:** Task 3
- **Issue:** The purity test used `(globalThis as Record<string, unknown>)['document']`, which Biome's `useLiteralKeys` flagged; but dot access (`.document`) would trip tsc's `noPropertyAccessFromIndexSignature`. The two gates conflicted on the original form.
- **Fix:** Rewrote to `expect(Reflect.has(globalThis, 'document')).toBe(false)` — equivalent intent, satisfies both gates.
- **Files modified:** packages/core/src/time/clock.test.ts
- **Verification:** `pnpm lint`, `pnpm typecheck`, and the core test suite all green.
- **Committed in:** `dc71edf` (Task 3 commit)

**5. [Rule 3 - Blocking] Applied Biome formatting to Task 1/2 files**
- **Found during:** Task 3
- **Issue:** Introducing Biome's formatter in Task 3 meant previously-committed files (`package.json`, `packages/core/package.json`, several READMEs) no longer matched Biome's canonical format, failing `pnpm lint`.
- **Fix:** Ran `biome check --write`; folded the formatting into the Task 3 commit (Biome is the formatter, so its output is the canonical form). Also manually reworded `packages/connectors/README.md` where a wrapped `+ failure matrix` had been misread as a markdown list bullet.
- **Files modified:** package.json, packages/core/package.json, packages/connectors/README.md, packages/sdk/README.md
- **Verification:** `pnpm lint` exits 0.
- **Committed in:** `dc71edf` (Task 3 commit)

---

**Total deviations:** 5 auto-fixed (3 blocking, 2 bug). All are config/tooling adjustments forced by the real behaviour of Biome 2.6.11 and the Vitest config loader; none change the plan's intent (Biome remains the sole lint+format tool, the core purity and GritQL gates are proven, the toolchain is exact-pinned). No scope creep.

## Issues Encountered

- `corepack enable pnpm` failed with `EACCES` (cannot symlink into `/usr/bin`). Resolved by recognizing it was unnecessary — the environment's pnpm is already 10.28.2 — so install proceeded directly without elevation. Documented above for plans 02-06.
- `pnpm install --frozen-lockfile` added a `packages/core: {}` importer entry to the lockfile once core gained a `package.json` in Task 2. This is the correct settled state (core is now a workspace member) and `--frozen-lockfile` remains green with it; committed as `b5773ac`.

## Known Stubs

None. The nine README-only package directories (`forms`, `tokens`, `ui`, `sdk`, `connectors`, `store`, `sync`, `testkit`) are intentional placeholders with no `package.json`/`tsconfig.json` — pnpm ignores them and `tsc -b` would break on an input-less project. Each README names the phase that fills it. `scripts/check.mjs` deliberately references gate scripts that plans 02-06 create; it is the phase-exit gate and is correctly red mid-phase. These are documented plan intentions, not stubs that mask missing work.

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- The monorepo skeleton, pinned toolchain, and all three enforcement gates (purity typecheck, Biome lint+format, GritQL plugin mechanism) are in place and green.
- Plan 02 (boundaries) can add `.dependency-cruiser.cjs` + `scripts/check-core-purity.mjs` and append tsconfig references; the `boundaries` gate is the first FAIL in `pnpm check` today, exactly as designed.
- Plans 02-05 share wave safety: the script surface and lockfile are single-write, so parallel execution will not conflict on `package.json`, `pnpm-lock.yaml`, `vitest.config.ts`, or the root `tsconfig.json` references (one entry per line).
- `pnpm check` is correctly red (stops at `boundaries`) and will go green only when plan 06 lands all remaining gate scripts.

## Self-Check: PASSED

All 30 claimed files verified present on disk; all four task commits (`0aba76a`, `d5285b7`, `dc71edf`, `b5773ac`) verified in `git log`.

---
*Phase: 01-foundation-build-gates*
*Completed: 2026-12-15*
