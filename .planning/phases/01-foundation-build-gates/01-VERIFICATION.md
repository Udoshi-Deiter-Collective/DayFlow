---
phase: 01-foundation-build-gates
verified: 2026-12-15T19:16:43Z
status: human_needed
score: 3/3 must-haves verified
overrides_applied: 0
human_verification:
  - test: "Apply branch protection settings to a git remote once Udoshi-Deiter-Collective/DayFlow has a remote configured"
    expected: "All 11 required status checks (lint, typecheck, boundaries, palette, unit, build, visual, a11y, perf, security, ci-ok) are non-bypassable on main; PRs cannot merge without every job green"
    why_human: "No git remote exists. The required-check names are committed in .github/BRANCH_PROTECTION.md with an applicable gh api payload, but the actual protection cannot be applied until a remote is created. Until then, the CI jobs run on pushes but nothing mechanically prevents a merge of a failing PR."
---

# Phase 1: Foundation & Build Gates Verification Report

**Phase Goal:** The repository refuses violations of its own architecture before a single widget exists — boundaries, palette, and the full check suite are gates, not guidelines
**Verified:** 2026-12-15T19:16:43Z
**Status:** human_needed
**Re-verification:** No — initial verification

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | A PR that adds a runtime dependency to `core`, or references DOM/network/filesystem from it, fails CI with a named boundary violation | VERIFIED | `pnpm boundaries` exits 0 on the clean tree; adding `import { readFileSync } from "node:fs"` to core fires `error core-no-node-builtins: packages/core/src/__neg_proof_fs.ts → fs`; `pnpm typecheck` on a file with `document.title` exits non-zero with `TS2584`; adding zod to core `dependencies` exits 1 from `boundaries:core-purity` with `dependencies: zod`; boundary meta-test 12/12 green |
| 2 | A PR introducing a raw color value, a non-token reference, or a contrast-failing pair fails the build via the palette validator — on all four theme surfaces independently | VERIFIED | `pnpm validate:palette` exits 0 with four independent PASS lines (lumen-light, lumen-dark, paper-light, carbon-dark); adding `#ff0000` to a CSS file outside token sources exits 1 with `1 raw-color hit`; tritanopia exemption is ratified (ADR-0011) with a stale-on-regression guard; `pnpm tokens:check` exits 0 confirming generated output matches source |
| 3 | Every PR runs lint, typecheck, production bundle build, unit, visual-regression, a11y, and performance suites, and a performance-budget breach on reference hardware fails the build rather than warning | VERIFIED | `pnpm check` 12/12 gates all pass; ci.yml has 10 named jobs (lint, typecheck, boundaries, palette, unit, build, visual, a11y, perf, security) + ci-ok aggregator; zero `continue-on-error:` values in workflow YAML (hygiene gate asserts this); 8 visual baselines baked in pinned container (`mcr.microsoft.com/playwright:v1.66.0-noble`); perf gate measures 85,891 B gzip at 46.6% of 180 KB ceiling and exits 0; `scripts/check-workflow-hygiene.mjs` exits 0 confirming no gate warns |

