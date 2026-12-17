---
phase: 01-foundation-build-gates
plan: 04
subsystem: tokens
tags: [palette-validator, build-gate, cvd, oklab, wcag-contrast, exemptions, ratchet, raw-color-scan, token-reference-integrity, adr]

# Dependency graph
requires:
  - "01-01: root script contract (validate:palette / validate:palette:update-baseline already declared in package.json), scripts/check.mjs runs validate:palette after tokens:check, palette-report.json added to .gitignore"
  - "01-03: packages/tokens THEMES registry + THEME_IDS ordered tuple (four surfaces), the typed Theme/InkRamp/ChromeRamp shapes with contrast-role doc comments, generated/token-names.ts TOKEN_NAMES manifest, generated/themes.css GENERATED/DO NOT EDIT marker"
provides:
  - "packages/tokens/src/validator — eleven named palette rules (8 blocking, 3 reported-and-ratcheted) as pure functions over a Theme; oklabOf/deltaE/simulate/contrast primitives over culori@4.0.2; CONTRAST_EXEMPT_BY_ROLE for the decorative chrome hairlines"
  - "scripts/validate-palette.mjs — the CI entrypoint: four-surface independent verdicts, named/dated/justified exemptions with a STALE re-fail, a committed ratchet for the three reported rules, --update-baseline and --json modes, machine report to palette-report.json"
  - "scripts/scan-raw-colors.mjs — Scan A (raw color literals outside token source) and Scan B (var(--df-*) reference integrity against TOKEN_NAMES with nearest-name suggestions)"
  - "packages/tokens/palette-exemptions.json — the ONLY way a blocking rule is skipped; one ratified, dated tritanopia exemption for slots 4-5"
  - "packages/tokens/palette-baseline.json — the committed ratchet floor for categorical-surface-contrast, status-surface-contrast, cvd-all-pairs-separation"
  - "ADR-0011 (Accepted) — the recorded decision resolving the normative rule-4 vs normative slot-table conflict for tritanopia"
affects:
  - "01-05 (apps/web) — runs in this same wave; must not have touched package.json / .gitignore / vitest.config.ts (this plan left all three unchanged by contract)"
  - "01-06 (CI) — makes pnpm validate:palette a required check; palette-report.json is the uploaded artifact; the DO NOT EDIT marker exempts generated/themes.css from Scan A"
  - "Phase 3 (nine forms) — owns enforcing the icon+label requirement that makes status-surface-contrast honestly non-blocking, and the direct-labels-from-4th-series + texture-fill channels that back the tritanopia exemption"

# Tech tracking
tech-stack:
  added:
    - "culori@4.0.2 — devDependency of packages/tokens ONLY (dependencies {} stays empty; the validator is build-time, never a runtime dep of the token package). @types/culori@4.0.1 already at root."
  patterns:
    - "Computational, not visual, palette gate: every verdict is a measured number against a stated threshold with a cited normative source — DESIGN_SYSTEM.md 'validate the palette computationally rather than by eye'"
    - "Thresholds calibrated against measured ground truth, not round numbers: the band [40,80], chroma >= 12, dE >= 15 / >= 8, contrast 4.5 / 3.0 are each chosen with margin over the shipped palette's real values and documented in-rule"
    - "Role-based contrast floors: ink.primary/secondary at 4.5 (AA text); ink.muted at 3.0 (axis/caption chrome, 'Never use for body text'); chrome.gridline/baseline exempt by role via CONTRAST_EXEMPT_BY_ROLE"
    - "Blocking vs reported-and-ratcheted split: 8 rules fail the build; 3 (categorical/status surface contrast, all-pairs CVD) are honestly non-blocking per DESIGN_SYSTEM.md and held by a committed ratchet so they can improve but never silently regress"
    - "Exemption discipline: scoped to ruleId+themeId+subject+measuredAtGrant+threshold+granted+decision+rationale; no wildcard subject, no rule-level disable; a measurement worse than grant by > 0.01 prints EXEMPTION STALE and fails"
    - "Deterministic validator: no clock, no mutation of input, fixed iteration order (PALETTE_RULES order, slot index order, CVD order prot->deuter->trit)"

