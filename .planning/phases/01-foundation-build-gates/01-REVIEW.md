---
phase: 01-foundation-build-gates
reviewed: 2026-12-15T19:09:37Z
depth: standard
files_reviewed: 64
files_reviewed_list:
  - apps/web/e2e/a11y.spec.ts
  - apps/web/e2e/visual.spec.ts
  - apps/web/index.html
  - apps/web/package.json
  - apps/web/src/App.tsx
  - apps/web/src/main.tsx
  - apps/web/src/sentinel/sentinel.css
  - apps/web/src/sentinel/ThemeSwitcher.tsx
  - apps/web/src/sentinel/TokenSheet.tsx
  - apps/web/tsconfig.json
  - apps/web/vite.config.ts
  - biome.json
  - .dependency-cruiser.cjs
  - .dependency-cruiser.fixtures.cjs
  - docs/SECURITY.md
  - docs/TESTING.md
  - .github/BRANCH_PROTECTION.md
  - .github/dependabot.yml
  - .github/pull_request_template.md
  - .github/workflows/ci.yml
  - .github/workflows/README.md
  - .gitignore
  - .gitleaks.toml
  - .npmrc
  - .nvmrc
  - package.json
  - packages/core/src/time/clock.test.ts
  - packages/core/src/time/clock.ts
  - packages/tokens/generated/themes.css
  - packages/tokens/generated/token-names.ts
  - packages/tokens/package.json
  - packages/tokens/palette-baseline.json
  - packages/tokens/palette-exemptions.json
  - packages/tokens/src/codegen/emit-css.ts
  - packages/tokens/src/index.ts
  - packages/tokens/src/themes/themes.test.ts
  - packages/tokens/src/types.ts
  - packages/tokens/src/validator/color.test.ts
  - packages/tokens/src/validator/color.ts
  - packages/tokens/src/validator/index.ts
  - packages/tokens/src/validator/rules.test.ts
  - packages/tokens/src/validator/rules.ts
  - packages/tokens/tsconfig.json
  - packages/tokens/vitest.config.ts
  - perf-budgets.json
  - playwright.config.ts
  - pnpm-workspace.yaml
  - scripts/assert-rule-names.mjs
  - scripts/check-bundle-composition.mjs
  - scripts/check-core-purity.mjs
  - scripts/check.mjs
  - scripts/check-no-postinstall.mjs
  - scripts/check-perf-budgets.mjs
  - scripts/check-workflow-hygiene.mjs
  - scripts/ci-local.mjs
  - scripts/emit-tokens.mjs
  - scripts/scan-raw-colors.mjs
  - scripts/validate-palette.mjs
  - tools/boundaries/boundary-gate.test.mjs
  - tools/boundaries/vitest.config.ts
  - tools/boundary-rules.cjs
  - tsconfig.base.json
  - tsconfig.json
  - vitest.config.ts
findings:
  critical: 0
  warning: 6
  info: 6
  total: 12
status: issues_found
---

# Phase 1: Code Review Report

**Reviewed:** 2026-12-15T19:09:37Z
**Depth:** standard
**Files Reviewed:** 64
**Status:** issues_found

## Summary

Phase 1 (foundation + build gates) is a strong, internally consistent body of work: strict
TypeScript with `noUncheckedIndexedAccess`, named exports throughout, no `any`, deterministic
engine ports (clock/entropy injected, mulberry32 verified against the reference implementation),
SHA-pinned actions with a mechanical hygiene gate, a checksum-verified gitleaks install, a
fail-closed composite gate (`scripts/check.mjs`), and a meta-test that proves the boundary rules
still fire. The palette validator's exemption/ratchet machinery is well designed and the
exemption object-vs-hex measurement subtlety (7.50 vs 4.42) is correctly documented and tested.

Findings were verified against the actual artifacts, not just the source: the boundary fixture
gate was executed (confirming dependency-cruiser normalizes `node:https` to `https`, so a
suspected transport-rule bypass does **not** exist and is not reported), and the production
bundle was inspected directly.

The headline finding (WR-01): **culori — documented in the code itself as "build-time only,
must never become a runtime dependency" — ships inside the production web bundle today.**
The remaining warnings are gaps in the gates themselves: an unwired gate script, two drifted
denylists that both claim string-identity, a shallow-clone blind spot in the secret scan, and
two scanner scope gaps. No critical issues. No security vulnerabilities in shipped code.

