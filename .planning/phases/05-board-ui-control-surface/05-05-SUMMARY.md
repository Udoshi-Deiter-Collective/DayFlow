---
phase: 05-board-ui-control-surface
plan: 05
subsystem: testing
tags: [playwright, axe, e2e, adr, motion, perf-budget, react-workspace]

requires:
  - phase: 05.1-alpha-react-migration
    provides: React 19 workspace served at / (Tune, scenarios, Glance, satellites, Watches/Saved), lazy chunk-WorkspaceApp
provides:
  - Shared Playwright fixture layer (stubNetwork, installClock/advanceTicks, expectCleanAxe, news-groups.json)
  - 10-test workspace regression baseline against the shipped React workspace
  - ADR-0014 Orbit ambient-motion exemption + DESIGN.md annotation
  - Enforced web-workspace-chunk-gzip (60 KB) perf gate
affects: [05-06..05-27, 05-15 motion audit, TUNE-03, A11Y-02, BOARD-08]

tech-stack:
  added: []
  patterns:
    - "Every Phase 5 spec calls stubNetwork(page) first; unknown third-party hosts fail closed"
    - "Role/label selectors first; class selectors only where no accessible name exists"
    - "Perf gzip gates share one gateChunkGzip(budgetId, pattern) helper"

key-files:
  created:
    - apps/web/e2e/fixtures/routes.ts
    - apps/web/e2e/fixtures/clock.ts
    - apps/web/e2e/fixtures/axe.ts
    - apps/web/e2e/fixtures/news-groups.json
    - apps/web/e2e/workspace-regression.a11y.spec.ts
  modified:
    - docs/adr/README.md
    - DESIGN.md
    - perf-budgets.json
    - docs/PERFORMANCE.md
    - scripts/check-perf-budgets.mjs

key-decisions:
  - "stubNetwork registers a catch-all abort for non-loopback hosts FIRST (Playwright runs handlers in reverse registration order) so explicit stubs win and any new third-party host fails closed"
  - "/v1/** relay stub is a same-origin predicate, not the glob, because api.open-meteo.com/v1/forecast would otherwise match and get a 401"
  - "Satellite editing regression test targets Manage scenarios (Orbiting portals): 5.1 moved satellite editing out of Tune"
  - "ADR-0014 states plainly which freeze triggers are shipped today (reduced motion, Still motion, ticker hover/focus, LoginSwirl document.hidden) and which are Phase 5 requirements verified by 05-15"
  - "check-perf-budgets --json keeps the existing `bundle` key (CI PR comment reads it) and adds `workspace_chunk`"

patterns-established:
  - "Fixture import style: ./fixtures/routes.js (.js extension, matching gallery-visual.spec.ts)"
  - "Connector ok fixtures are reused by path from packages/connectors/src/*/__fixtures__"

requirements-completed: [A11Y-02, BOARD-08, TUNE-03]

duration: 9min
completed: 2026-12-20
---

# Phase 5 Plan 05: Wave-0 safety net (fixtures, workspace regression baseline, ADR-0014, workspace chunk budget) Summary

**Network-stubbed Playwright fixture layer plus a 10-test WCAG 2.2 AA regression baseline on the React workspace at `/`, ADR-0014 bounding the Orbit's ambient motion, and an enforced 60 KB gzip gate on `chunk-WorkspaceApp-*.js` (currently 32,994 B, 53.7%).**

## Performance

- **Duration:** 9 min
- **Started:** 2026-12-20T22:08:26Z
- **Completed:** 2026-12-20T22:17:44Z
- **Tasks:** 3
- **Files modified:** 10 (5 created, 5 modified)

## Accomplishments

