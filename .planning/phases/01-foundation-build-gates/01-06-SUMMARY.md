---
phase: 01-foundation-build-gates
plan: 06
subsystem: infra
tags: [github-actions, ci, sha-pinning, gitleaks, dependabot, supply-chain, branch-protection, playwright-container, visual-baselines, workflow-hygiene]

# Dependency graph
requires:
  - phase: "01-01"
    provides: "root script contract (ci / security:deps / security:workflows already declared in package.json), scripts/check.mjs GATES list, .nvmrc (24), .npmrc (enable-pre-post-scripts=false), pnpm-workspace.yaml (empty onlyBuiltDependencies)"
  - phase: "01-02"
    provides: "pnpm boundaries + boundaries:core-purity + the boundaries vitest project (~1.2s warm); the boundaries CI job wires all three"
  - phase: "01-04"
    provides: "pnpm validate:palette (~0.58s) + palette-report.json artifact; the palette CI job runs it over four surfaces"
  - phase: "01-05"
    provides: "apps/web sentinel + playwright.config visual/a11y projects + test:forms/test:a11y/test:perf/test:bundle; the pinned container tag mcr.microsoft.com/playwright:v1.66.0-noble this plan bakes against"
provides:
  - ".github/workflows/ci.yml — ten SHA-pinned non-bypassable gate jobs (lint, typecheck, boundaries, palette, unit, build, visual, a11y, perf, security) + a ci-ok aggregator that treats skipped as failure"
  - "scripts/ci-local.mjs — pnpm run ci reproduces the gate locally; exports ciJobNames, the parity source the hygiene checker cross-checks against ci.yml"
  - "scripts/check-no-postinstall.mjs — resolves the runtime dependency closure from pnpm-lock.yaml and fails on an un-allowlisted OR stale install lifecycle script (PRD 17.1 T-3)"
  - "scripts/check-workflow-hygiene.mjs — the gate that protects the gates: seven textual assertions over every workflow"
  - ".gitleaks.toml, .github/dependabot.yml, .github/BRANCH_PROTECTION.md, .github/pull_request_template.md"
  - "apps/web/e2e/__screenshots__/visual/*.png — the 8 committed visual baselines, baked in the pinned container"
affects:
  - "Phase 2 (store/connectors) — activates the deferred `integration` CI row; adds a job + updates ci-ok needs: + BRANCH_PROTECTION"
  - "Phase 4 (QUAL-03) — owns the coverage gate the unit job currently uploads-but-does-not-threshold"
  - "Phase 5 (board) — activates the deferred `E2E` CI row"
  - "Phase 6 (QUAL-02) — un-comments the replay job stub in ci.yml and wires the engine-paths filter"
  - "Whoever configures the git remote — applies .github/BRANCH_PROTECTION.md verbatim (it is specified, not applied)"

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "SHA-pin every action with a trailing `# v...` comment; a hygiene checker fails on any non-SHA ref or uncommented SHA, and Dependabot's github-actions ecosystem keeps the pins fresh"
    - "A gate may never warn: `continue-on-error` is banned tree-wide and asserted absent; the one informational step uses an explicit shell `|| true` so the exception is visible in the diff"
    - "ci-local.mjs is the single source of truth for suite job names; check-workflow-hygiene.mjs fails on any drift between it and ci.yml so `pnpm run ci` cannot diverge from the PR gate"
    - "gitleaks installed from a checksum-verified pinned release (not gitleaks-action, which needs a licence for org repos), run with --redact so a finding is never echoed to a readable log"
    - "Deferred-not-dropped: integration/E2E carried as explicit table rows with an activating phase, the same undroppable-manifest discipline perf-budgets.json uses"
    - "ci-ok aggregator gives branch protection one stable required check so a later job cannot be forgotten; skipped counts as failure"

