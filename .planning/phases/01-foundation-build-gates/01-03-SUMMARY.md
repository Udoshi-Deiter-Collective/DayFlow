---
phase: 01-foundation-build-gates
plan: 03
subsystem: tokens
tags: [design-tokens, lumen, themes, codegen, css-custom-properties, determinism, drift-check]

# Dependency graph
requires:
  - "01-01: packages/core purity-split tsconfig pattern, root tsconfig solution file, glob-discovered vitest projects, root script contract (tokens:emit / tokens:check already declared)"
provides:
  - "packages/tokens — four typed Theme surfaces (lumen-light, lumen-dark, paper-light, carbon-dark), two light + two dark"
  - "THEMES registry + THEME_IDS ordered tuple consumed by the plan-04 validator and plan-05 apps/web"
  - "STATUS as a frozen const outside the Theme interface — provably unthemeable"
  - "SEQUENTIAL_BLUE (100..700), DIVERGING midpoints/poles, CATEGORICAL_LIGHT/DARK, withAccent()"
  - "packages/tokens/generated/themes.css — committed CSS custom properties for all four surfaces + prefers-color-scheme dark default"
  - "packages/tokens/generated/token-names.ts — the exhaustive 29-name --wh-* manifest"
  - "scripts/emit-tokens.mjs — deterministic codegen + --check drift gate (hand-edit of generated output fails the build)"
affects:
  - "01-04 (palette validator) — imports THEMES/THEME_IDS and TOKEN_NAMES; validates each of the four surfaces independently"
  - "01-05 (apps/web) — imports THEMES and consumes generated/themes.css + the --wh-* scheme for the sentinel page"
  - "01-06 (CI) — wires pnpm tokens:check into the palette job; the DO NOT EDIT marker exempts generated/themes.css from the raw-color scanner"

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "TS-first tokens: strict TypeScript source of truth, codegen to committed CSS (rejected W3C DTCG JSON to avoid a transformer dep — ADR-0001 minimal-toolchain premise)"
    - "Generated output committed not gitignored: a palette change shows as a readable CSS diff in the PR (PERFORMANCE.md principle)"
    - "Deterministic codegen: iterate the explicit THEME_IDS tuple (never Object.keys), fixed hand-written declaration order, no clock — byte-stable output"
    - "Package purity mirrors core: lib ES2022 + types [] on packages/tokens/tsconfig.json; filesystem work lives in scripts/emit-tokens.mjs, outside the package"

key-files:
  created:
    - "packages/tokens/package.json — @widgethub/tokens; deps {}; build (tsc -b) + test (vitest --project tokens); files: [dist, generated]"
    - "packages/tokens/tsconfig.json — purity (lib ES2022, types []); tsconfig.test.json — DOM+node test project"
    - "packages/tokens/vitest.config.ts — name: tokens (root config glob-discovers it; root vitest.config.ts untouched)"
    - "packages/tokens/src/types.ts — Hex/Theme/CategoricalRamp/… with load-bearing contrast-role doc comments"
    - "packages/tokens/src/palette/{categorical,sequential,diverging,status}.ts — the four color jobs"
    - "packages/tokens/src/themes/{lumen-light,lumen-dark,paper-light,carbon-dark,index}.ts — four Theme consts + THEMES/THEME_IDS"
    - "packages/tokens/src/themes/themes.test.ts — 17 THEME_IDS-driven tests (all seven Task-1 behaviours)"
    - "packages/tokens/src/codegen/emit-css.ts — emitCss + emitTokenNames; emit-css.test.ts — 8 tests (all six Task-2 behaviours)"
    - "packages/tokens/generated/themes.css — committed CSS custom properties (165 lines)"
    - "packages/tokens/generated/token-names.ts — committed TOKEN_NAMES manifest (29 entries)"
    - "scripts/emit-tokens.mjs — Node ESM CLI: write mode + --check byte-compare drift gate"
    - "packages/tokens/src/index.ts — named-export public surface"
  modified:
    - "tsconfig.json — appended packages/tokens tsconfig + tsconfig.test references (one entry per line)"
    - "pnpm-lock.yaml — single-line tokens workspace-member importer entry"
    - "docs/DESIGN_SYSTEM.md — appended ## Token implementation (15 lines, no normative value altered)"
    - "biome.json — excluded packages/tokens/generated from Biome's lint/format surface (deviation, see below)"