- `stubNetwork(page)` fulfils `/alpha/news`, Open-Meteo (forecast, air-quality, geocoding), nager.date and NASA RSS locally, answers same-origin `/v1/**` with 401 so guest mode is deterministic, and aborts every other non-loopback request.
- `workspace-regression.a11y.spec.ts` has 10 tests, all on `/` (zero `/alpha/index.html`). Each ends on an axe pass. They cover Tune (T, Simple/Advanced, presets, custom state across mode switch and reload, Escape), Privacy Curtain (P masks Market pulse and ticker), scenarios (Work = 7, ALL = 23, persists across reload), Glance (G / Escape), theme precedence, satellite editing with persistence, Watches/Saved navigation with a real bookmark, menu keyboard (ArrowDown/Up/Home/End, Escape returns focus), the locale picker, and In-orbit list order equal to Orbit node DOM order. That last check is repeated under the Work scenario.
- ADR-0014 is in the index table and has a full section. It lists every looping surface with its rate and every mandatory freeze trigger, and gives the 05-15 audit consequence. DESIGN.md §7 now links to it. The generated token block is untouched (`tokens:check` passes).
- `web-workspace-chunk-gzip` is enforced. The check requires exactly one `chunk-WorkspaceApp-*.js`, and a breach exits 1 (I tested this with a temporary 1000 B ceiling, then restored it). The PERFORMANCE.md row and note were added and doc parity still parses.

## Task Commits

1. **Task 1: Playwright fixture layer (network stubs, clock, axe)** - `6da0b0d` (test)
2. **Task 2: Port the regression baseline onto the React workspace** - `7a59305` (test; also hardens routes.ts fail-closed)
3. **Task 3: ADR-0014, DESIGN.md annotation, workspace chunk budget** - `ff091c2` (docs)

## Files Created/Modified

- `apps/web/e2e/fixtures/routes.ts` - `FIXED_NOW_MS`, `stubNetwork(page, { news?, failNews? })`
- `apps/web/e2e/fixtures/clock.ts` - `installClock` (`page.clock.install`) and `advanceTicks` (`page.clock.fastForward`). Both APIs exist in @playwright/test 1.66, so no initScript fallback was needed.
- `apps/web/e2e/fixtures/axe.ts` - shared `expectCleanAxe(page, label)` (wcag2a/2aa/22aa; serious|critical block)
- `apps/web/e2e/fixtures/news-groups.json` - 6 desks (local 5, world 6, culture 4, fintech 8, social 3, tech 7), example.org URLs, dates at FIXED_NOW_MS − n×15 min
- `apps/web/e2e/workspace-regression.a11y.spec.ts` - 382-line regression baseline (10 tests)
- `docs/adr/README.md` - ADR-0014 row + section
- `DESIGN.md` - exception sentence on "Avoid unprompted continuous spinning…"
- `perf-budgets.json` - `web-workspace-chunk-gzip` row (61440 B, enforced)
- `docs/PERFORMANCE.md` - Budgets row "Web workspace chunk (gzip)" + explanatory note
- `scripts/check-perf-budgets.mjs` - generalised `gateChunkGzip()`; main bundle + workspace chunk gates; `--json` adds `workspace_chunk`

## Decisions Made

See frontmatter `key-decisions`.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 2 - Missing Critical] stubNetwork fails closed for unlisted third-party hosts**
- **Found during:** Task 2
- **Issue:** Threat T-05-05-01 requires that tests never reach live third-party endpoints. The plan's stub list only covers known hosts, so any new host would silently go to the internet.
- **Fix:** A catch-all `route.abort('blockedbyclient')` for non-loopback http(s) is registered first. Explicit stubs registered after it take precedence. The `/v1/**` stub is a same-origin predicate so Open-Meteo's `/v1/forecast` is not answered with 401.
- **Files modified:** apps/web/e2e/fixtures/routes.ts
- **Committed in:** 7a59305

**2. [Adaptation - selectors] Plan selectors that do not match the shipped DOM**
- `[aria-label="In orbit ranked list"] li` does not exist (rows are buttons). The test uses `getByRole('complementary', { name: 'In orbit ranked list' })` with `.df-headline-row__top strong`, and `getByRole('group', { name: 'Interests in orbit' })` with `.df-orb-node__label`.
- Test 6 was renamed "Satellites can be edited from Manage scenarios and persist". The 5.1 Tune dialog has no satellites section; the shipped editing surface is Manage scenarios → Orbiting portals.
- Test 5 (theme) runs on `/` and uses the workspace menu's "Switch to dark mode" to create the stored choice.