key-files:
  created:
    - "packages/tokens/src/validator/color.ts — typed culori wrappers: oklabOf, deltaE, simulate, contrast; Cvd/Oklab types; the three deficiency filters memoised at module scope"
    - "packages/tokens/src/validator/color.test.ts — the four color-primitive behaviours (OKLab L/C, dE 33.6, trit 7.5 failing pair, contrast 19.17)"
    - "packages/tokens/src/validator/rules.ts — PALETTE_RULES (eleven), validateTheme, CONTRAST_EXEMPT_BY_ROLE; each rule carries id + rationale + blocking + evaluate"
    - "packages/tokens/src/validator/rules.test.ts — the mutated-theme negative fixtures (object-spread, never source edits) and the lumen-light exact-verdict test"
    - "packages/tokens/src/validator/index.ts — the public validator surface"
    - "scripts/validate-palette.mjs — the CI entrypoint (four-surface report, exemptions, ratchet, both scans, --update-baseline, --json)"
    - "scripts/scan-raw-colors.mjs — Scan A raw-color literals + Scan B token-reference integrity"
    - "packages/tokens/palette-exemptions.json — one tritanopia exemption, ratified in Task 3"
    - "packages/tokens/palette-baseline.json — the committed ratchet for the three reported rules"
  modified:
    - "packages/tokens/package.json — culori under devDependencies; dependencies {} kept empty"
    - "packages/tokens/src/index.ts — re-export the validator public surface"
    - "docs/DESIGN_SYSTEM.md — normative rule 4 amended (Task 3) to state the gate's true scope: dE >= 8 enforced for protanopia/deuteranopia on all adjacent pairs and for tritanopia on all pairs except slots 4-5, which carry a recorded exemption; links palette-exemptions.json and ADR-0011"
    - "docs/adr/README.md — ADR-0011 added (Task 3): consolidated-table row + full record"

key-decisions:
  - "Checkpoint (Task 3): accept-exemption — tritanopia is reported-not-blocked for categorical slots 4-5 only; the gate stays global and strict for protanopia/deuteranopia and for tritanopia on every other pair. One named, dated, recorded waiver rather than a loosened threshold or a narrowed rule."
  - "Rationale for accept over revise-slots / narrow-gate: tritanopia ~1 in 10,000 (not sex-linked) vs red-green ~1 in 12 men; DESIGN_SYSTEM.md rule-5 directional texture fill + mandatory direct labels from the 4th series already supply a non-color identity channel for the yellow/magenta pair; narrow-gate was rejected as strictly worse (silently weakens the gate for every future theme instead of waiving one named pair)."
  - "ink.muted floor is 3.0 not 4.5: it is axis/caption chrome ('Muted (axis)', 'Never use for body text'), and a 4.5 floor would fail the shipped light palette at 3.24. The chrome-contrast-floor rule carries this reasoning as a comment."
  - "status-surface-contrast and categorical-surface-contrast are non-blocking because identity does not ride on surface contrast: status always ships with icon+label (WCAG 1.4.11, Phase 3 enforces) and categorical fills are separated by the 2px gap, 2px ring and the adjacent-pair dE rules. Both ratcheted so they cannot silently degrade."

requirements-completed: [FOUND-02]

# Metrics
duration: 6min
completed: 2026-12-15
---

# Phase 1 Plan 04: Palette Validator as a Build Gate Summary

**`pnpm validate:palette` is a hard, computational build gate — eleven named OKLab/CVD/WCAG rules over all four Lumen surfaces independently, raw-color and dangling-token-reference scanners with file:line, a named-dated-justified exemption mechanism that re-fails on regression, and a committed ratchet for the three honestly-non-blocking measurements — with the one real palette conflict (tritanopia on categorical slots 4-5) resolved by a recorded accept-exemption decision and ADR-0011 rather than a silently loosened threshold.**

## Performance

- **Duration:** ~6 min (this continuation agent, Task 3 only — the checkpoint decision, three edits, one commit)
- **`pnpm validate:palette` wall-clock runtime:** NOT MEASURED in this environment — see "Deferred / Verification Note" below. Plan 06 should measure it on the CI runner before budgeting the job. Expected cost is bounded: 4 themes x 11 rules, heaviest rule `cvd-all-pairs-separation` at 28 pairs x 3 simulations, three culori filter instances memoised at module scope (threat T-04-08 analysis: well inside a second even at six GA themes).