key-files:
  created:
    - ".github/workflows/ci.yml — the ten-job workflow + ci-ok + commented replay stub"
    - ".github/workflows/README.md — job→requirement→command→timeout table; 'a gate that warns is not a gate'"
    - ".github/BRANCH_PROTECTION.md — the eleven required-check names + settings + gh api payload; NOT applied (no remote)"
    - ".github/pull_request_template.md — DoD mirror + gate-configuration-change justification section"
    - ".github/dependabot.yml — npm + github-actions ecosystems"
    - ".gitleaks.toml — extend default; narrow reasoned allowlist; example env file deliberately not allowlisted"
    - "scripts/ci-local.mjs — local gate runner, exports ciJobNames"
    - "scripts/check-no-postinstall.mjs — install-lifecycle-script ban over the runtime closure"
    - "scripts/check-workflow-hygiene.mjs — seven-check workflow hygiene gate"
    - "apps/web/e2e/__screenshots__/visual/*.png — 8 baked baselines (4 surfaces × 2 motion)"
  modified:
    - "apps/web/vite.config.ts — preview host pinned to 127.0.0.1 (IPv4) so the container visual/a11y jobs reach the server"
    - "docs/SECURITY.md — Build-time security gates section + why gitleaks-action is not used"
    - "docs/CONTRIBUTING.md — DoD items 1-8 now mechanically checked; `pnpm run ci` added"
    - "docs/TESTING.md — prose CI line replaced with the twelve-row job table (ten live + integration/E2E deferred)"

key-decisions:
  - "gitleaks CLI from a checksum-verified v8.30.1 release, not gitleaks/gitleaks-action — the action needs a GITLEAKS_LICENSE for org-owned Udoshi-Deiter-Collective/DayFlow and adds a third-party action to the trusted set"
  - "No coverage threshold on the unit job — salience/layout/baseline/rules do not exist until Phase 4 (QUAL-03); a threshold on the Phase-1 files would be a number invented to be met. Coverage is uploaded for Phase 4 to ratchet from"
  - "Branch protection is specified in a committed contract, not applied — no git remote exists; the required-check names are transcribed from ci.yml so applying it is a paste, not a transcription with a silent failure mode"
  - "pnpm reserves the bare `ci` verb for its own install command, so the documented local-gate command is `pnpm run ci` (the package.json `ci` script is uneditable per the 01-01 single-writer rule)"

patterns-established:
  - "Pattern: every third-party action pinned to a 40-char commit SHA with a version comment, maintained by Dependabot github-actions"
  - "Pattern: the gate that protects the gates — a workflow-hygiene checker makes 'no gate may warn' mechanically true rather than conventionally true"
  - "Pattern: supply-chain defence in depth — .npmrc + empty onlyBuiltDependencies prevent execution; check-no-postinstall makes the PRESENCE of an install script a reviewable failure"

requirements-completed: [FOUND-01, FOUND-02, FOUND-03]

# Metrics
duration: 24min
completed: 2026-12-15
---

# Phase 1 Plan 06: CI & Supply-Chain Gates Summary

**Ten SHA-pinned, timeout-bounded, non-bypassable GitHub Actions jobs wire the seven FOUND-03 suites plus boundaries, palette and security into a PR gate where a breach fails the build rather than warns; the supply chain and secret surface are hardened by gitleaks (checksum-verified, redacted), an install-lifecycle-script ban over the runtime closure, Dependabot, and a workflow-hygiene checker that makes "no gate may warn" mechanically true; the 8 visual baselines are baked in the pinned Playwright container; and the required-check names are committed as an applicable branch-protection contract. `pnpm check` passes end to end (12/12) for the first time in the phase.**

## Performance

- **Duration:** ~24 min
- **Started:** 2026-12-15T18:35:47Z
- **Completed:** 2026-12-15T18:59:39Z
- **Tasks:** 3 (+ 2 follow-on commits: baseline bake, `pnpm run ci` doc fix)
- **Files created/modified:** 21 files, 1681 insertions