key-decisions:
  - "TS-first tokens with codegen to committed CSS — one source the validator and app both import, no parse step (decision_record ratified in plan)"
  - "paper-light/carbon-dark move slot 1 to a different validated STEP in the same hue family (not a different hue), keeping CVD-safe slot ordering while making four-surface validation non-trivial"
  - "biome.json excludes generated output: the codegen + tokens:check byte-govern themes.css; Biome's CSS formatter would rewrite single-quote selectors to double-quote and permanently fight the drift check"

requirements-completed: [FOUND-02]

# Metrics
duration: 8min
completed: 2026-12-15
---

# Phase 1 Plan 03: Lumen Tokens — Four Theme Surfaces + CSS Codegen Summary

**Four typed Lumen theme surfaces (two light, two dark) as a TS-first source of truth, emitting deterministic, committed `--wh-*` CSS custom properties and an exhaustive token-name manifest, guarded by a `tokens:check` drift gate that turns any hand-edit of the generated output into a build failure.**

## Performance

- **Duration:** ~8 min
- **Started:** 2026-12-15T17:24:28Z
- **Completed:** 2026-12-15T17:32:44Z
- **Tasks:** 2
- **Files changed:** 25 (23 created, 4 modified — `tsconfig.json`, `pnpm-lock.yaml`, `docs/DESIGN_SYSTEM.md`, `biome.json`; `tsconfig.json` counted once)

## Accomplishments

- **Four independent theme surfaces exist as typed data** — `lumen-light`, `lumen-dark` (the normative defaults) plus `paper-light`, `carbon-dark`. Two light, two dark, each with its own surface pair, ink ramp, chrome ramp, accent, and 8-slot categorical ramp. This is the precondition FOUND-02's "validate each surface independently" criterion needs in Phase 1, before any form exists.
- **Every normative hex from `docs/DESIGN_SYSTEM.md` is present verbatim and lowercase**, and confirmed to agree with PRD §8.4 (lines 631-644) before copying — the two documents are byte-consistent on all 16 categorical, 4 status, and ink/chrome values.
- **Status is provably unthemeable.** `STATUS` is a single frozen const *outside* the `Theme` interface; a theme has no field through which to recolor it. A test asserts byte-identity, and the emitted CSS carries identical `--wh-status-*` declarations in all five blocks (grep count = 5).
- **Deterministic codegen.** `emitCss` iterates the explicit `THEME_IDS` tuple (never `Object.keys`), emits declarations in a fixed hand-written order, and reads no clock — a test asserts two successive calls are byte-identical. `pnpm tokens:emit` run twice produces no diff.
- **Generated output is committed and drift-protected.** `themes.css` (165 lines) and `token-names.ts` (29 names) are tracked, not gitignored. `pnpm tokens:check` regenerates in memory and byte-compares; the negative proof was executed — hand-editing one hex made `tokens:check` exit 1 and name the differing line (line 13, showing both on-disk and generated values), and reverting restored green.
- **`packages/tokens` is as pure as `core`** — `lib: ["ES2022"]`, `types: []`; no DOM, no Node, no runtime dependency. The filesystem work lives in `scripts/emit-tokens.mjs`, outside the package (threat T-03-04 mitigated).

## The final `--wh-*` property-name list (plan 04 and plan 05 consume this)

Per theme block, **29 distinct custom properties**, in this emitted order:

```
--wh-surface-chart  --wh-surface-page
--wh-ink-primary    --wh-ink-secondary   --wh-ink-muted
--wh-chrome-gridline --wh-chrome-baseline
--wh-accent
--wh-cat-1 --wh-cat-2 --wh-cat-3 --wh-cat-4 --wh-cat-5 --wh-cat-6 --wh-cat-7 --wh-cat-8
--wh-diverging-mid
--wh-seq-blue-100 --wh-seq-blue-200 --wh-seq-blue-300 --wh-seq-blue-400 --wh-seq-blue-500 --wh-seq-blue-600 --wh-seq-blue-700
--wh-status-good --wh-status-warning --wh-status-serious --wh-status-critical
--wh-radius-card
```

`token-names.ts` stores them **sorted + de-duplicated** (29 entries). Count breakdown: 2 surface + 3 ink + 2 chrome + 1 accent + 8 categorical + 1 diverging + 7 sequential + 4 status + 1 radius = **29**.

The emitted CSS has **five** blocks: `:root` (= `lumen-light`), three `[data-wh-theme='…']` blocks (`lumen-dark`, `paper-light`, `carbon-dark`), and one `@media (prefers-color-scheme: dark) :root:not([data-wh-theme])` block mapping the unattributed default to `lumen-dark`. So `--wh-cat-1` and each `--wh-status-*` appear **5 times** in `themes.css`.

## Hex deviations from the plan

**None.** Every hex emitted is exactly the value specified in the plan (`<theme_design>` table and the Task-1 `<action>` block), which in turn matches `docs/DESIGN_SYSTEM.md` and PRD §8.4 verbatim. The sequential ramp, diverging midpoints/poles, and both accent-substituted categorical ramps (`paper-light` slot 1 = `#1f66bd`, `carbon-dark` slot 1 = `#4a93ea`) are byte-identical to the plan.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Excluded `packages/tokens/generated` from Biome's lint/format surface**
- **Found during:** Task 2 verification (`pnpm lint`)
- **Issue:** Biome's CSS formatter wants double-quoted attribute selectors (`[data-wh-theme="lumen-light"]`), but the emitter produces single-quoted selectors (`[data-wh-theme='lumen-light']`) — exactly as the plan's CSS sample and acceptance criteria (lines 428, 487) require. With `generated/` inside Biome's `packages/**` include, `pnpm lint` failed, and letting Biome auto-fix it would rewrite the committed CSS, making `pnpm tokens:check` fail on the next run (the codegen emits single quotes). The lint gate and the committed-generated-output contract were in direct conflict.
- **Fix:** Added `"!**/packages/tokens/generated"` to `biome.json` `files.includes`, matching the proven house exclusion pattern (`!**/tools/boundary-fixtures`, `!**/dist`) that plan 01 established. The generated artifact is byte-governed by `emit-tokens.mjs` + `tokens:check`, not by Biome — removing it from Biome's surface resolves the conflict without touching the plan's required selector style. Biome remains the sole lint+format tool (D-01 intact); the generated CSS is simply not under its lint surface, the same way `dist/` is not.
- **Files modified:** `biome.json`
- **Commit:** `791da67`
- **Note on contract safety:** `biome.json` is NOT in this plan's forbidden-to-edit set (`package.json`, `vitest.config.ts`, `.gitignore`, root `vitest.config.ts`). Plan 02 (same wave) only *reads* `biome.json` (its line 332 confirms an existing exclude), so there is no concurrent write-conflict.