## Critical Issues

None.

## Warnings

### WR-01: culori (build-time-only validator dependency) ships in the production web bundle

**File:** `packages/tokens/src/index.ts:21-34`, `packages/tokens/src/validator/color.ts:50-68`, `packages/tokens/package.json:22-24`
**Issue:** `packages/tokens/src/index.ts` re-exports the validator (`validateTheme`, `simulate`,
`contrast`, …) from the same root entry that exports the runtime theme registry. The web app
imports `THEME_IDS`/`ThemeId` from that root (`apps/web/src/sentinel/ThemeSwitcher.tsx:11-12`),
and `color.ts` executes side-effectful module-scope calls (`converter('oklab')`,
`differenceEuclidean('oklab')`, three `filterDeficiency*(1)` instantiations at lines 50-68) that
Rollup cannot prove pure — so tree-shaking keeps the entire chain. Verified in the built
artifact: `apps/web/dist/assets/main-Cf2fPm49.js` contains culori's full mode registry (oklab,
oklch, okhsl, okhsv, the CVD filter constructions `((e=1)=>Gr(Hr,e))(1)` — the memoised filters
from `color.ts`). This directly contradicts the invariant stated in `color.ts:14-16` ("culori is
a devDependency of @widgethub/tokens and must never become a runtime dependency"). Consequences:
(a) dead build-tool code inflates the main bundle (85,609 B gzip = 46.4% of the 180 KB ceiling;
React 19 + the token sheet alone should be meaningfully smaller); (b) culori is declared only in
`devDependencies`, so any future non-bundled (plain Node) consumer of `@widgethub/tokens` would
crash at import in a production install; (c) no existing gate catches it — the bundle-composition
scan has no culori marker and the perf ceiling has too much headroom.
**Fix:**
```jsonc
// packages/tokens/package.json — split the validator onto a subpath and declare purity
"exports": {
  ".": { "types": "./dist/index.d.ts", "default": "./dist/index.js" },
  "./validator": { "types": "./dist/validator/index.d.ts", "default": "./dist/validator/index.js" }
},
"sideEffects": false,
```
Remove the `export { … } from './validator/index.js'` block from `packages/tokens/src/index.ts`;
update `scripts/validate-palette.mjs:57` to import `validateTheme` from
`packages/tokens/dist/validator/index.js`. As a regression tripwire, add a `culori` marker to
the `check-bundle-composition.mjs` scan (it exists precisely to catch "a library that reached
the shipped production bundle").

### WR-02: scripts/assert-rule-names.mjs is a gate that never runs

**File:** `scripts/assert-rule-names.mjs:1-69`
**Issue:** The script asserts the boundary-rule contract (nine rules, exact order, all
error-severity, non-empty comments) but is referenced by nothing: no `package.json` script, no
CI job, no entry in `scripts/check.mjs` GATES, no entry in `scripts/ci-local.mjs` CI_JOBS, not
imported by the boundaries meta-test. The meta-test covers rule firing and expectation coverage
but does NOT assert order, severity, or comments — so the contract this script guards is
currently unguarded. By the project's own doctrine, a check that never runs guards nothing.
**Fix:** Wire it into the boundaries suite: add
`"boundaries:rule-names": "node scripts/assert-rule-names.mjs"` to root `package.json`, append
it to the `boundaries` job in `ci.yml` and `ci-local.mjs` (and to `check.mjs` GATES — the
workflow-hygiene parity check will then enforce the ci.yml/ci-local agreement automatically).
Alternatively, delete it and fold its assertions into `tools/boundaries/boundary-gate.test.mjs`.

### WR-03: Charting-library denylists have drifted despite both files mandating string-identity

**File:** `scripts/check-bundle-composition.mjs:27-41`, `tools/boundary-rules.cjs:74-82`
**Issue:** Both files carry a "DENYLIST SYNC … keep the two denylists string-identical" comment,
but they are not identical: the dependency-cruiser rule bans bare `d3`, every `d3-[a-z-]+`
module, and `victory-[a-z-]+`; the bundle scan lists only `d3-scale`, `d3-shape`, `d3-array`.
A transitive pull of `d3-interpolate`, `d3-selection`, or bare `d3` would pass the bundle-level
scan — exactly the transitive/dynamic case the bundle scan exists for. Additionally, the probe
`source.includes(`/${lib}/`)` at line 65 produces `/@nivo//` for the `'@nivo/'` entry (trailing
slash doubled), a condition that can never match — dead check, leaving only the
`node_modules/@nivo/` probe for that entry.
**Fix:** Generate both lists from one shared module (e.g. `tools/charting-denylist.cjs`
exporting the names; `boundary-rules.cjs` requires it, `check-bundle-composition.mjs` imports
it), or at minimum add `d3` plus a `d3-` prefix probe to CHARTING_LIBRARIES and strip the
trailing slash before building the `/${lib}/` probe:
`const seg = lib.replace(/\/$/, ''); source.includes(`/${seg}/`)`.

### WR-04: gitleaks scans a shallow (depth-1) checkout — a secret added then removed within a PR escapes

**File:** `.github/workflows/ci.yml:310-312` (security job checkout), `344` (gitleaks detect)
**Issue:** The security job's `actions/checkout` uses the default `fetch-depth: 1`. `gitleaks
detect --source .` on a single-commit clone effectively scans only the HEAD tree snapshot. The
most common real-world leak — a contributor commits a credential, then "removes" it in a
follow-up commit on the same PR — passes the gate, and the secret is merged permanently into
history. SECURITY.md's contract is "any committed secret fails"; committed-then-deleted secrets
are committed secrets.
**Fix:**
```yaml
- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
  with:
    persist-credentials: false
    fetch-depth: 0   # security job only: gitleaks must see PR history, not just the HEAD tree
```
(Scoped to the security job; the other nine jobs keep the fast shallow clone. Optionally pass
`--log-opts` to bound the scan to the PR commit range.)

### WR-05: Install-script gate ignores importer-level optionalDependencies

**File:** `scripts/check-no-postinstall.mjs:202-204`
**Issue:** `collectRuntimeRoots` treats `optionalDependencies:` in a workspace importer block
the same as `devDependencies` (sets `inDeps = false`), but optional dependencies of a workspace
package are installed in production and are runtime-reachable. A package added under
`optionalDependencies` — plus its entire transitive closure — escapes the lifecycle-script
presence scan. (`.npmrc` still blocks execution, so this is a hole in the reporting belt, not
the enforcement suspenders — but the script's stated purpose is making the presence of such a
script a named, reviewable failure.) Note the snapshot walk at line 271 already follows
`optionalDependencies` transitively; only the root collection excludes them.
**Fix:**
```js
// line 197: treat importer optionalDependencies as runtime roots too
if (/^ {4}(dependencies|optionalDependencies):\s*$/.test(line)) { inDeps = true; pendingName = null; continue; }
if (/^ {4}devDependencies:\s*$/.test(line)) { inDeps = false; pendingName = null; continue; }
```

### WR-06: Named-color scan misses colors inside shorthand values

**File:** `scripts/scan-raw-colors.mjs:276, 311-322`
**Issue:** `NAMED_COLOR_VALUE_RE` (`/:\s*([a-zA-Z]{3,20})\s*(?:!important)?\s*(?:[;}]|$)/`)
only matches a named color that is the *entire* property value. `color: red;` is caught, but
`border: 1px solid red;`, `box-shadow: 0 0 0 1px black;`, or `background: white url(...)` —
realistic authoring patterns in exactly the CSS this gate polices — evade Scan A entirely while
the equivalent `rgba()`/hex forms are caught. The gate's parity is asymmetric: a contributor who
writes the shorthand form never sees the failure.
**Fix:** For `.css` files, after stripping `palette-allow` lines, tokenize the declaration value
(text after the first `:` up to `;`/`}`) on whitespace and commas, and flag any token found in
`CSS_NAMED_COLORS` (keeping the existing `COLOR_KEYWORD_ALLOWLIST` exclusion). This preserves
the no-prose-false-positive property (it still only inspects value positions) while covering
multi-part values.

## Info

### IN-01: DOM side effect inside a useState initializer

**File:** `apps/web/src/sentinel/ThemeSwitcher.tsx:44-48`
**Issue:** `applyTheme(initial)` mutates `document.documentElement` during render (the lazy
`useState` initializer). React render must be pure; StrictMode double-invokes initializers
specifically to surface this. It is harmless today only because `setAttribute` is idempotent.
**Fix:** Apply the initial theme once at module scope in `main.tsx` before `createRoot(...)
.render(...)` (also removes any pre-hydration theme flash), or move the call into a
`useLayoutEffect`.

### IN-02: Stale test name — "two entries" asserted as one

**File:** `packages/tokens/src/validator/rules.test.ts:48-53`
**Issue:** The test is named "blocks exactly the two tritanopia slot-4/slot-5 entries and
nothing else" but the assertion expects exactly one finding (`cat-4|cat-5|trit` on lumen-light).
The "two" presumably refers to light+dark across themes; this test covers lumen-light only.
**Fix:** Rename to "blocks exactly the one tritanopia slot-4/slot-5 entry on lumen-light and
nothing else", or extend the test to also run `validateTheme(THEMES['lumen-dark'])` and assert
the dark-mode counterpart.

### IN-03: Doc-parity check is one-directional although documented as bidirectional; fallback constant stale

**File:** `scripts/check-perf-budgets.mjs:10-11, 126-132, 138-143`
**Issue:** The header comment and `perf-budgets.json` `$comment` both claim "A budget added to
the doc without a manifest row (or vice-versa) fails here", but only the doc→manifest direction
is checked — a manifest row with no PERFORMANCE.md table row passes silently. The protective
direction (a deleted manifest row fails) is correct, so this is a documentation overclaim plus a
cosmetic gap. Separately, the fallback `EXPECTED_DOC_ROWS = 12` is stale against the current
17-row manifest, so a parse failure would tolerate the manifest shrinking by five rows.
**Fix:** Either add the reverse check (each manifest metric must appear among `docMetrics`) or
correct both comments; bump `EXPECTED_DOC_ROWS` to 17 (or derive it as `budgets.length` recorded
at last successful parse).

### IN-04: ci-local security-suite comment contradicts its behavior

**File:** `scripts/ci-local.mjs:88-96`
**Issue:** The comment says the local security suite is "the three gate scripts that need no
network; `pnpm audit` is advisory here" — but only two gate scripts are listed, `pnpm audit
--audit-level high --prod` runs as a blocking command (job fails on non-zero), and it requires
network. The behavior (blocking prod audit) actually matches CI and is correct; the comment is
what is wrong.
**Fix:** Reword: "Locally the suite runs the two offline gate scripts plus the blocking prod
audit (network required); gitleaks runs only in CI where its pinned binary is fetched and
checksum-verified."

### IN-05: Stat-tile strip uses a bare div with the swatch-list class

**File:** `apps/web/src/sentinel/TokenSheet.tsx:165-181`
**Issue:** The file's own accessibility contract (header comment, line 14) states "swatch lists
are `<ul>`/`<li>`, never bare divs", yet the stat-tile strip is `<div className="swatch-list">`
containing two `<div className="stat-tile">`. Axe does not flag it (no list semantics claimed),
but the class reuse makes the sheet's stated contract and its markup disagree — the kind of
drift the sentinel exists to prevent.
**Fix:** Either render the strip as `<ul className="swatch-list">` with `<li>` wrappers, or give
it a distinct class (`stat-tile-strip`) so `swatch-list` remains exclusively the ul/li pattern.

### IN-06: palette-allow exempts the entire line, not the annotated literal

**File:** `scripts/scan-raw-colors.mjs:255-259, 296-299`
**Issue:** A trailing `/* palette-allow: ... */` suppresses Scan A for the whole line, so a
second, unannotated raw literal on the same line rides the first literal's waiver (e.g.
`box-shadow: 0 0 0 1px rgba(0,0,0,0.1), 0 0 0 2px #ff0000; /* palette-allow: hairline */`).
**Fix:** After matching `PALETTE_ALLOW_RE`, count raw-color matches on the line and fail if
more than one distinct literal appears, or require one `palette-allow` per literal.

---

_Reviewed: 2026-12-15T19:09:37Z_
_Reviewer: Claude (gsd-code-reviewer)_
_Depth: standard_