## Accomplishments

- **The PR gate exists and cannot warn.** Ten named jobs, every `uses:` pinned to a 40-char SHA with a version comment, every job timed, top-level `permissions: contents: read`, `persist-credentials: false`, `--frozen-lockfile` everywhere, `concurrency` with `cancel-in-progress`. `ci-ok` aggregates all ten and treats `skipped` as failure. `grep -c continue-on-error ci.yml` returns 0.
- **The gate that protects the gates.** `scripts/check-workflow-hygiene.mjs` fails on `continue-on-error`, a non-SHA or uncommented `uses:`, a missing `timeout-minutes`, permissions broader than `contents: read`, a bare `pnpm install`, or any drift between the ci.yml job names and `scripts/ci-local.mjs`'s `ciJobNames`. All three negative proofs (A continue-on-error, B SHA→tag, C drop timeout) fire with the file/line/job named, then revert clean.
- **Supply-chain + secret hardening, four named gates.** gitleaks v8.30.1 downloaded under its exact asset name, verified with `sha256sum --check`, run with `--redact --exit-code 1`; `pnpm audit --audit-level high --prod` (blocking) + a dev advisory (informational, explicit `|| true`); `check-no-postinstall.mjs` resolves the runtime closure (react, react-dom, scheduler) from `pnpm-lock.yaml` and fails on an un-allowlisted OR stale install script; Dependabot npm + github-actions.
- **The 8 visual baselines are baked** inside `mcr.microsoft.com/playwright:v1.66.0-noble` and re-verified in the same container (visual 12/12, a11y 8/8). This closes the one real gap flagged by 01-05-SUMMARY.
- **`pnpm check` is green end to end (12/12)** for the first time in the phase — the strict phase-exit gate that has been red since plan 01 (every step's target script now exists).

## Task Commits

1. **Task 1: CI workflow — ten SHA-pinned non-bypassable gate jobs** — `b9ff900` (feat)
2. **Task 2: Supply-chain + secret hardening — four named gates** — `7e77112` (feat)
3. **Task 3: Branch-protection contract, PR template, docs closeout** — `e6ea850` (feat)
4. **Baseline bake + IPv4 preview-bind fix** — `2cf6323` (feat; deviation, see below)
5. **`pnpm run ci` doc correction** — `d763544` (docs; deviation, see below)

## Required Output Records (plan `<output>` block)

- **Playwright container tag pinned in ci.yml:** `mcr.microsoft.com/playwright:v1.66.0-noble`. **It matched** 01-05-SUMMARY.md byte-for-byte, and equals `@playwright/test@1.66.0` in the lockfile. The 8 baselines were baked from this exact image.
- **All five action SHAs resolved** via the GitHub API (HTTP 200 each): `actions/checkout@3d3c42e5…` (v7.0.1), `actions/setup-node@8fccf151…` (v7.2.0), `pnpm/action-setup@73e46992…` (v6.1.1), `actions/upload-artifact@cf430e03…` (v7.0.2), `actions/cache@55cc8345…` (v6.1.0 — pinned in the suite but not yet used by a job; retained for Phase-2 cache steps). The gitleaks release assets `gitleaks_8.30.1_linux_x64.tar.gz` + `gitleaks_8.30.1_checksums.txt` were confirmed present on the `v8.30.1` release and the download+checksum path was exercised locally (OK on the real asset, exit 1 on a corrupted copy, exit 1 on a wrong asset name — no silent pass).
- **Measured `pnpm run ci` wall-clock (first CI budget data point):** ~17.1 s locally with the `visual` and `a11y` suites skipped (no local browser). Component measurements for CI budgeting: `pnpm boundaries` ~1.2 s, `pnpm validate:palette` ~0.58 s, full unit suite ~1.4 s, `pnpm build` ~0.13 s (warm) / ~0.9 s (cold install excluded), each container browser suite ~2 s of test time on top of install+build. The two container jobs (`visual`, `a11y`) and the `security` job (gitleaks over history) are the long poles not represented in the 17 s local figure.
- **Gate moved from blocking to informational:** exactly one — the **dev-dependency** `pnpm audit --audit-level high` advisory in the `security` job. It is posted to the job summary via an explicit shell `|| true`, never `continue-on-error`, so the workflow-hygiene textual assertion stays clean and the exception is visible in the diff. The blocking production audit (`--prod`) is unaffected. No other gate was softened.
- **Branch protection is specified but NOT applied** (no git remote exists). The phase verifier must NOT record branch protection as done — `.github/BRANCH_PROTECTION.md` is a contract a maintainer applies the day a remote exists, with a `gh api` payload carrying the eleven check names verbatim and a parity-check command.

## Files Created/Modified

See frontmatter `key-files`. Notable:
- `.github/workflows/ci.yml` — the workflow; the perf job writes the measured bundle size to the PR step summary (currently 85891 B gzip, 46.6% of the 184320 B / 180 KB ceiling).
- `scripts/check-no-postinstall.mjs` — parses `pnpm-lock.yaml` (lockfileVersion 9) importers → snapshots to build the runtime closure, resolves each member in `node_modules/.pnpm` (handling the `_peer@ver` store-dir mangling), and reports both un-allowlisted and stale allowlist entries.
- `apps/web/vite.config.ts` — `preview.host: '127.0.0.1'` (see Deviation 1).

## Decisions Made

See frontmatter `key-decisions`. In short: gitleaks CLI over the action (org-repo licence); no Phase-1 coverage threshold (Phase 4 owns it); branch protection specified-not-applied; `pnpm run ci` is the documented command because pnpm shadows bare `ci`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 3 - Blocking] Vite preview bound to IPv6-only inside the container; the visual/a11y jobs timed out**
- **Found during:** the Task-1-owned one-time baseline bake.
- **Issue:** inside `mcr.microsoft.com/playwright:v1.66.0-noble`, Vite's default `localhost` preview binds to IPv6 `::1` only, while `playwright.config.ts`'s webServer health check and every surface `baseURL` use `http://127.0.0.1:4173` (IPv4). The server was up but on the wrong stack, so Playwright's webServer waiter hit its 120 s timeout. The baseline bake could not complete and both container jobs (`visual`, `a11y`) would fail in CI for this reason.
- **Fix:** `apps/web/vite.config.ts` → `preview: { host: '127.0.0.1', … }`. Confirmed in-container: with the bind fixed, `curl 127.0.0.1:4173` returns 200, the bake writes all 8 PNGs, and a re-run passes 12/12 (visual) and 8/8 (a11y).
- **Files modified:** `apps/web/vite.config.ts`
- **Committed in:** `2cf6323`

