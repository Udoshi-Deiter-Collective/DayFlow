---
phase: 5
slug: board-ui-control-surface
status: draft
nyquist_compliant: false
wave_0_complete: false
created: 2026-12-20
---

# Phase 5 — Validation Strategy

> Per-phase validation contract for feedback sampling during execution. Source: `05-RESEARCH.md` § Validation Architecture.

---

## Test Infrastructure

| Property | Value |
|----------|-------|
| **Framework** | vitest 5.1.2 (projects `packages/*`, `apps/*`); Playwright 1.66.0 (`visual`, `a11y` projects) |
| **Config file** | `vitest.config.ts` (root), `apps/web/vitest.config.ts`, `playwright.config.ts` (`a11y` matches `/a11y\.spec\.ts/`, webServer `vite preview` :4173) |
| **Quick run command** | `pnpm exec vitest run --project web --project core --project ui && pnpm typecheck` |
| **Full suite command** | `pnpm typecheck && pnpm lint && pnpm test && pnpm test:core:coverage && pnpm build && pnpm test:perf && pnpm test:bundle && pnpm check:actions && pnpm test:a11y && pnpm validate:palette && pnpm tokens:check && pnpm boundaries` |
| **Estimated runtime** | quick ~60 s; full ~10 min |

---

## Sampling Rate

- **After every task commit:** Run the quick run command
- **After every plan wave:** Run the full suite command (including `npx vite build`, which is stricter than tsc)
- **Before `/gsd-verify-work`:** Full suite must be green, plus a human-verify pass against live endpoints
- **Max feedback latency:** 120 seconds

---

## Requirement → Test Map

| Req ID | Behavior | Test Type | Automated Command | File Exists? |
|--------|----------|-----------|-------------------|-------------|
| BOARD-01 | Grid renders `byBreakpoint` for 12/8/4/2/1 at container widths; tiers → spans | unit (projection→CSS lines) + e2e (viewport sweep 1440/900/600/400) | `vitest run apps/web/src/workspace/board/gridLayout.test.ts`; `playwright test workspace-board.a11y` | ❌ Wave 0 |
| BOARD-02 | DOM order of cards and orbit nodes === `snapshot.order` in both views; first node is hero | e2e | `playwright test workspace-board.a11y -g "salience order"` | ❌ |
| BOARD-03 | Why names top terms, offsets, mutes, recipes; matches decomposition; `overrideApplied` explained | unit (`describePlacement`, fixture decompositions) + e2e (popover text vs worker `why`) | `vitest run packages/ui/src/why`; `playwright test workspace-why.a11y` | ❌ |
| BOARD-04 | hold `?` shows rank·score·term badges on every widget in both views; release hides; `W` latches; SR descriptions | unit (reducer) + e2e | `vitest run …/whyOverlay.test.ts`; `playwright test workspace-why.a11y -g overlay` | ❌ |
| BOARD-05 | pin/mute/snooze/shelve each produce a reasoned toast; Undo within 30 s restores (incl. two consecutive actions); History lists and reverts | unit (ledger repo, toast queue) + e2e with `page.clock` | `vitest run packages/store/src/repo/board.test.ts`; `playwright test workspace-controls.a11y` | ❌ |
| BOARD-06 | muted/snoozed/shelved/paused appear in the shelf; header chip count == shelf size; zero Watches unaccounted (`ranked + shelved + outside-scenario == total`) | unit (projection invariant, fast-check) + e2e | `vitest run …/projection.test.ts`; `playwright test workspace-controls.a11y -g shelf` | ❌ |
| BOARD-07 | ⌘K lists every `ALL_ACTIONS` entry and executes each; no unregistered `data-action`; no direct mutator calls | tsc (`satisfies`), script, e2e | `pnpm typecheck && node scripts/check-orphaned-actions.mjs && playwright test workspace-palette.a11y` | ❌ |
| BOARD-08 | `reducedMotion:'reduce'` freezes orbit/satellites; Keep-still → worker uses dwell 10 + budget 1/h; no infinite animations outside the ADR-0014 allow-list | unit (core tick with sensory still; budget param) + e2e motion audit | `vitest run packages/core/src/engine/tick.test.ts`; `playwright test workspace-motion.a11y` | ❌ |
| BOARD-09 | first tick with a diff shows narration with `[Why?]` + `[Keep it still]` once; never again after dismiss/reload; not in a live region | e2e (`page.clock.fastForward`) | `playwright test workspace-reflow.a11y` | ❌ |
| A11Y-02 | every registry action reachable by keyboard; Tab order follows salience; at root font-size 200% and at 640 px viewport: no horizontal scroll, all controls visible/operable, axe clean | e2e | `playwright test workspace-zoom.a11y` | ❌ |
| TUNE-03 | L0 popover controls change the core profile (ledger entry each); Drawer/Studio lazy (network shows chunk on open); Simple/Advanced switch writes NO ledger; legacy `::` codes import; chunk markers absent from WorkspaceApp | unit (tuningBridge, describeTuningProfile ≥ 95%) + e2e + bundle | `pnpm test:core:coverage`; `playwright test workspace-tune.a11y`; `pnpm build && pnpm test:bundle && pnpm test:perf` | ❌ |
| TUNE-04 | `P` masks values in SVG text, aria-label, twins, Why, palette, toast; no unmasked digits in DOM or a11y snapshot | unit (`redactFormInput`) + e2e | `vitest run packages/ui/src/forms/redact.test.ts`; `playwright test workspace-privacy.a11y` | ❌ |
| M0 exit (D-07/D-28) | spreads render all nine forms + hero from store data (CI fixtures) | e2e | `playwright test workspace-m0.a11y` | ❌ |
| Engine wiring | worker protocol round-trip; projection keeps sync contract; cold start never blank; leader election fallback | unit + e2e (two pages) | `vitest run apps/web/src/engine-host`; `playwright test workspace-engine.a11y` | ❌ |
| Regression | 5.1 shipped behaviour (Tune Simple/Advanced, presets, P, T, scenarios, Glance) on the **workspace** | e2e port of the relevant `orbit-a11y` assertions | `playwright test workspace-regression.a11y` | ❌ |