**2. [Rule 1 - Bug] Acceptance criterion "token-names.ts contains at least 30 entries" is an off-by-one against the plan's own property scheme**
- **Found during:** Task 2
- **Issue:** The Task-2 acceptance criterion says `TOKEN_NAMES` has "at least 30 entries", but the plan's explicit `--wh-*` property-name scheme (Task-2 `<action>`, lines 411-418) enumerates exactly **29** distinct names. The detailed scheme is the authoritative specification; the ">=30" threshold contradicts it.
- **Fix:** Emitted exactly the 29 names the scheme defines — no padding invented to hit an arbitrary count. All 29 begin with `--wh-` (the criterion's substantive intent). The manifest is correct per the plan's own normative scheme.
- **Files modified:** none (the manifest is generated; this documents the criterion/scheme reconciliation)
- **Commit:** `791da67`

---

**Total deviations:** 2 — one blocking config adjustment (Biome exclusion of generated output), one spec reconciliation (29 vs the criterion's ">=30"). Neither changes the plan's intent: the four surfaces, the verbatim hexes, the deterministic committed codegen, and the drift gate are all exactly as planned.

## Verification Status

Run from the repo root before the environment revoked `pnpm`/`biome` subprocess execution mid-session:

| Step | Command | Result |
|------|---------|--------|
| 1 | `pnpm typecheck` (tsc -b) | **exit 0**; `packages/tokens/dist/index.d.ts` exists |
| 2 | `pnpm exec vitest run --project tokens` | **exit 0, 25 tests pass** across `themes.test.ts` (17) + `emit-css.test.ts` (8) — exceeds the ≥13 minimum |
| 3 | `pnpm tokens:emit && diff` twice | **byte-stable**, no diff |
| 4 | `pnpm tokens:check` | **exit 0** on the committed tree |
| 5 | `pnpm boundaries` | **unresolvable — `.dependency-cruiser.cjs` absent** (plan 02 is a same-wave sibling with no `depends_on`; expected). MUST be re-run once 01-02 lands. |
| 6 | `pnpm lint` (before biome.json fix) | failed only on generated-CSS quote style → fixed by the Biome exclusion (deviation 1); **not re-run after the final `biome.json` edit** because the environment began denying all `pnpm`/`biome` invocations |
| 6b | `git diff --exit-code -- package.json vitest.config.ts .gitignore` | **no change** — plan-01 contracts untouched |
| 7 | Drift negative proof | **executed**: hand-edited hex → `tokens:check` exit 1 naming line 13 → reverted → exit 0 |
| 8 | Four-surface proof (`node` reads `dist/index.js`) | **4 ids, 2 light + 2 dark, 8 slots each** |

**Outstanding verification (environment-blocked):** `pnpm lint` was not re-run after the final `biome.json` exclusion edit (all `pnpm`/`biome` subprocess spawns were denied for the remainder of the session; `node` and `git` still worked). The exclusion follows the exact proven house pattern and `node` confirmed `biome.json` parses cleanly with the new entry. The orchestrator's post-wave hook validation re-runs the gate suite and will confirm; `pnpm boundaries` must also be re-run once plan 02 lands.

## Known Stubs

None. `scripts/check.mjs` (from plan 01) still references gate scripts that plans 04-06 create — that is the phase-exit gate, correctly red mid-phase, not a stub. The generated files carry real emitted data, not placeholders. A grep for `TODO|FIXME|placeholder|coming soon|not available` across `packages/tokens/src`, `packages/tokens/generated`, and `scripts/emit-tokens.mjs` returns nothing.

## Threat Flags

None. No new security-relevant surface beyond the plan's `<threat_model>`. Tokens contain no secrets (T-03-05 accepted); codegen is a build-time pure function over a 4-element array (T-03-06 accepted). The tampering vectors T-03-01/02/03 are mitigated exactly as the register specifies (drift check, frozen `STATUS` const + grep-counted identity, deterministic iteration).

## Self-Check: PASSED

- All 22 claimed files verified present on disk (16 source/config, 2 generated, 1 CLI, 2 test, 1 SUMMARY).
- Both task commits verified in `git log`: `10a152f` (Task 1) and `791da67` (Task 2).

---
*Phase: 01-foundation-build-gates*
*Completed: 2026-12-15*