---

**Total deviations:** 1 auto-fixed (Rule 2), plus selector adaptations to the shipped DOM. No app code was edited.
**Impact on plan:** No scope creep. Only files listed in `files_modified` were touched.

## Not shipped in 5.1

- **Satellite editing from Tune.** It is not in the 5.1 Tune dialog; the behaviour lives in Manage scenarios and is covered there. No assertion was dropped.
- **ADR-0014 freeze triggers that are not yet implemented.** These are pointer/focus within the Orbit stage, open overlays, Privacy Curtain, and `document.hidden` for the Orbit RAF loop. The ADR records them as Phase 5 requirements for 05-15 to verify. They are not asserted here because the baseline must pass on current HEAD with zero source edits.

## Issues Encountered

- **Port 4173 was held by another worktree's `vite preview`** (agent-a151442ddea8b9247). The repo config has `reuseExistingServer: true` locally, so running the plan's literal command would have tested that agent's build. I ran the spec through an uncommitted scratch config that is identical except it serves this worktree's `apps/web/dist` on port 4197 with `--strictPort`. The committed `playwright.config.ts` is unchanged, and CI (`reuseExistingServer: false`) is unaffected.
- **Pre-existing repo lint errors in untouched files.** `pnpm lint` exits 1 on 2 errors: `apps/web/public/alpha/orbit.js:1300` noUnusedVariables and `apps/web/public/alpha/world-atlas.js` format. Both are legacy alpha files that this plan does not touch, so they are out of scope. All files changed by this plan pass `biome check --diagnostic-level=error`.
- `pnpm typecheck` (tsc -b) does not include `apps/web/e2e`. I also typechecked the fixtures and spec with an ad-hoc strict tsconfig (extends tsconfig.base.json, kept in scratch and not committed), and it passed with 0 errors.

## Self-Check

Commands run on final HEAD `ff091c2`:

- `pnpm typecheck` → PASS
- `pnpm exec biome check apps/web/e2e/fixtures apps/web/e2e/workspace-regression.a11y.spec.ts scripts/check-perf-budgets.mjs perf-budgets.json --diagnostic-level=error` → "Checked 7 files … No fixes applied." (PASS)
- ad-hoc `tsc -p` over e2e fixtures + spec → PASS
- `pnpm build` → PASS
- `playwright test workspace-regression --project=a11y` (alternate-port config) → **10 passed**. With `--repeat-each=3` → **30 passed**, 0 flaky.
- `pnpm test:perf` → "All performance-budget checks passed." web-main-bundle-gzip 90546 B (49.1%); web-workspace-chunk-gzip 32994 B (53.7%) [chunk-WorkspaceApp-sVi096dn.js]. Breach path verified to exit 1.
- `pnpm tokens:check` → PASS (2/2)
- `pnpm validate:palette` → 0 blocking failures
- Acceptance greps: `^test(` = 10; `/alpha/index.html` = 0; `stubNetwork(page` = 10; `ADR-0014` in docs/adr/README.md = 2; `Accepted 2026-12-20` present; `ADR-0014` in DESIGN.md present; `web-workspace-chunk-gzip` in perf-budgets.json present; `Web workspace chunk (gzip)` in PERFORMANCE.md present; `chunk-WorkspaceApp` in check-perf-budgets.mjs present; news-groups.json length === 6.
- Created files exist. Commits 6da0b0d, 7a59305 and ff091c2 are present in `git log`.

## Self-Check: PASSED

## User Setup Required

None - no external service configuration required.

## Next Phase Readiness

- Every later Phase 5 spec should import `stubNetwork`, `installClock`/`advanceTicks` and `expectCleanAxe` from `apps/web/e2e/fixtures/`.
- 05-15 owns the motion audit that ADR-0014 commits to, including implementing the freeze triggers that are not yet shipped.
- Workspace chunk headroom is about 27 KB gzip before the 60 KB gate trips.

---
*Phase: 05-board-ui-control-surface*
*Completed: 2026-12-20*