New spec files must end in `a11y.spec.ts` to join the `a11y` project (`playwright.config.ts` testMatch). Every spec stubs `**/alpha/news**`, Open-Meteo, nager.date and NASA with Phase 2 fixtures via `page.route`, and drives ticks with `page.clock.install()` + `fastForward` (Playwright ≥ 1.45 clock API) [ASSUMED: available in 1.66; verify in Wave 0].

*Per-task IDs are filled in by the planner/executor as plans are written. Status: ⬜ pending · ✅ green · ❌ red · ⚠️ flaky*

---

## Wave 0 Requirements

- [ ] Core fixes + tests: WR-01 board-level hero change; order/position damping; `applyMoveBudget` takes `moveBudgetPerHour`; `TickInputs.intentIds`; WR-02 `WidgetScore.overrideApplied`; `templateRank` tiebreak; conscious golden regeneration (`core/src/engine/__golden__/layout-60.json`)
- [ ] `packages/core/src/tuning/describe.ts` + tests (`describeTuningProfile`, known gap, ≥ 95% gate)
- [ ] `packages/core/src/salience/watch-inputs.ts` + property tests (bounds, MAD floor, provisional n < 7)
- [ ] `STREAM_KEYS.feedStory` + `packages/connectors/src/news-desk/` with the certification fixture matrix (401/403/429/5xx/malformed/empty/skew)
- [ ] `packages/store/src/schema/v4.ts` + migration + rollback test (mirrors `__tests__/migration.test.ts`)
- [ ] `packages/ui` scaffold + `vitest.config.ts` (node env)
- [ ] `apps/web/e2e/fixtures/` route helpers (news, connectors) + `page.clock` helper; port the 5.1 regression assertions to `workspace-regression.a11y.spec.ts`
- [ ] `scripts/check-orphaned-actions.mjs` + root `check:actions` + CI job `orphaned-actions` + `docs/TESTING.md` row
- [ ] `perf-budgets.json` + `docs/PERFORMANCE.md` row `web-workspace-chunk-gzip`; `check-bundle-composition.mjs` lazy-marker assertion
- [ ] ADR-0014 + DESIGN.md:352 annotation

---

## Manual-Only Verifications

| Behavior | Requirement | Why Manual | Test Instructions |
|----------|-------------|------------|-------------------|
| Live-endpoint board (Open-Meteo, NASA RSS, holidays, `/alpha/news`) ranks sensibly and the Day-0 hero is intentional | M0 exit / D-28 / D-33 | CI stubs every network source; live data quality can't be asserted | Fresh profile on www.dayflow.my as a guest: confirm Overview renders, the hero matches the template order, and Why text reads plainly |
| Eleven-second read and calm feel of reflow narration and the Keep-still toggle | BOARD-08 / BOARD-09 | Subjective UX judgement | Watch two ticks with the tab focused and unfocused; confirm no movement under focus lock |

---

## Validation Sign-Off

- [ ] All tasks have `<automated>` verify or Wave 0 dependencies
- [ ] Sampling continuity: no 3 consecutive tasks without automated verify
- [ ] Wave 0 covers all MISSING references
- [ ] No watch-mode flags
- [ ] Feedback latency < 120 s
- [ ] `nyquist_compliant: true` set in frontmatter

**Approval:** pending