## What Was Built (all three tasks)

### Task 1 — The validator engine (commit 8ba133a)
Eleven named, rationale-bearing palette rules as pure functions over a `Theme`, plus `oklabOf`/`deltaE`/`simulate`/`contrast` wrappers over `culori@4.0.2`. Eight rules are blocking, three are reported-and-ratcheted. `validateTheme` is deterministic — no clock, no input mutation, fixed iteration order. `CONTRAST_EXEMPT_BY_ROLE` names the two decorative chrome hairlines so their exemption is visible rather than silent. culori is a devDependency of `packages/tokens` only; `dependencies` stays `{}`.

### Task 2 — The CI entrypoint (commit f05d093)
`scripts/validate-palette.mjs` evaluates the four `THEME_IDS` independently with a per-surface verdict line, applies `palette-exemptions.json` (matching `ruleId` + `themeId` with `*` wildcard + `subject`, re-failing with `EXEMPTION STALE` when a measurement regresses past `measuredAtGrant` by > 0.01), applies the `palette-baseline.json` ratchet to the three reported rules, runs both scans in `scripts/scan-raw-colors.mjs`, writes the machine report to the git-ignored `palette-report.json`, and exits 1 on any unexempted blocking finding, stale exemption, ratchet regression, or scan hit. `--update-baseline` and `--json` are honoured per the plan-01 script contract; `package.json`, `.gitignore` and `vitest.config.ts` were left untouched (plan 05 is in the same wave). The exemptions file was seeded with the two known tritanopia failures carrying `PENDING-CHECKPOINT` placeholders — green for plans 05/06, but loudly flagged.

### Task 3 — Checkpoint decision: accept-exemption (commit b156cba, this agent)
The checkpoint resolved the conflict between `docs/DESIGN_SYSTEM.md` normative rule 4 (adjacent-pair CVD dE >= 8) and its own normative slot table (yellow slot 4 adjacent to magenta slot 5, which fails that gate under tritanopia only). Decision: **accept-exemption**.

Three edits:
1. `packages/tokens/palette-exemptions.json` — replaced both `PENDING-CHECKPOINT` placeholders: `granted: "2026-12-15"`, `decision: "phase-01 plan-04 checkpoint: accept-exemption"`. The scope, subject (`cat-4|cat-5|trit`), `measuredAtGrant` ({light: 7.5, dark: 6.06}), threshold and rationale are unchanged — the exemption that was already suppressing the two findings now reports as `active` rather than `pending`.
2. `docs/DESIGN_SYSTEM.md` normative rule 4 — amended to state the gate's true scope (red-green-complete on all pairs; tritanopia-exempt at slots 4-5 only, with the exemption re-failing on regression and rule-5 texture + direct labels as the backup channel), linking `palette-exemptions.json` and ADR-0011.
3. `docs/adr/README.md` — added ADR-0011 (Accepted): consolidated-table row plus the full record with the two rejected options (revise-slots, narrow-gate) and the mitigations.

## Checkpoint Decision Record