**Score:** 3/3 truths verified

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `package.json` | Workspace root, pnpm@10.28.2 pin, 26-script contract | VERIFIED | `packageManager: pnpm@10.28.2`, all 26 scripts present, all devDeps exact-pinned |
| `tsconfig.base.json` | Shared strict options | VERIFIED | Contains `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `strict: true` |
| `packages/core/tsconfig.json` | Core purity gate — ES2022 lib, no ambient types | VERIFIED | `"lib": ["ES2022"]`, `"types": []`, excludes `*.test.ts` |
| `biome.json` | Single lint+format tool, GritQL plugin | VERIFIED | Contains plugins array with `tools/grit/no-ambient-clock.grit` scoped to `packages/core/**`; `noExplicitAny: "error"`, `noDefaultExport: "error"` |
| `tools/grit/no-ambient-clock.grit` | Proof of GritQL mechanism | VERIFIED | Contains `register_diagnostic` twice, `$callee <: Date.now`, `$callee <: Math.random`; fires on violation in core, silent outside core |
| `turbo.json` | Build/test graph with gate configs as globalDependencies | VERIFIED | `globalDependencies: [tsconfig.base.json, biome.json, .npmrc]`, `dependsOn: ["^build"]` |
| `tools/boundary-rules.cjs` | Single source of truth for nine named rules | VERIFIED | Exports `boundaryRules(root)` with nine error-severity rules; all present in correct order per `assert-rule-names.mjs` |
| `.dependency-cruiser.cjs` | Production boundary config | VERIFIED | Requires `tools/boundary-rules.cjs`, calls `boundaryRules('')`, excludes `tools/boundary-fixtures/` |
| `scripts/check-core-purity.mjs` | Manifest assertion for core zero deps | VERIFIED | Contains `optionalDependencies`, `peerDependencies`, `bundledDependencies`; exits 1 on dep addition |
| `tools/boundaries/boundary-gate.test.mjs` | Meta-test proving each rule fires | VERIFIED | 12/12 tests pass; asserts fixture gate exits non-zero; checks all nine rules have recorded expectations |
| `packages/tokens/src/themes/index.ts` | Four-theme registry | VERIFIED | Exports `THEMES` and `THEME_IDS`; 2 light + 2 dark surfaces |
| `packages/tokens/generated/themes.css` | CSS custom properties for all four surfaces | VERIFIED | Contains `--df-cat-1`, five theme blocks, 165 lines; `tokens:check` drift gate exits 0 |
| `packages/tokens/generated/token-names.ts` | Token-name manifest | VERIFIED | 29 entries, all `--df-*`, used by validate:palette Scan B |
| `scripts/emit-tokens.mjs` | Codegen + drift check | VERIFIED | Contains `--check`; byte-compare exits 0 on committed tree; exits 1 on hand-edit |
| `packages/tokens/src/validator/rules.ts` | Eleven named palette rules | VERIFIED | Exports `PALETTE_RULES`, `validateTheme`; 8 blocking, 3 reported-and-ratcheted |
| `packages/tokens/src/validator/color.ts` | OKLab/CVD/WCAG primitives | VERIFIED | Exports `oklabOf`, `deltaE`, `simulate`, `contrast` |
| `scripts/validate-palette.mjs` | CI entrypoint for palette validation | VERIFIED | Contains `palette-exemptions.json` reference; 4-surface report; exits 1 on raw color hit |
| `packages/tokens/palette-exemptions.json` | Named exemption for tritanopia slots 4-5 | VERIFIED | Contains `cvd-adjacent-separation`, `granted: 2026-12-15`, no `PENDING-CHECKPOINT` strings |
| `packages/tokens/palette-baseline.json` | Ratchet floor for reported measurements | VERIFIED | Committed; validate:palette exits 0 confirming no ratchet regression |
| `apps/web/src/sentinel/TokenSheet.tsx` | Phase-1 visual regression / a11y subject | VERIFIED | 174 lines; renders all 4 surfaces from `--df-*` only; zero raw colors |
| `playwright.config.ts` | Visual and a11y deterministic settings | VERIFIED | Contains `reducedMotion`; retries 0; fixed locale/timezone; preview webServer on 4173 |
| `perf-budgets.json` | Every PERFORMANCE.md budget row with enforcement status | VERIFIED | Contains `activates_in_phase`; 12 budget rows + 6 CI-suite rows; structural invariant asserted |
| `scripts/check-perf-budgets.mjs` | Hard gzip bundle gate | VERIFIED | Contains `gzipSync`; measures 85,891 B at 46.6% of ceiling; exits 0 |
| `scripts/check-bundle-composition.mjs` | ADR-0006 defense at artifact level | VERIFIED | Contains `recharts` in denylist; exits 0 on current bundle |
| `.github/workflows/ci.yml` | Ten named non-bypassable gate jobs + ci-ok | VERIFIED | Jobs: lint, typecheck, boundaries, palette, unit, build, visual, a11y, perf, security, ci-ok; zero `continue-on-error:` |
| `.github/BRANCH_PROTECTION.md` | Required status check contract | VERIFIED (spec-only) | Contains `Required status checks` with all 11 names; not applied — no remote exists; this is intended and documented |
| `scripts/check-no-postinstall.mjs` | Install lifecycle script ban | VERIFIED | Contains `postinstall`; exits 0 on clean tree |
| `scripts/check-workflow-hygiene.mjs` | Gate-hygiene mechanical assertion | VERIFIED | Contains `continue-on-error`; exits 0 on clean workflow |
| `.gitleaks.toml` | Secret scan configuration | VERIFIED | Contains `allowlist`; extends default; no example env file in allowlist |
| `apps/web/e2e/__screenshots__/visual/*.png` | 8 committed visual baselines | VERIFIED | Exactly 8 PNGs: 4 themes × 2 motion states; baked in pinned container |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `biome.json` | `tools/grit/no-ambient-clock.grit` | plugins array with path-scoped includes | WIRED | Contains `"path": "./tools/grit/no-ambient-clock.grit"` with `includes: ["packages/core/**"]`; negative proof confirmed |
| `tsconfig.json` | `packages/core/tsconfig.json` | project reference | WIRED | Root solution file contains `{ "path": "./packages/core/tsconfig.json" }` |
| `.dependency-cruiser.cjs` | `tools/boundary-rules.cjs` | require with root prefix '' | WIRED | `const { boundaryRules } = require('./tools/boundary-rules.cjs')` present |
| `.dependency-cruiser.fixtures.cjs` | `tools/boundary-rules.cjs` | require with root prefix 'tools/boundary-fixtures/' | WIRED | Same require pattern with fixture prefix |
| `packages/tokens/generated/themes.css` | `packages/tokens/src/themes/index.ts` | scripts/emit-tokens.mjs codegen | WIRED | `tokens:check` byte-compare passes; `emit-tokens.mjs` imports from tokens dist and regenerates both files |
| `tsconfig.json` | `packages/tokens/tsconfig.json` | project reference | WIRED | Root solution file contains `{ "path": "./packages/tokens/tsconfig.json" }` |
| `scripts/validate-palette.mjs` | `packages/tokens/src/validator/index.ts` | import from packages/tokens/dist | WIRED | Imports `validateTheme` from built tokens dist; `validate:palette` exits 0 |
| `.github/workflows/ci.yml` | `package.json` | each job runs named pnpm scripts | WIRED | Every CI job runs `pnpm lint`, `pnpm typecheck`, etc.; workflow-hygiene gate asserts job name parity with `ci-local.mjs` |
| `.github/BRANCH_PROTECTION.md` | `.github/workflows/ci.yml` | job name to required check mapping | WIRED (spec-only) | 11 check names in BRANCH_PROTECTION.md match the 10 job names + ci-ok in ci.yml exactly; not applied to remote |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|--------------------|--------|
| `apps/web/src/sentinel/TokenSheet.tsx` | CSS custom properties via `var(--df-*)` | `packages/tokens/generated/themes.css` imported by `sentinel.css` | Yes — four real themes from typed TS source | FLOWING |
| `apps/web/src/sentinel/ThemeSwitcher.tsx` | `THEME_IDS` | `packages/tokens/src/themes/index.ts` | Yes — 4-element tuple from theme definitions | FLOWING |
| `scripts/check-perf-budgets.mjs` | gzip bundle size | `apps/web/dist/assets/main-*.js` | Yes — real built artifact, 85,891 B measured | FLOWING |
| `scripts/validate-palette.mjs` | Theme color values | `packages/tokens/src/themes/*.ts` via `THEMES` import | Yes — hex literals from four typed theme consts | FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| All 12 composite gates pass | `pnpm check` | 12/12 PASS | PASS |
| Boundary gate fires named rule on node:fs import in core | `pnpm boundaries` with `__neg_proof_fs.ts` | `error core-no-node-builtins` | PASS |
| GritQL plugin fires on Date.now() in core | `biome lint packages/core` with probe file | `must not read the ambient clock` | PASS |
| GritQL plugin silent outside core | `biome lint apps/web/src/__neg_scope.ts` | No ambient-clock diagnostic, exit 0 | PASS |
| Core purity manifest assertion fires on runtime dep | `boundaries:core-purity` with zod in core deps | Exit 1, `dependencies: zod` | PASS |
| Palette validator fails on raw color | `validate:palette` with `#ff0000` in CSS | `1 raw-color hit`, exit 1 | PASS |
| TypeScript DOM gate fires on document access in core | `tsc -b` with `document.title` in core | `TS2584`, exit non-zero | PASS |
| Fixture tree exits non-zero by design | `pnpm boundaries:fixtures` | Exit 7, all 7 fixturable rules named | PASS |
| Visual baselines baked and committed | `ls apps/web/e2e/__screenshots__/visual/*.png` | 8 PNGs present | PASS |
| Bundle composition gate passes | `pnpm test:bundle` | No banned library, no leaked URL | PASS |
| Workflow hygiene gate passes | `pnpm security:workflows` | 0 issues, job parity confirmed | PASS |

### Requirements Coverage

| Requirement | Source Plans | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| FOUND-01 | 01-01, 01-02, 01-06 | Monorepo with enforced package boundaries — core has zero runtime deps, no DOM/network/I/O; violations fail CI | SATISFIED | 9 named error-severity rules; two-mechanism purity (depcruise + manifest); meta-test proving each rule fires; negative proofs executed and verified |
| FOUND-02 | 01-03, 01-04, 01-06 | Lumen design tokens with palette validator as CI build gate | SATISFIED | 11 rules over 4 surfaces independently; all pass; raw-color and reference-integrity scans active; tritanopia exemption ratified; `validate:palette` exits 0; CI palette job wired |
| FOUND-03 | 01-05, 01-06 | CI runs all 7 suites on every PR; perf breach fails the build | SATISFIED | 10 named required CI jobs; ci-ok aggregator; zero continue-on-error; 8 visual baselines; axe a11y; hard gzip ceiling; pnpm check 12/12 |

No orphaned requirements. REQUIREMENTS.md maps exactly 3 requirements (FOUND-01, FOUND-02, FOUND-03) to Phase 1; all 3 satisfied.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| `packages/tokens/src/index.ts` | 21-34 | Validator (which imports culori with side-effectful module-scope calls) is re-exported from the same root entry as runtime theme tokens | Warning | culori's full mode registry (oklab, oklch, okhsv, CVD filter constructions) is present in the production bundle despite `color.ts` documenting it as "build-time only, must never become a runtime dependency" (confirmed by `grep okhsv dist/assets/main-*.js`). No gate currently catches this. Bundle is 85,891 B gzip / 46.6% of ceiling — within budget but meaningfully inflated. No existing gate fails on culori's presence; the bundle-composition denylist covers charting libraries, not culori. |
| `scripts/assert-rule-names.mjs` | 1-69 | A gate script that never runs | Warning | The script asserts nine-rule order, severity, and comments but is not invoked by any `package.json` script, `scripts/check.mjs` gate, CI job, or the boundaries meta-test. By project doctrine ("a check that never runs guards nothing") this is an unwired guard. Not a blocker — the meta-test covers rule firing; order/severity/comments are unguarded. |
| `scripts/check-bundle-composition.mjs` | 27-41 | Charting-library denylists have drifted between this file and `tools/boundary-rules.cjs` despite both mandating string-identity | Warning | The dependency-cruiser rule bans bare `d3` and `d3-[a-z-]+`; the bundle scan lists only `d3-scale`, `d3-shape`, `d3-array`. A transitive pull of `d3-interpolate` would pass the bundle scan. Additionally the `'@nivo/'` probe produces `/@nivo//` (doubled slash), a dead check. |
| `.github/workflows/ci.yml` | 310-312 | gitleaks scans a shallow (depth-1) checkout | Warning | A secret added then deleted in a PR escapes the scan. The security job checks out with default `fetch-depth: 1`; `gitleaks detect --source .` only sees the HEAD snapshot. |
| `scripts/check-no-postinstall.mjs` | 197-204 | `collectRuntimeRoots` treats importer-level `optionalDependencies` same as `devDependencies` | Warning | Optional deps of workspace packages are installed in production but skip the lifecycle-script scan. `.npmrc` still blocks execution; this is a reporting gap, not an enforcement gap. |
| `scripts/scan-raw-colors.mjs` | 276, 311-322 | Named-color scan misses colors inside shorthand values | Warning | `color: red` is caught; `border: 1px solid red` is not. Scan A coverage is asymmetric for CSS shorthand properties. |
| `vitest.config.ts`, `packages/core/vitest.config.ts`, `packages/tokens/vitest.config.ts`, `tools/boundaries/vitest.config.ts` | 3 | Stale `biome-ignore` suppression comments | Info | The plan-05 biome.json `overrides` block disables `noDefaultExport` for `**/vitest.config.ts` globally, making the per-file `biome-ignore` comments redundant. Biome reports 8 `suppressions/unused` warnings (exits 0). These are cosmetic and do not affect any gate. |

### Human Verification Required

#### 1. Apply Branch Protection to Remote

**Test:** Once `Udoshi-Deiter-Collective/DayFlow` has a git remote configured, follow `.github/BRANCH_PROTECTION.md` and apply the required status check settings using the `gh api` payload included in that file.
**Expected:** All 11 required checks (lint, typecheck, boundaries, palette, unit, build, visual, a11y, perf, security, ci-ok) must be green before any merge to `main` is accepted. `ci-ok` is required in addition to the ten suite jobs so a skipped or cancelled job cannot slip through. PRs from forks without CI access should be blocked at the check level.
**Why human:** No git remote exists. `.github/BRANCH_PROTECTION.md` specifies the exact payload (including the `gh api` call) but it cannot be applied programmatically from a local repo with no remote. This is the one element of FOUND-03 that is contractually complete but not operationally enforced: the CI suites run on every push but nothing mechanically requires them to pass before merge until branch protection is active.

### Gaps Summary

No hard gaps block the phase goal. All three roadmap success criteria are computationally verified and all 12 pnpm check gates pass on the current tree.

**Warnings carried forward (tracked debt, not blockers):**

1. **culori in the production bundle (WR-01).** The validator is re-exported from the tokens root entry; culori's side-effectful module-scope calls prevent tree-shaking. Bundle is within budget but the stated invariant ("build-time only, must never become a runtime dependency") is violated. Fix: split the validator onto a subpath export and add `"sideEffects": false` to `packages/tokens/package.json`. Add a culori marker to `check-bundle-composition.mjs` as a regression tripwire.

2. **`assert-rule-names.mjs` is unwired (WR-02).** A gate that never runs guards nothing. Fix: wire into the boundaries CI job or fold assertions into `boundary-gate.test.mjs`.

3. **Charting-library denylists have drifted (WR-03).** `check-bundle-composition.mjs` and `tools/boundary-rules.cjs` both claim string-identity but have diverged on the d3 entries. A `d3-interpolate` pull would pass the bundle scan. The `'@nivo/'` probe is a dead check.

4. **gitleaks shallow-clone blind spot (WR-04).** A secret added then removed in the same PR escapes the scan. Add `fetch-depth: 0` to the security job's checkout step.

5. **Install-script gate misses importer optionalDependencies (WR-05).** Not an enforcement gap (`.npmrc` blocks execution), but a reporting gap.

6. **Named-color scan misses shorthand values (WR-06).** `border: 1px solid red` evades Scan A while `color: red` is caught.

These 6 items are code-review warnings from `01-REVIEW.md`. None cause a gate failure on the current tree. None block the phase-3 or phase-4 work. They should be addressed before the first real-code PR (Phase 2) to avoid technical debt accumulation.

---

_Verified: 2026-12-15T19:16:43Z_
_Verifier: Claude (gsd-verifier)_