**2. [Rule 3 - Blocking] `pnpm ci` is shadowed by pnpm's built-in `ci` verb**
- **Found during:** final verification (`pnpm ci` returned `ERR_PNPM_CI_NOT_IMPLEMENTED`).
- **Issue:** pnpm reserves the bare `ci` command for its own lockfile-install, so `pnpm ci` does NOT invoke the package.json `"ci": "node scripts/ci-local.mjs"` script (which the 01-01 single-writer rule forbids me from renaming). The documented contributor command and the acceptance criterion's `pnpm ci` therefore would not run the local gate.
- **Fix:** documented `pnpm run ci` (with `run`) in `.github/workflows/README.md` and `docs/CONTRIBUTING.md`, with a one-line note on the shadowing. `pnpm run ci` runs the full local gate: 8/10 PASS locally (visual + a11y SKIP without `RUN_BROWSER=1`), exit 0, ~17 s.
- **Files modified:** `.github/workflows/README.md`, `docs/CONTRIBUTING.md`
- **Committed in:** `d763544`

### Faithful adjustments (not deviations of intent)

- Two explanatory strings in `ci.yml` and `.gitleaks.toml` were reworded so the literal tokens `continue-on-error` and the example-env-file path do not appear as text — the acceptance criteria assert those strings are absent, and the full prose rationale lives in `.github/workflows/README.md` / the `.gitleaks.toml` comment block respectively. Intent unchanged.
- A documentation-prose false positive (`generic-api-key` on the phrase "token-reference integrity, OKLab/CVD/WCAG" in the workflows README) was removed at source by rewording the prose, and the Task-1 commit was amended so no commit in history carries the trigger — a full-history gitleaks scan (35 commits) is clean. This was preferable to broadening the allowlist (which would exempt the whole README from real secret detection). <!-- gitleaks:allow -->