**Decision: accept-exemption** (the plan's recommended option; first option in the checkpoint).

Tritanopia is reported-not-blocked for categorical slots 4-5 only. The gate stays global and strict for protanopia/deuteranopia and for tritanopia on every other adjacent pair. One named, dated, recorded waiver.

**Rationale:** tritanopia prevalence ~1 in 10,000 (not sex-linked) vs red-green ~1 in 12 men; DESIGN_SYSTEM.md rule 5 directional texture fill plus mandatory direct labels from the 4th series onward already provide non-color identity channels for the affected pair; measured dE 7.5 (light) / 6.06 (dark) vs the >= 8 floor. Rejected revise-slots (unnecessary churn to a normative table given the mitigations) and narrow-gate (strictly worse — silently weakens the gate for every future theme instead of waiving one named pair).

## Measured Palette (ground truth, so a future threshold change can be compared)

Measured by the planner with `culori@4.0.2` on 2026-12-14 over the shipped `packages/tokens` values. Preserved here verbatim.

**Categorical slots, OKLab L*100 and chroma*100 (both base ramps):**
light L range 43.3 (violet) to 76.4 (yellow); dark L range 52.9 (green) to 67.0; chroma range 12.8 (dark aqua) to 19.1 (light red). Lowest chroma overall 12.8 (vs the chroma-floor of 12).

**Adjacent-pair OKLab dE*100 by simulation, minimum across the 7 adjacent pairs:**

| Simulation | lumen-light / paper-light | lumen-dark / carbon-dark | vs dE >= 8 |
|---|---|---|---|
| normal vision | 19.6 | 19.3 | passes the dE >= 15 floor |
| protanopia | 10.6 | 8.9 | passes, little margin |
| deuteranopia | 10.5 | 10.2 | passes |
| **tritanopia** | **7.5** (slots 4-5) | **6.06** (slots 4-5) | **FAILS — the one exemption** |

Slot-4/slot-5 pair specifically: protanopia 20.2 (light) / 21.2 (dark), deuteranopia 18.8 / 18.2, **tritanopia 7.5 / 6.06**. Every other adjacent pair clears 8 under every simulation (worst case 8.9).

**Contrast (worst case across all four themes, both surfaces):** ink.primary 16.70+; ink.secondary 7.11+; ink.muted 3.24 to 5.53 (clears 3.0, fails 4.5 in light — hence the 3.0 axis-chrome floor). chrome.gridline 1.24-1.39, chrome.baseline 1.48-1.75 (exempt by role). Status marks on light chart surface: good 3.27, warning 1.79, serious 2.57, critical 4.68 (reported+ratcheted — hue redundant under icon+label). Categorical marks vs own chart surface: light 2.11 (slot 4) to 8.33, dark 3.52 to 5.67 (reported+ratcheted). Diverging midpoints chroma*100 = 0.4 (light) / 0.5 (dark), both < 2. Sequential blue L*100 = 93.1, 85.5, 76.0, 66.0, 57.5, 48.9, 40.0, strictly decreasing.

## Final `palette-exemptions.json`

```json
{
  "$comment": "A blocking palette finding may only be skipped by an entry here. An exemption is scoped to one ruleId + themeId + subject, records the measured value at the time it was granted, and FAILS AGAIN if the measurement regresses past measuredAtGrant. Granting one requires the decision recorded in `decision`.",
  "exemptions": [
    {
      "ruleId": "cvd-adjacent-separation",
      "themeId": "*",
      "subject": "cat-4|cat-5|trit",
      "measuredAtGrant": { "light": 7.5, "dark": 6.06 },
      "threshold": 8,
      "granted": "2026-12-15",
      "decision": "phase-01 plan-04 checkpoint: accept-exemption",
      "rationale": "The normative categorical slot order in docs/DESIGN_SYSTEM.md places yellow (#eda100 / #c98500) adjacent to magenta (#e87ba4 / #d55181). Under full tritanopia these separate by 7.5 (light) and 6.1 (dark) rather than the required 8. Protanopia (min 8.9) and deuteranopia (min 10.2) both pass. Tritanopia affects on the order of 1 in 10000 people versus roughly 1 in 12 men for red-green deficiency. DESIGN_SYSTEM.md normative rule 5 provides directional texture fill as the backup identity channel, and the mark spec mandates direct labels from the 4th series onward - both of which cover this pair."
    }
  ]
}
```

## Deviations from Plan

**None for Task 3.** The accept-exemption action was executed exactly as the plan's `<action>` block specifies: close the `PENDING-CHECKPOINT` placeholders with today's ISO date and the named decision string, amend normative rule 4 to its true scope and link the exemptions file, and add the ADR row.

One faithful detail: the committed `measuredAtGrant.dark` value is `6.06` (the Task-2 seed used the precise culori measurement), while the plan prose rounds it to `6.1` in a couple of places. I preserved the precise committed value `6.06` and used it in the amended docs. This matches ground truth and the ratchet; it is not a deviation from intent.

## Deferred / Verification Note (IMPORTANT — read before relying on this plan)

The plan's automated verification for Task 3 is: `pnpm validate:palette` exits 0 with NO `PENDING DECISION` banner and all four themes PASS; plus `pnpm typecheck`, `pnpm lint`, and the tokens vitest project.

**These commands could not be executed in this continuation environment.** Two independent blockers:

1. **No build environment in the worktree.** This worktree (`/home/smudoshi/Github/UDC/DayFlow/.claude/worktrees/agent-adc4d7110f4a4daef`) has no `node_modules` and no `packages/tokens/dist`. `pnpm typecheck` returned `tsc: not found` ("node_modules missing"). The validator imports from `packages/tokens/dist` and needs `culori` from `node_modules`, so it cannot run until `pnpm install` + a token build are done.
2. **`pnpm install`, `pnpm validate:palette`, and `node scripts/...` are permission-denied** by this environment's command gate (even with sandbox disabled), so I could not install dependencies or run the gate myself.

**What I verified statically instead (high confidence the gate is green with no banner):**
- Read `scripts/validate-palette.mjs`. The `PENDING DECISION` banner prints only `if (pendingDecisions > 0)` (line 261), and `pendingDecisions` increments only when a matched exemption's `status === 'pending'`, which is set only when `ex.granted === 'PENDING-CHECKPOINT' || ex.decision === 'PENDING-CHECKPOINT'` (line 93). Both strings are now real values, so `status` is `'active'`, `pendingDecisions` stays 0, and the banner does not print.
- `totalFailures = blockingFailures + staleExemptions + ratchetRegressions + rawHits + refHits` (line 192) — `pendingDecisions` is deliberately NOT a term, which is why the build was already green (exit 0) while the placeholder was present. My edit changes none of those five terms: the exemption still matches and is non-stale (`measured 7.5 >= 7.5 - eps`, `6.06 >= 6.06 - eps`), so the two tritanopia findings stay suppressed, `blockingFailures` stays 0, and the script still `process.exit(0)`.
- Confirmed `.gitignore` carries `node_modules/`, `dist/`, and `packages/tokens/palette-report.json` (the report is a CI artifact, not committed — plan-01 contract intact).

**Required follow-up (for the orchestrator / plan 06 / CI, in a built tree):**
Run, from a tree with dependencies installed and tokens built:
1. `pnpm typecheck` → 0
2. `pnpm exec vitest run --project tokens` → 0
3. `pnpm tokens:check` → 0
4. `pnpm validate:palette` → 0, four independent PASS lines, NO `PENDING DECISION`, `grep -c PENDING-CHECKPOINT packages/tokens/palette-exemptions.json` returns 0
5. `pnpm lint` → 0
6. `git diff --exit-code -- package.json .gitignore vitest.config.ts` → no change
7. Record the `pnpm validate:palette` wall-clock runtime into this SUMMARY's Performance section for plan 06's job budget.

The code-level reasoning above makes a failure of step 4 extremely unlikely, but it has not been empirically confirmed in this session.

## Threat Model Coverage (from the plan's register)

- **T-04-06 (Repudiation — a palette decision made without a record): fully mitigated by this task.** Every `PENDING-CHECKPOINT` placeholder is removed and ADR-0011 (Accepted) records the decision with its rejected alternatives and rationale.
- T-04-02 (blanket exemption): the single exemption remains fully scoped (ruleId+themeId+subject+measuredAtGrant+threshold+granted+decision+rationale), no wildcard subject, no rule-level disable — unchanged by this task.
- All other register entries (T-04-01/03/04/05 mitigate; T-04-07/08 accept) were satisfied by Tasks 1-2 and are unaffected by Task 3.

No new security-relevant surface was introduced. No stubs. No threat flags.

## Self-Check: PASSED

- FOUND: `.planning/phases/01-foundation-build-gates/01-04-SUMMARY.md`
- FOUND: `packages/tokens/palette-exemptions.json`
- FOUND: `docs/adr/README.md`
- FOUND commit b156cba (Task 3), f05d093 (Task 2), 8ba133a (Task 1)
- `grep -c PENDING-CHECKPOINT packages/tokens/palette-exemptions.json` = 0 (checkpoint closed)

Caveat (not a self-check failure): `pnpm validate:palette` / `pnpm typecheck` / `pnpm lint` / tokens vitest were NOT executed — no `node_modules`/`dist` in this worktree and those commands are permission-denied here. The gate's exit-0-and-no-banner outcome is confirmed by static analysis of `scripts/validate-palette.mjs` (see "Deferred / Verification Note"), and must be empirically re-run in a built tree by the orchestrator / plan 06.