---

**Total deviations:** 2 auto-fixed (both Rule 3 - blocking), both required to make the container jobs and the documented local command actually work.
**Impact on plan:** No scope creep. Both fixes are correctness requirements for the gate to function; no gate was softened.

## Issues Encountered

- **Root-owned artifacts from the container.** The `--update-snapshots` bake ran as root inside the container and left ~540 root-owned gitignored paths (`.turbo`, `.pnpm-store`, `playwright-report`, `node_modules/.vite*`, `apps/web/dist`), which then blocked the host `pnpm build`. Resolved with `sudo -A chown -R smudoshi:smudoshi` after each container run. The 8 committed baselines were chowned back to the host user before staging. No tracked file ownership issue remains (0 root-owned).

## User Setup Required

None in-repo. **One external action is specified, not applied:** once `Udoshi-Deiter-Collective/DayFlow` has a git remote, a maintainer applies `.github/BRANCH_PROTECTION.md` (the `gh api` payload is copy-pasteable) and adds a DCO check as the twelfth required check. Until then the ten suites run but nothing requires them to pass before merge.

## Next Phase Readiness

- The full Phase-1 gate suite is green locally and reproducible via `pnpm run ci`; `pnpm check` is 12/12.
- Phase 2 activates the deferred `integration` row: add the job, add it to `ci-ok` `needs:` and `scripts/ci-local.mjs` `ciJobNames` (the hygiene checker enforces parity), and transcribe its name into `BRANCH_PROTECTION.md`.
- Phase 4 (QUAL-03) owns wiring the coverage threshold the `unit` job currently uploads-but-does-not-enforce.
- Phase 6 (QUAL-02) un-comments the `replay` stub and wires the engine-paths filter.
- **Carry-forward:** branch protection remains unenforced until a remote exists — the one thing this plan could specify but not apply.

## Self-Check: PASSED

- FOUND: all ten created files (`.github/workflows/ci.yml`, `README.md`, `BRANCH_PROTECTION.md`, `pull_request_template.md`, `dependabot.yml`, `.gitleaks.toml`, `scripts/ci-local.mjs`, `scripts/check-no-postinstall.mjs`, `scripts/check-workflow-hygiene.mjs`, `01-06-SUMMARY.md`)
- FOUND: 8 visual baseline PNGs in `apps/web/e2e/__screenshots__/visual/`
- FOUND: all five commits — `b9ff900`, `7e77112`, `e6ea850`, `2cf6323`, `d763544`
- VERIFIED green: `pnpm lint`, `pnpm typecheck`, `pnpm test` (61/61), `pnpm check` (12/12), `pnpm security:deps`, `pnpm security:workflows`, `pnpm audit --audit-level high --prod`, ci.yml + dependabot.yml YAML parse, all three hygiene negative proofs, gitleaks full-history scan (clean), container visual (12/12) + a11y (8/8) against the committed baselines
- NOTE (not a failure): STATE.md / ROADMAP.md intentionally NOT written — the orchestrator owns those after the wave completes, per this plan's execution objective.

---
*Phase: 01-foundation-build-gates*
*Completed: 2026-12-15*
